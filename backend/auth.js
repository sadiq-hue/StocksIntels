const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.warn('[AUTH] WARNING: JWT_SECRET is not set. Authentication will fail. Set a strong JWT_SECRET in your .env file.');
}

const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_EXPIRY_DAYS = 30;
const isProduction = process.env.NODE_ENV === 'production';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateToken(userId) {
  if (!JWT_SECRET) throw new Error('JWT_SECRET is not configured');
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: ACCESS_TOKEN_EXPIRY, algorithm: 'HS256' });
}

async function generateRefreshToken(userId) {
  const raw = crypto.randomBytes(40).toString('hex');
  const hashed = hashToken(raw);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRY_DAYS * 24 * 60 * 60 * 1000);
  await pool.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, hashed, expiresAt]
  );
  return raw;
}

async function verifyRefreshToken(rawToken) {
  const hashed = hashToken(rawToken);
  const res = await pool.query(
    `SELECT user_id FROM refresh_tokens WHERE token_hash = $1 AND expires_at > NOW() AND revoked = FALSE`,
    [hashed]
  );
  return res.rows[0]?.user_id || null;
}

async function revokeRefreshTokens(userId) {
  await pool.query(`UPDATE refresh_tokens SET revoked = TRUE WHERE user_id = $1`, [userId]);
}

async function revokeRefreshTokenByHash(rawToken) {
  const hashed = hashToken(rawToken);
  await pool.query(`UPDATE refresh_tokens SET revoked = TRUE WHERE token_hash = $1`, [hashed]);
}

function setRefreshCookie(res, token) {
  res.cookie('refresh_token', token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    path: '/api/auth',
    maxAge: REFRESH_TOKEN_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res) {
  res.clearCookie('refresh_token', {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    path: '/api/auth',
  });
}

async function authenticateToken(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1] || req.headers['x-auth-token'] || req.cookies?.access_token;
  if (!token) {
    return res.status(401).json({ error: 'Access denied. No token provided.', code: 'NO_TOKEN' });
  }
  if (!JWT_SECRET) {
    return res.status(500).json({ error: 'Server authentication misconfigured.', code: 'NO_JWT_SECRET' });
  }
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired.', code: 'TOKEN_EXPIRED' });
    }
    return res.status(401).json({ error: 'Invalid token.', code: 'INVALID_TOKEN' });
  }
  try {
    const userResult = await pool.query(
      'SELECT id, full_name, email, role, trader_type, is_verified, subscription_tier, subscription_status, trial_start_date, subscription_end_date FROM users WHERE id = $1',
      [decoded.userId]
    );
    if (userResult.rows.length === 0) {
      return res.status(401).json({ error: 'User not found. Token invalid.', code: 'USER_NOT_FOUND' });
    }
    req.user = userResult.rows[0];
    next();
  } catch (err) {
    console.error('[AUTH] DB error during user lookup:', err.message);
    return res.status(503).json({ error: 'Database temporarily unavailable. Please retry.', code: 'AUTH_DB_UNAVAILABLE' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'super_admin')) {
    return res.status(403).json({ error: 'Admin access required.', code: 'ADMIN_REQUIRED' });
  }
  next();
}

function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Super admin access required.', code: 'SUPER_ADMIN_REQUIRED' });
  }
  next();
}

function requireOwnership(req, res, next) {
  const requestedUserId = req.params.userId || req.query.userId || req.body.userId || req.body.user_id;
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.', code: 'NO_USER' });
  }
  if (req.user.role === 'admin' || req.user.role === 'super_admin') {
    return next();
  }
  if (!requestedUserId || String(req.user.id) !== String(requestedUserId)) {
    return res.status(403).json({ error: 'Access denied. You can only access your own data.', code: 'FORBIDDEN' });
  }
  next();
}

// API key rate limiter: per-user daily request limits by subscription tier.
// Sandbox keys are not rate limited (the developer portal advertises this).
const apiRateLimitMap = new Map(); // key: userId, value: { count, resetDate, tier }

const TIER_DAILY_LIMITS = {
  free: 1000,
  core: 1000,
  starter: 10000,
  pro: 100000,
  premium: 100000,
  enterprise: Infinity,
};

function normalizeTier(tier) {
  const t = String(tier || 'free').toLowerCase();
  if (t === 'api-pro') return 'pro';
  return Object.prototype.hasOwnProperty.call(TIER_DAILY_LIMITS, t) ? t : 'free';
}

function nextResetAt(now = new Date()) {
  const reset = new Date(now);
  reset.setHours(24, 0, 0, 0);
  return reset;
}

// Read-only snapshot used by the developer portal billing card.
function getApiRateLimit(userId, tier) {
  const now = new Date();
  const today = now.toDateString();
  const tierKey = normalizeTier(tier);
  const limit = TIER_DAILY_LIMITS[tierKey];
  const entry = apiRateLimitMap.get(userId);
  if (!entry || entry.resetDate !== today || entry.tier !== tierKey) {
    apiRateLimitMap.set(userId, { count: 0, resetDate: today, tier: tierKey });
    return { count: 0, used: 0, allowed: true, limit, remaining: limit, resetAt: nextResetAt(now), tier: tierKey };
  }
  entry.tier = tierKey;
  return {
    count: entry.count,
    used: entry.count,
    allowed: entry.count < limit,
    limit,
    remaining: limit === Infinity ? Infinity : Math.max(0, limit - entry.count),
    resetAt: nextResetAt(now),
    tier: tierKey,
  };
}

// Increment the daily counter (production keys only).
function consumeApiRateLimit(userId, tier) {
  const info = getApiRateLimit(userId, tier);
  if (!info.allowed) return info;
  const entry = apiRateLimitMap.get(userId);
  if (entry) entry.count += 1;
  const used = info.used + 1;
  return {
    ...info,
    count: used,
    used,
    // This request is within the allowance; the next one re-checks the limit.
    allowed: true,
    remaining: info.limit === Infinity ? Infinity : Math.max(0, info.limit - used),
  };
}

async function authenticateApiKey(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({ error: 'Access denied. No API key provided.', code: 'NO_API_KEY' });
  }
  const apiKey = parts[1];
  if (!apiKey || !apiKey.startsWith('sk_')) {
    return res.status(401).json({ error: 'Invalid API key format. Expected sk_live_... or sk_sandbox_...', code: 'INVALID_API_KEY_FORMAT' });
  }
  try {
    const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
    const result = await pool.query(
      `SELECT ak.id, ak.user_id, ak.key_type, ak.key_prefix, ak.key_suffix,
              u.id as owner_id, u.full_name, u.email,
              u.subscription_tier, u.subscription_status, u.subscription_end_date
       FROM api_keys ak
       JOIN users u ON u.id = ak.user_id
       WHERE ak.key_hash = $1`,
      [keyHash]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid API key.', code: 'INVALID_API_KEY' });
    }
    const key = result.rows[0];
    const tier = normalizeTier(key.subscription_tier);
    const status = String(key.subscription_status || '').toLowerCase();
    const endDate = key.subscription_end_date ? new Date(key.subscription_end_date) : null;
    const isPaidTier = ['starter', 'pro', 'premium', 'enterprise'].includes(tier);
    const lapsed =
      status === 'expired' ||
      status === 'cancelled' ||
      (isPaidTier && endDate && Number.isFinite(endDate.getTime()) && endDate.getTime() < Date.now());

    req.apiKey = apiKey;
    req.apiKeyUser = { id: key.owner_id, full_name: key.full_name, email: key.email, subscription_tier: tier, subscription_status: status };
    req.apiKeyType = key.key_type;
    res.setHeader('X-API-Tier', tier);

    // A lapsed paid subscription must be renewed before production usage resumes.
    // Sandbox keys stay usable so integrations can keep testing.
    if (lapsed && key.key_type !== 'sandbox') {
      res.setHeader('X-Subscription-Status', 'expired');
      return res.status(403).json({
        error: 'Your subscription has ended. Renew your plan to keep using the production API.',
        code: 'SUBSCRIPTION_EXPIRED',
        subscription_tier: tier,
        subscription_status: status,
        renew_url: 'https://stocksintels.com/developers/pricing?expired=1',
      });
    }

    // Enforce per-tier daily rate limit on production API keys. Sandbox keys are
    // unlimited (they only hit the sandbox environment).
    if (key.key_type !== 'sandbox') {
      const limit = consumeApiRateLimit(key.owner_id, tier);
      res.setHeader('X-RateLimit-Limit', limit.limit === Infinity ? 'unlimited' : String(limit.limit));
      res.setHeader('X-RateLimit-Remaining', limit.remaining === Infinity ? 'unlimited' : String(limit.remaining));
      res.setHeader('X-RateLimit-Reset', limit.resetAt.toISOString());
      if (!limit.allowed) {
        return res.status(429).json({
          error: `${tier === 'free' ? 'Free' : tier.charAt(0).toUpperCase() + tier.slice(1)} tier rate limit exceeded (${limit.limit} requests/day). ${tier === 'free' ? 'Upgrade to Starter or Pro.' : 'Contact support to raise your limit.'}`,
          code: tier === 'free' ? 'FREE_TIER_RATE_LIMIT' : 'TIER_RATE_LIMIT',
          tier,
          limit: limit.limit,
          used: limit.used,
          renew_url: 'https://stocksintels.com/developers/pricing',
        });
      }
    }

    next();
  } catch (err) {
    console.error('[AUTH] DB error during API key validation:', err.message);
    return res.status(503).json({ error: 'Database temporarily unavailable. Please retry.', code: 'AUTH_DB_UNAVAILABLE' });
  }
}

async function authenticateTokenOrApiKey(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.split(' ')[1] || req.headers['x-auth-token'] || req.cookies?.access_token;
  // API keys (public API) start with sk_; everything else is treated as a user JWT.
  if (token && token.startsWith('sk_')) {
    return authenticateApiKey(req, res, next);
  }
  return authenticateToken(req, res, next);
}

async function optionalTokenOrApiKey(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.split(' ')[1] || req.headers['x-auth-token'] || req.cookies?.access_token;
  // Public read: no credentials -> allow (IP rate limiting applied separately).
  if (!token) return next();
  if (token.startsWith('sk_')) return authenticateApiKey(req, res, next);
  return authenticateToken(req, res, next);
}

module.exports = {
  authenticateToken,
  requireAdmin,
  requireSuperAdmin,
  requireOwnership,
  authenticateApiKey,
  authenticateTokenOrApiKey,
  optionalTokenOrApiKey,
  getApiRateLimit,
  normalizeTier,
  TIER_DAILY_LIMITS,
  generateToken,
  generateRefreshToken,
  verifyRefreshToken,
  revokeRefreshTokens,
  revokeRefreshTokenByHash,
  setRefreshCookie,
  clearRefreshCookie,
};
