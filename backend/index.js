// StocksIntels Backend Server
// Rewritten clean version with all routes from original
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const http = require('http');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const axios = require('axios');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');
const { getAllNews, getNewsSummary, getAggregatedSentiment, KENYAN_STOCKS, STOCK_SYMBOLS } = require('./newsService');
const { generateWeeklyDigestContent, generateDailyBriefContent, generateEarningsContent, generateTopMoversContent } = require('./contentGenerator');
const contentBriefService = require('./contentBriefService');
const { getBonds, getBondById, getBondSummary, getMarketAccess } = require('./bondsService');
const { getETFs, getETFByTicker, getETFSummary } = require('./etfsService');
const specialFunds = require('./specialFundsService');
const fundRates = require('./fundRatesScraper');
const fundProfiles = require('./fundProfiles');
const rendererClient = require('./rendererClient');
const fundRatesBrowser = require('./fundRatesBrowser');
const secNigeriaFunds = require('./secNigeriaFunds');
const allanGraySA = require('./allanGraySA');
const stanlibSA = require('./stanlibSA');
const cmaFundReports = require('./cmaFundReports');
const { generateSignals, getSignalForStock, getSignalsSummary, warmFMPCache, ALL_SYMBOLS, NSE_SYMBOLS, searchStocks, mlModel, executeOrder, getPortfolioValue: getOrderPortfolioValue, getAllPositions, updatePositions,            getQualityScore, triggerAlert, getEngineHealth, refreshPerformanceStats, computeBacktestStats, getForwardTestStats,
            getForwardTestPredictions, getSellAudit, resolveAllForwardPredictions, getAuditLog, logAuditEvent, getEngineConfig, updateEngineConfig, getSignalsCacheTime, signalEventBus, getLiveTestSnapshot, getMonitoredSignals, refreshMonitoredQuotes, getPhase1Benchmark } = require('./signalService');
const stockAnalysisEnrichmentService = require('./stockAnalysisEnrichmentService');
const { getGainers, getLosers } = require('./stockAnalysisMovers');
const universeService = require('./universeService');
const catalogScreener = require('./catalogScreener');
const signalSnapshotsService = require('./signalSnapshotsService');
const marketConditionService = require('./marketConditionService');
const generativeMarketService = require('./generativeMarketService');
const { getStockQuote, getQuotesBatch, getCompanyName } = require('./marketService');
const yahooService = require('./yahooService');
const marketHours = require('./marketHours');
const { refitParameters } = require('./paramRefit');
const { pool, testConnection } = require('./db');
const queueService = require('./queueService');
const signalPublisher = require('./signalPublisher');
const { createSignalNotifications } = require('./signalPublisher');
const { sendResetCode, sendOtpEmail, sendVerificationEmail, sendWelcomeEmail, sendPortfolioReportEmail, sendDailySentimentEmail, sendHotNewsEmail, sendPaymentReceiptEmail, sendSubscriptionExpiryReminder, sendSubscriptionExpiredEmail, sendSubscriptionExpiryEmail1, sendSubscriptionExpiryEmail2, sendSubscriptionActivationEmail, sendWeeklyDigestEmail, sendDailyBriefEmail, sendEarningsReportEmail, sendCuratedNewsEmail, sendAnnouncementEmail, sendContactNotification, sendTopMoversEmail } = require('./mailer');
const emailSequenceService = require('./emailSequenceService');
const azureAIClient = require('./services/azureAIClient');
const positionIntelligenceService = require('./services/positionIntelligenceService');
const cron = require('node-cron');
const {
  getCompanyProfile, getQuote, getIncomeStatement, getBalanceSheet,
  getCashFlowStatement, getKeyMetrics, getDividendHistory, getFinancialReport,
  ensureTTMValues, clearCache: clearFinancialCache
} = require('./financialReportsService');
const brokerService = require('./services/brokerService');
const periodReturnsService = require('./periodReturnsService');
const { fetchAnalystData } = require('./analystService');
const fxService = require('./fxService');
const payheroService = require('./payheroService');
const paypalService = require('./paypalService');
const nowPaymentsService = require('./nowPaymentsService');
const pesapalService = require('./pesapalService');
const bachsService = require('./bachsService');
const indicesService = require('./indicesService');
const { kellyFraction, computeCovarianceMatrix, monteCarloVaR, meanVarianceOptimize } = require('./portfolioOptimizer');
const { generalLimiter, authLimiter, marketDataLimiter, aiLimiter } = require('./rateLimiter');
const path = require('path');
const helmet = require('helmet');
const { JSDOM } = require('jsdom');
const createDOMPurify = require('dompurify');
const { authenticateToken, requireAdmin, requireSuperAdmin, requireOwnership, authenticateApiKey, authenticateTokenOrApiKey, optionalTokenOrApiKey, generateToken, generateRefreshToken, setRefreshCookie, clearRefreshCookie, revokeRefreshTokenByHash, getApiRateLimit, normalizeTier, TIER_DAILY_LIMITS } = require('./auth');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const crypto = require('crypto');

const USD_TO_KES_RATE = 130;

// Dataset entitlement for production API keys. Anonymous requests and user
// JWTs are left alone so the public website and signed-in app keep working;
// sandbox keys can exercise every dataset for testing.
const API_TIER_ORDER = { free: 0, starter: 1, pro: 2, premium: 2, enterprise: 3 };
function requireApiKeyTier(minTier) {
  return (req, res, next) => {
    const auth = req.headers.authorization || '';
    const token = auth.split(' ')[1];
    if (!token || !token.startsWith('sk_')) return next();
    return authenticateApiKey(req, res, () => {
      if (req.apiKeyType === 'sandbox') return next();
      const tier = normalizeTier(req.apiKeyUser && req.apiKeyUser.subscription_tier);
      if ((API_TIER_ORDER[tier] ?? 0) < (API_TIER_ORDER[minTier] ?? 0)) {
        const label = minTier.charAt(0).toUpperCase() + minTier.slice(1);
        return res.status(403).json({
          error: `This dataset requires the ${label} plan or higher.`,
          code: 'PLAN_UPGRADE_REQUIRED',
          required_plan: minTier,
          current_tier: tier,
          upgrade_url: 'https://stocksintels.com/developers/pricing',
        });
      }
      next();
    });
  };
}

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, path.join(__dirname, 'uploads')),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, crypto.randomUUID() + ext);
  },
});
const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = /\.(png|jpg|jpeg|gif|webp|svg|pdf|doc|docx|xlsx|csv|txt|mp4|mov|avi)$/i;
    if (allowed.test(path.extname(file.originalname))) return cb(null, true);
    cb(new Error('File type not allowed'));
  },
});

const app = express();
app.set('trust proxy', true);
// Gzip/brotli-compress all responses (admin.html is a 420KB inline script and
// the admin APIs return large JSON; the origin was serving everything raw).
const compression = require('compression');
app.use(compression({ threshold: 1024 }));
const server = http.createServer(app);

// Support single origin or comma-separated list (e.g. "https://app.netlify.app,http://localhost:5173")
const rawCorsOrigin = process.env.CORS_ORIGIN || "http://localhost:5173";
const allowedOrigins = rawCorsOrigin.split(',').map(o => o.trim()).filter(Boolean);
const corsOrigin = allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins;

const io = new Server(server, {
  cors: { origin: corsOrigin, methods: ["GET", "POST", "PATCH"] }
});

// Socket authentication: verify the JWT presented at handshake and bind the
// socket to its real userId. identify_user can then only join the caller's own
// user:<id> room — closing the IDOR where any client could spoof another user's
// id and receive their real-time notifications.
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('NO_TOKEN'));
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (!decoded || decoded.userId == null) return next(new Error('INVALID_TOKEN'));
    socket.user = { id: decoded.userId };
    next();
  } catch {
    return next(new Error('INVALID_TOKEN'));
  }
});

// ── Liveness & Readiness Probes ──────────────────────────────────
// Used by Kubernetes, Docker health checks, and load balancers
app.get('/healthz', async (_req, res) => {
  try {
    const dbResult = await pool.query('SELECT NOW() AS t');
    res.status(200).json({ status: 'ok', db: 'connected', time: dbResult.rows[0].t });
  } catch (e) {
    res.status(200).json({ status: 'ok', db: 'disconnected', error: e.message, code: e.code, detail: `${e}` });
  }
});
app.get('/readyz', async (_req, res) => {
  const checks = {};
  try { await pool.query('SELECT 1'); checks.db = 'ok'; } catch { checks.db = 'fail'; }
  try {
    const modalBridge = require('./modalBridge');
    const st = await modalBridge.health();
    checks.ml = st && st.status === 'ok' ? 'ok' : 'degraded';
  } catch { checks.ml = 'unknown'; }
  const allOk = Object.values(checks).every(v => v === 'ok' || v === 'unknown');
  res.status(allOk ? 200 : 503).json({ status: allOk ? 'ok' : 'degraded', checks, uptime: process.uptime() });
});

// Security headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com", "https://cdnjs.cloudflare.com", "https://s3.tradingview.com", "https://*.tradingview.com", "https://challenges.cloudflare.com", "https://static.cloudflareinsights.com"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com", "https://s3.tradingview.com", "https://fonts.googleapis.com"],
      imgSrc: ["'self'", "data:", "https:", "https://*.tradingview.com"],
      connectSrc: ["'self'", "https:", "wss://*.tradingview.com", "https://*.tradingview.com", "https://challenges.cloudflare.com", "https://static.cloudflareinsights.com"],
      frameSrc: ["'self'", "https://*.tradingview.com", "https://challenges.cloudflare.com"],
      workerSrc: ["'self'", "https://*.tradingview.com", "blob:"],
      mediaSrc: ["'self'", "https://*.tradingview.com"],
      fontSrc: ["'self'", "https:", "data:"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

app.use((req, res, next) => {
  res.removeHeader('x-railway-edge');
  res.removeHeader('x-railway-request-id');
  res.removeHeader('x-hikari-trace');
  next();
});

app.use(cors({
  origin: corsOrigin,
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"]
}));
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(generalLimiter);
app.use('/api/auth', authLimiter);
app.use('/api/ai', aiLimiter);
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Prevent NoSQL-style operator injection in query parameters
// e.g. ?symbol[$ne]=null makes req.query.symbol an object
app.use((req, res, next) => {
  for (const [key, value] of Object.entries(req.query)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      return res.status(400).json({ error: 'Invalid query parameter format' });
    }
  }
  next();
});

// Structured request logging
const logger = require('./logger');
if (process.env.NODE_ENV !== 'production' || process.env.LOG_REQUESTS) {
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - start;
      logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`);
    });
    next();
  });
}

// DOMPurify setup for server-side sanitization
let sanitizeText;
try {
  const { window } = new JSDOM('');
  const DOMPurify = createDOMPurify(window);
  sanitizeText = (text) => {
    if (!text || typeof text !== 'string') return '';
    return DOMPurify.sanitize(text, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
  };
} catch (e) {
  logger.warn('JSDOM/DOMPurify init failed, using basic sanitizer:', e.message);
  sanitizeText = (text) => {
    if (!text || typeof text !== 'string') return '';
    return text.replace(/<[^>]*>/g, '');
  };
}

// ── Cloudflare Turnstile verification ──────────────────────────────
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET_KEY;
async function verifyTurnstile(req, res, next) {
  if (!TURNSTILE_SECRET) return next();
  // Turnstile is best-effort anti-bot friction, NOT the authentication itself.
  // The client may legitimately submit without a token when the widget cannot
  // load (Cloudflare unreachable from the user's network), and Railway egress
  // to Cloudflare's siteverify API is intermittently unavailable. So we never
  // hard-lock login on CAPTCHA availability: missing token and siteverify
  // outages fail OPEN (logged loudly); only a token that Cloudflare actively
  // rejects is blocked (invalid/expired/duplicate) when the service is up.
  const enforce = process.env.TURNSTILE_ENFORCE === '1';
  const token = req.body?.['cf-turnstile-response'];
  if (!token) {
    if (enforce) console.warn('[TURNSTILE] No challenge token (enforce=1) but failing OPEN to keep login available');
    else console.warn('[TURNSTILE] No challenge token in request; failing OPEN');
    return next();
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const params = new URLSearchParams();
      params.append('secret', TURNSTILE_SECRET);
      params.append('response', token);
      const remoteip = getClientIp(req);
      if (remoteip) params.append('remoteip', remoteip);
      const { data } = await axios.post('https://challenges.cloudflare.com/turnstile/v0/siteverify', params, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 15000,
      });
      if (data.success) return next();
      // Cloudflare reached and rejected the token (invalid/expired/duplicate).
      if (enforce) {
        console.error('[TURNSTILE] Verification failed:', JSON.stringify(data['error-codes'] || data));
        return res.status(403).json({ error: 'Turnstile verification failed' });
      }
      console.warn('[TURNSTILE] Verification failed, failing OPEN:', JSON.stringify(data['error-codes'] || data));
      return next();
    } catch (err) {
      if (err.response) {
        // Cloudflare responded with an HTTP error (4xx/5xx) — treat as rejected.
        if (enforce) {
          console.error('[TURNSTILE] Verification HTTP error:', err.response.status, JSON.stringify(err.response.data));
          return res.status(403).json({ error: 'Turnstile verification failed' });
        }
        console.warn('[TURNSTILE] Verification HTTP error, failing OPEN:', err.response.status);
        return next();
      }
      lastErr = err;
      if (attempt < 2) await new Promise(r => setTimeout(r, 250));
    }
  }
  // Network-level failure (DNS/TLS/timeout/egress) even after a retry: the
  // CAPTCHA service being unreachable must not lock every user out of login —
  // fail open and alert loudly (real token rejections above still block).
  console.error('[TURNSTILE] siteverify unreachable (retried), failing OPEN:', lastErr && lastErr.message);
  return next();
}

// ── Admin subdomain: serve admin.html BEFORE static/SPA fallback ──
const fs = require('fs');
// In-memory cache for the (heavy) dashboard aggregate endpoint. It is called
// on every page load by checkAuth + the dashboard tab + a 30s polling timer.
let dashboardCache = null;
let dashboardCacheAt = 0;
const DASHBOARD_CACHE_TTL = 15000;
app.use((req, res, next) => {
  const host = (req.headers.host || '').replace(/:\d+$/, '');
  const fwdHost = (req.headers['x-forwarded-host'] || '').replace(/:\d+$/, '');
  const isAdmin = host === 'admin.stocksintels.com' || fwdHost === 'admin.stocksintels.com';
  if (isAdmin && !req.path.startsWith('/api/') && !req.path.includes('.')) {
    // Allow browser caching + 304 revalidation (Last-Modified is set by
    // sendFile) so repeat loads don't re-download the 430KB panel every time.
    res.set('Cache-Control', 'no-cache, must-revalidate, private');
    return res.sendFile(path.join(__dirname, 'admin.html'));
  }
  next();
});

// ── API subdomains: never serve the client SPA; return API metadata ──
app.use((req, res, next) => {
  const host = (req.headers.host || '').replace(/:\d+$/, '');
  const fwdHost = (req.headers['x-forwarded-host'] || '').replace(/:\d+$/, '');
  const apiHost = (h) => h === 'api.stocksintels.com' || h === 'api-sandbox.stocksintels.com';
  const isApiHost = apiHost(host) || apiHost(fwdHost);
  if (!isApiHost) return next();
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  // Real API + infrastructure paths pass through to their handlers.
  if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/') || req.path.startsWith('/socket.io/') || req.path === '/healthz') return next();
  if (req.path === '/') {
    return res.json({
      status: 'ok',
      name: 'StocksIntels Public API',
      environment: (host === 'api-sandbox.stocksintels.com' || fwdHost === 'api-sandbox.stocksintels.com') ? 'sandbox' : 'production',
      docs: 'https://stocksintels.com/developers/docs',
      health: '/healthz',
      time: new Date().toISOString(),
    });
  }
  // Never serve the client SPA on the API domain.
  return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND', docs: 'https://stocksintels.com/developers/docs' });
});

// ── Frontend Static Serving ───────────────────────────────────────
const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
const serveFrontend = fs.existsSync(frontendDist);
if (serveFrontend) {
  const frontendIndexHtml = fs.readFileSync(path.join(frontendDist, 'index.html'), 'utf8');
  const publicPageSeo = {
    '/': {
      title: 'StocksIntels | Financial Market Intelligence for Africa & Global Markets',
      description: 'Discover StocksIntels, a Super Intelligence-powered financial research platform combining market analysis, company financials, investment insights and human analyst expertise across African and global equity markets.',
      keywords: 'financial market intelligence, African equity markets, global equity markets, company financials, investment research, Super Intelligence, StocksIntels',
    },
    '/about': {
      title: 'About StocksIntels | African & Global Market Intelligence',
      description: 'Learn how StocksIntels combines Super Intelligence, company financials, market analysis and human analyst expertise to deepen research across African and global equity markets.',
      keywords: 'StocksIntels, Super Intelligence, African market intelligence, global equity research, company financials',
    },
    '/developers/pricing': {
      title: 'StocksIntels API Pricing | Developer Plans',
      description: 'Simple, transparent pricing for the StocksIntels Financial Intelligence API. Start free, scale as you grow with Starter, Pro, and Enterprise tiers.',
      keywords: 'API pricing, financial intelligence API, developer plans, Starter Pro Enterprise',
    },
    '/subscribe': {
      title: 'Subscribe | StocksIntels',
      description: 'Choose your plan and subscribe to StocksIntels. Secure checkout with M-Pesa, cards, or crypto.',
      keywords: 'subscribe, payment, M-Pesa, Bachs, subscription',
    },
    '/subscribe/starter': {
      title: 'Subscribe to Starter | StocksIntels',
      description: 'Start building with live market data. 10,000 requests/day, real-time quotes, basic recommended positions.',
      keywords: 'starter plan, API subscription, market data, real-time quotes',
    },
    '/subscribe/pro': {
      title: 'Subscribe to Pro | StocksIntels',
      description: 'Scale your integration with real-time data, recommended positions, webhooks, and WebSocket streaming.',
      keywords: 'pro plan, API subscription, webhooks, WebSocket, real-time data',
    },
    '/subscribe/pro': {
      title: 'Subscribe to Pro | StocksIntels',
      description: 'Scale your integration with real-time data, recommended positions, webhooks, and WebSocket streaming.',
      keywords: 'pro plan, API subscription, webhooks, WebSocket, real-time data',
    },
    '/subscribe/premium': {
      title: 'Subscribe to Premium | StocksIntels',
      description: 'Operate like a serious investor with multi-market screening, cross-market intelligence, and human analyst insights.',
      keywords: 'premium plan, API subscription, multi-market, analyst insights',
    },
    '/subscribe/enterprise': {
      title: 'Subscribe to Enterprise | StocksIntels',
      description: 'Custom infrastructure, SLA, and tailored data access for enterprise teams.',
      keywords: 'enterprise plan, API subscription, dedicated infrastructure, SLA',
    },
    '/subscribe/free': {
      title: 'Free Developer Plan | StocksIntels',
      description: 'Start building with free sandbox access. 1,000 requests/day, end-of-day data, basic recommended positions.',
      keywords: 'free tier, API sandbox, developer plan, sandbox key',
    },
    '/blog': {
      title: 'StocksIntels Insights | African & Global Market Research',
      description: 'Read StocksIntels research and market insights covering company performance, financial markets and investment context across African and global equities.',
      keywords: 'African market research, global equity insights, company analysis, financial market intelligence',
    },
    '/careers': {
      title: 'Careers at StocksIntels | Build Financial Intelligence',
      description: 'Join StocksIntels and help build Super Intelligence-powered financial research, data and analytical infrastructure for African and global equity markets.',
      keywords: 'fintech careers, financial data jobs, market intelligence careers, StocksIntels hiring',
    },
    '/login': {
      title: 'StocksIntels Login | Access Your Research Workspace',
      description: 'Log in to StocksIntels to access financial market intelligence, company financials, investment insights, portfolio tools and research across African and global markets.',
      keywords: 'StocksIntels login, financial research platform, market intelligence workspace',
    },
    '/privacy': {
      title: 'Privacy Policy | StocksIntels',
      description: 'StocksIntels privacy policy. Learn how we collect, use and protect your personal and financial data.',
      keywords: 'StocksIntels privacy policy, data protection, privacy',
    },
    '/terms': {
      title: 'Terms of Service | StocksIntels',
      description: 'Review the conditions governing your use of the StocksIntels financial intelligence, research and analytics platform.',
      keywords: 'StocksIntels terms of service, user agreement, platform terms',
    },
    '/security': {
      title: 'Security | StocksIntels',
      description: 'Learn about StocksIntels security practices for protecting financial research accounts, personal information and platform data.',
      keywords: 'StocksIntels security, data protection, secure financial research platform',
    },
    '/disclaimer': {
      title: 'Financial Disclaimer | StocksIntels',
      description: 'Read important StocksIntels disclosures covering automated analysis, financial research, investment risk and market-data accuracy.',
      keywords: 'StocksIntels disclaimer, financial research disclaimer, investment risk',
    },
  };

  const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const renderPublicPage = (seo, routePath) => {
    const title = escapeHtml(seo.title);
    const description = escapeHtml(seo.description);
    const keywords = escapeHtml(seo.keywords);
    const canonical = escapeHtml(routePath === '/' ? 'https://stocksintels.com' : `https://stocksintels.com${routePath}`);
    return frontendIndexHtml
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`)
      .replace(/<meta name="description"[^>]*>/i, `<meta name="description" content="${description}" />`)
      .replace(/<meta name="keywords"[^>]*>/i, `<meta name="keywords" content="${keywords}" />`)
      .replace(/<link rel="canonical"[^>]*>/i, `<link rel="canonical" href="${canonical}" />`)
      .replace(/<meta property="og:url"[^>]*>/i, `<meta property="og:url" content="${canonical}" />`)
      .replace(/<meta property="og:title"[^>]*>/i, `<meta property="og:title" content="${title}" />`)
      .replace(/<meta property="og:description"[^>]*>/i, `<meta property="og:description" content="${description}" />`)
      .replace(/<meta property="og:image:alt"[^>]*>/i, `<meta property="og:image:alt" content="${title}" />`)
      .replace(/<meta name="twitter:title"[^>]*>/i, `<meta name="twitter:title" content="${title}" />`)
      .replace(/<meta name="twitter:description"[^>]*>/i, `<meta name="twitter:description" content="${description}" />`);
  };

  // Give crawlers route-specific metadata before the client-side app hydrates.
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const routePath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : '/';
    // Skip SEO rendering for /subscribe/* routes - let SPA handle them
    if (routePath.startsWith('/subscribe/')) return next();
    const seo = publicPageSeo[routePath];
    if (!seo) return next();
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    return res.type('html').send(renderPublicPage(seo, routePath));
  });

  // Cache rules for the SPA: index.html must never be cached for long (or the
  // browser/CDN keeps an old copy that references purged hashed chunks -> 404).
  // The hashed /assets/* bundles are immutable, so they can be cached forever.
  app.use(express.static(frontendDist, {
    setHeaders(res, filePath) {
      if (filePath.endsWith(path.sep + 'index.html')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      } else if (filePath.includes(path.sep + 'assets' + path.sep)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));
}

// Serve backend/public assets (logo, etc.) for admin panel
app.use(express.static(path.join(__dirname, 'public')));

// ── Admin API Routes ─────────────────────────────────────────────
// ── DEBUG: Test email endpoint (remove after debugging) ───────────
app.get('/api/_test-email/:to', async (req, res) => {
  try {
    const { sendViaTransport } = require('./mailer');
    const to = req.params.to;
    const result = await sendViaTransport({
      to,
      subject: 'StocksIntels Test Email',
      html: '<div style="font-family:sans-serif;padding:20px"><h2 style="color:#0D7490">Test Email</h2><p>If you received this, email delivery is working from Railway.</p><p style="color:#999;font-size:12px">Sent at: ' + new Date().toISOString() + '</p></div>',
      label: 'Debug test',
    });
    res.json({ success: true, result });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// Extra security headers for admin endpoints
app.use('/api/admin', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  next();
});
// Contact form endpoint (no auth required)
app.post('/api/contact', async (req, res) => {
  try {
    const { name, email, subject, message } = req.body;
    if (!name || !email || !subject || !message) {
      return res.status(400).json({ error: 'All fields are required' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Valid email required' });
    }
    if (message.length < 10) {
      return res.status(400).json({ error: 'Message must be at least 10 characters' });
    }
    const saved = await pool.query(
      `INSERT INTO contact_messages (name, email, subject, message) VALUES ($1, $2, $3, $4) RETURNING id`,
      [name.trim(), email.trim().toLowerCase(), subject.trim(), message.trim()]
    );
    try {
      await sendContactNotification({ name, email, subject, message });
    } catch (e) {
      console.error('Contact notification email failed:', e.message);
    }
    try {
      const { sendContactAcknowledgmentEmail } = require('./mailer');
      await sendContactAcknowledgmentEmail(email, { name, subject });
    } catch (e) {
      console.error('Contact acknowledgment email failed:', e.message);
    }
    res.json({ success: true, message: 'Message sent successfully', id: saved.rows[0].id });
  } catch (err) {
    console.error('Contact form error:', err.message);
    res.status(500).json({ error: 'Failed to send message. Please try again later.' });
  }
});

// ── Azure AI Foundry — position intelligence endpoints ─────────────────
// Mounted under /api/ai which already has aiLimiter applied (index.js:182).
// AI interprets existing quantitative signals; never modifies them.

// Health check — lightweight connectivity check without invoking GPT-5-mini.
// Verifies configuration is present and the Azure OpenAI client can initialize.
app.get('/api/ai/health', async (_req, res) => {
  try {
    const configured = !!process.env.AZURE_AI_ENDPOINT && !!process.env.AZURE_AI_API_KEY;
    if (!configured) {
      return res.status(503).json({
        ok: false,
        service: 'azure-ai-foundry',
        error: 'Azure AI not configured',
      });
    }
    // Initialize the client (no API call made) to verify config is valid
    azureAIClient.init();
    return res.json({
      ok: azureAIClient.isEnabled(),
      model: process.env.AZURE_AI_MODEL || 'gpt-5-mini',
      service: 'azure-ai-foundry',
    });
  } catch (err) {
    logger.error('[AzureAI] health check error', { message: err.message });
    return res.status(503).json({
      ok: false,
      service: 'azure-ai-foundry',
      error: 'Azure AI service unavailable',
    });
  }
});

// ── AI position intelligence: payload-parity helpers ─────────────────
const AI_INFLIGHT = new Map();
let _aiSnapshotColsReady = false;
async function ensureAiSnapshotColumns() {
  if (_aiSnapshotColsReady) return;
  try {
    await pool.query(`ALTER TABLE ai_position_intelligence ADD COLUMN IF NOT EXISTS snapshot_hash VARCHAR(64)`);
    await pool.query(`ALTER TABLE ai_position_intelligence ADD COLUMN IF NOT EXISTS snapshot_payload JSONB`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_pos_snapshot ON ai_position_intelligence (ticker, prompt_schema_version, snapshot_hash)`);
    _aiSnapshotColsReady = true;
  } catch (e) {
    logger.warn('[AzureAI] ensure snapshot columns failed', { message: e.message });
  }
}
function canonicalStringify(value) {
  const seen = new WeakSet();
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (seen.has(v)) return 'null';
    seen.add(v);
    if (Array.isArray(v)) return '[' + v.map(walk).join(',') + ']';
    const keys = Object.keys(v).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + walk(v[k])).join(',') + '}';
  };
  return walk(value);
}
function hashSnapshot(snapshot) {
  return crypto.createHash('sha256').update(canonicalStringify(snapshot)).digest('hex');
}
function normalizeTicker(t) {
  return String(t || '').toUpperCase().replace(/^(NSE|NGX|JSE|US|GLOBAL):/, '').trim();
}
// Build a signal_snapshots-shaped row from a submitted signal object so the
// existing buildAuthoritativeContext() consumes it unchanged.
function rowFromSignalSnapshot(sig) {
  return {
    ticker: sig.ticker,
    name: sig.name,
    signal: sig.signal,
    confidence: sig.confidence,
    price: sig.price,
    entry: sig.entry,
    stop_loss: sig.stopLoss,
    target1: sig.target1,
    target2: sig.target2,
    target3: sig.target3,
    risk_reward: sig.riskReward,
    position_size: sig.positionSize,
    timeframe: sig.timeframe,
    sector: sig.sector,
    news_summary: sig.newsSummary,
    catalyst: sig.catalyst,
    analyzed_at: sig.generatedAt || new Date().toISOString(),
    payload: sig,
  };
}

// Request AI analysis for an existing position.
// If the client submits the displayed recommendation snapshot it is interpreted
// verbatim (payload parity); invalid submissions are rejected, never replaced
// with an older DB snapshot.
app.post('/api/ai/positions/:ticker/analyze', authenticateToken, async (req, res) => {
  try {
    if (!azureAIClient.isEnabled()) {
      return res.status(503).json({
        error: 'Azure AI integration is not enabled.',
        code: 'AZURE_AI_DISABLED',
      });
    }

    const routeTicker = normalizeTicker(req.params.ticker);
    if (!routeTicker) {
      return res.status(400).json({ error: 'Ticker is required.', code: 'INVALID_TICKER' });
    }

    // Identity comes only from the authenticated JWT — never from the client.
    const userId = req.user?.id;
    if (userId == null) {
      return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
    }

    const submitted = req.body ? req.body.signal : undefined;
    let positionData;
    let snapshotForHash;

    if (submitted !== undefined) {
      if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) {
        return res.status(400).json({ error: 'signal payload must be an object.', code: 'INVALID_PAYLOAD' });
      }
      if (!submitted.analysis || typeof submitted.analysis !== 'object') {
        return res.status(400).json({ error: 'signal.analysis is required.', code: 'INVALID_PAYLOAD' });
      }
      const payloadTicker = normalizeTicker(submitted.ticker);
      if (!payloadTicker) {
        return res.status(400).json({ error: 'signal.ticker is required.', code: 'INVALID_PAYLOAD' });
      }
      if (payloadTicker !== routeTicker) {
        return res.status(400).json({ error: 'Ticker does not match payload.', code: 'TICKER_MISMATCH' });
      }
      positionData = rowFromSignalSnapshot(submitted);
      snapshotForHash = submitted;
    } else {
      const snapResult = await pool.query(
        `SELECT * FROM signal_snapshots WHERE ticker = $1 ORDER BY analyzed_at DESC LIMIT 1`,
        [routeTicker]
      );
      if (snapResult.rows.length > 0) {
        positionData = snapResult.rows[0];
      } else {
        const histResult = await pool.query(
          `SELECT * FROM signal_history WHERE ticker = $1 ORDER BY generated_at DESC LIMIT 1`,
          [routeTicker]
        );
        if (histResult.rows.length === 0) {
          return res.status(404).json({ error: 'No signal data found for this ticker.', code: 'NO_SIGNAL_DATA' });
        }
        positionData = histResult.rows[0];
      }
      snapshotForHash = positionData.payload || positionData.analysis_data || {
        ticker: positionData.ticker,
        signal: positionData.signal,
        confidence: positionData.confidence,
        entry: positionData.entry,
        stop_loss: positionData.stop_loss,
        target1: positionData.target1,
        target2: positionData.target2,
        target3: positionData.target3,
      };
    }

    const snapshotHash = hashSnapshot(snapshotForHash);
    await ensureAiSnapshotColumns();

    // Cache: must match ticker + prompt schema + exact snapshot hash.
    const cacheResult = await pool.query(
      `SELECT * FROM ai_position_intelligence
       WHERE ticker = $1 AND status = 'completed'
         AND prompt_schema_version = $2 AND snapshot_hash = $3
         AND created_at > NOW() - interval '30 minutes'
       ORDER BY created_at DESC LIMIT 1`,
      [routeTicker, positionIntelligenceService.PROMPT_SCHEMA_VERSION, snapshotHash]
    );
    if (cacheResult.rows.length > 0) {
      const row = cacheResult.rows[0];
      return res.json({
        ok: true,
        ticker: row.ticker,
        model: row.model,
        promptSchemaVersion: row.prompt_schema_version,
        snapshotHash: row.snapshot_hash,
        analysis: typeof row.output_payload === 'string' ? JSON.parse(row.output_payload) : row.output_payload,
        generatedAt: row.completed_at,
        cached: true,
      });
    }

    // Duplicate-request protection: coalesce concurrent identical requests.
    const flightKey = `${routeTicker}:${positionIntelligenceService.PROMPT_SCHEMA_VERSION}:${snapshotHash}`;
    let aiResult;
    if (AI_INFLIGHT.has(flightKey)) {
      aiResult = await AI_INFLIGHT.get(flightKey);
    } else {
      const p = positionIntelligenceService.analyzePosition(positionData)
        .finally(() => { AI_INFLIGHT.delete(flightKey); });
      AI_INFLIGHT.set(flightKey, p);
      aiResult = await p;
    }

    if (!aiResult.ok) {
      const statusCode = aiResult.code === 'AZURE_AI_DISABLED' ? 503
        : aiResult.code === 'NO_SIGNAL_DATA' ? 404
        : aiResult.code === 'INVALID_MODEL_OUTPUT' || aiResult.code === 'VALIDATION_FAILED' ? 422
        : 502;
      return res.status(statusCode).json({
        error: aiResult.error,
        code: aiResult.code,
        model: aiResult.model,
      });
    }

    // Quantitative integrity safeguard: AI must never override the engine.
    const engineRecommendation = positionData.signal || null;
    const aiReportedRecommendation = aiResult.data?.recommendation_context?.existing_recommendation || null;
    const recommendationMismatch = engineRecommendation && aiReportedRecommendation
      && String(engineRecommendation).toUpperCase() !== String(aiReportedRecommendation).toUpperCase();

    if (recommendationMismatch) {
      logger.warn('[AzureAI] Recommendation mismatch detected', {
        ticker: routeTicker,
        engine: engineRecommendation,
        ai: aiReportedRecommendation,
      });
      if (aiResult.data.recommendation_context) {
        aiResult.data.recommendation_context.existing_recommendation = engineRecommendation;
      }
    }

    // Persist: exact submitted snapshot + hash for provenance.
    await pool.query(
      `INSERT INTO ai_position_intelligence
        (position_id, ticker, user_id, model, prompt_schema_version, status, input_snapshot, snapshot_hash, snapshot_payload, output_payload, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())`,
      [
        `sig-${routeTicker}-${snapshotHash.slice(0, 12)}`,
        routeTicker,
        userId,
        aiResult.model,
        aiResult.promptSchemaVersion,
        'completed',
        JSON.stringify(aiResult.inputContext || {}),
        snapshotHash,
        JSON.stringify(snapshotForHash),
        JSON.stringify(aiResult.data),
      ]
    );

    return res.json({
      ok: true,
      ticker: routeTicker,
      model: aiResult.model,
      promptSchemaVersion: aiResult.promptSchemaVersion,
      snapshotHash,
      analysis: aiResult.data,
      generatedAt: aiResult.data.generated_at,
      recommendationMismatch,
    });
  } catch (err) {
    logger.error('[AzureAI] analyze error', { ticker: req.params.ticker, message: err.message });
    return res.status(502).json({
      error: 'AI analysis failed.',
      code: 'AI_ANALYSIS_FAILED',
    });
  }
});

// Retrieve the latest AI analysis for a position.
app.get('/api/ai/positions/:ticker', authenticateToken, async (req, res) => {
  try {
    const { ticker } = req.params;
    const userId = req.user?.id;
    const userRole = req.user?.role;

    let query = `SELECT * FROM ai_position_intelligence WHERE ticker = $1`;
    const params = [ticker.toUpperCase()];

    // Non-admin users can only see their own analyses (or public ones if user_id is null).
    if (userRole !== 'admin' && userRole !== 'super_admin') {
      query += ` AND (user_id = $2 OR user_id IS NULL)`;
      params.push(userId);
    }

    query += ` ORDER BY created_at DESC LIMIT 1`;

    const result = await pool.query(query, params);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No AI analysis found for this ticker.', code: 'NO_AI_ANALYSIS' });
    }

    const row = result.rows[0];
    return res.json({
      id: row.id,
      ticker: row.ticker,
      model: row.model,
      promptSchemaVersion: row.prompt_schema_version,
      status: row.status,
      snapshotHash: row.snapshot_hash || null,
      snapshotPayload: row.snapshot_payload || null,
      outputPayload: row.output_payload ? (typeof row.output_payload === 'string' ? JSON.parse(row.output_payload) : row.output_payload) : null,
      errorMessage: row.error_message,
      createdAt: row.created_at,
      completedAt: row.completed_at,
    });
  } catch (err) {
    logger.error('[AzureAI] get latest error', { ticker: req.params.ticker, message: err.message });
    return res.status(500).json({ error: 'Failed to retrieve AI analysis.', code: 'AI_RETRIEVE_FAILED' });
  }
});

// Retrieve historical AI analyses for a position.
app.get('/api/ai/positions/:ticker/history', authenticateToken, async (req, res) => {
  try {
    const { ticker } = req.params;
    const userId = req.user?.id;
    const userRole = req.user?.role;
    const limit = Math.min(parseInt(req.query.limit) || 10, 50);

    let query = `SELECT * FROM ai_position_intelligence WHERE ticker = $1`;
    const params = [ticker.toUpperCase()];

    if (userRole !== 'admin' && userRole !== 'super_admin') {
      query += ` AND (user_id = $2 OR user_id IS NULL)`;
      params.push(userId);
    }

    query += ` ORDER BY created_at DESC LIMIT $${params.length + 1}`;
    params.push(limit);

    const result = await pool.query(query, params);
    return res.json({
      ticker: ticker.toUpperCase(),
      analyses: result.rows.map(row => ({
        id: row.id,
        model: row.model,
        promptSchemaVersion: row.prompt_schema_version,
        status: row.status,
        snapshotHash: row.snapshot_hash || null,
        snapshotPayload: row.snapshot_payload || null,
        outputPayload: row.output_payload ? (typeof row.output_payload === 'string' ? JSON.parse(row.output_payload) : row.output_payload) : null,
        errorMessage: row.error_message,
        createdAt: row.created_at,
        completedAt: row.completed_at,
      })),
    });
  } catch (err) {
    logger.error('[AzureAI] get history error', { ticker: req.params.ticker, message: err.message });
    return res.status(500).json({ error: 'Failed to retrieve AI analysis history.', code: 'AI_HISTORY_FAILED' });
  }
});

// Testimonials — public GET approved, POST submit
app.get('/api/testimonials', async (_req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, role, content, rating, initials, created_at FROM testimonials WHERE approved = true ORDER BY created_at DESC LIMIT 50'
    );
    res.json({ testimonials: result.rows });
  } catch (err) {
    console.error('GET testimonials error:', err.message);
    res.status(500).json({ error: 'Failed to fetch testimonials' });
  }
});

app.post('/api/testimonials', async (req, res) => {
  try {
    const { name, role, content, rating, email } = req.body;
    if (!name || !role || !content) return res.status(400).json({ error: 'Name, role, and content are required' });
    const safeName = String(name).trim().slice(0, 255);
    const safeRole = String(role).trim().slice(0, 255);
    const safeContent = String(content).trim().slice(0, 2000);
    const safeRating = Math.min(5, Math.max(1, parseInt(String(rating || 5)) || 5));
    const safeEmail = email ? String(email).trim().slice(0, 255) : null;
    if (safeEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeEmail)) {
      return res.status(400).json({ error: 'A valid email address is required' });
    }
    const initials = safeName.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
    const result = await pool.query(
      'INSERT INTO testimonials (name, role, content, rating, initials, email, approved) VALUES ($1,$2,$3,$4,$5,$6,false) RETURNING id',
      [safeName, safeRole, safeContent, safeRating, initials, safeEmail]
    );
    res.json({ success: true, id: result.rows[0].id, message: 'Testimonial submitted for review' });
  } catch (err) {
    console.error('POST testimonials error:', err.message);
    res.status(500).json({ error: 'Failed to submit testimonial' });
  }
});

async function storeAndSendOtp(email, code, type, expiresAt, sender) {
  await pool.query('DELETE FROM otp_codes WHERE email = $1 AND type = $2', [email, type]);
  await pool.query(
    'INSERT INTO otp_codes (email, code, type, expires_at) VALUES ($1, $2, $3, $4)',
    [email, code, type, expiresAt]
  );
  try {
    await sender(email, code);
  } catch (error) {
    // Never leave an unsent code behind: cooldown checks must not tell the user
    // to check their inbox for a message the provider rejected.
    await pool.query(
      'DELETE FROM otp_codes WHERE email = $1 AND code = $2 AND type = $3',
      [email, code, type]
    ).catch(() => {});
    throw error;
  }
}

// Admin OTP login routes (no auth required)
app.post('/api/admin/send-otp', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Valid email required' });
    const ip = getClientIp(req);
    const ua = req.headers['user-agent'] || '';
    const limit = checkLoginRateLimit(email, ip);
    if (limit.blocked) {
      const banSecs = Math.ceil((limit.banExpires - Date.now()) / 1000);
      await logAdminAction(null, email, 'otp_blocked', ip, ua, { reason: 'rate_limit' }, false);
      return res.status(429).json({ error: `Too many attempts. Try again in ${banSecs}s.`, code: 'RATE_LIMITED', banExpires: limit.banExpires });
    }
    const user = await pool.query('SELECT id, role FROM users WHERE email = $1', [email]);
    if (user.rows.length === 0) {
      await logAdminAction(null, email, 'otp_failed', ip, ua, { reason: 'user_not_found' }, false);
      return res.status(401).json({ error: 'No account found with this email' });
    }
    if (user.rows[0].role !== 'admin' && user.rows[0].role !== 'super_admin') {
      await logAdminAction(user.rows[0].id, email, 'otp_denied', ip, ua, { reason: 'not_admin' }, false);
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await storeAndSendOtp(email, code, 'admin_login', expiresAt, sendOtpEmail);
    await logAdminAction(user.rows[0].id, email, 'otp_sent', ip, ua, null, true);
    res.json({ message: 'OTP sent to email', expiresIn: 600 });
  } catch (error) {
    console.error('admin send-otp error:', error.message);
    res.status(500).json({ error: 'Failed to send OTP' });
  }
});

app.post('/api/admin/verify-otp', async (req, res) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) return res.status(400).json({ error: 'Email and code required' });
    const ip = getClientIp(req);
    const ua = req.headers['user-agent'] || '';
    const result = await pool.query(
      'SELECT * FROM otp_codes WHERE email = $1 AND code = $2 AND type = $3 AND used = FALSE AND expires_at > NOW()',
      [email, code, 'admin_login']
    );
    if (result.rows.length === 0) {
      await logAdminAction(null, email, 'otp_verify_failed', ip, ua, { reason: 'invalid_or_expired' }, false);
      return res.status(401).json({ error: 'Invalid or expired OTP' });
    }
    await pool.query('UPDATE otp_codes SET used = TRUE WHERE id = $1', [result.rows[0].id]);
    const userResult = await pool.query(
      'SELECT id, full_name, email, role, is_verified, created_at, subscription_tier, subscription_status, trial_start_date, subscription_end_date FROM users WHERE email = $1',
      [email]
    );
    if (userResult.rows.length === 0 || (userResult.rows[0].role !== 'admin' && userResult.rows[0].role !== 'super_admin')) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const user = userResult.rows[0];
    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '24h', algorithm: 'HS256' });
    await logAdminAction(user.id, email, 'login_success', ip, ua, null, true);
    loginAttempts.delete(email.toLowerCase());
    res.json({ user, token });
  } catch (error) {
    console.error('admin verify-otp error:', error.message);
    res.status(500).json({ error: 'OTP verification failed' });
  }
});

// All admin routes require authentication + admin role
app.use('/api/admin', authenticateToken, requireAdmin);

app.get('/api/admin/dashboard', async (req, res) => {
  if (dashboardCache && Date.now() - dashboardCacheAt < DASHBOARD_CACHE_TTL) {
    return res.json(dashboardCache);
  }
  try {
    const [totalUsers, newToday, totalTrades, activeSubs, chatCount, recentReg, totalSubs, totalTickets, totalGroups, totalMessages, totalBrokerConns, totalPortSnaps, signalPredictions, signalHistory, signalTotal] = await Promise.all([
      pool.query('SELECT COUNT(*)::int as cnt FROM users'),
      pool.query("SELECT COUNT(*)::int as cnt FROM users WHERE created_at >= CURRENT_DATE"),
      pool.query('SELECT COUNT(*)::int as cnt FROM paper_trades'),
      pool.query("SELECT COUNT(*)::int as cnt FROM users WHERE subscription_status = 'active'"),
      pool.query('SELECT COUNT(*)::int as cnt FROM support_chat_messages'),
      pool.query('SELECT id, full_name, email, is_verified, created_at FROM users ORDER BY created_at DESC LIMIT 10'),
      pool.query(`SELECT COUNT(*)::int as cnt FROM (
        SELECT id FROM subscriptions
        UNION ALL
        SELECT u.id FROM users u
        WHERE u.subscription_status = 'active' AND u.subscription_tier != 'free'
          AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id)
      ) combined`),
      pool.query('SELECT COUNT(*)::int as cnt FROM support_tickets'),
      pool.query('SELECT COUNT(*)::int as cnt FROM trading_groups'),
      pool.query('SELECT COUNT(*)::int as cnt FROM messages'),
      pool.query('SELECT COUNT(*)::int as cnt FROM broker_connections'),
      pool.query('SELECT COUNT(*)::int as cnt FROM portfolio_value_history'),
      pool.query(`SELECT COUNT(*)::int as total,
        COALESCE(SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END), 0)::int as wins,
        COALESCE(SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END), 0)::int as losses
        FROM signal_outcomes
        WHERE source = 'live' AND result IS NOT NULL
          AND COALESCE(signal_generated_at, recorded_at) > NOW() - INTERVAL '30 days'`),
      pool.query('SELECT COUNT(*)::int as cnt FROM signal_history'),
      pool.query('SELECT COUNT(*)::int as cnt FROM signal_outcomes'),
    ]);
    const paperAccts = await pool.query('SELECT COALESCE(SUM(cash_balance),0) as kes, COALESCE(SUM(cash_balance_usd),0) as usd FROM paper_accounts');
    const fx = await getFxRate();
    const totalPortfolioValue = parseFloat(paperAccts.rows[0].kes) + parseFloat(paperAccts.rows[0].usd) * fx;
    const payload = {
      totalUsers: totalUsers.rows[0].cnt,
      newToday: newToday.rows[0].cnt,
      totalTrades: totalTrades.rows[0].cnt,
      activeSubscriptions: activeSubs.rows[0].cnt,
      totalPortfolioValue: Math.round(totalPortfolioValue * 100) / 100,
      totalChatMessages: chatCount.rows[0].cnt,
      recentRegistrations: recentReg.rows,
      totalSubscriptions: totalSubs.rows[0].cnt,
      totalTickets: totalTickets.rows[0].cnt,
      totalGroups: totalGroups.rows[0].cnt,
      totalMessages: totalMessages.rows[0].cnt,
      totalBrokerConnections: totalBrokerConns.rows[0].cnt,
      totalPortfolioSnapshots: totalPortSnaps.rows[0].cnt,
      totalPredictions: signalPredictions.rows[0].total,
      wins: signalPredictions.rows[0].wins,
      losses: signalPredictions.rows[0].losses,
      totalSignals: signalHistory.rows[0].cnt,
    };
    dashboardCache = payload;
    dashboardCacheAt = Date.now();
    res.json(payload);
  } catch (err) { console.error('Admin dashboard error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/users', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const search = (req.query.search || '').trim();
    const offset = (page - 1) * limit;
    let whereClause = '';
    const params = [];
    if (search) {
      whereClause = 'WHERE (u.full_name ILIKE $1 OR u.email ILIKE $1)';
      params.push(`%${search}%`);
    }
    const countResult = await pool.query(`SELECT COUNT(*)::int as cnt FROM users u ${whereClause}`, params);
    const total = countResult.rows[0].cnt;
    const userParams = [...params, limit, offset];
    const userResult = await pool.query(`
      SELECT u.id, u.full_name, u.email, u.role, u.trader_type, u.is_verified, u.created_at,
             u.subscription_tier, u.subscription_status,
             COALESCE(pa.cash_balance,0) as cash_balance,
             COALESCE(pt.trades_count,0) as trades_count,
             COALESCE(ph.holdings_count,0) as holdings_count,
             COALESCE(wl.watchlist_count,0) as watchlist_count
      FROM users u
      LEFT JOIN paper_accounts pa ON pa.user_id = u.id
      LEFT JOIN (SELECT user_id, COUNT(*)::int as trades_count FROM paper_trades GROUP BY user_id) pt ON pt.user_id = u.id
      LEFT JOIN (SELECT user_id, COUNT(*)::int as holdings_count FROM portfolio_holdings GROUP BY user_id) ph ON ph.user_id = u.id
      LEFT JOIN (SELECT user_id, COUNT(*)::int as watchlist_count FROM watchlist_items GROUP BY user_id) wl ON wl.user_id = u.id
      ${whereClause}
      ORDER BY u.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, userParams);
    res.json({ users: userResult.rows, total, page, limit });
  } catch (err) { console.error('Admin users error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [userRes, accountRes, tradesRes, holdingsRes, chatRes, notifRes, subRes] = await Promise.all([
      pool.query('SELECT * FROM users WHERE id = $1', [id]),
      pool.query('SELECT * FROM paper_accounts WHERE user_id = $1', [id]),
      pool.query('SELECT * FROM paper_trades WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20', [id]),
      pool.query('SELECT * FROM portfolio_holdings WHERE user_id = $1 ORDER BY ticker', [id]),
      pool.query("SELECT * FROM support_chat_messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20", [id]),
      pool.query('SELECT COUNT(*)::int as cnt FROM notifications WHERE user_id = $1', [id]),
      pool.query('SELECT * FROM subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [id]),
    ]);
    if (userRes.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({
      user: userRes.rows[0],
      paperAccount: accountRes.rows[0] || null,
      recentTrades: tradesRes.rows,
      portfolioHoldings: holdingsRes.rows,
      supportMessages: chatRes.rows,
      notificationsCount: notifRes.rows[0].cnt,
      subscription: subRes.rows[0] || null,
    });
  } catch (err) { console.error('Admin user detail error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.post('/api/admin/users/:id/role', async (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;
    if (!role || !['admin', 'trader', 'super_admin'].includes(role)) return res.status(400).json({ error: 'Role must be "admin", "trader", or "super_admin"' });
    if (role === 'super_admin' && req.user.role !== 'super_admin') return res.status(403).json({ error: 'Only super admins can assign super_admin role' });
    const result = await pool.query('UPDATE users SET role = $1 WHERE id = $2 RETURNING id, full_name, email, role, trader_type, is_verified', [role, id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin set role error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin: List admin users (super_admin only) ──
app.get('/api/admin/admins', requireSuperAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, full_name, email, role, created_at FROM users WHERE role IN ('admin', 'super_admin') ORDER BY created_at ASC"
    );
    res.json({ admins: result.rows });
  } catch (err) { console.error('Admin list error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Platform Settings API ──
app.get('/api/admin/settings', async (req, res) => {
  try {
    const result = await pool.query('SELECT key, value, updated_at FROM platform_settings ORDER BY key');
    res.json({ settings: result.rows });
  } catch (err) { console.error('Admin get settings error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.put('/api/admin/settings', requireSuperAdmin, async (req, res) => {
  try {
    const { settings } = req.body;
    if (!settings || !Array.isArray(settings)) return res.status(400).json({ error: 'settings must be an array of {key, value} objects' });
    for (const s of settings) {
      if (!s.key) continue;
      await pool.query(
        'INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP',
        [s.key, String(s.value)]
      );
    }
    const result = await pool.query('SELECT key, value, updated_at FROM platform_settings ORDER BY key');
    res.json({ settings: result.rows });
  } catch (err) { console.error('Admin save settings error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.put('/api/admin/users/:id/toggle-verify', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('UPDATE users SET is_verified = NOT is_verified WHERE id = $1 RETURNING id, full_name, email, role, is_verified', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin toggle verify error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Send Announcement Email ──
app.post('/api/admin/send-announcement', requireSuperAdmin, async (req, res) => {
  try {
    const { announcement, recipientIds } = req.body;
    if (!announcement || !announcement.trim()) return res.status(400).json({ error: 'Announcement text is required' });
    let users = [];
    if (recipientIds && Array.isArray(recipientIds) && recipientIds.length > 0) {
      const result = await pool.query('SELECT id, email, full_name FROM users WHERE id = ANY($1) AND email IS NOT NULL', [recipientIds]);
      users = result.rows;
    } else {
      const result = await pool.query('SELECT id, email, full_name FROM users WHERE email IS NOT NULL');
      users = result.rows;
    }
    let sent = 0, failed = 0;
    for (const u of users) {
      try {
        await sendAnnouncementEmail(u.email, announcement.trim(), u.full_name);
        sent++;
      } catch (e) {
        console.error(`[Announcement] Failed to send to ${u.email}: ${e.message}`);
        failed++;
      }
    }
    res.json({ sent, failed, total: users.length });
  } catch (err) { console.error('Admin send announcement error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Signals API ──
app.get('/api/admin/signals/stats', async (req, res) => {
  try {
    const latest = req.query.latest !== '0';
    // Latest mode: one row per ticker (most recent signal), so the cards reflect
    // the current live set instead of every historical regeneration cycle.
    const [total, bySignal, bySector, latestGen, tickerCount] = await Promise.all([
      latest
        ? pool.query(`SELECT COUNT(*)::int as cnt FROM (SELECT DISTINCT ON (ticker) ticker FROM signal_history ORDER BY ticker, generated_at DESC) t`)
        : pool.query('SELECT COUNT(*)::int as cnt FROM signal_history'),
      latest
        ? pool.query(`SELECT signal, COUNT(*)::int as cnt FROM (SELECT DISTINCT ON (ticker) ticker, signal FROM signal_history ORDER BY ticker, generated_at DESC) t GROUP BY signal ORDER BY cnt DESC`)
        : pool.query('SELECT signal, COUNT(*)::int as cnt FROM signal_history GROUP BY signal ORDER BY cnt DESC'),
      latest
        ? pool.query(`SELECT sector, COUNT(*)::int as cnt FROM (SELECT DISTINCT ON (ticker) ticker, sector FROM signal_history WHERE sector IS NOT NULL ORDER BY ticker, generated_at DESC) t GROUP BY sector ORDER BY cnt DESC LIMIT 20`)
        : pool.query('SELECT sector, COUNT(*)::int as cnt FROM signal_history WHERE sector IS NOT NULL GROUP BY sector ORDER BY cnt DESC LIMIT 20'),
      pool.query('SELECT MAX(generated_at) as last_generated FROM signal_history'),
      pool.query('SELECT COUNT(DISTINCT ticker)::int as cnt FROM signal_history'),
    ]);
    res.json({
      totalSignals: total.rows[0].cnt,
      distinctTickers: tickerCount.rows[0].cnt,
      bySignal: bySignal.rows,
      bySector: bySector.rows,
      lastGenerated: latestGen.rows[0].last_generated,
      latest,
    });
  } catch (err) { console.error('Admin signals stats error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/signals', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const latest = req.query.latest !== '0';
    const ticker = (req.query.ticker || '').trim().toUpperCase();
    const signal = (req.query.signal || '').trim();
    const sector = (req.query.sector || '').trim();
    const market = (req.query.market || '').trim().toUpperCase();
    const dateFrom = req.query.dateFrom || '';
    const dateTo = req.query.dateTo || '';
    const offset = (page - 1) * limit;
    const conditions = [];
    const params = [];
    let idx = 1;
    if (ticker) { conditions.push(`ticker = $${idx++}`); params.push(ticker); }
    if (signal) { conditions.push(`signal = $${idx++}`); params.push(signal); }
    if (sector) { conditions.push(`sector ILIKE $${idx++}`); params.push(`%${sector}%`); }
    if (market) { conditions.push(`market = $${idx++}`); params.push(market); }
    if (dateFrom) { conditions.push(`generated_at >= $${idx++}::date`); params.push(dateFrom); }
    if (dateTo) { conditions.push(`generated_at <= $${idx++}::date + interval '1 day'`); params.push(dateTo); }
    const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';
    const dataParams = [...params, limit, offset];
    const columns = `id, ticker, signal, confidence, price, change_pct, entry_price, stop_loss,
           target1, target2, target3, risk_reward, sector, market, currency, trade_type, timeframe, reason, generated_at`;
    if (latest) {
      const countResult = await pool.query(`SELECT COUNT(*)::int as cnt FROM (SELECT DISTINCT ON (ticker) ticker FROM signal_history ${whereClause} ORDER BY ticker, generated_at DESC) t`, params);
      const dataResult = await pool.query(`
        SELECT * FROM (
          SELECT DISTINCT ON (ticker) ${columns}
          FROM signal_history ${whereClause}
          ORDER BY ticker, generated_at DESC
        ) sub ORDER BY generated_at DESC
        LIMIT $${idx++} OFFSET $${idx}
      `, dataParams);
      res.json({ signals: dataResult.rows, total: countResult.rows[0].cnt, page, limit, latest });
    } else {
      const countResult = await pool.query(`SELECT COUNT(*)::int as cnt FROM signal_history ${whereClause}`, params);
      const dataResult = await pool.query(`SELECT ${columns} FROM signal_history ${whereClause} ORDER BY generated_at DESC LIMIT $${idx++} OFFSET $${idx}`, dataParams);
      res.json({ signals: dataResult.rows, total: countResult.rows[0].cnt, page, limit, latest });
    }
  } catch (err) { console.error('Admin signals error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Signal Detail ──
app.get('/api/admin/signals/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT * FROM signal_history WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Signal not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin signal detail error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Signal Update ──
app.put('/api/admin/signals/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { signal, confidence, entry_price, stop_loss, target1, target2, target3, risk_reward, timeframe } = req.body;
    const fields = []; const params = []; let idx = 1;
    if (signal !== undefined) { fields.push(`signal = $${idx++}`); params.push(signal); }
    if (confidence !== undefined) { fields.push(`confidence = $${idx++}`); params.push(confidence); }
    if (entry_price !== undefined) { fields.push(`entry_price = $${idx++}`); params.push(entry_price); }
    if (stop_loss !== undefined) { fields.push(`stop_loss = $${idx++}`); params.push(stop_loss); }
    if (target1 !== undefined) { fields.push(`target1 = $${idx++}`); params.push(target1); }
    if (target2 !== undefined) { fields.push(`target2 = $${idx++}`); params.push(target2); }
    if (target3 !== undefined) { fields.push(`target3 = $${idx++}`); params.push(target3); }
    if (risk_reward !== undefined) { fields.push(`risk_reward = $${idx++}`); params.push(risk_reward); }
    if (timeframe !== undefined) { fields.push(`timeframe = $${idx++}`); params.push(timeframe); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    const result = await pool.query(`UPDATE signal_history SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`, params);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Signal not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin signal update error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Signal Delete ──
app.delete('/api/admin/signals/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('DELETE FROM signal_history WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Signal not found' });
    res.json({ success: true });
  } catch (err) { console.error('Admin signal delete error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Generate Signals ──
app.post('/api/admin/signals/generate', async (req, res) => {
  try {
    const { force } = req.body || {};
    const marketData = await getQuotesBatch(ALL_SYMBOLS).catch((e) => { console.error('[Admin] getQuotesBatch failed:', e.message); return {}; });
    console.log(`[Admin] Generate signals: received ${Object.keys(marketData).length} live quotes`);
    const liveMarketData = {};
    for (const [symbol, quote] of Object.entries(marketData)) {
      const ticker = symbol.replace('NSE:', '');
      liveMarketData[ticker] = {
        price: quote.price,
        changePercent: quote.changePercent,
        volume: quote.volume,
      };
    }
    // If live quotes are unavailable, fall back to force-generating from cached/fundamental data
    const hasLiveData = Object.keys(liveMarketData).length > 0;
    const signals = hasLiveData
      ? await generateSignals(liveMarketData, false, !!force)
      : await generateSignals(null, false, true);

    // Publish via Redis if available
    if (signals.length > 0) {
      await queueService.publishBatchSignalUpdate(signals);
      const notifications = await createSignalNotifications(signals);
      if (notifications.length > 0) {
        await queueService.publishSignalNotifications(notifications);
      }
    }

    const historyCount = await pool.query('SELECT COUNT(*)::int as cnt FROM signal_history').catch(() => ({ rows: [{ cnt: 0 }] }));
    res.json({ success: true, count: signals.length, notifications: signals.length > 0, source: hasLiveData ? 'live_quotes' : 'force_cached', signalHistoryRows: historyCount.rows[0].cnt });
  } catch (err) { console.error('Admin generate signals error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Subscribers ──
app.get('/api/admin/subscribers', async (req, res) => {
  try {
    const plansResult = await pool.query(`
      SELECT sp.id, sp.name, sp.price_kes, sp.price_usd, sp.duration_months,
        COALESCE((SELECT COUNT(*)::int FROM subscriptions s WHERE s.plan_id = sp.id), 0) +
        COALESCE((SELECT COUNT(*)::int FROM users u WHERE u.subscription_status = 'active' AND LOWER(u.subscription_tier) = LOWER(sp.name)), 0) as subscriber_count
      FROM subscription_plans sp ORDER BY sp.id
    `);
    const totalResult = await pool.query(`
      SELECT COUNT(*)::int as cnt FROM (
        SELECT id FROM subscriptions WHERE status IN ('active', 'pending')
        UNION ALL
        SELECT id FROM users WHERE subscription_status = 'active' AND subscription_tier != 'free'
      ) combined
    `);
    res.json({ plans: plansResult.rows, totalSubscribers: totalResult.rows[0].cnt });
  } catch (err) { console.error('Admin subscribers error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/subscriptions', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;
    // Count: subscriptions table + users with active non-free subscription not in subscriptions
    const countResult = await pool.query(`
      SELECT COUNT(*)::int as cnt FROM (
        SELECT id FROM subscriptions
        UNION ALL
        SELECT u.id FROM users u
        WHERE u.subscription_status = 'active' AND u.subscription_tier != 'free'
          AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id)
      ) combined
    `);
    const dataResult = await pool.query(`
      SELECT * FROM (
        SELECT s.id, s.user_id, s.plan_id, s.status, s.start_date, s.end_date, s.created_at, s.updated_at,
               u.full_name, u.email, sp.name as plan_name, sp.price_kes as amount, sp.duration_months
        FROM subscriptions s
        JOIN users u ON u.id = s.user_id
        JOIN subscription_plans sp ON sp.id = s.plan_id
        UNION ALL
        SELECT (-u.id)::int as id, u.id as user_id, NULL::int as plan_id,
               u.subscription_status as status, u.created_at as start_date,
               u.subscription_end_date as end_date,
               u.created_at, u.updated_at,
               u.full_name, u.email,
               COALESCE(sp.name, u.subscription_tier) as plan_name, sp.price_kes as amount, sp.duration_months
        FROM users u
        LEFT JOIN subscription_plans sp ON LOWER(sp.name) = LOWER(u.subscription_tier)
        WHERE u.subscription_status = 'active' AND u.subscription_tier != 'free'
          AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id)
      ) combined
      ORDER BY created_at DESC LIMIT $1 OFFSET $2
    `, [limit, offset]);
    res.json({ subscriptions: dataResult.rows, total: countResult.rows[0].cnt, page, limit });
  } catch (err) { console.error('Admin subscriptions error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Portfolio History ──
app.get('/api/admin/portfolio-history', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;
    const countResult = await pool.query('SELECT COUNT(*)::int as cnt FROM portfolio_value_history');
    const dataResult = await pool.query(`
      SELECT p.*, u.full_name, u.email
      FROM portfolio_value_history p
      JOIN users u ON u.id = p.user_id
      ORDER BY p.snapshot_date DESC LIMIT $1 OFFSET $2
    `, [limit, offset]);
    res.json({ history: dataResult.rows, total: countResult.rows[0].cnt, page, limit });
  } catch (err) { console.error('Admin portfolio-history error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Payments ──
app.get('/api/admin/payments', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;
    const countResult = await pool.query('SELECT COUNT(*)::int as cnt FROM payment_transactions');
    const dataResult = await pool.query(`
      SELECT p.*, u.full_name, u.email
      FROM payment_transactions p
      LEFT JOIN users u ON u.id = p.user_id
      ORDER BY p.created_at DESC LIMIT $1 OFFSET $2
    `, [limit, offset]);
    res.json({ transactions: dataResult.rows, total: countResult.rows[0].cnt, page, limit });
  } catch (err) { console.error('Admin payments error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Support Tickets ──
app.get('/api/admin/support-tickets', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;
    const countResult = await pool.query('SELECT COUNT(*)::int as cnt FROM support_tickets');
    const dataResult = await pool.query(`
      SELECT t.*, (SELECT COUNT(*)::int FROM support_messages sm WHERE sm.ticket_id = t.id) as message_count
      FROM support_tickets t
      ORDER BY t.created_at DESC LIMIT $1 OFFSET $2
    `, [limit, offset]);
    const statusCounts = await pool.query(`
      SELECT status, COUNT(*)::int as cnt FROM support_tickets GROUP BY status
    `);
    const counts = { open: 0, in_progress: 0, resolved: 0, closed: 0 };
    statusCounts.rows.forEach(r => { if (counts[r.status] !== undefined) counts[r.status] = r.cnt; });
    res.json({ tickets: dataResult.rows, total: countResult.rows[0].cnt, page, limit, statusCounts: counts });
  } catch (err) { console.error('Admin tickets error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Groups ──
app.get('/api/admin/groups', async (req, res) => {
  try {
    const dataResult = await pool.query(`
      SELECT g.*,
        (SELECT COUNT(*)::int FROM group_members gm WHERE gm.group_id = g.id) as member_count,
        (SELECT COUNT(*)::int FROM messages m WHERE m.group_id = g.id) as message_count
      FROM trading_groups g ORDER BY g.name
    `);
    res.json({ groups: dataResult.rows });
  } catch (err) { console.error('Admin groups error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Messages ──
app.get('/api/admin/messages', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 50));
    const groupId = req.query.groupId ? parseInt(req.query.groupId) : null;
    const offset = (page - 1) * limit;
    let whereClause = '';
    const params = [];
    if (groupId) {
      whereClause = 'WHERE m.group_id = $1';
      params.push(groupId);
    }
    const countResult = await pool.query(`SELECT COUNT(*)::int as cnt FROM messages m ${whereClause}`, params);
    const dataParams = [...params, limit, offset];
    const idx = params.length + 1;
    const dataResult = await pool.query(`
      SELECT m.*, u.full_name as sender_full_name
      FROM messages m
      LEFT JOIN users u ON u.id = m.sender_id
      ${whereClause}
      ORDER BY m.created_at DESC LIMIT $${idx} OFFSET $${idx + 1}
    `, dataParams);
    res.json({ messages: dataResult.rows, total: countResult.rows[0].cnt, page, limit });
  } catch (err) { console.error('Admin messages error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Broker Accounts ──
app.get('/api/admin/broker-accounts', async (req, res) => {
  try {
    const dataResult = await pool.query(`
      SELECT bc.*, u.full_name, u.email,
        (SELECT balance FROM broker_account_snapshots WHERE broker_connection_id = bc.id ORDER BY snapshot_at DESC LIMIT 1) as latest_balance,
        (SELECT equity FROM broker_account_snapshots WHERE broker_connection_id = bc.id ORDER BY snapshot_at DESC LIMIT 1) as latest_equity
      FROM broker_connections bc
      JOIN users u ON u.id = bc.user_id
      ORDER BY bc.created_at DESC
    `);
    res.json({ connections: dataResult.rows });
  } catch (err) { console.error('Admin broker-accounts error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin User Activity ──
app.get('/api/admin/activity/recent', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const offset = parseInt(req.query.offset) || 0;
    const action = req.query.action;
    let where = '';
    const params = [];
    if (action) { where = 'WHERE action = $1'; params.push(action); }
    const countResult = await pool.query(`SELECT COUNT(*)::int as cnt FROM user_activity_log ${where}`, params);
    const dataParams = [...params, limit, offset];
    const idx = params.length + 1;
    const dataResult = await pool.query(
      `SELECT * FROM user_activity_log ${where} ORDER BY created_at DESC LIMIT $${idx} OFFSET $${idx + 1}`,
      dataParams
    );
    res.json({ activities: dataResult.rows, total: countResult.rows[0].cnt });
  } catch (err) { console.error('Admin activity error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Followers ──
app.get('/api/admin/followers', async (req, res) => {
  try {
    const dataResult = await pool.query(`
      SELECT f.follower_id, fu.full_name as follower_name, f.followee_id, eu.full_name as followee_name, f.created_at
      FROM followers f
      JOIN users fu ON fu.id = f.follower_id
      JOIN users eu ON eu.id = f.followee_id
      ORDER BY f.created_at DESC
    `);
    res.json({ followers: dataResult.rows });
  } catch (err) { console.error('Admin followers error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin User Update ──
app.put('/api/admin/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { full_name, email, trader_type, subscription_tier } = req.body;
    const fields = []; const params = []; let idx = 1;
    if (full_name !== undefined) { fields.push(`full_name = $${idx++}`); params.push(full_name); }
    if (email !== undefined) { fields.push(`email = $${idx++}`); params.push(email); }
    if (trader_type !== undefined) { fields.push(`trader_type = $${idx++}`); params.push(trader_type); }
    if (subscription_tier !== undefined) { fields.push(`subscription_tier = $${idx++}`); params.push(subscription_tier); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    const result = await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`, params);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin update user error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Delete User ──
app.delete('/api/admin/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM paper_accounts WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM paper_trades WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM paper_positions WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM portfolio_holdings WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM portfolio_value_history WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM notifications WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM broker_connections WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM subscriptions WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM support_chat_messages WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM group_members WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM followers WHERE follower_id = $1 OR followee_id = $1', [id]);
    await pool.query('DELETE FROM messages WHERE sender_id = $1 OR recipient_id = $1', [id]);
    await pool.query('DELETE FROM payment_transactions WHERE user_id = $1', [id]);
    const result = await pool.query('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true });
  } catch (err) { console.error('Admin delete user error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Reset Password ──
app.post('/api/admin/users/:id/reset-password', async (req, res) => {
  try {
    const { id } = req.params;
    const user = await pool.query('SELECT id, email FROM users WHERE id = $1', [id]);
    if (user.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    const { email } = user.rows[0];
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await storeAndSendOtp(email, code, 'password_reset', expiresAt, sendResetCode);
    res.json({ message: 'Password reset email sent' });
  } catch (err) { console.error('Admin reset password error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Manual Subscription Activation (fallback if auto fails) ──
app.post('/api/admin/users/:id/activate-subscription', async (req, res) => {
  try {
    const { id } = req.params;
    const { plan, duration_months } = req.body;
    const tier = (plan || 'pro').toLowerCase();
    const months = parseInt(duration_months) || 1;
    const startDate = new Date();
    const endDate = new Date(startDate);
    endDate.setMonth(endDate.getMonth() + months);

    const userCheck = await pool.query('SELECT id, email FROM users WHERE id = $1', [id]);
    if (userCheck.rows.length === 0) return res.status(404).json({ error: 'User not found' });

    await pool.query(`
      UPDATE users SET
        subscription_status = 'active',
        subscription_tier = $1,
        subscription_start_date = $2,
        subscription_end_date = $3
      WHERE id = $4
    `, [tier, startDate, endDate, id]);

    const existingSub = await pool.query(
      'SELECT id FROM subscriptions WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [id]
    );
    if (existingSub.rows.length > 0) {
      await pool.query(`
        UPDATE subscriptions SET
          status = 'active',
          plan_id = (SELECT id FROM subscription_plans WHERE LOWER(name) = $1 LIMIT 1),
          start_date = $2,
          end_date = $3,
          updated_at = CURRENT_TIMESTAMP,
          expiry_email_1_sent_at = NULL,
          expiry_email_2_sent_at = NULL
        WHERE id = $4
      `, [tier, startDate, endDate, existingSub.rows[0].id]);
    } else {
      await pool.query(`
        INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
        VALUES ($1, (SELECT id FROM subscription_plans WHERE LOWER(name) = $2 LIMIT 1), 'active', $3, $4)
      `, [id, tier, startDate, endDate]);
    }

    // Send activation confirmation email
    try {
      const user = userCheck.rows[0];
      const userInfo = await pool.query('SELECT full_name FROM users WHERE id = $1', [id]);
      const userName = userInfo.rows[0]?.full_name || '';
      await sendSubscriptionActivationEmail(user.email, {
        userName,
        planName: tier,
        durationMonths: months,
        startDate,
        endDate,
      });
      console.log(`[ADMIN] Activation email sent to ${user.email}`);
    } catch (emailErr) {
      console.error('[ADMIN] Failed to send activation email:', emailErr.message);
    }

    res.json({
      success: true,
      user_id: Number(id),
      tier,
      start_date: startDate,
      end_date: endDate,
      duration_months: months,
    });
  } catch (err) {
    console.error('Admin activate subscription error:', err.message);
    res.status(500).json({ error: 'Failed to activate subscription' });
  }
});

// ── Admin Subscription Plans CRUD ──
app.get('/api/admin/subscription-plans', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT sp.*, (SELECT COUNT(*)::int FROM subscriptions s WHERE s.plan_id = sp.id) as subscriber_count
      FROM subscription_plans sp ORDER BY sp.id
    `);
    res.json({ plans: result.rows });
  } catch (err) { console.error('Admin subscription-plans error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.post('/api/admin/subscription-plans', async (req, res) => {
  try {
    const { name, description, price_kes, price_usd, features, duration_months } = req.body;
    if (!name || price_kes === undefined) return res.status(400).json({ error: 'Name and price_kes required' });
    const result = await pool.query(
      'INSERT INTO subscription_plans (name, description, price_kes, price_usd, features, duration_months) VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING *',
      [name, description || '', price_kes, price_usd || 0, features ? JSON.stringify(features) : '[]', duration_months || 1]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { console.error('Admin create plan error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.put('/api/admin/subscription-plans/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, price_kes, price_usd, features, duration_months } = req.body;
    const fields = []; const params = []; let idx = 1;
    if (name !== undefined) { fields.push(`name = $${idx++}`); params.push(name); }
    if (description !== undefined) { fields.push(`description = $${idx++}`); params.push(description); }
    if (price_kes !== undefined) { fields.push(`price_kes = $${idx++}`); params.push(price_kes); }
    if (price_usd !== undefined) { fields.push(`price_usd = $${idx++}`); params.push(price_usd); }
    if (features !== undefined) { fields.push(`features = $${idx++}`); params.push(JSON.stringify(features)); }
    if (duration_months !== undefined) { fields.push(`duration_months = $${idx++}`); params.push(duration_months); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    const result = await pool.query(`UPDATE subscription_plans SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`, params);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Plan not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin update plan error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.delete('/api/admin/subscription-plans/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('DELETE FROM subscription_plans WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Plan not found' });
    res.json({ success: true });
  } catch (err) { console.error('Admin delete plan error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Subscription Management ──
app.put('/api/admin/subscriptions/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, start_date, end_date, duration_months } = req.body;
    const idNum = parseInt(id);
    // Negative id means it's a virtual subscription from the users table
    if (idNum < 0) {
      const userId = -idNum;
      const fields = []; const params = []; let idx = 1;
      if (status && ['active', 'cancelled', 'expired', 'pending'].includes(status)) {
        fields.push(`subscription_status = $${idx++}`); params.push(status);
      }
      if (start_date !== undefined) { fields.push(`subscription_start_date = $${idx++}`); params.push(start_date); }
      if (end_date !== undefined) { fields.push(`subscription_end_date = $${idx++}`); params.push(end_date); }
      if (duration_months !== undefined) { fields.push(`subscription_tier = CONCAT(subscription_tier, '')`); /* no-op for virtual */ }
      if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
      params.push(userId);
      const result = await pool.query(
        `UPDATE users SET ${fields.join(', ')} WHERE id = $${idx} RETURNING id, subscription_status, subscription_tier, subscription_start_date, subscription_end_date, commitment_fee_paid`,
        params
      );
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      return res.json(result.rows[0]);
    }
    // Real subscription record
    const fields = []; const params = []; let idx = 1;
    if (status && ['active', 'cancelled', 'expired', 'pending'].includes(status)) {
      fields.push(`status = $${idx++}`); params.push(status);
    }
    if (start_date !== undefined) { fields.push(`start_date = $${idx++}`); params.push(start_date); }
    if (end_date !== undefined) { fields.push(`end_date = $${idx++}`); params.push(end_date); }
    if (duration_months !== undefined) {
      fields.push(`end_date = start_date + interval '1 month' * $${idx}`);
      params.push(duration_months);
      idx++;
    }
    fields.push(`updated_at = CURRENT_TIMESTAMP`);
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    const result = await pool.query(
      `UPDATE subscriptions SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Subscription not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin update subscription error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Support Tickets Update ──
app.put('/api/admin/support-tickets/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, priority } = req.body;
    const validStatuses = ['open', 'in_progress', 'resolved', 'closed'];
    const validPriorities = ['low', 'normal', 'high', 'urgent'];
    const sets = []; const params = []; let idx = 1;
    if (status) {
      if (!validStatuses.includes(status)) return res.status(400).json({ error: 'Invalid status' });
      sets.push(`status = $${idx++}`); params.push(status);
    }
    if (priority) {
      if (!validPriorities.includes(priority)) return res.status(400).json({ error: 'Invalid priority' });
      sets.push(`priority = $${idx++}`); params.push(priority);
    }
    if (sets.length === 0) return res.status(400).json({ error: 'No fields to update' });
    sets.push('updated_at = CURRENT_TIMESTAMP');
    params.push(id);
    const result = await pool.query(`UPDATE support_tickets SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`, params);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Ticket not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin update ticket error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/support-tickets/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT * FROM support_tickets WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Ticket not found' });
    res.json({ ticket: result.rows[0] });
  } catch (err) { console.error('Admin ticket detail error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/support-tickets/:id/messages', async (req, res) => {
  try {
    const { id } = req.params;
    const messages = await pool.query('SELECT * FROM support_messages WHERE ticket_id = $1 ORDER BY created_at ASC', [id]);
    res.json({ messages: messages.rows });
  } catch (err) { console.error('Admin ticket messages error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.post('/api/admin/support-tickets/:id/messages', async (req, res) => {
  try {
    const { id } = req.params;
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'Message is required' });
    const clean = sanitizeText(message.trim());
    if (!clean) return res.status(400).json({ error: 'Message is required' });
    const ticket = await pool.query('SELECT * FROM support_tickets WHERE id = $1', [id]);
    if (ticket.rows.length === 0) return res.status(404).json({ error: 'Ticket not found' });
    const staffName = sanitizeText(req.user.full_name || req.user.email || 'Admin');
    const result = await pool.query(
      'INSERT INTO support_messages (ticket_id, sender, message, is_staff) VALUES ($1, $2, $3, $4) RETURNING *',
      [id, staffName, clean, true]
    );
    await pool.query('UPDATE support_tickets SET updated_at = CURRENT_TIMESTAMP, status = $1 WHERE id = $2', ['in_progress', id]);
    res.status(201).json(result.rows[0]);
  } catch (err) { console.error('Admin ticket reply error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Groups Management ──
app.post('/api/admin/groups', async (req, res) => {
  try {
    const { id, name, description, icon, topic } = req.body;
    if (!id || !name) return res.status(400).json({ error: 'Group id and name required' });
    const result = await pool.query(
      'INSERT INTO trading_groups (id, name, description, icon, topic) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [id, name, description || '', icon || '', topic || 'General']
    );
    res.status(201).json(result.rows[0]);
  } catch (err) { console.error('Admin create group error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.put('/api/admin/groups/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, icon, topic } = req.body;
    const fields = []; const params = []; let idx = 1;
    if (name !== undefined) { fields.push(`name = $${idx++}`); params.push(name); }
    if (description !== undefined) { fields.push(`description = $${idx++}`); params.push(description); }
    if (icon !== undefined) { fields.push(`icon = $${idx++}`); params.push(icon); }
    if (topic !== undefined) { fields.push(`topic = $${idx++}`); params.push(topic); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    const result = await pool.query(`UPDATE trading_groups SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`, params);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Group not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin update group error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.delete('/api/admin/groups/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('DELETE FROM trading_groups WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Group not found' });
    res.json({ success: true });
  } catch (err) { console.error('Admin delete group error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/groups/:id/members', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(`
      SELECT gm.*, u.full_name, u.email, u.trader_type
      FROM group_members gm
      JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = $1
      ORDER BY gm.joined_at DESC
    `, [id]);
    res.json({ members: result.rows });
  } catch (err) { console.error('Admin group members error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Delete Message ──
app.delete('/api/admin/messages/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const msg = await pool.query('SELECT * FROM messages WHERE id = $1', [id]);
    if (msg.rows.length === 0) return res.status(404).json({ error: 'Message not found' });
    const message = msg.rows[0];
    await pool.query('DELETE FROM messages WHERE id = $1', [id]);
    try { io.emit('message_deleted', { messageId: id, groupId: message.group_id }); } catch {}
    res.json({ success: true });
  } catch (err) { console.error('Admin delete message error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Broker Snapshots ──
app.get('/api/admin/broker-accounts/:id/snapshots', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'SELECT * FROM broker_account_snapshots WHERE broker_connection_id = $1 ORDER BY snapshot_at DESC LIMIT 50',
      [id]
    );
    res.json({ snapshots: result.rows });
  } catch (err) { console.error('Admin broker snapshots error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Stocks ──
app.get('/api/admin/stocks', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const search = (req.query.search || '').trim();
    const offset = (page - 1) * limit;
    let whereClause = '';
    const params = [];
    let idx = 1;
    if (search) {
      whereClause = `WHERE (ticker ILIKE $${idx} OR name ILIKE $${idx} OR sector ILIKE $${idx} OR market ILIKE $${idx})`;
      params.push(`%${search}%`);
      idx++;
    }
    const countResult = await pool.query(`SELECT COUNT(*)::int as cnt FROM stocks ${whereClause}`, params);
    const dataResult = await pool.query(
      `SELECT * FROM stocks ${whereClause} ORDER BY ticker ASC LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );
    res.json({ stocks: dataResult.rows, total: countResult.rows[0].cnt, page, limit });
  } catch (err) { console.error('Admin stocks error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/stocks/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT * FROM stocks WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Stock not found' });
    const stock = result.rows[0];
    // Attach fundamentals if table exists
    try {
      const f = await pool.query('SELECT pe_ratio, pb_ratio, market_cap, dividend_yield, roe FROM stock_fundamentals WHERE symbol = $1', [stock.ticker]);
      if (f.rows.length > 0) Object.assign(stock, f.rows[0]);
    } catch {}
    res.json(stock);
  } catch (err) { console.error('Admin stock detail error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.put('/api/admin/stocks/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { ticker, name, sector, industry, market, currency, is_active } = req.body;
    const fields = []; const params = []; let idx = 1;
    if (ticker !== undefined) { fields.push(`ticker = $${idx++}`); params.push(ticker); }
    if (name !== undefined) { fields.push(`name = $${idx++}`); params.push(name); }
    if (sector !== undefined) { fields.push(`sector = $${idx++}`); params.push(sector); }
    if (market !== undefined) { fields.push(`market = $${idx++}`); params.push(market); }
    if (currency !== undefined) { fields.push(`currency = $${idx++}`); params.push(currency); }
    if (is_active !== undefined) { fields.push(`is_active = $${idx++}`); params.push(is_active); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    const result = await pool.query(`UPDATE stocks SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`, params);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Stock not found' });
    res.json(result.rows[0]);
  } catch (err) { console.error('Admin update stock error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.delete('/api/admin/stocks/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('DELETE FROM stocks WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Stock not found' });
    res.json({ success: true });
  } catch (err) { console.error('Admin delete stock error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Notifications ──
app.get('/api/admin/notifications', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const countResult = await pool.query('SELECT COUNT(*)::int as cnt FROM notifications');
    const dataResult = await pool.query(`
      SELECT n.*, u.full_name, u.email
      FROM notifications n
      LEFT JOIN users u ON u.id = n.user_id
      ORDER BY n.created_at DESC LIMIT $1 OFFSET $2
    `, [limit, offset]);
    res.json({ notifications: dataResult.rows, total: countResult.rows[0].cnt, page, limit });
  } catch (err) { console.error('Admin notifications error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Testimonials review ──
// List all testimonials with review state. ?status=pending|published|rejected|all (default all).
app.get('/api/admin/testimonials', async (req, res) => {
  try {
    const status = (req.query.status || 'all').trim();
    const conditions = [];
    if (status === 'pending') conditions.push('approved = false AND rejected = false');
    if (status === 'published') conditions.push('approved = true');
    if (status === 'rejected') conditions.push('rejected = true');
    const whereClause = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const [pendingRes, publishedRes, rejectedRes, listRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int as cnt FROM testimonials WHERE approved = false AND rejected = false`),
      pool.query(`SELECT COUNT(*)::int as cnt FROM testimonials WHERE approved = true`),
      pool.query(`SELECT COUNT(*)::int as cnt FROM testimonials WHERE rejected = true`),
      pool.query(`SELECT id, name, role, content, rating, initials, email, approved, rejected, published_at, reviewed_at, created_at
                  FROM testimonials ${whereClause} ORDER BY created_at DESC LIMIT 100`),
    ]);
    res.json({
      testimonials: listRes.rows,
      counts: { pending: pendingRes.rows[0].cnt, published: publishedRes.rows[0].cnt, rejected: rejectedRes.rows[0].cnt },
    });
  } catch (err) { console.error('Admin testimonials error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// Publish (approve) a testimonial and email the author a copy of the published entry.
app.post('/api/admin/testimonials/:id/publish', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid testimonial id' });
    const result = await pool.query(
      `UPDATE testimonials
       SET approved = true, rejected = false, published_at = COALESCE(published_at, NOW()), reviewed_at = NOW()
       WHERE id = $1 AND NOT approved
       RETURNING id, name, role, content, rating, email`,
      [id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Testimonial not found or already published' });
    const row = result.rows[0];
    if (row.email) {
      try {
        const { sendTestimonialPublishedEmail } = require('./mailer');
        await sendTestimonialPublishedEmail(row.email, row);
      } catch (e) {
        console.error('Testimonial publish email failed:', e.message);
      }
    }
    res.json({ success: true, message: 'Testimonial published', testimonial: row });
  } catch (err) { console.error('Admin publish testimonial error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// Reject a testimonial (stays stored, flagged rejected so it can be revisited).
app.post('/api/admin/testimonials/:id/reject', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid testimonial id' });
    const result = await pool.query(
      `UPDATE testimonials SET approved = false, rejected = true, reviewed_at = NOW() WHERE id = $1 RETURNING id`,
      [id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Testimonial not found' });
    res.json({ success: true, message: 'Testimonial rejected' });
  } catch (err) { console.error('Admin reject testimonial error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// Delete a testimonial permanently.
app.delete('/api/admin/testimonials/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid testimonial id' });
    const result = await pool.query(`DELETE FROM testimonials WHERE id = $1 RETURNING id`, [id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Testimonial not found' });
    res.json({ success: true, message: 'Testimonial deleted' });
  } catch (err) { console.error('Admin delete testimonial error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Contact Messages ──
app.get('/api/admin/contact-messages', async (req, res) => {
  try {
    const status = (req.query.status || 'all').trim();
    const conditions = [];
    if (status === 'new') conditions.push('status = \'new\'');
    if (status === 'handled') conditions.push('status = \'handled\'');
    const whereClause = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const [newRes, handledRes, listRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int as cnt FROM contact_messages WHERE status = 'new'`),
      pool.query(`SELECT COUNT(*)::int as cnt FROM contact_messages WHERE status = 'handled'`),
      pool.query(`SELECT id, name, email, subject, message, status, handled_at, created_at
                  FROM contact_messages ${whereClause} ORDER BY created_at DESC LIMIT 100`),
    ]);
    res.json({
      messages: listRes.rows,
      counts: { new: newRes.rows[0].cnt, handled: handledRes.rows[0].cnt },
    });
  } catch (err) { console.error('Admin contact messages error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// Mark a contact message as handled.
app.post('/api/admin/contact-messages/:id/handle', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid message id' });
    const result = await pool.query(
      `UPDATE contact_messages SET status = 'handled', handled_at = COALESCE(handled_at, NOW()) WHERE id = $1 AND status = 'new' RETURNING id`,
      [id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Message not found or already handled' });
    res.json({ success: true, message: 'Message marked as handled' });
  } catch (err) { console.error('Admin handle contact message error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// Delete a contact message permanently.
app.delete('/api/admin/contact-messages/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid message id' });
    const result = await pool.query(`DELETE FROM contact_messages WHERE id = $1 RETURNING id`, [id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Message not found' });
    res.json({ success: true, message: 'Message deleted' });
  } catch (err) { console.error('Admin delete contact message error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Signal Outcomes ──
app.get('/api/admin/signal-outcomes', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    // Default to live source: backtest rows are estimates from OHLC history, not
    // real monitored resolutions, and counting them here inflates win/loss stats
    // (e.g. a re-leveled breakeven stop resolving as an instant 0% "loss").
    const source = (req.query.source || 'live').trim();
    const src = ['live', 'backtest', 'all'].includes(source) ? source : 'live';
    const cond = src === 'all' ? '' : ' WHERE source = $1';
    const countResult = await pool.query(`SELECT COUNT(*)::int as cnt FROM signal_outcomes${cond}`, src === 'all' ? [] : [src]);
    const dataResult = await pool.query(
      `SELECT id, ticker, signal, entry_price, exit_price, result, source, recorded_at, close_reason
       FROM signal_outcomes${cond}
       ORDER BY recorded_at DESC LIMIT $${src === 'all' ? 1 : 2} OFFSET $${src === 'all' ? 2 : 3}`,
      src === 'all' ? [limit, offset] : [src, limit, offset]
    );
    const statsResult = await pool.query(
      `SELECT COUNT(*)::int as total,
              COALESCE(SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END), 0)::int as wins,
              COALESCE(SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END), 0)::int as losses
       FROM signal_outcomes${cond}`,
      src === 'all' ? [] : [src]
    );
    res.json({ outcomes: dataResult.rows, total: countResult.rows[0].cnt, page, limit, source: src, stats: statsResult.rows[0] });
  } catch (err) { console.error('Admin signal outcomes error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// --- Admin Affiliates ---
app.get('/api/admin/affiliates', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const countResult = await pool.query('SELECT COUNT(*)::int as cnt FROM affiliates');
    const dataResult = await pool.query(
      `SELECT a.id, a.user_id, a.referral_code, a.created_at, a.total_earned, a.pending_balance, a.paid_out,
              u.full_name, u.email,
              (SELECT COUNT(*) FROM referrals WHERE affiliate_id = a.id) as referral_count,
              (SELECT COUNT(*) FROM referrals WHERE affiliate_id = a.id AND status = 'paid') as paid_referrals
       FROM affiliates a JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    const statsResult = await pool.query(
      `SELECT COUNT(*)::int as total_affiliates,
              COALESCE(SUM(total_earned), 0) as total_earned,
              COALESCE(SUM(pending_balance), 0) as total_pending,
              COALESCE(SUM(paid_out), 0) as total_paid_out,
              (SELECT COUNT(*) FROM referrals) as total_referrals,
              (SELECT COUNT(*) FROM referrals WHERE status = 'paid') as paid_referrals
       FROM affiliates`
    );
    res.json({ affiliates: dataResult.rows, total: countResult.rows[0].cnt, page, limit, stats: statsResult.rows[0] });
  } catch (err) { console.error('Admin affiliates error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/affiliates/referrals', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const countResult = await pool.query('SELECT COUNT(*)::int as cnt FROM referrals');
    const dataResult = await pool.query(
      `SELECT r.id, r.subscription_tier, r.commission_amount, r.status, r.created_at, r.paid_at,
              r.affiliate_id, r.referred_user_id,
              aff.referral_code, aff_user.full_name as affiliate_name, aff_user.email as affiliate_email,
              ref_user.full_name as referred_name, ref_user.email as referred_email
       FROM referrals r
       JOIN affiliates aff ON aff.id = r.affiliate_id
       JOIN users aff_user ON aff_user.id = aff.user_id
       JOIN users ref_user ON ref_user.id = r.referred_user_id
       ORDER BY r.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    res.json({ referrals: dataResult.rows, total: countResult.rows[0].cnt, page, limit });
  } catch (err) { console.error('Admin referrals error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/admin/affiliates/payouts', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const countResult = await pool.query('SELECT COUNT(*)::int as cnt FROM affiliate_payouts');
    const dataResult = await pool.query(
      `SELECT p.id, p.amount, p.payment_method, p.payment_details, p.status, p.notes, p.created_at, p.processed_at,
              a.referral_code, u.full_name, u.email
       FROM affiliate_payouts p
       JOIN affiliates a ON a.id = p.affiliate_id
       JOIN users u ON u.id = a.user_id
       ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    const statsResult = await pool.query(
      `SELECT COUNT(*)::int as total,
              COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0)::int as pending_count,
              COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0)::int as approved_count,
              COALESCE(SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END), 0)::int as paid_count,
              COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0)::int as rejected_count,
              COALESCE(SUM(amount), 0) as total_amount,
              COALESCE(SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END), 0) as pending_amount
       FROM affiliate_payouts`
    );
    res.json({ payouts: dataResult.rows, total: countResult.rows[0].cnt, page, limit, stats: statsResult.rows[0] });
  } catch (err) { console.error('Admin payouts error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.put('/api/admin/affiliates/payouts/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;
    if (!['approved', 'rejected', 'paid'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status. Must be approved, rejected, or paid' });
    }
    // Get payout info
    const payoutRes = await pool.query(
      `SELECT p.id, p.amount, p.status as current_status, p.affiliate_id
       FROM affiliate_payouts p WHERE p.id = $1`,
      [id]
    );
    if (payoutRes.rows.length === 0) return res.status(404).json({ error: 'Payout not found' });
    const payout = payoutRes.rows[0];
    if (payout.current_status !== 'pending') {
      return res.status(400).json({ error: 'Payout is already ' + payout.current_status });
    }
    await pool.query(
      `UPDATE affiliate_payouts SET status = $1, notes = $2, processed_at = NOW() WHERE id = $3`,
      [status, notes || null, id]
    );
    if (status === 'paid') {
      await pool.query(
        `UPDATE affiliates SET paid_out = paid_out + $1 WHERE id = $2`,
        [payout.amount, payout.affiliate_id]
      );
    } else if (status === 'rejected') {
      await pool.query(
        `UPDATE affiliates SET pending_balance = pending_balance + $1 WHERE id = $2`,
        [payout.amount, payout.affiliate_id]
      );
    }
    console.log(`[AFFILIATE] Payout ${id} ${status} by admin`);
    res.json({ success: true, message: `Payout ${status}` });
  } catch (err) { console.error('Admin payout update error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// ── Admin Audit (Weekly/Monthly churn, retention, signups, payments) ──
app.get('/api/admin/audit', async (req, res) => {
  try {
    const period = req.query.period === 'monthly' ? 'month' : 'week';
    const range = Math.min(12, Math.max(1, parseInt(req.query.range) || 6));

    // Compute date boundaries
    let currentStart, prevStart, label, currentEnd;
    const now = new Date();
    if (period === 'month' && req.query.month && req.query.year) {
      const m = parseInt(req.query.month);
      const y = parseInt(req.query.year);
      currentStart = new Date(Date.UTC(y, m - 1, 1));
      const endM = m === 12 ? 0 : m;
      const endY = m === 12 ? y + 1 : y;
      currentEnd = new Date(Date.UTC(endY, endM, 1));
      prevStart = new Date(Date.UTC(m === 1 ? y - 1 : y, m === 1 ? 11 : m - 2, 1));
      label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    } else {
      currentEnd = new Date();
      if (period === 'month') {
        currentStart = new Date(now.getFullYear(), now.getMonth(), 1);
        prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        label = currentStart.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
      } else {
        currentStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        prevStart = new Date(currentStart.getTime() - 7 * 24 * 60 * 60 * 1000);
        label = 'This Week';
      }
    }

    const cs = currentStart.toISOString();
    const ce = currentEnd.toISOString();
    const ps = prevStart.toISOString();

    // ── Current period queries ──
    const [newSignups, churnedUsers, payments, subAttempts, activePaid, providerBreakdown, planBreakdown] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int as cnt FROM users WHERE created_at >= $1 AND created_at < $2`, [cs, ce]),
      pool.query(`SELECT COUNT(*)::int as cnt FROM subscriptions WHERE status = 'expired' AND updated_at >= $1 AND updated_at < $2`, [cs, ce]),
      pool.query(`SELECT COUNT(*)::int as total, COALESCE(SUM(CASE WHEN status = 'success' THEN amount ELSE 0 END), 0) as revenue, COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0)::int as successful, COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0)::int as failed, COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0)::int as pending FROM payment_transactions WHERE created_at >= $1 AND created_at < $2`, [cs, ce]),
      pool.query(`SELECT COUNT(*)::int as total, COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0)::int as active, COALESCE(SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END), 0)::int as expired FROM subscriptions WHERE created_at >= $1 AND created_at < $2`, [cs, ce]),
      pool.query(`SELECT COUNT(*)::int as cnt FROM users WHERE subscription_status = 'active' AND subscription_tier IS NOT NULL AND subscription_tier != 'free'`),
      pool.query(`SELECT provider, COUNT(*)::int as count, COALESCE(SUM(CASE WHEN status = 'success' THEN amount ELSE 0 END), 0) as revenue FROM payment_transactions WHERE created_at >= $1 AND created_at < $2 GROUP BY provider`, [cs, ce]),
      pool.query(`SELECT plan_name, COUNT(*)::int as count, COALESCE(SUM(CASE WHEN status = 'success' THEN amount ELSE 0 END), 0) as revenue FROM payment_transactions WHERE created_at >= $1 AND created_at < $2 AND plan_name IS NOT NULL GROUP BY plan_name`, [cs, ce]),
    ]);

    // ── Previous period (for trend) ──
    const [prevSignups, prevChurned, prevPayments, prevSubAttempts] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int as cnt FROM users WHERE created_at >= $1 AND created_at < $2`, [ps, cs]),
      pool.query(`SELECT COUNT(*)::int as cnt FROM subscriptions WHERE status = 'expired' AND updated_at >= $1 AND updated_at < $2`, [ps, cs]),
      pool.query(`SELECT COALESCE(SUM(CASE WHEN status = 'success' THEN amount ELSE 0 END), 0) as revenue FROM payment_transactions WHERE created_at >= $1 AND created_at < $2`, [ps, cs]),
      pool.query(`SELECT COUNT(*)::int as total FROM subscriptions WHERE created_at >= $1 AND created_at < $2`, [ps, cs]),
    ]);

    // ── Period history ──
    const historyPromises = [];
    for (let i = 0; i < range; i++) {
      let hStart, hEnd, hLabel;
      if (period === 'month') {
        const d = new Date(currentStart);
        d.setMonth(d.getMonth() - i);
        hStart = new Date(d.getFullYear(), d.getMonth(), 1);
        hEnd = new Date(i === 0 ? d.getFullYear() : d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear(), i === 0 ? d.getMonth() + 1 : (d.getMonth() === 11 ? 0 : d.getMonth() + 1), 1);
        // Actually simpler: just use month offsets
        const m = d.getMonth();
        const y = d.getFullYear();
        hStart = new Date(Date.UTC(y, m, 1));
        hEnd = new Date(Date.UTC(m === 11 ? y + 1 : y, m === 11 ? 0 : m + 1, 1));
        hLabel = d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
      } else {
        hEnd = new Date(currentStart.getTime() + (range - i) * 7 * 24 * 60 * 60 * 1000);
        hStart = new Date(hEnd.getTime() - 7 * 24 * 60 * 60 * 1000);
        hLabel = `Week -${i}`;
      }
      const hs = hStart.toISOString();
      const he = hEnd.toISOString();
      historyPromises.push(
        pool.query(`
          SELECT $1 as label,
            (SELECT COUNT(*)::int FROM users WHERE created_at >= $2 AND created_at < $3) as signups,
            (SELECT COUNT(*)::int FROM subscriptions WHERE status = 'expired' AND updated_at >= $2 AND updated_at < $3) as churned,
            (SELECT COALESCE(SUM(CASE WHEN status = 'success' THEN amount ELSE 0 END), 0) FROM payment_transactions WHERE created_at >= $2 AND created_at < $3) as revenue,
            (SELECT COUNT(*)::int FROM subscriptions WHERE created_at >= $2 AND created_at < $3) as subAttempts,
            (SELECT COUNT(*)::int FROM payment_transactions WHERE status = 'success' AND created_at >= $2 AND created_at < $3) as successfulPayments,
            (SELECT COUNT(*)::int FROM payment_transactions WHERE status = 'failed' AND created_at >= $2 AND created_at < $3) as failedPayments
        `, [hLabel, hs, he])
      );
    }
    const historyResults = await Promise.all(historyPromises);
    const history = historyResults.map(r => r.rows[0]).reverse();

    // ── All-time totals ──
    const [totalUsers, totalRevenue] = await Promise.all([
      pool.query('SELECT COUNT(*)::int as cnt FROM users'),
      pool.query("SELECT COALESCE(SUM(amount), 0) as total FROM payment_transactions WHERE status = 'success'"),
    ]);

    // ── Compute derived metrics ──
    const curr = {
      signups: newSignups.rows[0].cnt,
      churned: churnedUsers.rows[0].cnt,
      payments: payments.rows[0].total,
      revenue: parseFloat(payments.rows[0].revenue),
      successfulPayments: payments.rows[0].successful,
      failedPayments: payments.rows[0].failed,
      pendingPayments: payments.rows[0].pending,
      subAttempts: subAttempts.rows[0].total,
      activeSubs: subAttempts.rows[0].active,
      expiredSubs: subAttempts.rows[0].expired,
    };
    const prevRevenue = parseFloat(prevPayments.rows[0].revenue);
    const activePaidCount = activePaid.rows[0].cnt;
    const allTimeUsers = totalUsers.rows[0].cnt;
    const allTimeRevenue = parseFloat(totalRevenue.rows[0].total);

    const retentionRate = activePaidCount > 0
      ? Math.round((1 - curr.churned / Math.max(1, activePaidCount + curr.churned)) * 100)
      : 100;
    const conversionRate = curr.signups > 0
      ? Math.round((curr.activeSubs / curr.signups) * 100)
      : 0;
    const arpu = curr.successfulPayments > 0
      ? Math.round((curr.revenue / curr.successfulPayments) * 100) / 100
      : 0;

    const calcTrend = (c, p) => {
      if (p === 0) return c > 0 ? 100 : 0;
      return Math.round(((c - p) / p) * 100);
    };

    const paymentByProvider = {};
    providerBreakdown.rows.forEach(r => { paymentByProvider[r.provider || 'unknown'] = { count: r.count, revenue: parseFloat(r.revenue) }; });
    const paymentByPlan = {};
    planBreakdown.rows.forEach(r => { paymentByPlan[r.plan_name || 'unknown'] = { count: r.count, revenue: parseFloat(r.revenue) }; });

    res.json({
      period,
      range,
      label,
      current: curr,
      previous: { signups: prevSignups.rows[0].cnt, churned: prevChurned.rows[0].cnt, revenue: prevRevenue, subAttempts: prevSubAttempts.rows[0].total },
      totals: { users: allTimeUsers, revenue: allTimeRevenue, activePaid: activePaidCount },
      retentionRate,
      conversionRate,
      arpu,
      trends: {
        signups: calcTrend(curr.signups, prevSignups.rows[0].cnt),
        churned: calcTrend(curr.churned, prevChurned.rows[0].cnt),
        revenue: calcTrend(curr.revenue, prevRevenue),
        subAttempts: calcTrend(curr.subAttempts, prevSubAttempts.rows[0].total),
        payments: calcTrend(curr.successfulPayments, history.length > 1 ? history[history.length - 2]?.successfulpayments || 0 : 0),
      },
      history,
      paymentByProvider,
      paymentByPlan,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Admin audit error:', err.message);
    res.status(500).json({ error: 'Failed to fetch audit data' });
  }
});

// ── NSE Financial Statements Routes ──
app.use('/api/admin', require('./routes/financialStatements'));

const port = process.env.PORT || 3001;
app.get(['/admin', '/admin/*'], (req, res) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'admin.html'));
});

const onlineUsers = new Map();
const lastSeen = new Map();

io.on('connection', (socket) => {
  console.log(`Socket connected: ${socket.id}`);
  let currentUserId = null;
  socket.emit('online_users', Array.from(onlineUsers.keys()));
  socket.on('identify_user', (userId) => {
    // Security: only allow the socket to join ITS OWN room (verified via JWT at
    // handshake). This prevents a client from spoofing another user's id and
    // receiving their notifications / appearing online as them.
    const authedId = socket.user?.id;
    if (authedId == null) return;
    const claimedId = Number(userId);
    if (Number(authedId) !== claimedId) return;
    currentUserId = userId;
    socket.data.userId = userId;
    socket.join(`user:${userId}`);
    lastSeen.set(userId, new Date());
    if (!onlineUsers.has(userId)) {
      onlineUsers.set(userId, new Set());
      io.emit('user_online', Number(userId));
    }
    onlineUsers.get(userId).add(socket.id);
    io.emit('online_users', Array.from(onlineUsers.keys()));
  });
  socket.on('join', (userId) => {
    // Security: only allow joining your own user room (same guard as identify_user).
    const authedId = socket.user?.id;
    if (authedId == null || Number(authedId) !== Number(userId)) return;
    if (userId) socket.join(`user:${userId}`);
  });
  socket.on('disconnect', () => {
    if (currentUserId && onlineUsers.has(currentUserId)) {
      onlineUsers.get(currentUserId).delete(socket.id);
      if (onlineUsers.get(currentUserId).size === 0) {
        onlineUsers.delete(currentUserId);
        lastSeen.set(currentUserId, new Date());
        io.emit('user_offline', Number(currentUserId));
      }
      io.emit('online_users', Array.from(onlineUsers.keys()));
    }
    console.log(`Socket disconnected: ${socket.id}`);
  });

  // Join/leave group rooms
  socket.on('join_group', (groupId) => {
    if (groupId) socket.join(`group:${groupId}`);
  });
  socket.on('leave_group', (groupId) => {
    if (groupId) socket.leave(`group:${groupId}`);
  });

  // Join private conversation room (deterministic room name)
  socket.on('join_private', (userId, peerId) => {
    const room = [String(userId), String(peerId)].sort().join(':pm');
    socket.join(room);
  });

  // Typing indicators
  socket.on('typing', (data) => {
    const { userId, userName, groupId, recipientId } = data || {};
    if (groupId) {
      socket.to(`group:${groupId}`).emit('typing', { userId, userName, groupId });
    } else if (recipientId) {
      socket.to(`user:${recipientId}`).emit('typing', { userId, userName });
    }
  });
  socket.on('stop_typing', (data) => {
    const { userId, groupId, recipientId } = data || {};
    if (groupId) {
      socket.to(`group:${groupId}`).emit('stop_typing', { userId });
    } else if (recipientId) {
      socket.to(`user:${recipientId}`).emit('stop_typing', { userId });
    }
  });

  // ── Send Message ──────────────────────────────────────────────────
  socket.on('send_message', async (data) => {
    try {
      const { senderId, senderName, content, groupId, recipientId, messageType, imageUrl, fileName } = data;
      if ((!content || !content.trim()) && !imageUrl) return;
      const cleanContent = content ? sanitizeText(content.trim()) : '';

      if (senderId) lastSeen.set(Number(senderId), new Date());
      const result = await pool.query(
        `INSERT INTO messages (sender_id, sender_name, content, message_type, group_id, recipient_id, image_url, file_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, sender_id, sender_name, content, message_type, group_id, recipient_id, image_url, file_name, created_at`,
        [senderId || null, sanitizeText(senderName || 'Anonymous'), cleanContent, messageType || 'user', groupId || null, recipientId || null, imageUrl || null, fileName || null]
      );
      const msg = result.rows[0];

      // Broadcast to room (includes sender so they get the server-assigned id)
      if (groupId) {
        io.to(`group:${groupId}`).emit('receive_message', msg);
      } else if (recipientId) {
        const room = [String(senderId), String(recipientId)].sort().join(':pm');
        io.to(room).emit('receive_message', msg);
      }

      // ── Message Notifications ────────────────────────────────────────
      try {
        if (groupId) {
          const groupResult = await pool.query('SELECT user_id, (SELECT name FROM trading_groups WHERE id = $1) as group_name FROM group_members WHERE group_id = $1', [groupId]);
          const preview = cleanContent.length > 100 ? cleanContent.substring(0, 100) + '…' : cleanContent;
          for (const member of groupResult.rows) {
            if (Number(member.user_id) === Number(senderId)) continue;
            const n = await pool.query(
              `INSERT INTO notifications (user_id, title, body, type, link) VALUES ($1, $2, $3, 'message', $4)
               RETURNING id, user_id, title, body, type, read, link, created_at`,
              [member.user_id, `${sanitizeText(senderName)} in ${member.group_name}`, sanitizeText(preview), `/app/chat?group=${groupId}`]
            );
            io.to(`user:${member.user_id}`).emit('notification', n.rows[0]);
            const { sendPushToUser } = require('./pushService');
            sendPushToUser(member.user_id, n.rows[0]).catch?.(() => {});
          }
        } else if (recipientId) {
          const preview = cleanContent.length > 100 ? cleanContent.substring(0, 100) + '…' : cleanContent;
          const n = await pool.query(
            `INSERT INTO notifications (user_id, title, body, type, link) VALUES ($1, $2, $3, 'message', $4)
             RETURNING id, user_id, title, body, type, read, link, created_at`,
            [recipientId, sanitizeText(senderName), sanitizeText(preview), `/app/chat?person=${senderId}`]
          );
          io.to(`user:${recipientId}`).emit('notification', n.rows[0]);
        }
      } catch (err) {
        console.error('message notification error:', err.message);
      }

      // Stock mention → AI assistant response
      const stockMatch = content.match(/\b(SCOM|EQTY|KCB|EABL|ABSA|SBIC|KLG|BAMB|KPLC|NMG|TOTL|COOP|IMH|LKL|KNRE|CIC|HFCK|STAN|JUB|UMEM|CRAY|OLYM|BAT|KUKZ|NCBA|BOC|CARB|SCBK|DTK|BKG|KEGN|UMME|BRIT|LBTY|SLAM|CTUM|NSE|EVRD|FTGH|UNGA|ARM|PORT|CRWN|TPSE|SCAN|SGL|CGEN|AMAC)\b/i);
      if (stockMatch && groupId) {
        const ticker = stockMatch[0].toUpperCase();
        setTimeout(async () => {
          try {
            const { getSignalForStock } = require('./signalService');
            const signal = await getSignalForStock(ticker).catch(() => null);
            let aiContent = `📊 **${ticker}** — `;
            if (signal && signal.signal) {
              aiContent += `${signal.signal} rating (${signal.confidence || 'N/A'} confidence). `;
              aiContent += signal.reason ? `*${signal.reason}*` : 'Currently under analysis.';
            } else {
              aiContent += 'No signal data available at the moment.';
            }
            const aiResult = await pool.query(
              `INSERT INTO messages (sender_name, content, message_type, group_id)
               VALUES ($1, $2, $3, $4)
               RETURNING id, sender_name, content, message_type, group_id, created_at`,
              ['AI Assistant', aiContent, 'ai', groupId]
            );
            io.to(`group:${groupId}`).emit('receive_message', aiResult.rows[0]);
          } catch (err) {
            console.error('AI message error:', err.message);
          }
        }, 1500);
      }
    } catch (err) {
      console.error('send_message error:', err.message);
    }
  });

  // ── Support Live Chat (User + Staff) ──────────────────────────────
  socket.on('join_support_chat', () => {
    socket.join('support:live');
  });

  socket.on('leave_support_chat', () => {
    socket.leave('support:live');
  });

  // Staff joins their own room to receive all user messages
  socket.on('staff_join', () => {
    socket.join('support:staff');
  });
  socket.on('staff_leave', () => {
    socket.leave('support:staff');
  });

  // User is typing → staff see it
  socket.on('support_typing', () => {
    socket.to('support:staff').emit('support_user_typing', socket.data?.userId || null);
  });
  socket.on('support_stop_typing', () => {
    socket.to('support:staff').emit('support_user_stop_typing', socket.data?.userId || null);
  });

  // Staff is typing → user sees it
  socket.on('staff_typing', ({ userId }) => {
    io.to(`user:${userId}`).emit('support_staff_typing');
  });
  socket.on('staff_stop_typing', ({ userId }) => {
    io.to(`user:${userId}`).emit('support_staff_stop_typing');
  });

  // User sends a support message → staff room gets it, user's own display gets it
  socket.on('send_support_message', async (data) => {
    try {
      const { userId, userName, email, message, isStaff } = data;
      if (!message || !message.trim()) return;
      const cleanMessage = sanitizeText(message.trim());
      if (!cleanMessage) return;
      const result = await pool.query(
        `INSERT INTO support_chat_messages (user_id, user_name, email, message, is_staff)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, user_id, user_name, email, message, is_staff, created_at`,
        [userId || null, sanitizeText(userName || 'Anonymous'), sanitizeText(email || ''), cleanMessage, isStaff || false]
      );
      const msg = result.rows[0];
      if (userId) io.to(`user:${userId}`).emit('support_chat_message', msg);
      io.to('support:staff').emit('support_chat_message', msg);
    } catch (err) {
      console.error('send_support_message error:', err.message);
    }
  });

  // Staff sends a reply → user's room gets it
  socket.on('staff_send_message', async (data) => {
    try {
      const { userId, userName, email, message } = data;
      if (!message || !message.trim() || !userId) return;
      const cleanMessage = sanitizeText(message.trim());
      if (!cleanMessage) return;
      const result = await pool.query(
        `INSERT INTO support_chat_messages (user_id, user_name, email, message, is_staff)
         VALUES ($1, $2, $3, $4, true)
         RETURNING id, user_id, user_name, email, message, is_staff, created_at`,
        [userId, sanitizeText(userName || 'Support Agent'), sanitizeText(email || ''), cleanMessage]
      );
      const msg = result.rows[0];
      io.to(`user:${userId}`).emit('support_chat_message', msg);
      io.to('support:staff').emit('support_chat_message', msg);
    } catch (err) {
      console.error('staff_send_message error:', err.message);
    }
  });
});

// Helper functions
function formatVolume(v) {
  if (!v) return '0';
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(2) + 'K';
  return v.toString();
}

function formatTurnover(t) {
  if (!t) return 'KES 0';
  if (t >= 1e9) return 'KES ' + (t / 1e9).toFixed(2) + 'B';
  if (t >= 1e6) return 'KES ' + (t / 1e6).toFixed(2) + 'M';
  return 'KES ' + t.toLocaleString();
}

let _fxRate = 130;

async function getFxRate() {
  try { _fxRate = await fxService.getRate(); } catch {}
  return _fxRate;
}

function parseVolume(volStr) {
  const num = parseFloat(volStr);
  if (volStr.includes('M')) return num * 1000000;
  if (volStr.includes('K')) return num * 1000;
  return num;
}

async function getPortfolioValue(userId) {
  try {
    const { rows } = await pool.query('SELECT * FROM paper_accounts WHERE user_id = $1', [userId]);
    if (rows.length === 0) return null;
    const account = rows[0];
    const pos = await pool.query(
      'SELECT ticker, shares, avg_cost, market FROM paper_positions WHERE user_id = $1', [userId]
    );
    let nseValue = parseFloat(account.cash_balance);
    let usdValue = parseFloat(account.cash_balance_usd);
    for (const p of pos.rows) {
      const livePrice = await getLivePrice(p.market, p.ticker) || parseFloat(p.avg_cost);
      const val = livePrice * parseFloat(p.shares);
      if (p.market === 'NSE') nseValue += val;
      else usdValue += val;
    }
    const fxRate = await getFxRate();
    const combinedValue = nseValue + usdValue * fxRate;
    const investedValue = pos.rows.reduce((sum, p) => sum + parseFloat(p.avg_cost) * parseFloat(p.shares), 0);
    return { combinedValue, nseValue, usdValue, cashBalance: parseFloat(account.cash_balance), fxRate, investedValue };
  } catch { return null; }
}

async function snapshotPortfolioValue(userId) {
  try {
    const pv = await getPortfolioValue(userId);
    if (!pv) return;
    const invested = pv.investedValue || 0;
    await pool.query(
      `INSERT INTO portfolio_value_history (user_id, total_value, cash_balance, invested_value)
       VALUES ($1, $2, $3, $4)`,
      [userId, Math.round(pv.combinedValue * 100) / 100, Math.round(pv.cashBalance * 100) / 100, Math.round(invested * 100) / 100]
    );
  } catch {}
}

// Real top gainers/losers across the tracked markets, like stockanalysis.com:
//   - Global: Yahoo's predefined day_gainers / day_losers screeners (whole US market)
//   - African: the MyStocks partner /market/movers feed (NSE, NGX, JSE)
// Falls back to the fixed-universe computation in getMarketSnapshot on failure.
async function fetchRealTopMovers() {
  const fmt = (v) => formatVolume(v);

  // Global: stockanalysis.com full-market gainers/losers — includes the
  // micro-cap / low-float movers the Yahoo predefined screeners filter out.
  let global = { gainers: [], losers: [] };
  const mapSA = (x) => {
    const c = Number(x.changePercent) || 0;
    return {
      ticker: x.ticker, symbol: x.ticker, name: x.name,
      price: Number(x.price) || 0, currency: 'USD',
      change: (c >= 0 ? '+' : '') + c.toFixed(2) + '%', changePercent: c, isPositive: c >= 0,
      volume: fmt(Number(x.volume) || 0), rawVolume: Number(x.volume) || 0, marketCap: Number(x.marketCap) || 0, market: 'Global',
    };
  };
  try {
    const saMovers = require('./stockAnalysisMovers');
    const [g, l] = await Promise.all([saMovers.getGainers(30), saMovers.getLosers(30)]);
    if (g.length || l.length) {
      global = { gainers: g.map(mapSA).slice(0, 30), losers: l.map(mapSA).slice(0, 30) };
    }
  } catch (e) { console.warn('[movers] stockanalysis global failed:', e.message); }

  // Always supplement the scrape with Yahoo's predefined screeners (count=50)
  // and de-duplicate. stockanalysis.com's page exposes only ~20 rows, which is
  // not enough for the 20-per-page client pagination to ever move to page 2.
  {
    const yahooScreener = async (scrId) => {
      try {
        const r = await axios.get(
          `https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?formatted=false&scrIds=${scrId}&count=50`,
          { timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0' } }
        );
        return r.data?.finance?.result?.[0]?.quotes || [];
      } catch { return []; }
    };
    const mapYahoo = (x) => {
      const c = Number(x.regularMarketChangePercent) || 0;
      return {
        ticker: x.symbol, symbol: x.symbol, name: x.shortName || x.longName || x.symbol,
        price: Number(x.regularMarketPrice) || 0, currency: 'USD',
        change: (c >= 0 ? '+' : '') + c.toFixed(2) + '%', changePercent: c, isPositive: c >= 0,
        volume: fmt(Number(x.regularMarketVolume) || 0), rawVolume: Number(x.regularMarketVolume) || 0, marketCap: Number(x.marketCap) || 0, market: 'Global',
      };
    };
    const mergeUnique = (base, extra) => {
      const seen = new Set(base.map((x) => x.ticker));
      const out = [...base];
      for (const x of extra) {
        if (!seen.has(x.ticker)) { out.push(x); seen.add(x.ticker); }
      }
      return out;
    };
    const [yG, yL] = await Promise.all([yahooScreener('day_gainers'), yahooScreener('day_losers')]);
    const yGm = yG.map(mapYahoo);
    const yLm = yL.map(mapYahoo);
    global = {
      gainers: mergeUnique(global.gainers, yGm).sort((a, b) => b.changePercent - a.changePercent).slice(0, 30),
      losers: mergeUnique(global.losers, yLm).sort((a, b) => a.changePercent - b.changePercent).slice(0, 30),
    };
  }

  const { listMovers } = require('./mystocksAfricaApi');
  const africa = { nse: { gainers: [], losers: [] }, ngx: { gainers: [], losers: [] }, jse: { gainers: [], losers: [] } };
  const keepStock = (r) => {
    const okType = (!r.assetType || String(r.assetType).toUpperCase() === 'STOCK');
    const notSuspended = !/suspend/i.test(String(r.listingStatus || ''));
    // MyStocks "movers" includes stale/penny rows with effectively no trading
    // (e.g. a +30% "move" on 57 shares). Real movers need real liquidity: keep
    // names with meaningful volume and a sane price. The cleanest junk was
    // 57–5k shares and 0.03-currency listings; 10k shares is a low, safe floor
    // that keeps genuine African small-cap movers (AEG ~18k, XPRS ~41k) while
    // dropping the artifacts.
    const price = Number(r.price) || 0;
    const volume = Number(r.volume) || 0;
    return okType && notSuspended && price >= 0.05 && volume >= 10000;
  };
  for (const ex of ['NSE', 'NGX', 'JSE']) {
    const map = (r) => {
      const c = Number(r.changePct) || 0;
      return {
        ticker: r.ticker, symbol: (ex === 'NSE' ? 'NSE:' : ex + ':') + r.ticker, name: r.name,
        price: Number(r.price) || 0, currency: r.currency,
        change: (c >= 0 ? '+' : '') + c.toFixed(2) + '%', changePercent: c, isPositive: c >= 0,
        volume: fmt(Number(r.volume) || 0), rawVolume: Number(r.volume) || 0, marketCap: 0, market: ex,
      };
    };
    let gRows = [], lRows = [];
    try { gRows = await listMovers(ex); } catch { gRows = []; }
    try { lRows = await listMovers(ex, 'losers'); } catch { lRows = []; }
    africa[ex.toLowerCase()] = {
      gainers: gRows.filter(keepStock).filter(r => (r.changePct || 0) > 0).sort((a, b) => (b.changePct || 0) - (a.changePct || 0)).slice(0, 20).map(map),
      losers: lRows.filter(keepStock).filter(r => (r.changePct || 0) < 0).sort((a, b) => (a.changePct || 0) - (b.changePct || 0)).slice(0, 20).map(map),
    };
  }

  const africaGainers = [...africa.nse.gainers, ...africa.ngx.gainers, ...africa.jse.gainers]
    .sort((a, b) => b.changePercent - a.changePercent);
  const africaLosers = [...africa.nse.losers, ...africa.ngx.losers, ...africa.jse.losers]
    .sort((a, b) => a.changePercent - b.changePercent);

  // The frontend re-sorts by changePercent on its own, so an interleaved list is
  // contradictory (slot #2 could outrank slot #1). Merge every market and sort
  // purely by move size; genuine African names still surface now that the junk
  // micro-caps are filtered out above.
  const combined = {
    gainers: [...global.gainers, ...africaGainers].sort((a, b) => b.changePercent - a.changePercent).slice(0, 50),
    losers: [...global.losers, ...africaLosers].sort((a, b) => a.changePercent - b.changePercent).slice(0, 50),
  };
// Premarket and After Hours use the matching stockanalysis.com tables. If the
  // after-hours scrape is blocked, fall back to real Yahoo v7 post-market prints
  // for the same movers universe and persist the last successful session.
  if (!global.premarket || !global.afterhours) {
    try {
      const saMovers = require('./stockAnalysisMovers');
      const mapRow = (x) => {
        const c = Number(x.changePercent) || 0;
        return {
          ticker: x.ticker, symbol: x.ticker, name: x.name,
          price: Number(x.price) || 0, currency: 'USD',
          change: (c >= 0 ? '+' : '') + c.toFixed(2) + '%', changePercent: c, isPositive: c >= 0,
          volume: fmt(Number(x.volume) || 0), rawVolume: Number(x.volume) || 0, marketCap: Number(x.marketCap) || 0, market: 'Global',
        };
      };
      global.premarket = (await saMovers.getPremarket(30)).map(mapRow);
      global.afterhours = (await saMovers.getAfterHours(30)).map(mapRow);

      if (!global.afterhours.length) {
        const { fetchV7Quotes } = require('./yahooService');
        const baseRows = [...global.gainers, ...global.losers];
        const universe = [...new Set(baseRows.map((r) => r.ticker))];
        const v7 = await fetchV7Quotes(universe);
        const ah = baseRows.map((row) => {
          const q = v7[row.ticker.toUpperCase()];
          if (!q) return null;
          const c = Number(q.postMarketChangePercent) || 0;
          const price = Number(q.postMarketPrice) || 0;
          if (!price) return null;
          const t = row.ticker.toUpperCase();
          return {
            ticker: t, symbol: t, name: row.name || t,
            price, currency: 'USD',
            change: (c >= 0 ? '+' : '') + c.toFixed(2) + '%', changePercent: c, isPositive: c >= 0,
            volume: fmt(Number(q.regularMarketVolume) || Number(row.rawVolume) || 0),
            rawVolume: Number(q.regularMarketVolume) || Number(row.rawVolume) || 0,
            marketCap: Number(q.marketCap) || Number(row.marketCap) || 0,
            market: 'Global',
          };
        }).filter(Boolean).sort((a, b) => b.changePercent - a.changePercent);

        if (ah.length) {
          saMovers._saveAfterHours(ah.map(r => ({ ticker: r.ticker, name: r.name, price: r.price, changePercent: r.changePercent, volume: r.rawVolume, marketCap: r.marketCap })));
          global.afterhours = ah;
        }
      }
    } catch (e) { console.warn('[movers] premarket/afterhours build failed:', e.message); }
  }
  return { global, nse: africa.nse, ngx: africa.ngx, jse: africa.jse, combined, premarket: global.premarket || [], afterhours: global.afterhours || [] };
}

async function getMarketSnapshot() {
  const NSE_TICKERS = ['SCOM', 'EQTY', 'KCB', 'EABL', 'ABSA', 'SBIC', 'KLG', 'OLYM', 'CRAY', 'BAMB', 'UMEM', 'KPLC', 'NMG', 'TOTL', 'STAN', 'COOP', 'JUB', 'KNRE', 'LKL', 'CIC', 'HFCK', 'IMH', 'NCBA', 'BAT', 'KUKZ', 'SASN', 'SCBK', 'KEGN', 'CTUM', 'BRIT', 'CARB', 'KQ', 'PORT', 'WTK', 'KAPC', 'CGEN', 'CABL', 'UMME', 'REA', 'EGAD', 'LBTY', 'SLAM', 'BOC', 'MSC', 'UNGA', 'FTGH', 'TPS', 'HAFR', 'EVRD', 'KPC', 'FMLY'];
  const GLOBAL_TICKERS = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'GOOGL', 'META', 'NFLX', 'JPM', 'V', 'WMT', 'JNJ', 'PG', 'XOM', 'BAC', 'HD', 'DIS', 'CSCO', 'ADBE', 'CRM', 'INTC', 'AMD', 'PYPL', 'UBER', 'SQ', 'MA', 'UNH', 'COST', 'ABBV', 'CVX', 'PFE', 'TMO', 'ORCL', 'IBM', 'QCOM', 'AVGO', 'NKE', 'MRK', 'KO', 'PEP', 'MCD', 'BA', 'C', 'GS', 'MS', 'BK', 'AXP', 'CAT', 'GE', 'HON', 'LMT'];
  const indexSymbols = ['NSE:NSE20', 'NSE:NSEASI', 'NSE:NSE25', 'NSE:NSE10'];  const stockSymbols = [...NSE_TICKERS.map(t => 'NSE:' + t), ...GLOBAL_TICKERS];
  const allQuotes = await getQuotesBatch([...indexSymbols, ...stockSymbols]);
  const indices = indexSymbols.map(symbol => {
    const data = allQuotes[symbol] || { symbol, price: 0, change: 0, changePercent: 0, volume: 0 };
    return {
      name: symbol === 'NSE:NSE20' ? 'NSE 20 Share Index'
        : symbol === 'NSE:NSEASI' ? 'NSE All Share Index'
        : symbol === 'NSE:NSE25' ? 'NSE 25 Share Index' : 'NSE 10 Share Index',
      symbol, currency: 'KES',
      value: parseFloat((data.price || 0).toFixed(2)),
      change: (data.change >= 0 ? '+' : '') + (data.changePercent || 0).toFixed(2) + '%',
      isPositive: data.change >= 0,
      volume: formatVolume(data.volume),
      turnover: formatTurnover(data.volume),
    };
  });
  const stocks = stockSymbols.map(symbol => {
    const data = allQuotes[symbol] || { price: 0, change: 0, changePercent: 0, volume: 0, company_name: '', currency: '' };
    return {
      ticker: symbol.includes(':') ? symbol.split(':')[1] : symbol,
      symbol,
      name: data.company_name || getCompanyName(symbol),
      price: parseFloat((data.price || 0).toFixed(2)),
      currency: data.currency || (symbol.startsWith('NSE:') ? 'KES' : 'USD'),
      change: (data.change >= 0 ? '+' : '') + (data.changePercent || 0).toFixed(2) + '%',
      changePercent: data.changePercent || 0,
      isPositive: data.change >= 0,
      volume: formatVolume(data.volume),
      rawVolume: Number(data.volume) || 0,
      changeAmount: Number.isFinite(Number(data.change)) ? Number(data.change) : null,
      trades: Math.floor((data.volume || 0) / 100).toLocaleString(),
    };
  });
  const nseStocks = stocks.filter(s => s.symbol.startsWith('NSE:'));
  const globalStocks = stocks.filter(s => !s.symbol.startsWith('NSE:'));
  const getMovers = (stockList) => {
    const sorted = [...stockList].sort((a, b) => parseFloat(b.change) - parseFloat(a.change));
    return { gainers: sorted.filter(s => s.isPositive).slice(0, 30), losers: sorted.filter(s => !s.isPositive).reverse().slice(0, 30) };
  };
  const getActive = (stockList) => [...stockList].sort((a, b) => parseVolume(b.volume) - parseVolume(a.volume)).slice(0, 40);
  let realMovers = null;
  try { realMovers = await fetchRealTopMovers(); } catch (e) { console.warn('[movers] real fetch failed:', e.message); }
  const hasReal = realMovers && (realMovers.combined.gainers.length || realMovers.combined.losers.length);
  return {
    indices,
    nse: { active: getActive(nseStocks), movers: hasReal ? realMovers.nse : getMovers(nseStocks) },
    ngx: { movers: hasReal ? realMovers.ngx : { gainers: [], losers: [] } },
    jse: { movers: hasReal ? realMovers.jse : { gainers: [], losers: [] } },
    global: { active: getActive(globalStocks), movers: hasReal ? realMovers.global : getMovers(globalStocks), premarket: realMovers?.premarket || [], afterhours: realMovers?.afterhours || [] },
    active: getActive(stocks),
    movers: hasReal ? realMovers.combined : getMovers(stocks),
    updatedAt: new Date().toISOString(),
  };
}

async function getLivePrice(market, ticker) {
  const { getStockQuote } = require('./marketService');
  const sym = ['NSE', 'NGX', 'JSE'].includes(market) ? `${market}:${ticker}` : ticker;
  try {
    const quote = await Promise.race([
      getStockQuote(sym),
      new Promise(resolve => setTimeout(() => resolve(null), 15000)),
    ]);
    if (quote && quote.price) return quote.price;
  } catch {}
  return null;
}

async function getLiveQuote(market, ticker) {
  const { getStockQuote } = require('./marketService');
  const sym = ['NSE', 'NGX', 'JSE'].includes(market) ? `${market}:${ticker}` : ticker;
  try {
    const quote = await Promise.race([
      getStockQuote(sym),
      new Promise(resolve => setTimeout(() => resolve(null), 15000)),
    ]);
    if (quote && quote.price != null) return { price: quote.price, previousClose: quote.previousClose ?? quote.price };
  } catch {}
  return null;
}

function formatMinutes(minutes) {
  if (minutes == null || minutes <= 0) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function isMarketOpen(market) {
  const now = new Date();
  const day = now.getDay();
  const isWeekend = marketHours.isWeekend(now);

  let currentMinutes, openStart, openEnd, nextOpen, nextClose;

  if (market === 'NSE') {
    // NSE: Mon-Fri 09:30 - 15:00 EAT (UTC+3) — shared with the signal engine.
    currentMinutes = marketHours.eatMinutes(now);
    openStart = marketHours.NSE_OPEN_EAT_MIN;
    openEnd = marketHours.NSE_CLOSE_EAT_MIN;
  } else if (market === 'NGX') {
    // NGX: Mon-Fri 09:30 - 16:00 WAT (UTC+1)
    currentMinutes = marketHours.watMinutes(now);
    openStart = marketHours.NGX_OPEN_WAT_MIN;
    openEnd = marketHours.NGX_CLOSE_WAT_MIN;
  } else if (market === 'JSE') {
    // JSE: Mon-Fri 09:00 - 16:50 SAST (UTC+2)
    currentMinutes = marketHours.sastMinutes(now);
    openStart = marketHours.JSE_OPEN_SAST_MIN;
    openEnd = marketHours.JSE_CLOSE_SAST_MIN;
  } else {
    // US Markets (Global): Mon-Fri 09:30 - 16:00 ET
    currentMinutes = marketHours.etMinutes(now);
    openStart = marketHours.US_OPEN_ET_MIN;
    openEnd = marketHours.US_CLOSE_ET_MIN;
  }

  const isOpen = !isWeekend && currentMinutes >= openStart && currentMinutes < openEnd;

  // Calculate time to next event
  if (isOpen) {
    nextClose = openEnd - currentMinutes;
    nextOpen = null;
  } else if (isWeekend) {
    // Next Monday open (Saturday=6 has 1 intervening day, Sunday=0 has 0)
    nextOpen = (1440 - currentMinutes) + (day === 6 ? 1440 : 0) + openStart;
    nextClose = null;
  } else if (currentMinutes < openStart) {
    // Before market opens today
    nextOpen = openStart - currentMinutes;
    nextClose = null;
  } else {
    // After market closed today, next open is tomorrow (or Monday)
    const daysUntilNext = day === 5 ? 3 : 1;
    nextOpen = (1440 - currentMinutes) + (daysUntilNext - 1) * 1440 + openStart;
    nextClose = null;
  }

  const openLabel = isOpen ? 'Open' : 'Closed';
  const eventLabel = isOpen
    ? `Closes ${formatMinutes(nextClose)}`
    : `Opens ${formatMinutes(nextOpen)}`;

  const openTime = market === 'JSE' ? '9:00 AM' : '9:30 AM';
  const closeTime = market === 'NSE' ? '3:00 PM' : market === 'JSE' ? '4:50 PM' : '4:00 PM';

  return {
    open: isOpen,
    label: openLabel,
    eventLabel,
    timeToClose: isOpen ? nextClose : null,
    timeToOpen: isOpen ? null : nextOpen,
    openTime,
    closeTime,
  };
}

// ===================== API ROUTES =====================

// --- Auth Routes ---

app.post('/api/auth/send-verification-code', verifyTurnstile, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Valid email required' });
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) return res.status(409).json({ error: 'Email already registered' });
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await storeAndSendOtp(email, code, 'email_verify', expiresAt, sendVerificationEmail);
    // In development, Ethereal test account does NOT deliver to real inboxes.
    // Write the OTP to a file and log it prominently so the developer can retrieve it.
    const otpLogLine = `[${new Date().toISOString()}] ${email} verification code: ${code} (expires in 10 min)\n`;
    try {
      const fs = require('fs');
      fs.appendFileSync('./dev-otp.log', otpLogLine);
    } catch {}
    console.log(`\n╔════════════════════════════════════════════════════════════════╗`);
    console.log(`║  DEV OTP for ${email.padEnd(30)}║`);
    console.log(`║  Code: ${code.padEnd(50)}║`);
    console.log(`║  Also written to ./dev-otp.log                               ║`);
    console.log(`╚════════════════════════════════════════════════════════════════╝\n`);
    res.json({ message: 'Verification code sent to email', expiresIn: 600 });
  } catch (error) {
    console.error('send-verification-code error:', error.message);
    res.status(500).json({ error: 'Failed to send verification code' });
  }
});

app.post('/api/auth/verify-email-and-register', verifyTurnstile, async (req, res) => {
  try {
    const { fullName, email, password, code, ref, lat, lng, country } = req.body;
    if (!fullName || !email || !password || !code) return res.status(400).json({ error: 'All fields required' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Invalid email format' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) return res.status(409).json({ error: 'Email already registered' });
    const otpResult = await pool.query(
      'SELECT * FROM otp_codes WHERE email = $1 AND code = $2 AND type = $3 AND used = FALSE AND expires_at > NOW()',
      [email, code, 'email_verify']
    );
    if (otpResult.rows.length === 0) return res.status(401).json({ error: 'Invalid or expired verification code' });
    const hashedPassword = await bcrypt.hash(password, 10);
    const ip = getClientIp(req);
    // Handle referral code
    let referredBy = null;
    if (ref) {
      const affRes = await pool.query(`SELECT id FROM affiliates WHERE referral_code = $1`, [ref.toUpperCase()]);
      if (affRes.rows.length > 0) {
        referredBy = affRes.rows[0].id;
        console.log(`[AFFILIATE] Referral code ${ref} matched affiliate ${referredBy} for new user ${email}`);
      }
    }
    const result = await pool.query(
      'INSERT INTO users (full_name, email, password_hash, is_verified, trial_start_date, referred_by, ip_address) VALUES ($1, $2, $3, TRUE, NOW(), $4, $5) RETURNING id, full_name, email, role, is_verified, trader_type, created_at, subscription_tier, subscription_status, trial_start_date, subscription_end_date, commitment_fee_paid, ip_address',
      [fullName, email, hashedPassword, referredBy, ip]
    );
    // Geo-lookup: prefer manual country, then client-side coordinates, then IP
    if (country) {
      pool.query('UPDATE users SET country = $1 WHERE id = $2', [country, result.rows[0].id])
        .catch(e => console.error('[GEO] Country update failed:', e.message));
    }
    const geoPromise = (lat && lng) ? reverseGeoCode(parseFloat(lat), parseFloat(lng)) : (!country ? geoIpLookup(ip) : null);
    if (geoPromise) {
      geoPromise.then(geo => {
        if (geo) {
          pool.query(
            'UPDATE users SET country = $1, city = $2, region = $3, latitude = $4, longitude = $5 WHERE id = $6',
            [geo.country || country, geo.city, geo.region, geo.latitude, geo.longitude, result.rows[0].id]
          ).catch(e => console.error('[GEO] Update failed:', e.message));
        }
      });
    }
    // Create pending referral record
    if (referredBy) {
      await pool.query(
        `INSERT INTO referrals (affiliate_id, referred_user_id, status)
         VALUES ($1, $2, 'pending')
         ON CONFLICT (referred_user_id) DO NOTHING`,
        [referredBy, result.rows[0].id]
      );
    }
    await pool.query('UPDATE otp_codes SET used = TRUE WHERE id = $1', [otpResult.rows[0].id]);
    await pool.query('INSERT INTO paper_accounts (user_id) VALUES ($1)', [result.rows[0].id]);
    sendWelcomeEmail(email, fullName).catch(err => console.error('[MAILER] Welcome email failed:', err.message));
    emailSequenceService.enrollUserInOnboarding(result.rows[0].id).catch(err => console.error('[EMAIL SEQ] Onboarding enrollment failed:', err.message));
    const token = generateToken(result.rows[0].id);
    const refreshToken = await generateRefreshToken(result.rows[0].id);
    setRefreshCookie(res, refreshToken);
    res.status(201).json({ user: result.rows[0], token });
  } catch (error) {
    console.error('verify-email-and-register error:', error.message);
    res.status(500).json({ error: 'Verification or registration failed' });
  }
});

app.post('/api/auth/register', verifyTurnstile, async (req, res) => {
  try {
    const { fullName, email, password, ref, lat, lng, country } = req.body;
    if (!fullName || !email || !password) return res.status(400).json({ error: 'All fields required' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Invalid email format' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) return res.status(409).json({ error: 'Email already registered' });
    const hashedPassword = await bcrypt.hash(password, 10);
    const ip = getClientIp(req);
    // Handle referral code
    let referredBy = null;
    if (ref) {
      const affRes = await pool.query(`SELECT id FROM affiliates WHERE referral_code = $1`, [ref.toUpperCase()]);
      if (affRes.rows.length > 0) {
        referredBy = affRes.rows[0].id;
        console.log(`[AFFILIATE] Referral code ${ref} matched affiliate ${referredBy} for new user ${email}`);
      }
    }
    const result = await pool.query(
      'INSERT INTO users (full_name, email, password_hash, trial_start_date, referred_by, ip_address) VALUES ($1, $2, $3, NOW(), $4, $5) RETURNING id, full_name, email, role, created_at, subscription_tier, subscription_status, trial_start_date, ip_address',
      [fullName, email, hashedPassword, referredBy, ip]
    );
    // Geo-lookup: prefer manual country, then client-side coordinates, then IP
    if (country) {
      pool.query('UPDATE users SET country = $1 WHERE id = $2', [country, result.rows[0].id])
        .catch(e => console.error('[GEO] Country update failed:', e.message));
    }
    const geoPromise2 = (lat && lng) ? reverseGeoCode(parseFloat(lat), parseFloat(lng)) : (!country ? geoIpLookup(ip) : null);
    if (geoPromise2) {
      geoPromise2.then(geo => {
        if (geo) {
          pool.query(
            'UPDATE users SET country = $1, city = $2, region = $3, latitude = $4, longitude = $5 WHERE id = $6',
            [geo.country || country, geo.city, geo.region, geo.latitude, geo.longitude, result.rows[0].id]
          ).catch(e => console.error('[GEO] Update failed:', e.message));
        }
      });
    }
    // Create pending referral record
    if (referredBy) {
      await pool.query(
        `INSERT INTO referrals (affiliate_id, referred_user_id, status)
         VALUES ($1, $2, 'pending')
         ON CONFLICT (referred_user_id) DO NOTHING`,
        [referredBy, result.rows[0].id]
      );
    }
    await pool.query('INSERT INTO paper_accounts (user_id) VALUES ($1)', [result.rows[0].id]);
    sendWelcomeEmail(email, fullName).catch(err => console.error('[MAILER] Welcome email failed:', err.message));
    emailSequenceService.enrollUserInOnboarding(result.rows[0].id).catch(err => console.error('[EMAIL SEQ] Onboarding enrollment failed:', err.message));
    const token = generateToken(result.rows[0].id);
    const refreshToken = await generateRefreshToken(result.rows[0].id);
    setRefreshCookie(res, refreshToken);
    res.status(201).json({ user: result.rows[0], token });
  } catch (error) {
    console.error('Register error:', error && error.stack ? error.stack : error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// ─── Rate limiting for login ───
const loginAttempts = new Map();
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 60 * 1000; // 1 minute
const LOGIN_BAN_MS = 15 * 60 * 1000; // 15 minute lockout
function getClientIp(req) {
  // 1. Cloudflare sends the real IP in CF-Connecting-IP
  const cf = req.headers['cf-connecting-ip'];
  if (cf && cf !== 'unknown') return cf.trim();
  // 2. x-forwarded-for — standard proxy header
  const xff = req.headers['x-forwarded-for'];
  if (xff) {
    // Format: "client, proxy1, proxy2" — first entry is the real client
    const ip = xff.split(',')[0]?.trim();
    if (ip && ip !== 'unknown' && !ip.startsWith('10.') && !ip.startsWith('172.16.') && !ip.startsWith('192.168.')) return ip;
  }
  // 3. x-real-ip — used by Nginx & some hosting platforms
  const xri = req.headers['x-real-ip'];
  if (xri && xri !== 'unknown') return xri.trim();
  // 4. Express req.ip (respects trust proxy setting)
  return req.ip || req.connection?.remoteAddress || 'unknown';
}

async function geoIpLookup(ip) {
  if (!ip || ip === 'unknown' || ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return null;
  // Try ip-api.com first (no API key needed, accurate for most regions)
  try {
    const res = await axios.get(`http://ip-api.com/json/${ip}`, { timeout: 3000 });
    if (res.data && res.data.status === 'success') {
      return {
        country: res.data.country || null,
        city: res.data.city || null,
        region: res.data.regionName || null,
        latitude: res.data.lat || null,
        longitude: res.data.lon || null,
      };
    }
  } catch { /* fall through */ }
  // Fallback to ipapi.co
  try {
    const res = await axios.get(`https://ipapi.co/${ip}/json/`, { timeout: 3000 });
    if (res.data && res.data.error !== true) {
      return {
        country: res.data.country_name || null,
        city: res.data.city || null,
        region: res.data.region || null,
        latitude: res.data.latitude || null,
        longitude: res.data.longitude || null,
      };
    }
    return null;
  } catch { return null; }
}

async function reverseGeoCode(lat, lng) {
  if (lat == null || lng == null) return null;
  try {
    const res = await axios.get(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&addressdetails=1`, {
      timeout: 5000,
      headers: { 'User-Agent': 'StocksIntels/1.0' },
    });
    if (res.data && res.data.address) {
      const a = res.data.address;
      return {
        country: a.country || null,
        city: a.city || a.town || a.village || a.municipality || null,
        region: a.state || a.region || null,
        latitude: lat,
        longitude: lng,
      };
    }
    return null;
  } catch { return null; }
}

function checkLoginRateLimit(email, ip) {
  const key = email.toLowerCase();
  const now = Date.now();
  let entry = loginAttempts.get(key);
  if (!entry) { entry = { ip, count: 0, firstAttempt: now, bannedUntil: 0 }; loginAttempts.set(key, entry); }
  // Cleanup old entries periodically
  if (loginAttempts.size > 10000) {
    for (const [k, v] of loginAttempts) {
      if (now - v.firstAttempt > LOGIN_BAN_MS) loginAttempts.delete(k);
    }
  }
  if (entry.bannedUntil > now) return { blocked: true, remaining: 0, banExpires: entry.bannedUntil };
  // Reset window if past window
  if (now - entry.firstAttempt > LOGIN_WINDOW_MS) { entry.count = 0; entry.firstAttempt = now; }
  entry.count++;
  const remaining = LOGIN_MAX_ATTEMPTS - entry.count;
  if (entry.count > LOGIN_MAX_ATTEMPTS) {
    entry.bannedUntil = now + LOGIN_BAN_MS;
    return { blocked: true, remaining: 0, banExpires: entry.bannedUntil };
  }
  return { blocked: false, remaining, banExpires: 0 };
}
async function logAdminAction(adminId, email, action, ip, userAgent, details, success) {
  try {
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, email, action, ip_address, user_agent, details, success)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [adminId, email, action, ip, userAgent, details ? JSON.stringify(details) : null, success]
    );
  } catch {}
}

async function logUserActivity(userId, email, fullName, action, details, ip) {
  try {
    const r = await pool.query(
      `INSERT INTO user_activity_log (user_id, email, full_name, action, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
      [userId, email, fullName, action, details ? JSON.stringify(details) : null, ip]
    );
    const row = r.rows[0];
    io.to('support:staff').emit('user_activity', {
      id: row.id,
      user_id: userId,
      email,
      full_name: fullName,
      action,
      details: details || null,
      created_at: row.created_at
    });
  } catch {}
}

// General OTP login (for React frontend)
app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Valid email required' });
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await storeAndSendOtp(email, code, 'login', expiresAt, sendOtpEmail);
    if (process.env.NODE_ENV !== 'production') console.log(`[DEV-OTP] ${email} login code: ${code}`);
    res.json({ message: 'OTP sent to email', expiresIn: 600 });
  } catch (error) {
    console.error('send-otp error:', error.message);
    res.status(500).json({ error: 'Failed to send OTP' });
  }
});

app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) return res.status(400).json({ error: 'Email and code required' });
    const result = await pool.query(
      'SELECT * FROM otp_codes WHERE email = $1 AND code = $2 AND type = $3 AND used = FALSE AND expires_at > NOW()',
      [email, code, 'login']
    );
    if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid or expired OTP' });
    await pool.query('UPDATE otp_codes SET used = TRUE WHERE id = $1', [result.rows[0].id]);
    let userResult = await pool.query('SELECT id, full_name, email, role, trader_type, is_verified, created_at, subscription_tier, subscription_status, trial_start_date, subscription_end_date FROM users WHERE email = $1', [email]);
    if (userResult.rows.length === 0) {
      userResult = await pool.query(
        'INSERT INTO users (full_name, email, password_hash, is_verified, trial_start_date) VALUES ($1, $2, $3, TRUE, NOW()) RETURNING id, full_name, email, role, trader_type, is_verified, created_at, trial_start_date, subscription_end_date, commitment_fee_paid',
        [email, email, 'otp_only']
      );
      await pool.query('INSERT INTO paper_accounts (user_id) VALUES ($1)', [userResult.rows[0].id]);
    }
    const user = userResult.rows[0];
    const token = generateToken(user.id);
    const refreshToken = await generateRefreshToken(user.id);
    setRefreshCookie(res, refreshToken);
    logUserActivity(user.id, email, user.full_name, 'login', null, req.ip);
    res.json({ user, token });
  } catch (error) {
    console.error('verify-otp error:', error.message);
    res.status(500).json({ error: 'OTP verification failed' });
  }
});

// Password-verified OTP login (frontend default): verify credentials, then email OTP
app.post('/api/auth/login-request-otp', verifyTurnstile, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const ip = getClientIp(req);
    const ua = req.headers['user-agent'] || '';
    const limit = checkLoginRateLimit(email, ip);
    if (limit.blocked) {
      const banSecs = Math.ceil((limit.banExpires - Date.now()) / 1000);
      await logAdminAction(null, email, 'login_blocked', ip, ua, { reason: 'rate_limit', banSecs }, false);
      return res.status(429).json({ error: `Too many attempts. Try again in ${banSecs}s.`, code: 'RATE_LIMITED', banExpires: limit.banExpires });
    }
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      await logAdminAction(null, email, 'login_failed', ip, ua, { reason: 'user_not_found' }, false);
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      await logAdminAction(user.id, email, 'login_failed', ip, ua, { reason: 'wrong_password', remaining: limit.remaining - 1 }, false);
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const recentOtp = await pool.query(
      "SELECT 1 FROM otp_codes WHERE email = $1 AND type = 'login_password' AND expires_at > NOW() AND created_at > NOW() - INTERVAL '60 seconds' LIMIT 1",
      [email]
    );
    if (recentOtp.rows.length) return res.json({ message: 'A login code was just sent. Please check your inbox and wait a minute before requesting another.', expiresIn: 600, cooldown: true });
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await storeAndSendOtp(email, code, 'login_password', expiresAt, sendOtpEmail);
    if (process.env.NODE_ENV !== 'production') console.log(`[DEV-OTP] ${email} login code: ${code}`);
    res.json({ message: 'OTP sent to email', expiresIn: 600 });
  } catch (error) {
    console.error('login-request-otp error:', error && error.stack ? error.stack : error);
    res.status(500).json({ error: 'Failed to send login OTP' });
  }
});

app.post('/api/auth/login-verify-otp', async (req, res) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) return res.status(400).json({ error: 'Email and code required' });
    const result = await pool.query(
      'SELECT * FROM otp_codes WHERE email = $1 AND code = $2 AND type = $3 AND used = FALSE AND expires_at > NOW()',
      [email, code, 'login_password']
    );
    if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid or expired OTP' });
    await pool.query('UPDATE otp_codes SET used = TRUE WHERE id = $1', [result.rows[0].id]);
    const userResult = await pool.query(
      'SELECT id, full_name, email, role, trader_type, is_verified, created_at, subscription_tier, subscription_status, trial_start_date, subscription_end_date FROM users WHERE email = $1',
      [email]
    );
    if (userResult.rows.length === 0) return res.status(401).json({ error: 'User not found' });
    const user = userResult.rows[0];
    if (!user.subscription_tier) user.subscription_tier = 'free';
    if (!user.trial_start_date) user.trial_start_date = user.created_at;
    const token = generateToken(user.id);
    const refreshToken = await generateRefreshToken(user.id);
    setRefreshCookie(res, refreshToken);
    const ip = getClientIp(req);
    await logUserActivity(user.id, email, user.full_name, 'login', null, ip);
    loginAttempts.delete(email.toLowerCase());
    res.json({ user, token });
  } catch (error) {
    console.error('login-verify-otp error:', error && error.stack ? error.stack : error);
    res.status(500).json({ error: 'OTP verification failed' });
  }
});

app.post('/api/auth/login', verifyTurnstile, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const ip = getClientIp(req);
    const ua = req.headers['user-agent'] || '';
    // Rate limit check
    const limit = checkLoginRateLimit(email, ip);
    if (limit.blocked) {
      const banSecs = Math.ceil((limit.banExpires - Date.now()) / 1000);
      await logAdminAction(null, email, 'login_blocked', ip, ua, { reason: 'rate_limit', banSecs }, false);
      return res.status(429).json({ error: `Too many attempts. Try again in ${banSecs}s.`, code: 'RATE_LIMITED', banExpires: limit.banExpires });
    }
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      await logAdminAction(null, email, 'login_failed', ip, ua, { reason: 'user_not_found' }, false);
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      await logAdminAction(user.id, email, 'login_failed', ip, ua, { reason: 'wrong_password', remaining: limit.remaining - 1 }, false);
      return res.status(401).json({ error: 'Invalid credentials' });
    }
const { password_hash, ...safeUser } = user;
    if (!safeUser.subscription_tier) safeUser.subscription_tier = 'free';
    if (!safeUser.trial_start_date) safeUser.trial_start_date = safeUser.created_at;
    // Admin logins via OTP only; this endpoint is for regular app users
    const token = generateToken(user.id);
    const refreshToken = await generateRefreshToken(user.id);
    setRefreshCookie(res, refreshToken);
    // Log successful login
    if (user.role === 'admin') {
      await logAdminAction(user.id, email, 'login_success', ip, ua, null, true);
    }
    await logUserActivity(user.id, email, user.full_name, 'login', null, ip);
    // Reset rate limit on success
    loginAttempts.delete(email.toLowerCase());
    res.json({ user: safeUser, token });
  } catch (error) {
    console.error('Login error:', error && error.stack ? error.stack : error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Admin logout — blacklists token client-side, logs the action
app.post('/api/admin/logout', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const ip = getClientIp(req);
    const ua = req.headers['user-agent'] || '';
    await logAdminAction(req.user.id, req.user.email, 'logout', ip, ua, null, true);
    res.json({ message: 'Logged out' });
  } catch { res.json({ message: 'Logged out' }); }
});

// --- Refresh token & Logout ---
app.post('/api/auth/refresh', async (req, res) => {
  try {
    const rawToken = req.cookies?.refresh_token;
    if (!rawToken) return res.status(401).json({ error: 'No refresh token', code: 'NO_REFRESH_TOKEN' });
    const { verifyRefreshToken } = require('./auth');
    const userId = await verifyRefreshToken(rawToken);
    if (!userId) return res.status(401).json({ error: 'Invalid or expired refresh token', code: 'INVALID_REFRESH_TOKEN' });
    const token = generateToken(userId);
    const userResult = await pool.query(
      'SELECT id, full_name, email, role, trader_type, is_verified, subscription_tier, subscription_status, trial_start_date, subscription_end_date, commitment_fee_paid FROM users WHERE id = $1',
      [userId]
    );
    if (userResult.rows.length === 0) return res.status(401).json({ error: 'User not found', code: 'USER_NOT_FOUND' });
    res.json({ user: userResult.rows[0], token });
  } catch (error) {
    console.error('[AUTH] Refresh error:', error.message);
    res.status(401).json({ error: 'Refresh failed', code: 'REFRESH_FAILED' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const rawToken = req.cookies?.refresh_token;
    if (rawToken) {
      await revokeRefreshTokenByHash(rawToken);
    }
    clearRefreshCookie(res);
    res.json({ message: 'Logged out' });
  } catch (error) {
    console.error('[AUTH] Logout error:', error.message);
    res.json({ message: 'Logged out' });
  }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    res.json({ user: req.user });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- OTP & Password Reset ---
app.post('/api/auth/forgot-password', verifyTurnstile, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Valid email required' });
    const exists = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (exists.rows.length === 0) return res.status(404).json({ error: 'No account with this email' });
    // Cooldown: don't fire another reset code within 60s (prevents bursts that get the sender blocked).
    const recentReset = await pool.query(
      "SELECT 1 FROM otp_codes WHERE email = $1 AND type = 'password_reset' AND expires_at > NOW() AND created_at > NOW() - INTERVAL '60 seconds' LIMIT 1",
      [email]
    );
    if (recentReset.rows.length) return res.json({ message: 'A reset code was just sent. Please check your inbox and wait a minute before requesting another.', expiresIn: 900, cooldown: true });
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await storeAndSendOtp(email, code, 'password_reset', expiresAt, sendResetCode);
    res.json({ message: 'Reset code sent to email', expiresIn: 900 });
  } catch (error) {
    console.error('forgot-password error:', error.message);
    res.status(500).json({ error: 'Failed to send reset code' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { email, code, newPassword } = req.body;
    if (!email || !code || !newPassword) return res.status(400).json({ error: 'Email, code, and new password required' });
    if (newPassword.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    const result = await pool.query(
      'SELECT * FROM otp_codes WHERE email = $1 AND code = $2 AND type = $3 AND used = FALSE AND expires_at > NOW()',
      [email, code, 'password_reset']
    );
    if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid or expired reset code' });
    await pool.query('UPDATE otp_codes SET used = TRUE WHERE id = $1', [result.rows[0].id]);
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE email = $2', [hashedPassword, email]);
    res.json({ message: 'Password reset successful' });
  } catch (error) {
    console.error('reset-password error:', error.message);
    res.status(500).json({ error: 'Password reset failed' });
  }
});

// --- Subscription Check Middleware ---
async function requireActiveSubscription(req, res, next) {
  try {
    // If JWT auth is present, use req.user.id
    let userId = req.user?.id;
    // Fallback for legacy requests (should be removed once frontend uses JWT everywhere)
    if (!userId) {
      userId = req.query.userId || req.body.userId || req.headers['x-user-id'];
      if (!userId) {
        const fullPath = req.originalUrl || req.url || req.path;
        const pathMatch = fullPath.match(/\/users\/(\d+)/);
        if (pathMatch) userId = pathMatch[1];
      }
    }
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required', code: 'NO_USER_ID' });
    }
    const result = await pool.query(
      'SELECT subscription_tier, subscription_status, trial_start_date FROM users WHERE id = $1',
      [userId]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'User not found', code: 'USER_NOT_FOUND' });
    }
    const { subscription_tier, subscription_status, trial_start_date } = result.rows[0];
    const hasPaid = subscription_status === 'active' && subscription_tier !== 'free' && subscription_tier !== null;
    const isFreeTier = subscription_tier === 'free' && subscription_status === 'active';
    const inTrial = trial_start_date && (Date.now() - new Date(trial_start_date).getTime()) < 7 * 24 * 60 * 60 * 1000;
    if (!hasPaid && !isFreeTier && !inTrial) {
      return res.status(403).json({
        error: 'Active subscription required. Please subscribe to continue using the app.',
        code: 'SUBSCRIPTION_REQUIRED',
        subscription_tier: subscription_tier || 'free',
        subscription_status: subscription_status || 'inactive'
      });
    }
    next();
  } catch (error) {
    console.error('requireActiveSubscription error:', error.message);
    res.status(500).json({ error: 'Failed to verify subscription status' });
  }
}

// --- Activity Logging ---

app.post('/api/activity/log', async (req, res) => {
  try {
    const { userId, action, details } = req.body;
    if (!userId || !action) return res.status(400).json({ error: 'userId and action required' });
    if (!['page_view', 'signal_view', 'watchlist_add', 'watchlist_remove', 'search', 'news_read', 'portfolio_view', 'settings_change', 'logout'].includes(action)) {
      return res.status(400).json({ error: 'Invalid action type' });
    }
    const user = await pool.query('SELECT email, full_name FROM users WHERE id = $1', [userId]);
    if (!user.rows.length) return res.status(404).json({ error: 'User not found' });
    await logUserActivity(userId, user.rows[0].email, user.rows[0].full_name, action, details, req.ip);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Stock Tracking Routes (for conversion prompts) ---

app.post('/api/stock-tracking/view', authenticateToken, async (req, res) => {
  try {
    const { ticker } = req.body;
    if (!ticker) return res.status(400).json({ error: 'ticker required' });
    const userId = req.user.userId;
    await pool.query(
      `INSERT INTO user_stock_views (user_id, ticker, viewed_date)
       VALUES ($1, $2, CURRENT_DATE)
       ON CONFLICT (user_id, ticker, viewed_date) DO NOTHING`,
      [userId, ticker.toUpperCase()]
    );
    res.json({ ok: true });
  } catch (error) {
    // Non-critical tracking; degrade gracefully instead of 500
    res.json({ ok: true });
  }
});

app.get('/api/stock-tracking/consecutive-days', authenticateToken, async (req, res) => {
  try {
    const { ticker } = req.query;
    if (!ticker) return res.status(400).json({ error: 'ticker query param required' });
    const userId = req.user.userId;
    const result = await pool.query(`
      SELECT viewed_date, COUNT(*) OVER () as total_days,
             viewed_date = CURRENT_DATE as viewed_today
      FROM user_stock_views
      WHERE user_id = $1 AND ticker = $2
        AND viewed_date >= CURRENT_DATE - INTERVAL '5 days'
      ORDER BY viewed_date DESC
    `, [userId, ticker.toUpperCase()]);
    const days = result.rows.map(r => r.viewed_date);
    let consecutiveCount = 0;
    for (let i = 0; i < days.length; i++) {
      const expectedDate = new Date();
      expectedDate.setDate(expectedDate.getDate() - i);
      const dayStr = expectedDate.toISOString().split('T')[0];
      if (new Date(days[i]).toISOString().split('T')[0] === dayStr) {
        consecutiveCount++;
      } else {
        break;
      }
    }
    const user = await pool.query('SELECT subscription_tier, subscription_status FROM users WHERE id = $1', [userId]);
    const isFreeUser = !user.rows[0] || user.rows[0].subscription_tier === 'free';
    res.json({
      ticker: ticker.toUpperCase(),
      consecutiveDays: consecutiveCount,
      qualifiesForPrompt: consecutiveCount >= 3 && isFreeUser,
      viewedToday: result.rows.some(r => {
        const today = new Date().toISOString().split('T')[0];
        return new Date(r.viewed_date).toISOString().split('T')[0] === today;
      }),
    });
  } catch (error) {
    res.json({ ticker: req.query.ticker ? String(req.query.ticker).toUpperCase() : null, consecutiveDays: 0, qualifiesForPrompt: false, viewedToday: false });
  }
});

app.post('/api/stock-tracking/dismiss-prompt', authenticateToken, async (req, res) => {
  try {
    const { ticker } = req.body;
    const userId = req.user.userId;
    await pool.query(
      `INSERT INTO user_dismissed_prompts (user_id, prompt_type, ticker)
       VALUES ($1, 'consecutive_view', $2)
       ON CONFLICT (user_id, prompt_type, ticker) DO NOTHING`,
      [userId, ticker ? ticker.toUpperCase() : null]
    );
    res.json({ ok: true });
  } catch (error) {
    res.json({ ok: true });
  }
});

app.get('/api/stock-tracking/prompt-status', authenticateToken, async (req, res) => {
  try {
    const { ticker } = req.query;
    const userId = req.user.userId;
    if (!ticker) return res.json({ dismissed: false });
    const result = await pool.query(
      `SELECT id FROM user_dismissed_prompts
       WHERE user_id = $1 AND prompt_type = 'consecutive_view' AND ticker = $2`,
      [userId, ticker.toUpperCase()]
    );
    res.json({ dismissed: result.rows.length > 0 });
  } catch (error) {
    res.json({ dismissed: false });
  }
});

// --- Support Routes ---

const FAQ_ITEMS = [
  { question: "How do I reset my password?", answer: "Click 'Forgot password?' on the login page, enter your email, and follow the instructions sent to your inbox. The reset code expires in 15 minutes.", category: "account" },
  { question: "How do I start trading on the paper account?", answer: "Navigate to the Portfolio page and you'll see your paper trading account with KES 1,000,000 in virtual funds. Use the Trade panel to buy/sell stocks.", category: "trading" },
  { question: "Why are some stock prices not loading?", answer: "Market data comes from third-party APIs that have rate limits. If you see stale data, wait a few minutes and refresh. NSE stocks update during market hours (9:30 AM - 3:00 PM EAT).", category: "data" },
  { question: "What markets do you support?", answer: "We cover the Nairobi Securities Exchange (NSE) with 22+ stocks, plus major US exchanges (NYSE, NASDAQ) for global equities, bonds, and ETFs.", category: "markets" },
  { question: "How do AI trading signals work?", answer: "Our signal engine analyzes technical indicators (RSI, MACD, moving averages), market sentiment, and fundamental data to generate Buy/Hold/Sell signals with confidence scores.", category: "signals" },
  { question: "Can I connect a real brokerage account?", answer: "Go to Settings > Brokers to connect supported brokers. Currently we support interactive brokers integration. More brokers coming soon.", category: "account" },
  { question: "How do I create and join groups?", answer: "Go to the Chat & Groups page and click 'Create Group' or browse existing groups. Groups allow you to share signals, discuss trades, and collaborate.", category: "social" },
  { question: "Why does the screener show different results?", answer: "The screener filters stocks based on your selected criteria (market cap, sector, price, technical signals). Broader criteria return more results.", category: "data" },
  { question: "How does the dashboard work?", answer: "Your **Dashboard** shows your portfolio value, market indices (NSE 20, S&P 500), sector performance, top gainers/losers, watchlist stocks, AI signals distribution, market sentiment pulse bars, and a news ticker. It's your command center for everything happening in the markets.", category: "dashboard" },
  { question: "How do I use the portfolio page?", answer: "The **Portfolio** page displays all your holdings across NSE and global markets with real-time valuations. You'll see allocation pie charts, performance vs benchmarks (NSE 20, S&P 500), realized/unrealized P&L, trade history, portfolio statements, and AI-powered rebalancing recommendations.", category: "portfolio" },
  { question: "How do paper trading orders work?", answer: "On the **Portfolio** page, use the Trade panel to place buy/sell orders. You get KES 1,000,000 in virtual funds. You can set market or limit prices, track open positions, view your trade history, and even reset the account to start over. Perfect for practicing without real money!", category: "trading" },
  { question: "How do I use the watchlist?", answer: "Go to **Watchlist** from the sidebar. Type a stock name or ticker in the search bar to add it. Your watchlist shows live prices, price changes, and signal overlays. You can set target prices and remove stocks anytime.", category: "dashboard" },
  { question: "What is the stock screener?", answer: "The **Stock Screener** (in Markets > Stocks) lets you filter stocks by market (NSE, NYSE, NASDAQ), sector, price range, change %, volume, P/E ratio, dividend yield, AI score, and signal type. Results update in real-time with table and grid views.", category: "markets" },
  { question: "What exchanges do you cover?", answer: "We cover **NSE** (Nairobi Securities Exchange), **NYSE** (New York Stock Exchange), **NASDAQ**, **LSE** (London), **JSE** (Johannesburg), **GSE** (Ghana), **NGX** (Nigeria), **TSE** (Tokyo), and **HKEX** (Hong Kong). Browse them under Markets > Stocks > Exchanges.", category: "markets" },
  { question: "How do I read trading signals?", answer: "Each signal shows: **Type** (Intraday, Swing, Long Term), **Rating** (Strong Buy to Strong Sell), **Confidence** (0-100%), **Entry price**, **Stop-loss**, **Target 1 & 2**, and **Risk/Reward** ratio. The signal also includes fundamental, technical, growth, and balance sheet analysis plus news sentiment.", category: "signals" },
  { question: "What are the signal types?", answer: "We have **Intraday** (same-day trades), **Swing Trade** (multi-day to weeks), and **Long Term** (months to years) signals. Each is rated Strong Buy, Buy, Accumulate, Hold, Sell, or Strong Sell with a confidence percentage.", category: "signals" },
  { question: "How does the AI signal engine work?", answer: "Our engine scores stocks on multiple dimensions: **Technical** (RSI, MACD, SMA trends), **Fundamental** (PE vs sector, EV/EBITDA, dividend yield), **Growth** (revenue, EPS, margins, FCF), **Balance Sheet** (D/E ratio, current ratio, ROE, Altman Z-score), **Insider Activity**, and **News Sentiment** via NLP. All combined into a final recommendation.", category: "signals" },
  { question: "How do I use the chat and groups feature?", answer: "Go to **Chat & Groups** from the sidebar. You'll find public group chat rooms like 'nse-traders', 'safaricom', 'banking', 'tech-picks', and more. Join a room to discuss trades with others. You can also send direct messages to other users and create your own trading groups.", category: "social" },
  { question: "How do I create a group?", answer: "On the **Groups** page, click 'Create Group'. Give it a name, description, and topic (General, Trading, Finance, Technology, Telecom, Income). Other users can find and join your group.", category: "social" },
  { question: "How do I find and follow people?", answer: "The **People** page lets you browse all traders. View profiles with trader type (Value, Growth, Day Trader, Analyst), expertise, top picks, and follower counts. Click 'Follow' to get updates. You can also start a direct message from their profile.", category: "social" },
  { question: "How do I view a stock's detailed analysis?", answer: "Click on any stock symbol or search for it. The **Stock Analysis** page shows interactive price charts (1D to ALL), real-time quote, AI signal with scores, technical indicators (RSI, MACD, SMA, ATR, Bollinger Bands), and fundamental details (market cap, PE ratio, dividend yield, day range, volume).", category: "stocks" },
  { question: "What bonds are available?", answer: "We track **Government bonds** (Kenya & US), **Infrastructure bonds**, **Corporate bonds**, and **Treasury Bills** (91, 182, 364-day). Each shows coupon rate, YTM, maturity date, price, and credit rating. The **Bonds** page also shows a yield curve comparing Kenya vs US.", category: "markets" },
  { question: "What ETFs do you cover?", answer: "Browse **ETFs** by category. Each shows expense ratio, AUM, dividend yield, price, and change. The page highlights top gainers/losers and largest AUM funds. Filter by market and category.", category: "markets" },
  { question: "How does the news section work?", answer: "The **News** page aggregates financial news from multiple sources with sentiment analysis (positive/negative/neutral). Filter by All, NSE, Global, Positive, or Negative. News auto-refreshes every 60 seconds. Each article shows related stock mentions.", category: "news" },
  { question: "How do I view financial reports?", answer: "The **Financials** page lets you search any company to view their **Income Statement**, **Balance Sheet**, **Cash Flow Statement**, **Key Metrics** (PE, PB, ROE, EPS), and **Dividend History**. Data comes from SimFin, Yahoo Finance, and SEC Edgar filings.", category: "stocks" },
  { question: "What settings can I change?", answer: "In **Settings** you can: edit your profile (name, email, phone, bio, location, trader type, experience level), manage notification preferences (price alerts, signals, news, portfolio, chat), toggle appearance (dark mode, compact view), change your password, and set privacy controls.", category: "account" },
  { question: "How do notifications work?", answer: "You'll receive notifications for new trading signals, price alerts, and system updates. The bell icon in the header shows unread count. Click to view all, mark individual as read, or mark all read. Real-time updates arrive via WebSocket.", category: "account" },
  { question: "How do I connect a broker?", answer: "Go to **Settings > Brokers** to connect real brokerage accounts. Supported: Alpaca, Interactive Brokers (IBKR), MetaTrader 5, OANDA, Tradier, and manual entry for African brokers like AIB-AXYS and Hisa. Credentials are encrypted with AES-256-GCM.", category: "account" },
  { question: "What subscription plans are available?", answer: "We offer **Core** ($9.83/mo or $79/year) to understand the market, **Pro** ($19.78/mo or $159/year) to research better with advanced fundamentals, insider activity, thesis and risk analysis, and **Premium** ($49.63/mo or $399/year) to operate like a serious investor with AI multi-market screening, cross-market intelligence and human analyst research. Yearly billing saves 33%+. Start a 7-day trial for just $1. Pay via M-Pesa or card.", category: "account" },
  { question: "How do M-Pesa payments work?", answer: "On the subscription page, select M-Pesa as your payment method. Enter your M-Pesa phone number and you'll receive an STK push prompt on your phone. Confirm the payment and your subscription activates immediately.", category: "account" },
  { question: "What is the AI Insights page?", answer: "**AI Insights** is a conversational AI analyst. Ask questions like 'Analyze Safaricom trend', 'Best NSE momentum stocks', or 'Outlook for banking sector'. It responds with data-driven market analysis.", category: "signals" },
  { question: "How does sector analysis work?", answer: "The **Sectors** page shows performance by sector/industry with bar charts. Filter by NSE or Global markets. Each sector shows leading stocks, sentiment indicators, and volume analysis.", category: "markets" },
  { question: "What is the earnings calendar?", answer: "The **Earnings Calendar** shows upcoming earnings reports with dates, estimated vs actual EPS, surprise percentage, and market cap. Navigate by month to see what's coming up.", category: "stocks" },
  { question: "How do I view analyst ratings?", answer: "The **Top Analysts** page lists analyst firms with their stock ratings and target prices. See rating distribution (Strong Buy through Sell) for each stock. Track historical recommendation performance.", category: "signals" },
  { question: "What technical indicators are available?", answer: "Each stock's analysis page includes **RSI** (Relative Strength Index), **MACD** (Moving Average Convergence Divergence), **SMA** (Simple Moving Average), **ATR** (Average True Range), and **Bollinger Bands**. These help identify trends, momentum, and volatility.", category: "stocks" },
  { question: "How do I use the support ticket system?", answer: "On the **Support Center** page, go to the 'Contact Us' tab and fill out the ticket form with your email, subject, category, priority, and message. Track your ticket status in the 'My Tickets' tab. You'll get updates as staff responds.", category: "support" },
  { question: "How do I browse stocks by industry?", answer: "Go to **Markets > Stocks > Industries**. Stocks are grouped by industry/sector showing average change, volume, and AI score per industry. Searchable and sortable.", category: "markets" },
  { question: "What are top stocks?", answer: "The **Top Stocks** page ranks stocks by AI score, volume, and other performance metrics. Visual indicators show top performers with trophy/award badges. Great for discovering the best opportunities.", category: "signals" },
  { question: "How do I use the market movers?", answer: "The **Markets** page shows top gainers and losers for both NSE and Global markets. Each mover shows the stock name, price, change percentage, and volume. Updated in real-time during market hours.", category: "markets" },
  { question: "How do I track my portfolio performance?", answer: "Your **Portfolio** page shows an interactive area chart comparing your performance against NSE 20 and S&P 500 benchmarks. Below that, your holdings table shows each position with current value, P&L, and allocation percentage.", category: "portfolio" },
  { question: "What is the market pulse?", answer: "The **Market Pulse** shows AI-generated sentiment scores for NSE and Global markets. You'll see bearish/neutral/bullish indicators, leading sectors, and an AI market summary with confidence scores. Visible on both the Dashboard and Markets pages.", category: "markets" },
  { question: "How does portfolio rebalancing work?", answer: "Our AI analyzes your current holdings and suggests rebalancing trades to optimize your allocation. Access this from your Portfolio page via the 'AI Advice & Rebalancing' section. It considers your risk profile and current market conditions.", category: "portfolio" },
  { question: "Can I export my portfolio data?", answer: "The **Portfolio** page offers statements including trade history, account summary, and performance reports. You can view detailed breakdowns of realized/unrealized gains, fees, and allocation.", category: "portfolio" },
  { question: "How do I update notification preferences?", answer: "Go to **Settings > Notifications**. Toggle alerts for: price alerts, trading signals, market news, portfolio updates, and chat messages. Changes apply immediately.", category: "account" },
  { question: "How do I change my password?", answer: "Go to **Settings > Security**. Enter your current password and new password. Must be at least 8 characters. You'll also receive a confirmation email.", category: "account" },
  { question: "Is dark mode available?", answer: "Yes! Go to **Settings > Appearance** and toggle Dark Mode. You can also enable Compact View for a denser layout. Your preference is saved across sessions.", category: "account" },
  { question: "How do I see what other traders are doing?", answer: "The **People** page shows trader profiles with their trader type, expertise, and top picks. Follow traders to track their activity. You can also see online status and start direct conversations.", category: "social" },
  { question: "How do I start a direct message?", answer: "Go to **Chat & Groups** and search for a user, or go to **People** and click on a trader's profile. From there you can send a direct message. You can also click the chat icon next to their name anywhere in the app.", category: "social" },
  { question: "What is the NSE market schedule?", answer: "The **NSE** trades Monday to Friday, 9:30 AM to 3:00 PM East Africa Time (EAT). Closed on weekends and Kenyan public holidays. The **Dashboard** shows live market status (Open/Closed).", category: "markets" },
  { question: "What is the US market schedule?", answer: "**US markets** (NYSE, NASDAQ) trade Monday to Friday, 9:30 AM to 4:00 PM Eastern Time (ET). Pre-market 4:00-9:30 AM, after-hours 4:00-8:00 PM. Closed on US public holidays.", category: "markets" },
  { question: "How does the AI chat assistant work?", answer: "The **AI Chat Assistant** on the AI Insights page uses natural language understanding to answer your market questions. Try asking 'Analyze Safaricom trend', 'Best NSE momentum stocks', or 'What is the outlook for the banking sector?'", category: "signals" },
  { question: "How do I register an account?", answer: "Click 'Sign Up' on the login page, enter your name, email, and password. You'll receive a verification email. Once verified, you can start using the app with a free trial.", category: "account" },
  { question: "What is the forex rate?", answer: "The app uses real-time KES/USD exchange rates for cross-currency portfolio valuation. You can check current rates on the Markets page. FX data updates throughout the day.", category: "markets" },
];

app.get('/api/support/faq', (req, res) => {
  const { category } = req.query;
  let items = FAQ_ITEMS;
  if (category && category !== 'all') items = items.filter(i => i.category === category);
  res.json(items);
});

app.post('/api/support/tickets', async (req, res) => {
  try {
    const { email, subject, category, priority, message } = req.body;
    if (!email || !subject || !message) return res.status(400).json({ error: 'Email, subject, and message required' });
    const ticket = await pool.query(
      'INSERT INTO support_tickets (email, subject, category, priority) VALUES ($1, $2, $3, $4) RETURNING *',
      [email, subject, category || 'general', priority || 'normal']
    );
    await pool.query(
      'INSERT INTO support_messages (ticket_id, sender, message) VALUES ($1, $2, $3)',
      [ticket.rows[0].id, email, message]
    );
    res.status(201).json(ticket.rows[0]);
  } catch (error) {
    console.error('create-ticket error:', error.message);
    res.status(500).json({ error: 'Failed to create ticket' });
  }
});

app.get('/api/support/tickets', async (req, res) => {
  try {
    const { email } = req.query;
    if (!email) return res.status(400).json({ error: 'Email required' });
    const tickets = await pool.query(
      'SELECT * FROM support_tickets WHERE email = $1 ORDER BY updated_at DESC',
      [email]
    );
    res.json(tickets.rows);
  } catch (error) {
    console.error('get-tickets error:', error.message);
    res.status(500).json({ error: 'Failed to fetch tickets' });
  }
});

app.get('/api/support/tickets/:id', async (req, res) => {
  try {
    const ticket = await pool.query('SELECT * FROM support_tickets WHERE id = $1', [req.params.id]);
    if (ticket.rows.length === 0) return res.status(404).json({ error: 'Ticket not found' });
    const messages = await pool.query('SELECT * FROM support_messages WHERE ticket_id = $1 ORDER BY created_at ASC', [req.params.id]);
    res.json({ ...ticket.rows[0], messages: messages.rows });
  } catch (error) {
    console.error('get-ticket error:', error.message);
    res.status(500).json({ error: 'Failed to fetch ticket' });
  }
});

app.post('/api/support/tickets/:id/messages', async (req, res) => {
  try {
    const { sender, message } = req.body;
    if (!sender || !message) return res.status(400).json({ error: 'Sender and message required' });
    const ticket = await pool.query('SELECT * FROM support_tickets WHERE id = $1', [req.params.id]);
    if (ticket.rows.length === 0) return res.status(404).json({ error: 'Ticket not found' });
    const msg = await pool.query(
      'INSERT INTO support_messages (ticket_id, sender, message) VALUES ($1, $2, $3) RETURNING *',
      [req.params.id, sender, message]
    );
    await pool.query('UPDATE support_tickets SET updated_at = CURRENT_TIMESTAMP, status = CASE WHEN status = $1 THEN $2 ELSE status END WHERE id = $3',
      ['closed', 'open', req.params.id]);
    res.status(201).json(msg.rows[0]);
  } catch (error) {
    console.error('reply-ticket error:', error.message);
    res.status(500).json({ error: 'Failed to reply' });
  }
});

app.patch('/api/support/tickets/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    const valid = ['open', 'in_progress', 'resolved', 'closed'];
    if (!valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const ticket = await pool.query(
      'UPDATE support_tickets SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *',
      [status, req.params.id]
    );
    if (ticket.rows.length === 0) return res.status(404).json({ error: 'Ticket not found' });
    res.json(ticket.rows[0]);
  } catch (error) {
    console.error('update-ticket-status error:', error.message);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

// --- Support Chat Routes ---
app.get('/api/support/chat/messages', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const userId = req.query.userId;
    if (userId && !isNaN(parseInt(userId))) {
      const result = await pool.query(
        'SELECT * FROM support_chat_messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
        [parseInt(userId), limit]
      );
      res.json(result.rows.reverse());
    } else {
      const result = await pool.query(
        'SELECT * FROM support_chat_messages ORDER BY created_at DESC LIMIT $1',
        [limit]
      );
      res.json(result.rows.reverse());
    }
  } catch (error) {
    console.error('support-chat-messages error:', error.message);
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
});

app.post('/api/support/chat/messages', async (req, res) => {
  try {
    const { userId, userName, email, message } = req.body;
    if (!message || !message.trim()) return res.status(400).json({ error: 'Message required' });
    const result = await pool.query(
      `INSERT INTO support_chat_messages (user_id, user_name, email, message, is_staff)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, user_name, email, message, is_staff, created_at`,
      [userId || null, userName || 'Anonymous', email || '', message.trim(), false]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('support-chat-post error:', error.message);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// --- Support Chat: Active conversations & per-user messages ---
app.get('/api/support/chats/active', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT DISTINCT ON (scm.user_id)
        scm.user_id, scm.user_name, scm.email,
        scm.message AS last_message,
        scm.created_at AS last_activity
      FROM support_chat_messages scm
      WHERE scm.user_id IS NOT NULL
        AND scm.created_at > NOW() - INTERVAL '24 hours'
      ORDER BY scm.user_id, scm.created_at DESC
    `);
    const active = result.rows.sort((a, b) => new Date(b.last_activity) - new Date(a.last_activity));
    res.json(active);
  } catch (error) {
    console.error('active-chats error:', error.message);
    res.status(500).json({ error: 'Failed to fetch active chats' });
  }
});

app.get('/api/support/chats/:userId/messages', async (req, res) => {
  try {
    const { userId } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    const result = await pool.query(
      `SELECT * FROM support_chat_messages
       WHERE user_id = $1
       ORDER BY created_at ASC
       LIMIT $2`,
      [userId, limit]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('user-chat-messages error:', error.message);
    res.status(500).json({ error: 'Failed to fetch messages' });
  }
});

// ── Support Chatbot ──────────────────────────────────────────────────────

/** Knowledge base entries: { keywords[], answer, category } */
const KNOWLEDGE_BASE = [
  {
    keywords: ['password', 'reset', 'forgot', 'change password', 'lost password', 'can\'t login', 'can\'t sign in'],
    answer: 'Click **"Forgot password?"** on the login page, enter your email, and follow the reset link sent to your inbox. The code expires in **15 minutes**. If you don\'t see it, check your spam folder.',
    category: 'account',
  },
  {
    keywords: ['register', 'sign up', 'create account', 'new account', 'join'],
    answer: 'Click **"Sign Up"** on the login page, enter your name, email, and password. After submitting, check your email for a verification link. Once verified, you can log in and start exploring the platform.',
    category: 'account',
  },
  {
    keywords: ['login', 'sign in', 'log in', 'can\'t login', 'can\'t sign in'],
    answer: 'Enter your email and password on the **Login** page. If you forgot your password, click "Forgot password?" to reset it. Still having trouble? Clear your browser cache and try again.',
    category: 'account',
  },
  {
    keywords: ['profile', 'edit profile', 'update profile', 'change name', 'change email', 'bio', 'avatar', 'trader type'],
    answer: 'Go to **Settings** to update your profile: name, email, phone, bio, location, trader type (Value, Growth, Day Trader, Analyst), and experience level. Changes save instantly.',
    category: 'account',
  },
  {
    keywords: ['settings', 'preferences', 'appearance', 'dark mode', 'compact view', 'theme'],
    answer: '**Settings** lets you: edit your profile, manage notification preferences, toggle **Dark Mode** or **Compact View**, change your password, and control privacy settings. Go to Settings from the sidebar.',
    category: 'account',
  },
  {
    keywords: ['notification', 'alert', 'bell', 'price alert', 'signal alert', 'mark read', 'unread'],
    answer: 'The **bell icon** in the header shows your unread notifications. You get alerts for new signals, price movements, and system updates. Click any notification to go to the relevant page. Go to **Settings > Notifications** to customize which alerts you receive.',
    category: 'account',
  },
  {
    keywords: ['subscription', 'plan', 'pricing', 'upgrade', 'downgrade', 'starter', 'pro', 'enterprise', 'institutional', 'premium', 'cost', 'price', 'monthly', 'free'],
    answer: 'Plans: **Core** ($9.83/mo or $79/year) to understand the market, **Pro** ($19.78/mo or $159/year) to research better with advanced fundamentals, insider activity, thesis and risk analysis, and **Premium** ($49.63/mo or $399/year) to operate like a serious investor with AI multi-market screening, cross-market intelligence and human analyst research. Yearly billing saves 33%+. Start a 7-day trial for just $1. Pay via **M-Pesa** or **card**.',
    category: 'account',
  },
  {
    keywords: ['mpesa', 'm-pesa', 'mobile money', 'payment', 'pay', 'stk push', 'phone payment'],
    answer: 'To pay with **M-Pesa**: go to the subscription page, select M-Pesa, enter your phone number. You\'ll receive an **STK push prompt** on your phone. Confirm the payment and your subscription activates instantly. M-Pesa is available for Kenyan users.',
    category: 'account',
  },
  {
    keywords: ['card payment', 'credit card', 'debit card', 'paypal', 'visa', 'mastercard'],
    answer: 'Pay with **PayPal** via our secure checkout. You will be redirected to PayPal to complete your payment using your PayPal balance or credit/debit card. Your subscription activates instantly upon confirmation.',
    category: 'account',
  },
  {
    keywords: ['paper trading', 'virtual trading', 'practice trading', 'demo account', 'paper account', 'start trading', 'virtual money', 'fake money', 'simulation'],
    answer: 'Go to **Portfolio** to access your paper trading account with **KES 1,000,000** (or USD 10,000) in virtual funds. Use the **Trade panel** to buy and sell stocks at market prices. Track open positions, trade history, and realized P&L. You can **reset** the account anytime to start fresh.',
    category: 'trading',
  },
  {
    keywords: ['paper buy', 'paper sell', 'place order', 'paper order', 'market order', 'limit order', 'paper trade'],
    answer: 'On the **Portfolio** page, use the Trade panel: select Buy or Sell, enter the stock symbol, quantity, and order type (Market or Limit). Market orders execute at the current price. Limit orders execute only at your specified price. Your paper account starts with KES 1,000,000.',
    category: 'trading',
  },
  {
    keywords: ['paper reset', 'reset paper account', 'start over', 'reset portfolio', 'reset trading'],
    answer: 'On the **Portfolio** page, there\'s a "Reset Account" button for your paper trading account. This resets your balance to the initial KES 1,000,000 (or USD 10,000), closes all positions, and clears trade history. Use it to start fresh.',
    category: 'trading',
  },
  {
    keywords: ['market hours', 'trading hours', 'market open', 'market close', 'when does market open', 'when does market close', 'nse hours', 'nse schedule', 'us market hours'],
    answer: '**NSE:** Mon-Fri, 9:30 AM - 3:00 PM EAT\n**US Markets (NYSE/NASDAQ):** Mon-Fri, 9:30 AM - 4:00 PM ET\n**Pre-market:** 4:00-9:30 AM ET\n**After-hours:** 4:00-8:00 PM ET\nBoth closed on weekends and public holidays. Check the **Dashboard** for live market status.',
    category: 'markets',
  },
  {
    keywords: ['signal', 'trading signal', 'ai signal', 'buy signal', 'sell signal', 'how do signals work', 'signal type', 'signal confidence'],
    answer: 'Our **AI signal engine** scores stocks on: **Technical** (RSI, MACD, SMA trends), **Fundamental** (PE, EV/EBITDA, dividend yield), **Growth** (revenue, EPS, margins), **Balance Sheet** (D/E, ROE, Altman Z), **Insider Activity**, and **News Sentiment**. Each signal shows: Type (Intraday/Swing/Long Term), Rating (Strong Buy to Strong Sell), Confidence (0-100%), Entry, Stop-loss, Targets 1 & 2, and Risk/Reward ratio. View all on the **Signals** page.',
    category: 'signals',
  },
  {
    keywords: ['signal types', 'intraday', 'swing trade', 'long term', 'strong buy', 'accumulate', 'strong sell', 'hold'],
    answer: 'Signals are categorized by **timeframe**: Intraday (same day), Swing Trade (days to weeks), Long Term (months to years). Each has a **rating**: Strong Buy, Buy, Accumulate, Hold, Sell, or Strong Sell, plus a **confidence percentage** (0-100%).',
    category: 'signals',
  },
  {
    keywords: ['ai insights', 'ai chat', 'ai analyst', 'ask ai', 'chat with ai', 'ai assistant', 'conversation ai'],
    answer: '**AI Insights** is a conversational AI that answers your market questions in natural language. Try: "Analyze Safaricom trend", "Best NSE momentum stocks", "Outlook for banking sector", or "What stocks are trending today?" Access it from the sidebar.',
    category: 'signals',
  },
  {
    keywords: ['group', 'chat group', 'trading group', 'create group', 'join group', 'leave group', 'room', 'channel'],
    answer: 'Go to **Chat & Groups** to browse public trading rooms like nse-traders, safaricom, banking, tech-picks, dividend-hunters, and day-traders. Click "Create Group" to start your own. Set a topic (General, Trading, Finance, etc.) so others can find you.',
    category: 'social',
  },
  {
    keywords: ['direct message', 'dm', 'private message', 'pm', 'chat user', 'message trader'],
    answer: 'Start a **direct message** by going to a user\'s profile on the **People** page and clicking "Send Message". Or use the Chat page to search for a user. Real-time messaging with typing indicators and online status.',
    category: 'social',
  },
  {
    keywords: ['people', 'trader', 'follow', 'unfollow', 'trader directory', 'find traders', 'top traders', 'expert'],
    answer: 'The **People** page lists all traders with their profile type (Value, Growth, Day Trader, Analyst), expertise, top picks, and follower count. Click **Follow** to track someone\'s activity. You can also see who\'s online and start conversations.',
    category: 'social',
  },
  {
    keywords: ['broker', 'connect broker', 'real account', 'brokerage', 'interactive brokers', 'ibkr', 'alpaca', 'oanda', 'tradier', 'mt5', 'metatrader', 'aib', 'axys', 'hisa'],
    answer: 'Connect real brokerage accounts in **Settings > Brokers**. Supported: **Alpaca** (US API trading), **Interactive Brokers**, **MetaTrader 5**, **OANDA** (forex/CFDs), **Tradier**, and **manual entry** for African brokers like AIB-AXYS and Hisa. Credentials are encrypted with **AES-256-GCM** for security. You can sync positions, balances, and trade history.',
    category: 'account',
  },
  {
    keywords: ['stock', 'stocks', 'ticker', 'symbol', 'price', 'quote', 'company', 'search stock', 'find stock'],
    answer: 'Search any stock by **ticker** (e.g., SCOM, AAPL, NSE:EQTY) or **company name**. The **Stock Analysis** page shows: interactive price charts, real-time quote, AI signal, technical indicators (RSI, MACD, SMA, ATR, Bollinger Bands), and fundamentals (market cap, PE, dividend yield). Browse all stocks on the **Markets** or **Stocks** pages.',
    category: 'stocks',
  },
  {
    keywords: ['technical analysis', 'rsi', 'macd', 'sma', 'moving average', 'atr', 'bollinger', 'indicator', 'chart'],
    answer: 'Each stock\'s **Analysis** page includes: **RSI** (Relative Strength Index) for overbought/oversold, **MACD** for trend direction, **SMA** (Simple Moving Average), **ATR** (Average True Range) for volatility, and **Bollinger Bands** for price ranges. Charts are interactive with 1D/1W/1M/3M/6M/1Y/5Y/ALL timeframes.',
    category: 'stocks',
  },
  {
    keywords: ['financials', 'income statement', 'balance sheet', 'cash flow', 'key metrics', 'pe ratio', 'pb ratio', 'roe', 'eps', 'dividend history', 'financial report'],
    answer: 'The **Financials** page gives you access to: **Income Statement**, **Balance Sheet**, **Cash Flow Statement**, **Key Metrics** (P/E, P/B, ROE, EPS, EV/EBITDA), and **Dividend History** with frequency and yield. Data from SimFin, Yahoo Finance, and SEC Edgar filings.',
    category: 'stocks',
  },
  {
    keywords: ['earnings', 'earnings calendar', 'upcoming earnings', 'eps', 'earnings report', 'quarterly', 'surprise'],
    answer: 'The **Earnings Calendar** shows upcoming earnings reports with dates, estimated vs actual EPS, surprise percentage, market cap, and revenue. Navigate by month to see what\'s coming up.',
    category: 'stocks',
  },
  {
    keywords: ['analyst', 'analyst rating', 'analyst target', 'top analysts', 'rating', 'target price', 'strong buy', 'outperform'],
    answer: 'The **Top Analysts** page lists analyst firms with their stock ratings (Strong Buy through Sell) and target prices. See rating distribution and historical performance for each firm.',
    category: 'signals',
  },
  {
    keywords: ['data', 'price not loading', 'stale data', 'rate limit', 'refresh', 'not updating', 'delayed'],
    answer: 'Market data comes from **third-party APIs** with rate limits. If data appears stale, wait a few minutes and refresh the page. NSE stocks update during market hours (9:30 AM - 3:00 PM EAT). US stocks update during US hours. The system caches data for 60 seconds to reduce API calls.',
    category: 'data',
  },
  {
    keywords: ['portfolio', 'holdings', 'pnl', 'performance', 'return', 'balance', 'portfolio value', 'my stocks', 'allocation'],
    answer: 'Your **Portfolio** page is your command center: view all holdings with real-time values, allocation pie chart, performance vs NSE 20 and S&P 500 benchmarks, realized/unrealized P&L, trade history, portfolio statements, and **AI-powered rebalancing** recommendations. Values in KES with live FX conversion.',
    category: 'portfolio',
  },
  {
    keywords: ['portfolio rebalance', 'ai advice', 'rebalance', 'ai portfolio', 'portfolio advice'],
    answer: 'The **AI Portfolio Advice & Rebalancing** section on your Portfolio page analyzes your current holdings and suggests optimization trades. It considers your risk profile, current allocation, and market conditions to recommend better diversification.',
    category: 'portfolio',
  },
  {
    keywords: ['portfolio statement', 'portfolio report', 'trade history', 'statement', 'report'],
    answer: 'Your **Portfolio** page includes statements showing: complete trade history, account summary, realized/unrealized gains breakdown, fees, and performance metrics over time.',
    category: 'portfolio',
  },
  {
    keywords: ['screener', 'stock screener', 'filter stocks', 'screen stocks', 'filter', 'criteria'],
    answer: 'The **Stock Screener** (Markets > Stocks > Screener) filters by: market (NSE, NYSE, NASDAQ), sector, price range, change %, volume, P/E ratio, dividend yield, AI score, and signal type. Results in table or grid view with real-time updates.',
    category: 'markets',
  },
  {
    keywords: ['dashboard', 'home', 'overview', 'main page', 'command center'],
    answer: 'Your **Dashboard** is your command center. It shows: portfolio value summary, NSE & global indices, sector performance, portfolio vs benchmarks chart, top gainers/losers, watchlist stocks, AI signal distribution bar, market sentiment pulse, and a news ticker. Real-time updates via WebSocket.',
    category: 'dashboard',
  },
  {
    keywords: ['watchlist', 'track stock', 'follow stock', 'add to watchlist', 'remove from watchlist', 'target price'],
    answer: 'Go to **Watchlist** from the sidebar. Search for stocks to add. Each shows: live price, change %, and signal overlay. You can set target prices and remove stocks anytime. Your watchlist also appears on the Dashboard.',
    category: 'dashboard',
  },
  {
    keywords: ['market', 'markets', 'market activity', 'market overview', 'market summary', 'market status', 'market movers', 'gainers', 'losers'],
    answer: 'The **Markets** page shows real-time activity for NSE and Global markets: market status (open/closed), total turnover, volume, share indices, top gainers/losers, sector performance, AI market summary, and sentiment. Dual-pane view for NSE + US/Global.',
    category: 'markets',
  },
  {
    keywords: ['nse', 'nairobi', 'kenya', 'nse market', 'nse stocks', 'nairobi securities exchange'],
    answer: 'The **NSE** (Nairobi Securities Exchange) section tracks 22+ Kenyan stocks including Safaricom, Equity Bank, KCB, and more. See real-time prices, market status, turnover, top movers, sector performance, and AI market summary. NSE trades Mon-Fri, 9:30 AM - 3:00 PM EAT.',
    category: 'markets',
  },
  {
    keywords: ['global market', 'us market', 'nyse', 'nasdaq', 'sp500', 's&p', 'dow', 'ftse', 'international'],
    answer: '**Global markets** covered: NYSE, NASDAQ, LSE, JSE, GSE, NGX, TSE, HKEX. Real-time quotes, indices (S&P 500, NASDAQ, FTSE 100, etc.), and market status for US markets with pre-market and after-hours data.',
    category: 'markets',
  },
  {
    keywords: ['sector', 'industry', 'sector performance', 'sector analysis', 'sector breakdown'],
    answer: 'The **Sectors** page shows performance by sector/industry with bar charts. Filter by NSE or Global. Each sector displays leading stocks, sentiment indicators, and volume analysis. Great for spotting which industries are hot.',
    category: 'markets',
  },
  {
    keywords: ['market pulse', 'sentiment', 'market sentiment', 'bullish', 'bearish', 'market mood'],
    answer: '**Market Pulse** shows AI-generated sentiment scores (bearish/neutral/bullish) for NSE and Global markets. Includes leading sector identification, confidence scores, and an AI-generated market summary text. Visible on Dashboard and Markets pages.',
    category: 'markets',
  },
  {
    keywords: ['bonds', 'treasury', 'government bond', 'corporate bond', 'infrastructure bond', 'tbill', 't-bill', 'yield', 'ytm', 'coupon'],
    answer: 'The **Bonds** page covers: **Government bonds** (Kenya & US), **Infrastructure bonds**, **Corporate bonds**, and **Treasury Bills** (91, 182, 364-day). Each shows coupon rate, YTM, maturity date, price, and credit rating. View the **yield curve** comparing Kenya vs US 10-year. Market access info included.',
    category: 'markets',
  },
  {
    keywords: ['etf', 'exchange traded fund', 'etf categories', 'expense ratio', 'aum', 'etf browser'],
    answer: 'Browse **ETFs** by category on the ETFs page. Each ETF shows: expense ratio, AUM, dividend yield, price, and change %. Top gainers/losers and largest AUM funds highlighted.',
    category: 'markets',
  },
  {
    keywords: ['news', 'financial news', 'market news', 'stock news', 'news sentiment', 'breaking news', 'headlines'],
    answer: 'The **News** page aggregates financial news from multiple sources. Filter by: All, NSE, Global, Positive, or Negative sentiment. Articles show headline, excerpt, source, timestamp, sentiment badge, and related stocks. Auto-refresh every 60 seconds. Search within news too.',
    category: 'news',
  },
  {
    keywords: ['support', 'help', 'support center', 'faq', 'question', 'help page'],
    answer: 'The **Support Center** has everything you need: **FAQ** with common questions, **Ticket System** to submit and track support requests, **Live Chat** to talk to support staff in real-time, and me — your **AI Assistant**! I can answer most questions instantly.',
    category: 'support',
  },
  {
    keywords: ['ticket', 'support ticket', 'submit ticket', 'create ticket', 'my tickets', 'track ticket'],
    answer: 'On the **Support Center > Contact Us** tab, fill in your email, subject, category, priority, and message to create a ticket. Track its status in **My Tickets** tab. Staff will respond and update the status as they work on your issue.',
    category: 'support',
  },
  {
    keywords: ['exchange', 'stock exchange', 'listings', 'nse listing', 'nyse listing', 'nasdaq listing', 'lse'],
    answer: 'Browse stocks by exchange under **Markets > Stocks > Exchanges**. Covered exchanges: **NSE** (Nairobi), **NYSE**, **NASDAQ**, **LSE** (London), **JSE** (Johannesburg), **GSE** (Ghana), **NGX** (Nigeria), **TSE** (Tokyo), **HKEX** (Hong Kong). Each shows listed companies, trading status, and market cap.',
    category: 'markets',
  },
  {
    keywords: ['industries', 'industry performance', 'stock sectors', 'group by industry'],
    answer: 'Under **Markets > Stocks > Industries**, stocks are grouped by industry/sector. Each group shows average change, volume, and AI score. Searchable and sortable to find the best performing industries.',
    category: 'markets',
  },
  {
    keywords: ['top stocks', 'best stocks', 'top rated', 'top performers', 'award', 'ranking'],
    answer: 'The **Top Stocks** page ranks stocks by AI score, volume, and performance metrics. Trophy/award badges highlight top performers. Great for discovering the best investment opportunities.',
    category: 'signals',
  },
  {
    keywords: ['portfolio broker', 'broker connection', 'sync broker', 'broker sync', 'import holdings'],
    answer: 'Connect your real brokerage accounts in **Settings > Brokers** to automatically sync holdings, positions, balances, and trade history. Supported: Alpaca, IBKR, MT5, OANDA, Tradier, plus manual entry. Data encrypted with AES-256-GCM.',
    category: 'portfolio',
  },
  {
    keywords: ['security', 'password', 'change password', 'privacy', 'data', 'encryption', 'safe', 'secure'],
    answer: 'Your security matters. Passwords are **bcrypt-hashed**, broker credentials are **AES-256-GCM encrypted**, and all API communication uses JWT authentication. Rate limiting protects against abuse. You can control data visibility in **Settings > Privacy**.',
    category: 'account',
  },
  {
    keywords: ['forex', 'fx', 'currency', 'exchange rate', 'kes usd', 'dollar rate', 'shilling rate'],
    answer: 'The app uses real-time **KES/USD** exchange rates for cross-currency portfolio valuation. Check current rates on the **Markets** page. FX data updates throughout the day from multiple providers.',
    category: 'markets',
  },
  {
    keywords: ['top gainers', 'top losers', 'movers', 'gainers', 'losers', 'biggest movers', 'active stocks'],
    answer: 'The **Markets** page shows top gainers and losers for both NSE and Global markets. Each stock shows name, price, change %, and volume. Updated in real-time during market hours.',
    category: 'markets',
  },
  {
    keywords: ['indices', 'nse 20', 'nse 25', 'sp500', 's&p 500', 'nasdaq', 'dow jones', 'ftse 100', 'market index'],
    answer: 'Track major indices: **NSE 20**, **NSE 25**, **S&P 500**, **NASDAQ Composite**, **Dow Jones**, **FTSE 100**, and more. All visible on the **Dashboard** and **Markets** pages with real-time values and changes.',
    category: 'markets',
  },
  {
    keywords: ['indices all', 'all indices', 'nse index', 'global index', 'index values'],
    answer: 'We track indices across all covered markets. View them grouped by NSE and Global on the Dashboard and Markets pages. Each shows current value, change, and change percentage.',
    category: 'markets',
  },
  {
    keywords: ['health', 'status', 'is it working', 'server status', 'api status'],
    answer: 'The system is operational. Market data updates in real-time during trading hours. If you notice any issues, check your internet connection or try refreshing the page. For persistent problems, submit a support ticket.',
    category: 'data',
  },
  {
    keywords: ['dark mode', 'theme', 'appearance', 'light mode', 'compact view', 'display settings'],
    answer: 'Go to **Settings > Appearance** to toggle **Dark Mode** on/off. You can also enable **Compact View** for a denser layout that shows more information on screen. Your preference is saved across sessions.',
    category: 'account',
  },
  {
    keywords: ['privacy', 'private', 'visibility', 'share data', 'personal info', 'data control'],
    answer: 'Manage your privacy in **Settings > Privacy**. Control: profile visibility, portfolio visibility, analytics sharing, and data usage preferences. Your broker credentials are always encrypted.',
    category: 'account',
  },
  {
    keywords: ['forgot password', 'cannot login', 'can\'t sign in', 'lost access'],
    answer: 'Click **"Forgot password?"** on the login page. Enter your registered email and you\'ll receive a password reset link. The link expires in **15 minutes**. If you still can\'t access your account, contact support.',
    category: 'account',
  },
  {
    keywords: ['guide', 'how to', 'how do i', 'tutorial', 'walkthrough', 'getting started', 'beginner'],
    answer: 'I\'m here to help! You can ask me about any feature. Try:\n• "How do I use the stock screener?"\n• "How do I track my portfolio?"\n• "How do trading signals work?"\n• "How do I connect a broker?"\n• "How does paper trading work?"\n\nOr navigate the sidebar to explore the app at your own pace.',
    category: 'general',
  },
];

const ESCALATE_KEYWORDS = ['human', 'agent', 'talk to human', 'talk to person', 'speak to human', 'real person', 'support staff', 'escalate', 'transfer to', 'representative'];

/** Score a query against a knowledge entry — strict whole-word matching only */
function scoreQuery(q, entry) {
  const qWords = new Set(q.split(/\s+/).filter(w => w.length > 2));
  let score = 0;
  for (const keyword of entry.keywords) {
    if (q.includes(keyword)) {
      // Full phrase match = high score
      score += keyword.length * 4;
    } else {
      // Whole-word exact matches only
      const kwWords = keyword.split(/\s+/);
      for (const w of kwWords) {
        if (w.length > 2 && qWords.has(w)) {
          score += w.length * 2;
        }
      }
    }
  }
  return score;
}

app.post('/api/support/chatbot', async (req, res) => {
  try {
    const { message } = req.body;
    if (!message || !message.trim()) {
      return res.json({ answer: 'Hi! How can I help you today?', escalated: false });
    }
    const q = message.toLowerCase().trim();

    // Check escalation (phrase or whole-word match)
    if (ESCALATE_KEYWORDS.some(k => {
      if (k.includes(' ')) return q.includes(k);
      return new RegExp('\\b' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(q);
    })) {
      return res.json({ answer: 'Sure! Let me connect you with a human support agent.', escalated: true });
    }

    // Greetings & general conversation
    const greetings = ['hello', 'hi', 'hey', 'greetings', 'good morning', 'good afternoon', 'good evening', 'sup', 'yo', 'howdy'];
    if (greetings.some(g => q.includes(g) && !q.includes('trading'))) {
      return res.json({
        answer: 'Hello! 👋 How can I help you today? You can ask me about:\n\n• **Stocks** — "What is Safaricom stock price?"\n• **Market** — "Market overview" or "NSE status"\n• **Account** — "How to reset my password?"\n• **Trading** — "What are trading signals?"\n\nOr type **"talk to human"** to speak with a support agent.',
        escalated: false,
      });
    }
    if (q.includes('thanks') || q.includes('thank you') || q.includes('thanks!') || q === 'ok' || q === 'okay' || q === 'great' || q === 'cool' || q.includes('thank')) {
      return res.json({ answer: 'You\'re welcome! 😊 Is there anything else I can help you with?', escalated: false });
    }
    if (q.includes('bye') || q.includes('goodbye') || q.includes('see you')) {
      return res.json({ answer: 'Goodbye! 👋 Feel free to come back anytime you need help. Happy trading! 🚀', escalated: false });
    }
    if (q.includes('who are you') || q.includes('what are you') || q.includes('what can you do') || q.includes('help me') || q === 'help') {
      return res.json({
        answer: 'I\'m the **StocksIntel Support Assistant** 🤖. I can help you with:\n\n' +
          '• **Stock info** — real-time prices, signals, and company data\n' +
          '• **Market data** — market status, overview, top movers\n' +
          '• **Account help** — password reset, settings, billing\n' +
          '• **Trading** — paper trading, signals, screener, groups\n' +
          '• **Platform** — features, navigation, how-to guides\n\n' +
          'Just ask me anything! Or type **"talk to human"** for a live agent.',
        escalated: false,
      });
    }

    // Knowledge base scoring
    let bestScore = 0;
    let bestAnswer = null;
    for (const entry of KNOWLEDGE_BASE) {
      const score = scoreQuery(q, entry);
      if (score > bestScore) {
        bestScore = score;
        bestAnswer = entry.answer;
      }
    }
    if (bestScore >= 12) {
      return res.json({ answer: bestAnswer, escalated: false });
    }

    // Fallback to FAQ direct matching
    for (const faq of FAQ_ITEMS) {
      if (q.includes(faq.question.toLowerCase().slice(0, 15)) ||
          faq.answer.toLowerCase().includes(q.split(' ').filter(w => w.length > 3).slice(0, 3).join(' '))) {
        return res.json({ answer: faq.answer, escalated: false });
      }
    }

    // Stock/ticker query
    const stockKey = Object.keys(STOCK_NAMES).find(k => q.includes(k) || q.includes(STOCK_NAMES[k].toLowerCase()));
    if (stockKey) {
      const symbol = STOCK_NAMES[stockKey];
      const isNse = symbol.startsWith('NSE') || KENYAN_STOCKS[symbol];
      const fullSymbol = isNse ? `NSE:${symbol}` : symbol;
      try {
        const [signal, quote] = await Promise.all([
          getSignalForStock(symbol).catch(() => null),
          getStockQuote(fullSymbol).catch(() => null),
        ]);
        const price = quote?.price || signal?.price || 'N/A';
        const change = quote?.changePercent ?? signal?.change ?? 0;
        const vol = quote?.volume || signal?.volume || 'N/A';
        const curr = isNse ? 'KES' : 'USD';
        let ans = `**${signal?.name || symbol} (${symbol})**\n\n`;
        ans += `**Price:** ${curr} ${typeof price === 'number' ? price.toFixed(2) : price}\n`;
        ans += `**Change:** ${typeof change === 'number' ? change.toFixed(2) + '%' : change}\n`;
        ans += `**Volume:** ${vol}\n`;
        if (signal) {
          ans += `**Signal:** ${signal.signal} (${signal.confidence}% confidence)\n`;
          ans += `**Target:** ${curr} ${signal.target1 || 'N/A'}`;
          if (signal.stopLoss) ans += ` | **Stop:** ${curr} ${signal.stopLoss}`;
          ans += `\n\n${signal.reason || ''}`;
        }
        return res.json({ answer: ans, escalated: false });
      } catch {
        return res.json({ answer: `I found **${symbol}** in our database. Use the stock detail page for the latest data.`, escalated: false });
      }
    }

    // Market status
    if (q.includes('market') && (q.includes('open') || q.includes('close') || q.includes('status') || q.includes('hours'))) {
      try {
        const statusRes = await fetch(`http://localhost:${port}/api/market/status`).then(r => r.json()).catch(() => null);
        if (statusRes) {
          let ans = '**📊 Market Status**\n\n';
          if (statusRes.nse) ans += `**NSE:** ${statusRes.nse.label} — ${statusRes.nse.eventLabel}\n`;
          if (statusRes.global) ans += `**Global:** ${statusRes.global.label} — ${statusRes.global.eventLabel}\n`;
          return res.json({ answer: ans, escalated: false });
        }
      } catch {}
    }

    // Market overview
    if (q.includes('market') || q.includes('overview') || q.includes('summary') || q.includes('sentiment')) {
      try {
        const signals = await buildSignalsForSummary(true).catch(() => []);
        const buys = signals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').length;
        const total = signals.length;
        if (total > 0) {
          const sectors = [...new Set(signals.map(s => s.sector).filter(Boolean))];
          let ans = `**📈 Market Overview**\n\nTracking **${total}** stocks across **${sectors.length}** sectors.\n`;
          ans += `**${buys}** stocks have buy ratings (${Math.round(buys/total*100)}% bullish).\n`;
          return res.json({ answer: ans, escalated: false });
        }
      } catch {}
    }

    // NSE-specific
    if (q.includes('nse') || q.includes('nairobi') || q.includes('kenya')) {
      const signals = await buildSignalsForSummary(true).catch(() => []);
      const nseSignals = signals.filter(s => s.market === 'NSE' || s.currency === 'KES');
      if (nseSignals.length > 0) {
        const buys = nseSignals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').length;
        let ans = `**🇰🇪 NSE Market**\n\nTracking **${nseSignals.length}** stocks. **${buys}** buy signals.\n`;
        const tops = nseSignals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').slice(0, 5);
        if (tops.length > 0) {
          ans += '\n**Top Picks:**\n';
          tops.forEach(s => { ans += `• **${s.ticker || s.symbol}** — ${s.signal} at KES ${s.price}\n`; });
        }
        return res.json({ answer: ans, escalated: false });
      }
    }

    // Momentum/top stocks
    if (q.includes('momentum') || q.includes('gainers') || q.includes('hot') || q.includes('top stock') || q.includes('best stock')) {
      const signals = await buildSignalsForSummary(true).catch(() => []);
      const top = signals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').slice(0, 5);
      if (top.length > 0) {
        let ans = '**🔥 Top Stocks**\n\n';
        top.forEach((s, i) => {
          ans += `${i + 1}. **${s.symbol || s.ticker}** — ${s.signal} (${s.confidence}% confidence)\n`;
        });
        return res.json({ answer: ans, escalated: false });
      }
    }

    // Fallback
    res.json({
      answer: 'I\'m not sure I understood that. Could you try rephrasing? I can help with:\n\n' +
        '• **Stocks** — "What is the price of SCOM?" or "Analyze Safaricom"\n' +
        '• **Market** — "Market overview" or "NSE market today"\n' +
        '• **Account** — "How do I reset my password?" or "Paper trading"\n' +
        '• **Signals** — "Top stocks to buy" or "Trading signals explained"\n\n' +
        'Or type **"talk to human"** to speak with a support agent.',
      escalated: false,
    });
  } catch (err) {
    console.error('chatbot error:', err.message);
    res.json({ answer: 'Sorry, I encountered an error. Please try again or type "talk to human" for assistance.', escalated: true });
  }
});

// --- Market Data Routes ---
app.get('/api/quote/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const quote = await getStockQuote(symbol, { refresh: true });
    if (!quote) return res.status(404).json({ error: 'Symbol not found' });
    res.json(quote);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/quotes', async (req, res) => {
  try {
    const symbols = req.query.symbols ? req.query.symbols.split(',') : [];
    if (symbols.length === 0) return res.json([]);
    const quotes = await Promise.all(symbols.map(s => getStockQuote(s.trim().toUpperCase()).catch(() => null)));
    res.json(quotes.filter(Boolean));
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/universe/status', async (req, res) => {
  try {
    res.json(universeService.getStats());
  } catch (error) {
    res.status(500).json({ error: 'Universe status unavailable' });
  }
});

app.get('/api/universe/screen', async (req, res) => {
  try {
    res.json(catalogScreener.getStatus());
  } catch (error) {
    res.status(500).json({ error: 'Catalog screen status unavailable' });
  }
});

// Durable read model for the market-intelligence page. Reads the last completed
// assessment per symbol, so pagination/filtering never waits for a signal cycle.
app.get('/api/market/intelligence', async (req, res) => {
  try {
    const result = await signalSnapshotsService.listSnapshots({
      page: req.query.page,
      limit: req.query.limit,
      market: req.query.market,
      action: req.query.action,
      minScore: req.query.minScore,
      sort: req.query.sort,
    });
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: 'Market intelligence unavailable' });
  }
});

app.get('/api/market/intelligence/coverage', async (req, res) => {
  try {
    res.json(await signalSnapshotsService.getCoverage());
  } catch (error) {
    res.status(500).json({ error: 'Coverage unavailable' });
  }
});

app.get('/api/market/conditions', async (req, res) => {
  try {
    marketConditionService.refresh().catch(() => {});
    res.json(marketConditionService.getConditions());
  } catch (error) {
    res.status(500).json({ error: 'Market conditions unavailable' });
  }
});

app.get('/api/market/ai-brief', async (req, res) => {
  try {
    const conditions = marketConditionService.getConditions();
    const overlay = await generativeMarketService.refresh(conditions);
    res.json(overlay || { source: 'pending' });
  } catch (error) {
    res.status(500).json({ error: 'AI market brief unavailable' });
  }
});

app.get('/api/market/refresh/status', async (req, res) => {
  try {
    const queue = require('./signalService').getAnalysisRefreshStatus();
    const snapshots = await signalSnapshotsService.getRefreshStats();
    res.json({ ...snapshots, refreshQueue: queue });
  } catch (error) {
    res.status(500).json({ error: 'Refresh status unavailable' });
  }
});

// --- File Upload ---
app.post('/api/upload', authenticateToken, (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message, code: 'FILE_ERROR' });
      return res.status(400).json({ error: 'File upload failed', code: 'FILE_ERROR' });
    }
    if (!req.file) return res.status(400).json({ error: 'No file provided' });
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    res.json({ url: `${baseUrl}/uploads/${req.file.filename}`, filename: req.file.originalname, size: req.file.size });
  });
});

// --- Message Edit / Delete ---
app.put('/api/messages/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { content } = req.body;
    if (!content || !content.trim()) return res.status(400).json({ error: 'Content is required' });
    const cleanContent = sanitizeText(content.trim());
    const result = await pool.query(
      `UPDATE messages SET content = $1, edited_at = CURRENT_TIMESTAMP WHERE id = $2 AND sender_id = $3
       RETURNING id, sender_id, sender_name, content, message_type, group_id, recipient_id, image_url, file_name, edited_at, created_at`,
      [cleanContent, id, req.user.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Message not found or not authorized' });
    const msg = result.rows[0];
    if (msg.group_id) io.to(`group:${msg.group_id}`).emit('message_edited', msg);
    else if (msg.recipient_id) {
      const room = [String(msg.sender_id), String(msg.recipient_id)].sort().join(':pm');
      io.to(room).emit('message_edited', msg);
    }
    res.json(msg);
  } catch (err) { console.error('Edit message error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.delete('/api/messages/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM messages WHERE id = $1 AND sender_id = $2 RETURNING id, group_id, sender_id, recipient_id',
      [id, req.user.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Message not found or not authorized' });
    const msg = result.rows[0];
    if (msg.group_id) io.to(`group:${msg.group_id}`).emit('message_deleted', { id: Number(id), group_id: msg.group_id });
    else if (msg.recipient_id) {
      const room = [String(msg.sender_id), String(msg.recipient_id)].sort().join(':pm');
      io.to(room).emit('message_deleted', { id: Number(id) });
    }
    res.json({ success: true });
  } catch (err) { console.error('Delete message error:', err.message); res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// Signal engine backfill endpoint
app.post('/api/signals/engine/backfill', authenticateToken, async (req, res) => {
  try {
    const { backfillOutcomesFromHistory } = require('./signalService');
    await backfillOutcomesFromHistory(req.query.days ? parseInt(req.query.days) : 30, req.query.limit ? parseInt(req.query.limit) : 500);
    const counts = await pool.query('SELECT COUNT(*)::int as cnt FROM signal_outcomes').catch(() => ({ rows: [{ cnt: 0 }] }));
    res.json({ success: true, signalOutcomes: counts.rows[0].cnt });
  } catch (error) {
    console.error('[Backfill]', error.message);
    res.status(500).json({ success: false, error: 'Backfill failed' });
  }
});

// Historical backtest endpoint: evaluates signal_history against OHLC history
app.post('/api/signals/engine/backtest/historical', authenticateToken, async (req, res) => {
  try {
    const { runHistoricalBacktest } = require('./signalService');
    const result = await runHistoricalBacktest({
      days: req.query.days ? parseInt(req.query.days) : 90,
      maxHoldDays: req.query.maxHoldDays ? parseInt(req.query.maxHoldDays) : 10,
      maxSignals: req.query.maxSignals ? parseInt(req.query.maxSignals) : 1000,
      force: req.query.force === 'true',
    });
    const counts = await pool.query('SELECT COUNT(*)::int as cnt FROM signal_outcomes').catch(() => ({ rows: [{ cnt: 0 }] }));
    res.json({ success: true, result, signalOutcomes: counts.rows[0].cnt });
  } catch (error) {
    console.error('[Historical backtest]', error.message);
    res.status(500).json({ success: false, error: 'Backtest failed' });
  }
});

// Signal engine diagnostics endpoint
app.get('/api/signals/engine/diagnostics', authenticateToken, async (req, res) => {
  try {
    const now = new Date();
    const day = now.getDay();
    const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    const isDST = now.getMonth() >= 2 && now.getMonth() <= 9;
    const etMinutes = ((utcMinutes + (isDST ? -4 : -5) * 60) % 1440 + 1440) % 1440;
    const marketOpen = day !== 0 && day !== 6 && etMinutes >= 570 && etMinutes < 960;

    const counts = await Promise.all([
      pool.query('SELECT COUNT(*)::int as cnt FROM signal_history').catch(e => ({ rows: [{ cnt: 0 }], error: e.message })),
      pool.query('SELECT COUNT(*)::int as cnt FROM signal_outcomes').catch(e => ({ rows: [{ cnt: 0 }], error: e.message })),
      pool.query('SELECT COUNT(*)::int as cnt FROM forward_predictions').catch(e => ({ rows: [{ cnt: 0 }], error: e.message })),
      pool.query("SELECT COALESCE((SELECT jsonb_array_length(cache_value) FROM app_cache WHERE cache_key = 'signals_cache'), 0)::int as cnt").catch(e => ({ rows: [{ cnt: 0 }], error: e.message })),
    ]);

    const lastSignal = await pool.query('SELECT MAX(generated_at) as ts FROM signal_history').catch(() => ({ rows: [{ ts: null }] }));
    // Distinct signals (latest per ticker) so repeated hour-bucket re-emissions of the
    // same ticker don't inflate the 24h Buy/Sell counts (e.g. 337 rows but only 87 tickers).
    const recentSignals = await pool.query(
      `SELECT signal, COUNT(*)::int as cnt FROM (
         SELECT DISTINCT ON (ticker) ticker, signal
         FROM signal_history WHERE generated_at > NOW() - INTERVAL '24 hours'
         ORDER BY ticker, generated_at DESC
       ) latest GROUP BY signal ORDER BY cnt DESC`
    ).catch(() => ({ rows: [] }));
    const lastOutcome = await pool.query('SELECT MAX(recorded_at) as ts FROM signal_outcomes').catch(() => ({ rows: [{ ts: null }] }));
    const sampleOutcomes = await pool.query(
      `SELECT ticker, signal, entry_price, exit_price, result, recorded_at
       FROM signal_outcomes ORDER BY recorded_at DESC LIMIT 5`
    ).catch(() => ({ rows: [] }));
    const validReturns = await pool.query(
      `SELECT COUNT(*)::int as cnt FROM signal_outcomes
       WHERE entry_price > 0 AND exit_price > 0 AND exit_price != entry_price`
    ).catch(() => ({ rows: [{ cnt: 0 }] }));

    const cacheEntry = await pool.query("SELECT updated_at FROM app_cache WHERE cache_key = 'signals_cache'").catch(() => ({ rows: [] }));

    res.json({
      success: true,
      diagnostics: {
        serverTime: now.toISOString(),
        usMarketOpen: marketOpen,
        etMinutes,
        counts: {
          signalHistory: counts[0].rows[0].cnt,
          signalOutcomes: counts[1].rows[0].cnt,
          forwardPredictions: counts[2].rows[0].cnt,
          signalsCache: counts[3].rows[0].cnt,
        },
        dbErrors: counts.filter(c => c.error).map(c => c.error),
        lastSignalGeneratedAt: lastSignal.rows[0].ts,
        lastOutcomeRecordedAt: lastOutcome.rows[0].ts,
        signalsLast24h: recentSignals.rows,
        cacheLastUpdated: cacheEntry.rows[0]?.updated_at || null,
        sampleOutcomes: sampleOutcomes.rows,
        validReturnOutcomes: validReturns.rows[0].cnt,
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Profile Update (auth-only, no subscription required) ---
app.put('/api/users/:id/profile', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { full_name, email, phone, bio, location, trader_type, experience, avatar, visible_in_directory } = req.body;
    const fields = []; const params = []; let idx = 1;
    if (full_name !== undefined) { fields.push(`full_name = $${idx++}`); params.push(full_name); }
    if (email !== undefined) { fields.push(`email = $${idx++}`); params.push(email); }
    if (trader_type !== undefined) { fields.push(`trader_type = $${idx++}`); params.push(trader_type); }
    if (visible_in_directory !== undefined) { fields.push(`visible_in_directory = $${idx++}`); params.push(visible_in_directory); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    const result = await pool.query(
      `UPDATE users SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${idx} RETURNING id, full_name, email, trader_type, visible_in_directory, created_at, updated_at`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating profile:', error.message);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// --- Authentication & Subscription Enforcement Middleware ---
// Apply to all app feature routes. Public/market data routes are defined before this.
const authSubs = [authenticateToken, requireActiveSubscription];
// Variant that also accepts API keys (public API / developer portal). For API-key
// requests, the key owner is placed on req.user so requireActiveSubscription works.
function authenticateAnyForSubs(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.split(' ')[1] || req.headers['x-auth-token'] || req.cookies?.access_token;
  if (token && token.startsWith('sk_')) {
    return authenticateApiKey(req, res, () => { req.user = { id: req.apiKeyUser.id, email: req.apiKeyUser.email }; next(); });
  }
  return authenticateToken(req, res, next);
}
const authSubsAnyKey = [authenticateAnyForSubs, requireActiveSubscription];
const authOwnSubs = [authenticateToken, requireOwnership, requireActiveSubscription];
app.use('/api/signals', ...authSubs);
app.use('/api/signal', ...authSubs);
app.use('/api/compare', ...authSubs);
app.use('/api/watchlist', ...authSubsAnyKey);
app.use('/api/portfolio', ...authSubsAnyKey);
app.use('/api/trade', ...authSubs);
app.use('/api/trades', ...authSubs);
app.use('/api/broker-connections', ...authSubs);
app.use('/api/groups', ...authSubs);
app.use('/api/chat', ...authSubs);
app.use('/api/conversations', ...authSubs);
app.use('/api/notifications', ...authSubs);

// Public financials debug endpoint (no auth required)
app.get('/api/financials/debug/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const full = await getFinancialReport(symbol, 'annual', 4).catch(e => ({ error: e.message }));
    const yahooScraper = require('./yahooFinanceFinancialsScraper');
    const scraperResult = await yahooScraper.getFinancialReport(symbol, 'annual', 4).catch(e => ({ error: e.message }));
    const edgarService = require('./edgarService');
    const edgarResult = await edgarService.getFinancialReportFromEdgar(symbol, 'annual', 4).catch(e => ({ error: e.message }));
    const proxyService = require('./proxyService');
    const ttm = await ensureTTMValues(symbol, scraperResult?.data?.incomeStatementHistory || []).catch(e => ({ error: e.message }));
    res.json({
      symbol,
      fullReportSuccess: full?.success,
      fullReportSource: full?.source,
      fullReportError: full?.error,
      incomeStatementItemCount: full?.data?.incomeStatementHistory?.length || 0,
      periodDates: (full?.data?.incomeStatementHistory || []).map(h => ({ date: h.date, pt: h.periodType, rev: h.revenue, totRev: h.totalRevenue, nii: h.netInterestIncome, ni: h.netIncome })),
      latestPeriod: full?.data?.incomeStatementHistory?.[0]?.period || null,
      latestRevenue: full?.data?.incomeStatementHistory?.[0]?.revenue || 0,
      latestTotalRevenue: full?.data?.incomeStatementHistory?.[0]?.totalRevenue || null,
      latestNetIncome: full?.data?.incomeStatementHistory?.[0]?.netIncome || 0,
      latestEps: full?.data?.incomeStatementHistory?.[0]?.eps || 0,
      scraperResultSuccess: scraperResult?.success,
      scraperResultCount: scraperResult?.data?.incomeStatementHistory?.length || 0,
      scraperError: scraperResult?.error,
      scraperIncomeHistory: (scraperResult?.data?.incomeStatementHistory || []).slice(0, 2),
      edgarResultSuccess: edgarResult?.success,
      edgarResultCount: edgarResult?.data?.incomeStatementHistory?.length || 0,
      edgarError: edgarResult?.error,
      edgarIncomeHistory: (edgarResult?.data?.incomeStatementHistory || []).slice(0, 2),
      ttmFallback: { revenue: ttm?.revenue, netIncome: ttm?.netIncome, eps: ttm?.eps, forwardPE: ttm?.forwardPE, periods: ttm?.periods },
      proxyPoolSize: proxyService.getWorkingCount(),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.use('/api/financials', ...authSubsAnyKey);
app.use('/api/user', ...authSubs);
app.use('/api/users', ...authSubs);
app.use('/api/people', ...authSubs);
app.use('/api/holdings', ...authSubs);
app.use('/api/paper', ...authSubs);
app.use('/api/ai/insights', ...authSubs);
app.use('/api/ai/market-summary', ...authSubs);
app.use('/api/ai/portfolio-advice', ...authSubs);
app.use('/api/ai/portfolio-rebalance', ...authSubs);
app.use('/api/ai/recommendations', ...authSubs);
app.use('/api/company', ...authSubs);
app.use('/api/orders', ...authSubs);
app.use('/api/positions', ...authSubs);
app.use('/api/ml', ...authSubs);
app.use('/api/monitor', ...authSubs);
app.use('/api/portfolio/optimize', ...authSubs);
app.use('/api/portfolio/var', ...authSubs);
app.use('/api/support/chat', ...authSubs);
app.use('/api/support/chats', ...authSubs);

app.get('/api/signals/monitored', async (req, res) => {
  try {
    await refreshMonitoredQuotes();
    const monitored = getMonitoredSignals();
    res.json({ success: true, monitored, total: monitored.length });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// List-mode payload: keep the evidence needed to render/filter a signal card,
// but omit the full technical/news/ML blocks. The detail endpoint serves those
// when the user opens a card. This cuts the Market Intelligence payload without
// changing the information available on demand.
function compactSignalForList(s) {
  if (!s) return s;
  const metrics = s.analysis?.fundamental?.metrics || null;
  const conditionPairs = [
    ['peSignal', 'peRating'], ['evSignal', 'evRating'], ['pbSignal', 'pbRating'], ['divSignal', 'divRating'],
    ['revSignal', 'revRating'], ['epsSignal', 'epsRating'], ['mgnSignal', 'mgnRating'], ['fcfSignal', 'fcfRating'],
    ['deSignal', 'debtRating'], ['crSignal', 'crRating'], ['roeSignal', 'roeRating'], ['altSignal', 'altRating'],
    ['insiderSignal', 'insiderRating'], ['newsSignal', 'newsRating'],
  ];
  const conditionSummary = { buy: 0, sell: 0, watch: 0, suppress: 0 };
  if (metrics) {
    for (const [signalKey] of conditionPairs) {
      const value = String(metrics[signalKey] || '').toUpperCase();
      if (!value) continue;
      if (value === 'SUPPRESS') conditionSummary.suppress++;
      else if (value === 'STRONG BUY' || value === 'BUY') conditionSummary.buy++;
      else if (value === 'SELL') conditionSummary.sell++;
      else if (value === 'WATCH') conditionSummary.watch++;
    }
  }
  const reason = typeof s.reason === 'string' && s.reason.length > 200
    ? `${s.reason.slice(0, 197)}...`
    : s.reason;
  const catalyst = s.catalyst && typeof s.catalyst.headline === 'string' && s.catalyst.headline.length > 140
    ? { ...s.catalyst, headline: `${s.catalyst.headline.slice(0, 137)}...` }
    : s.catalyst;
  const insider = s.insider ? {
    hasActivity: s.insider.hasActivity,
    score: s.insider.score,
    netShares: s.insider.netShares,
    buyCount: s.insider.buyCount,
    sellCount: s.insider.sellCount,
    summary: typeof s.insider.summary === 'string' && s.insider.summary.length > 180
      ? `${s.insider.summary.slice(0, 177)}...`
      : s.insider.summary,
    latestDate: s.insider.latestDate,
    shortFloatPct: s.insider.shortFloatPct,
  } : null;
  const sectorValuation = s.sectorValuation ? {
    metric: s.sectorValuation.metric,
    value: s.sectorValuation.value,
    benchmark: s.sectorValuation.benchmark,
    relative: s.sectorValuation.relative,
    label: s.sectorValuation.label,
  } : null;
  const liquidity = s.liquidity ? { ok: s.liquidity.ok, thin: s.liquidity.thin } : null;
  const dataQuality = s.dataQuality ? { ok: s.dataQuality.ok, reasons: s.dataQuality.reasons || [] } : null;
  const scenarios = s.scenarios ? {
    expectedReturnPct: s.scenarios.expectedReturnPct,
    bear: s.scenarios.bear ? { returnPct: s.scenarios.bear.returnPct } : null,
    base: s.scenarios.base ? { returnPct: s.scenarios.base.returnPct } : null,
    bull: s.scenarios.bull ? { returnPct: s.scenarios.bull.returnPct } : null,
  } : null;
  return {
    ...s,
    reason,
    catalyst,
    insider,
    sectorValuation,
    liquidity,
    dataQuality,
    scenarios,
    conditionSummary,
    analysis: null,
    valuation: null,
    advancedFundamentals: null,
    intelligence: null,
    hybrid: null,
    segments: null,
    thesis: null,
    news: [],
    newsSummary: null,
    diagnostics: null,
  };
}

app.get('/api/signals', async (req, res) => {
  try {
    const compact = req.query.compact === '1' || req.query.compact === 'true';
    const signals = await generateSignals(null, true);
    // generateSignals returns the shared cache reference — copy before merging so
    // we never mutate the engine's cached signal list.
    const merged = (Array.isArray(signals) ? signals : []).map(s => ({ ...s }));
    const byTicker = new Map(merged.map(s => [s.ticker, s]));
    const TYPE_TIMEFRAME = {
      'Intraday': 'Intraday', 'Momentum Trade': '1-3 weeks', 'Swing Trade': '2-4 weeks',
      'Long Term': '3-6 months', 'Long Term Value': '3-6 months', 'Aggressive Buy': '1-3 weeks', 'Avoid': 'N/A',
    };
    // Open Buy positions are held by the monitor-first gate (never re-emitted as
    // fresh signals), so they would be invisible on the frontend. Re-surface each
    // monitored position as a Buy card with its live stop/target levels. Refresh
    // their quotes first so the cards render a live price/change, not a blank.
    await refreshMonitoredQuotes();
    // Per-ticker news for monitored cards: their stored snapshot has no `news`
    // array, so a held position would otherwise show no source of movement.
    // News aggregation can be cold and fan out to ten providers; never make the
    // signals page wait for it. Use whatever is ready within a second and let
    // the background fetch warm the cache for the next poll.
    let liveNewsMap = {};
    try {
      const { getNewsMap } = require('./signalService');
      const newsPromise = getNewsMap().catch(() => ({}));
      liveNewsMap = await Promise.race([
        newsPromise,
        new Promise(resolve => setTimeout(() => resolve({}), 1000)),
      ]);
    } catch { /* leave cards without news */ }
    for (const m of getMonitoredSignals()) {
      const isNse = m.market === 'NSE';
      const existing = byTicker.get(m.ticker);
      const base = existing || {
        ticker: m.ticker,
        name: m.name || '',
        price: m.price,
        change: m.change ?? 0,
        type: m.type,
        signal: m.signal,
        action: 'buy',
        confidence: m.confidence ?? 50,
        timeframe: m.timeframe || TYPE_TIMEFRAME[m.type] || '2-4 weeks',
        sector: m.sector || 'General',
        currency: m.currency,
        market: m.market,
        country: isNse ? 'KE' : 'US',
        positionSize: m.positionSize + '%',
        generatedAt: m.generatedAt || m.openedAt,
        dataSource: m.dataSource || 'monitor',
        reason: m.reason || `Open ${m.type} position the engine is actively monitoring — held ${m.daysHeld} day(s) with stop/target levels live (no expiry; runs until stop/target).`,
        analysis: m.analysis || null,
        valuation: m.valuation || null,
        advancedFundamentals: m.advancedFundamentals || null,
        intelligence: m.intelligence || null,
        hybrid: m.hybrid || null,
        targets: m.targets || null,
        segments: m.segments || null,
        thesis: m.thesis || null,
      };
      const stopDist = m.entryPrice - m.stopLoss;
      base.signal = m.signal;
      base.entry = m.entryPrice;
      base.stopLoss = m.stopLoss;
      base.target1 = m.target1;
  base.target2 = m.target2;
  base.target3 = m.target3;
  base.horizon = m.horizon || base.horizon || null;
  base.specVersion = m.specVersion || base.specVersion || null;
  base.generatedAt = base.generatedAt || m.generatedAt || m.openedAt;
  base.dataSource = m.dataSource || base.dataSource || 'monitor';
  base.analysis = base.analysis || m.analysis || null;
  base.valuation = base.valuation || m.valuation || null;
  base.advancedFundamentals = base.advancedFundamentals || m.advancedFundamentals || null;
  base.intelligence = base.intelligence || m.intelligence || null;
  base.hybrid = base.hybrid || m.hybrid || null;
  base.targets = base.targets || m.targets || null;
  base.segments = base.segments || m.segments || null;
  base.thesis = base.thesis || m.thesis || null;
      base.riskReward = stopDist > 0 ? Math.round(((m.target1 - m.entryPrice) / stopDist) * 10) / 10 : null;
      // A monitored card carries the analysis snapshot frozen when the position
      // was opened, so its macro block can be months stale (and predate the live
      // macro overlay, leaving no `meta`). Refresh just the country macro from
      // the live store so the card shows current conditions and provenance.
      if (base.analysis) {
        try {
          const { getMacroScore, getCountryForSymbol } = require('./macroService');
          base.analysis = { ...base.analysis, macro: getMacroScore(getCountryForSymbol(m.ticker)) };
        } catch { /* keep the stored macro if the refresh fails */ }
      }
      // Attach current news if the card has none (monitored snapshot), so the
      // "News Sentiment" row and Recent News list reflect what can move it now.
      if ((!base.news || base.news.length === 0)) {
        const nw = liveNewsMap[String(m.ticker).toUpperCase()];
        if (nw) { base.news = nw.news; base.newsSummary = nw.summary; }
      }
      if (!existing) merged.push(base);
    }
    res.json({ success: true, signals: compact ? merged.map(compactSignalForList) : merged });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// ─── Comparison: total-return performance ───────────────────────────────────
// Uses split/dividend-adjusted closes (Yahoo adjclose) so returns assume
// dividends are reinvested. Cached 6h per symbol.
const _perfCache = new Map();
const PERF_CACHE_TTL = 6 * 60 * 60 * 1000;

function _perfFromBars(bars) {
  if (!Array.isArray(bars) || bars.length < 2) return null;
  const pts = bars
    .map((b) => ({
      t: b.timestamp ? b.timestamp * 1000 : new Date(b.date).getTime(),
      v: b.adjclose != null ? b.adjclose : b.close,
    }))
    .filter((p) => p.v > 0 && isFinite(p.t))
    .sort((a, b) => a.t - b.t);
  if (pts.length < 2) return null;
  const end = pts[pts.length - 1];
  const yearMs = 365.25 * 24 * 3600 * 1000;
  const spanYears = (end.t - pts[0].t) / yearMs;
  const nearest = (years) => {
    const target = end.t - years * yearMs;
    let best = pts[0], bestD = Infinity;
    for (const p of pts) { const d = Math.abs(p.t - target); if (d < bestD) { bestD = d; best = p; } }
    return best;
  };
  const ret = (p) => (p && p.v > 0 ? (end.v / p.v - 1) * 100 : null);
  const ann = (p, years) => (p && p.v > 0 ? (Math.pow(end.v / p.v, 1 / years) - 1) * 100 : null);
  const has = (years) => spanYears >= years * 0.9;
  const jan1 = new Date(new Date(end.t).getFullYear(), 0, 1).getTime();
  const ytdBase = pts.find((p) => p.t >= jan1) || pts[0];
  const ytd = ytdBase && ytdBase.t < end.t ? ret(ytdBase) : null;
  return {
    y1: has(1) ? ret(nearest(1)) : null,
    ytd,
    y3Annualized: has(3) ? ann(nearest(3), 3) : null,
    y5Annualized: has(5) ? ann(nearest(5), 5) : null,
    y10Annualized: has(10) ? ann(nearest(10), 10) : null,
    spanYears: Math.round(spanYears * 10) / 10,
    basis: bars.some((b) => b.adjclose != null) ? 'adjusted' : 'price',
  };
}

// Risk stats from a daily (or best-available) series: annualized volatility,
// 1-year max drawdown, 52-week range and distance from the 52-week high.
function _riskFromBars(bars) {
  if (!Array.isArray(bars) || bars.length < 20) return {};
  const pts = bars
    .map((b) => ({
      t: b.timestamp ? b.timestamp * 1000 : new Date(b.date).getTime(),
      c: b.adjclose != null ? b.adjclose : b.close,
      h: b.high != null ? b.high : (b.adjclose != null ? b.adjclose : b.close),
      l: b.low != null ? b.low : (b.adjclose != null ? b.adjclose : b.close),
    }))
    .filter((p) => p.c > 0 && isFinite(p.t))
    .sort((a, b) => a.t - b.t);
  if (pts.length < 20) return {};
  const year = pts.slice(-260);
  const closes = year.map((p) => p.c);
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(closes[i] / closes[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length || 1);
  const volatility = Math.sqrt(variance) * Math.sqrt(252) * 100;
  let peak = -Infinity, maxDD = 0;
  for (const c of closes) { if (c > peak) peak = c; const dd = (peak - c) / peak; if (dd > maxDD) maxDD = dd; }
  const high52 = Math.max(...year.map((p) => p.h));
  const low52 = Math.min(...year.map((p) => p.l));
  const last = closes[closes.length - 1];
  const fromHigh52 = high52 > 0 ? (last / high52 - 1) * 100 : null;
  return {
    volatility: Math.round(volatility * 10) / 10,
    maxDrawdown1y: Math.round(maxDD * 1000) / 10,
    high52: Math.round(high52 * 100) / 100,
    low52: Math.round(low52 * 100) / 100,
    fromHigh52: fromHigh52 != null ? Math.round(fromHigh52 * 10) / 10 : null,
  };
}

// Historical series for a symbol: NSE via MyStocks, otherwise Yahoo.
async function _fetchSeries(symbol, market, range, interval) {
  if (market === 'NSE') {
    try {
      const msa = require('./mystocksAfricaApi');
      const b = await msa.fetchHistorical(`NSE:${symbol}`, range);
      if (b && b.length) return b;
    } catch { /* fall through to Yahoo */ }
  }
  const { fetchHistoricalQuotes } = require('./globalScraper');
  const ysym = market === 'NSE' ? `${symbol}.NR` : symbol;
  return Promise.race([
    fetchHistoricalQuotes(ysym, range, interval).catch(() => null),
    new Promise((r) => setTimeout(() => r(null), 12000)),
  ]);
}

async function _performanceFor(symbol, market) {
  const key = `${market}:${symbol}`;
  const hit = _perfCache.get(key);
  if (hit && Date.now() - hit.ts < PERF_CACHE_TTL) return hit.data;
  // Long-range series for annualized returns + a 1y daily series for risk stats.
  // MyStocks throttles concurrent calls, so fetch sequentially for NSE.
  let longBars, dailyBars;
  if (market === 'NSE') {
    longBars = await _fetchSeries(symbol, market, '5y', '1mo');
    dailyBars = await _fetchSeries(symbol, market, '1y', '1d');
  } else {
    [longBars, dailyBars] = await Promise.all([
      _fetchSeries(symbol, market, '10y', '1mo'),
      _fetchSeries(symbol, market, '1y', '1d'),
    ]);
  }
  const perf = _perfFromBars(longBars);
  const risk = _riskFromBars(dailyBars || longBars);
  const data = { ...(perf || {}), ...risk };
  const hasAny = !!perf || risk.volatility != null;
  if (hasAny) _perfCache.set(key, { ts: Date.now(), data });
  return hasAny ? data : null;
}

// ─── Stock Comparison ───────────────────────────────────────────────────────
// Normalized side-by-side metrics for 2-5 tickers (NSE or US). One call builds
// every column from the same sources — the live quote batch, the signal
// engine's analysis (scores, technicals, targets), and the raw fundamentals —
// so the compare page is consistent across NSE and global names.
app.get('/api/compare', async (req, res) => {
  try {
    const { NSE_SYMBOLS } = require('./stockData');
    const svc = require('./signalService');
    const num = (v) => { const n = Number(v); return v == null || v === '' || !isFinite(n) ? null : n; };

    const raw = String(req.query.symbols || '')
      .split(',').map((s) => s.trim().toUpperCase().replace(/^NSE:/, '')).filter(Boolean);
    const symbols = [...new Set(raw)].slice(0, 5);
    if (symbols.length < 2) return res.status(400).json({ error: 'Provide 2 to 5 symbols (?symbols=A,B)' });

    const quoteSyms = symbols.map((s) => (NSE_SYMBOLS.includes(s) ? `NSE:${s}` : s));
    const [signals, monitored, quotes] = await Promise.all([
      svc.generateSignals(null, true).catch(() => []),
      Promise.resolve(svc.getMonitoredSignals ? svc.getMonitoredSignals() : []),
      getQuotesBatch(quoteSyms).catch(() => ({})),
    ]);
    const byTicker = new Map((Array.isArray(signals) ? signals : []).map((s) => [String(s.ticker).toUpperCase(), s]));
    // Include open monitored positions too (they aren't in the generation cache).
    for (const m of Array.isArray(monitored) ? monitored : []) {
      const t = String(m.ticker).toUpperCase();
      if (byTicker.has(t)) continue;
      const risk = m.entryPrice - m.stopLoss;
      byTicker.set(t, {
        ticker: m.ticker, name: m.name, signal: m.signal, confidence: m.confidence,
        type: m.type, timeframe: m.timeframe, entry: m.entryPrice, stopLoss: m.stopLoss,
        target1: m.target1, target2: m.target2, target3: m.target3,
        riskReward: risk > 0 ? Math.round(((m.target1 - m.entryPrice) / risk) * 10) / 10 : null,
        positionSize: typeof m.positionSize === "number" ? `${m.positionSize}%` : m.positionSize,
        analysis: m.analysis,
      });
    }

    const markets = symbols.map((s) => (NSE_SYMBOLS.includes(s) ? 'NSE' : 'US'));
    const perf = await Promise.all(symbols.map((s, i) => _performanceFor(s, markets[i])));
    const stocks = symbols.map((sym, i) => {
      const isNse = markets[i] === 'NSE';
      const q = quotes[isNse ? `NSE:${sym}` : sym] || {};
      const sig = byTicker.get(sym) || null;
      const f = svc.getFundamentals(sym) || {};
      const an = (sig && sig.analysis) || {};
      const ti = (an.technical && an.technical.indicators) || {};
      return {
        ticker: sym,
        name: (sig && sig.name) || f.name || sym,
        market: isNse ? 'NSE' : 'US',
        currency: isNse ? 'KES' : 'USD',
        quote: {
          price: num(q.price) != null ? num(q.price) : num(sig && sig.price),
          change: num(q.changePercent) != null ? num(q.changePercent) : num(sig && sig.change),
          volume: num(q.volume) != null ? num(q.volume) : num(sig && sig.rawVolume),
          dayHigh: num(q.dayHigh),
          dayLow: num(q.dayLow),
          previousClose: num(q.previousClose),
          marketCap: num(q.marketCap) || num(f.marketCap) || null,
        },
        signal: sig ? {
          rating: sig.signal,
          confidence: num(sig.confidence),
          type: sig.type,
          timeframe: sig.timeframe,
          entry: num(sig.entry),
          stopLoss: num(sig.stopLoss),
          target1: num(sig.target1),
          target2: num(sig.target2),
          target3: num(sig.target3),
          riskReward: num(sig.riskReward),
          positionSize: sig.positionSize,
          mlWinProb: sig.mlWinProb,
          regime: sig.regime,
          weeklyTrend: sig.weeklyTrend,
          overall: num(an.overall && an.overall.score),
          overallGrade: (an.overall && an.overall.grade) || null,
          fundamental: num(an.fundamental && an.fundamental.score),
          technical: num(an.technical && an.technical.score),
          financial: num(an.financial && an.financial.score),
          macro: num(an.macro && an.macro.score),
          insider: an.insider ? num(an.insider.score) : null,
        } : null,
        metrics: {
          pe: num(f.peRatio),
          pb: num(f.pbRatio),
          evEbitda: num(f.evEbitda),
          dividendYield: num(f.dividendYield),
          revenueGrowth: num(f.revenueGrowth),
          epsGrowth: num(f.epsGrowth),
          epsSurprise: num(f.epsSurprise),
          marginChange: num(f.marginChange),
          roe: num(f.roe),
          fcfYield: num(f.fcfYield),
          debtEquity: num(f.debtToEquity),
          currentRatio: num(f.currentRatio),
          altmanZ: num(f.altmanZ),
          payoutRatio: num(f.payoutRatio),
          dataSource: f.dataSource || null,
        },
        technicals: {
          rsi: num(ti.rsi),
          rsiSignal: ti.rsiSignal || null,
          macdSignal: ti.macdSignal || null,
          trendSignal: ti.trendSignal || null,
          momentum: ti.momentum || null,
          momentumSignal: ti.momentumSignal || null,
          volumeSignal: ti.volumeSignal || null,
          bbSignal: ti.bbSignal || null,
        },
        performance: perf[i] ? {
          y1: num(perf[i].y1), ytd: num(perf[i].ytd),
          y3Annualized: num(perf[i].y3Annualized), y5Annualized: num(perf[i].y5Annualized),
          y10Annualized: num(perf[i].y10Annualized), spanYears: num(perf[i].spanYears),
          basis: perf[i].basis || null,
        } : null,
        risk: perf[i] ? {
          volatility: num(perf[i].volatility), maxDrawdown1y: num(perf[i].maxDrawdown1y),
          high52: num(perf[i].high52), low52: num(perf[i].low52), fromHigh52: num(perf[i].fromHigh52),
        } : null,
      };
    });

    res.json({ success: true, stocks, timestamp: new Date().toISOString() });
  } catch (error) {
    console.error('Compare error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signals/summary', async (req, res) => {
  try {
    const summary = await getSignalsSummary();
    res.json(summary);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signal/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const signal = await getSignalForStock(symbol);
    if (!signal) return res.json({ signal: null, found: false });
    res.json({ ...signal, found: true });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signals/calibration', async (req, res) => {
  try {
    const stats = await require('./targetCalibrationService').getStats();
    res.json({ horizons: stats });
  } catch (error) {
    res.status(500).json({ error: 'Calibration unavailable' });
  }
});

// Secondary-source enrichment (S&P Global/TipRanks via StockAnalysis):
// analyst consensus/forecasts, ownership, short interest and valuation stats.
app.get('/api/enrichment/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    if (req.query.peek === '1') {
      return res.json({ symbol, enrichment: stockAnalysisEnrichmentService.peek(symbol) });
    }
    const enrichment = await stockAnalysisEnrichmentService.getEnrichment(symbol);
    res.json({ symbol, enrichment: enrichment || null, found: !!enrichment });
  } catch (error) {
    res.status(500).json({ error: 'Enrichment lookup failed' });
  }
});

// ─── Signal Engine Management Routes ────────────────────────────────────
app.get('/api/signals/backtest', async (req, res) => {
  try {
    const stats = await computeBacktestStats({
      days: parseInt(req.query.days) || 180,
      limit: parseInt(req.query.limit) || 500,
      signalType: req.query.signal || null,
      minConfidence: parseInt(req.query.minConfidence) || 0,
    });
    res.json({ success: true, stats });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signals/phase1-benchmark', async (req, res) => {
  try {
    const data = await getPhase1Benchmark();
    res.json(data);
  } catch (error) {
    console.error('[Phase1] benchmark error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to load Phase 1 benchmark' });
  }
});

app.get('/api/signals/forward-test', async (req, res) => {
  try {
    const { symbol, resolved, limit, offset, action } = req.query;
    if (symbol || resolved !== undefined || req.query.limit || action) {
      const result = getForwardTestPredictions({
        symbol: symbol || undefined,
        resolved: resolved !== undefined ? resolved === 'true' : undefined,
        action: action || undefined,
        limit: parseInt(limit) || 50,
        offset: parseInt(offset) || 0,
      });
      return res.json({ success: true, ...result });
    }
    const stats = await getForwardTestStats();
    res.json({ success: true, stats });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/signals/forward-test/resolve', async (req, res) => {
  try {
    const result = await resolveAllForwardPredictions();
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signals/live-path', async (req, res) => {
  try {
    const snapshot = getLiveTestSnapshot();
    res.json({ success: true, snapshot });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signals/sells', async (req, res) => {
  try {
    const audit = await getSellAudit();
    res.json({ success: true, audit });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signals/audit', async (req, res) => {
  try {
    const result = await getAuditLog({
      type: req.query.type || null,
      limit: parseInt(req.query.limit) || 100,
      offset: parseInt(req.query.offset) || 0,
    });
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signals/engine/config', async (req, res) => {
  try {
    const view = req.query.view || 'full';
    res.json({ success: true, config: getEngineConfig(view) });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.put('/api/signals/engine/config', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const config = updateEngineConfig(req.body);
    res.json({ success: true, config });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// Walk-forward parameter re-fit: GET returns the latest suggestion (never
// auto-applied); POST runs a fresh fit. Sample-gated; see paramRefit.js.
app.get('/api/signals/engine/refit', async (req, res) => {
  try {
    const r = await pool.query(`SELECT config_value, updated_at FROM engine_config WHERE config_key = 'param_suggestions'`);
    res.json({ success: true, suggestion: r.rows[0]?.config_value || null, updatedAt: r.rows[0]?.updated_at || null });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/signals/engine/refit', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await refitParameters({ apply: req.body?.apply === true });
    res.json({ success: true, result });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/signals/engine/health', async (req, res) => {
  try {
    // Warm stale quotes for monitored positions (bounded by _monitoredQuoteWarming
    // + the 30s QUOTE_CACHE_TTL) so the health read returns fresh mark-to-market.
    await refreshMonitoredQuotes();
    // Refresh the resolved-outcomes tally from signal_outcomes (SIGNAL_WINDOW_DAYS)
    // so the Health tab's resolved win rate mirrors the Forward Test / Audit tab
    // instead of a stale startup-only snapshot.
    await refreshPerformanceStats();
    const health = getEngineHealth();
    health.liveTest = getLiveTestSnapshot();
    res.json({ success: true, health });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/company/:symbol/profile', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const profile = await getCompanyProfile(symbol);
    res.json(profile || {});
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/company/:symbol/financials', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const [income, balance, cashflow] = await Promise.all([
      getIncomeStatement(symbol).catch(() => null),
      getBalanceSheet(symbol).catch(() => null),
      getCashFlowStatement(symbol).catch(() => null),
    ]);
    res.json({ incomeStatement: income, balanceSheet: balance, cashFlow: cashflow });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- News Routes ---
app.get('/api/news', requireApiKeyTier('free'), async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const category = req.query.category || 'all';
    const news = await getAllNews(limit, category);
    res.json(news);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/news/summary', requireApiKeyTier('free'), async (req, res) => {
  try {
    const summary = await getNewsSummary();
    res.json(summary);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/news/kenyan', requireApiKeyTier('free'), async (req, res) => {
  try {
    res.json({ stocks: KENYAN_STOCKS });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/news/hot', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 20;
    const news = await getAllNews(200);
    const hotNews = news.filter(a => a.hot).slice(0, limit);
    res.json(hotNews);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// Lazy excerpt fetcher (used by Yahoo Finance cards to avoid scraping on every load)
app.get('/api/news/excerpt', requireApiKeyTier('free'), async (req, res) => {
  try {
    const url = req.query.url;
    if (!url || typeof url !== 'string' || !/^https?:\/\//.test(url)) {
      return res.status(400).json({ excerpt: null });
    }
    const { fetchYahooExcerpt } = require('./newsService');
    const excerpt = await fetchYahooExcerpt(url);
    return res.json({ excerpt: excerpt || null });
  } catch (error) {
    return res.json({ excerpt: null });
  }
});

// Per-ticker aggregated news sentiment ({ SYMBOL: 'positive'|'negative'|'neutral' }).
app.get('/api/news/sentiment', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const sentiment = await getAggregatedSentiment();
    res.json(sentiment || {});
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// Macro conditions with live World Bank/IMF data and provenance (`meta`), so the
// frontend can show the source and as-of year for each figure.
app.get('/api/macro', async (req, res) => {
  try {
    const { getMacroIndicators } = require('./macroService');
    const indicators = await getMacroIndicators();
    res.json({ success: true, ...indicators });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Watchlist Routes (with in-memory fallback when DB unavailable) ---
const _watchlistMemory = {};

const WATCHLIST_DB_UNAVAILABLE = { code: 'DB_UNAVAILABLE' };
function isDbError(err) {
  return err && (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND' || err.message?.includes('connect ECONNREFUSED') || err.message?.includes('does not exist') || err.message?.includes('relation') || err.code === '42P01');
}

function getMemoryWatchlist(userId) { return _watchlistMemory[userId] || []; }
function setMemoryWatchlist(userId, items) { _watchlistMemory[userId] = items; }

app.get('/api/watchlist', authenticateTokenOrApiKey, async (req, res) => {
  try {
    const userId = req.query.userId || (req.user && req.user.id) || (req.apiKeyUser && req.apiKeyUser.id);
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query('SELECT * FROM watchlist_items WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
    const memItems = getMemoryWatchlist(userId);
    // Merge: DB results take priority, append any in-memory items not in DB
    const dbSymbols = new Set(result.rows.map(r => r.symbol));
    const extra = memItems.filter(m => !dbSymbols.has(m.symbol));
    const merged = [...result.rows, ...extra];
    setMemoryWatchlist(userId, merged);
    res.json(merged);
  } catch (error) {
    const userId = req.query.userId || (req.user && req.user.id) || (req.apiKeyUser && req.apiKeyUser.id);
    console.warn('[Watchlist] DB query failed, using in-memory:', error.message);
    if (userId) {
      const items = getMemoryWatchlist(userId);
      return res.json(items.map((r, i) => ({ ...r, id: r.id || `mem_${i}` })));
    }
    res.json([]);
  }
});

app.post('/api/watchlist', async (req, res) => {
  try {
    const { symbol, company_name, notes, target_price, userId } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query(
      `INSERT INTO watchlist_items (symbol, company_name, notes, target_price, user_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (symbol, user_id) DO UPDATE SET company_name = $2, notes = $3, target_price = $4
       RETURNING *`,
      [symbol?.toUpperCase(), company_name, notes, target_price, userId]
    );
    setMemoryWatchlist(userId, [...getMemoryWatchlist(userId).filter(i => i.symbol !== symbol?.toUpperCase()), result.rows[0]]);
    res.status(201).json(result.rows[0]);
  } catch (error) {
    const { symbol, company_name, notes, target_price, userId } = req.body;
    console.warn('[Watchlist] DB insert failed, using in-memory:', error.message);
    if (symbol && userId) {
      const items = getMemoryWatchlist(userId);
      const exists = items.find(i => i.symbol === symbol?.toUpperCase());
      const entry = { id: `mem_${Date.now()}`, symbol: symbol?.toUpperCase(), company_name: company_name || symbol, notes: notes || null, target_price: target_price || null, user_id: userId, created_at: new Date().toISOString() };
      if (exists) Object.assign(exists, entry);
      else items.push(entry);
      setMemoryWatchlist(userId, items);
      return res.status(201).json(entry);
    }
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.delete('/api/watchlist/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'Invalid id' });
    await pool.query('DELETE FROM watchlist_items WHERE id = $1', [id]);
    // Also clean memory for all users
    Object.keys(_watchlistMemory).forEach(uid => {
      _watchlistMemory[uid] = _watchlistMemory[uid].filter(i => i.id !== id && i.id !== `mem_${id}`);
    });
    res.json({ success: true });
  } catch (error) {
    console.warn('[Watchlist] DB delete failed, cleaning in-memory:', error.message);
    const id = req.params.id;
    Object.keys(_watchlistMemory).forEach(uid => {
      _watchlistMemory[uid] = _watchlistMemory[uid].filter(i => i.id !== parseInt(id) && i.id !== `mem_${id}`);
    });
    res.json({ success: true });
  }
});

// ── Portfolio Statement (must be BEFORE :userId param route) ──
app.get('/api/portfolio/statement', requireOwnership, async (req, res) => {
  try {
    const userId = parseInt(req.query.userId);
    const period = (req.query.period || '1M').toUpperCase();
    if (!userId) return res.status(400).json({ error: 'userId is required' });

    const { rows } = await pool.query(
      `SELECT id, ticker, name, shares, avg_cost, current_price, sector, market, created_at
       FROM portfolio_holdings WHERE user_id = $1 ORDER BY ticker`,
      [userId]
    );

    const emptyResponse = {
      generatedAt: new Date().toISOString(),
      holdings: [], summary: {
        totalValue: 0, totalCost: 0, totalPnL: 0, pnlPercent: 0,
        nseValue: 0, globalValue: 0, nseCost: 0, globalCost: 0,
        nsePnL: 0, globalPnL: 0, holdingsCount: 0,
        nseCount: 0, globalCount: 0, fxRate: 130, dailyChange: 0, dailyChangePercent: 0,
      },
      sectorAllocation: [], valueHistory: [], bestPerformers: [], worstPerformers: [], tradeHistory: [], brokerEquity: 0, brokerBalance: 0,
    };

    // Determine history date range based on period
    const now = new Date();
    let historyFrom;
    switch (period) {
      case '1D': historyFrom = new Date(now.getTime() - 24 * 60 * 60 * 1000); break;
      case '1W': historyFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000); break;
      case '1M': historyFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000); break;
      case '1Y': historyFrom = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000); break;
      default: historyFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    // Fetch value history (gracefully handle missing table/column)
    let historyRes;
    try {
      historyRes = await pool.query(
        `SELECT total_value, invested_value, snapshot_date FROM portfolio_value_history
         WHERE user_id = $1 AND snapshot_date >= $2 ORDER BY snapshot_date ASC`,
        [userId, historyFrom]
      );
    } catch {
      historyRes = { rows: [] };
    }

    // Fetch broker trade history + open positions (before early return so broker-only users get data)
    let tradeHistory = [];
    let brokerHoldings = [];
    let brokerEquity = 0;
    let brokerBalance = 0;
    const brokerPositionTickers = new Set();
    try {
      const brokerConns = await pool.query(
        'SELECT id, account_name, config, api_key FROM broker_connections WHERE user_id = $1 AND connected = true ORDER BY id DESC',
        [userId]
      );
      if (brokerConns.rows.length > 0) {
        // Deduplicate by accountId|server (matching frontend logic)
        const seenDedup = new Set();
        const deduped = [];
        for (const r of brokerConns.rows) {
          const cfg = typeof r.config === 'string' ? JSON.parse(r.config) : (r.config || {});
          const key = `${cfg.accountId || ''}|${cfg.server || ''}`;
          if (key !== '|') {
            if (seenDedup.has(key)) continue;
            seenDedup.add(key);
          }
          deduped.push(r);
        }
        const connIds = deduped.map(r => r.id);
        const snapRes = await pool.query(
          `SELECT DISTINCT ON (broker_connection_id) broker_connection_id, positions, trade_history, snapshot_at, equity, balance
           FROM broker_account_snapshots
           WHERE broker_connection_id = ANY($1::int[])
           ORDER BY broker_connection_id, snapshot_at DESC`,
          [connIds]
        );
        const connNames = {};
        for (const r of deduped) connNames[r.id] = r.account_name;
        for (const s of snapRes.rows) {
          brokerEquity += parseFloat(s.equity) || 0;
          brokerBalance += parseFloat(s.balance) || 0;
          // Collect tickers from broker positions to avoid double-counting manual holdings
          const brokerPositions = typeof s.positions === 'string' ? JSON.parse(s.positions) : (s.positions || []);
          for (const pos of brokerPositions) {
            const ticker = (pos.symbol || pos.ticker || '').toUpperCase().trim();
            if (ticker) brokerPositionTickers.add(ticker);
          }
          // Trade history
          const th = typeof s.trade_history === 'string' ? JSON.parse(s.trade_history) : (s.trade_history || []);
          for (const t of th) {
            tradeHistory.push({ ...t, _brokerName: connNames[s.broker_connection_id] || `Broker #${s.broker_connection_id}` });
          }
          // Virtual account-level holding per broker connection
          const connEquity = parseFloat(s.equity) || 0;
          const connBalance = parseFloat(s.balance) || 0;
          const connPnl = connEquity - connBalance;
          const connPnlPct = connBalance > 0 ? Math.round((connPnl / connBalance) * 1000) / 10 : 0;
          const connName = connNames[s.broker_connection_id] || `Broker #${s.broker_connection_id}`;
          brokerHoldings.push({
            id: `broker_conn_${s.broker_connection_id}`,
            ticker: connName,
            name: `${connName} Account`,
            shares: 1,
            avgCost: Math.round(connBalance * 100) / 100,
            currentPrice: Math.round(connEquity * 100) / 100,
            value: Math.round(connEquity * 100) / 100,
            cost: Math.round(connBalance * 100) / 100,
            pnl: Math.round(connPnl * 100) / 100,
            pnlPercent: connPnlPct,
            sector: 'Broker',
            market: 'Global',
            _brokerName: connName,
          });
        }
        tradeHistory.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
      }
    } catch (err) {
      console.error('Error fetching broker data for statement:', err.message);
    }

    if (rows.length === 0 && brokerHoldings.length === 0) return res.json({ ...emptyResponse, tradeHistory, brokerEquity, brokerBalance });

    const fxRate = await getFxRate();

    // Fetch live quotes (price + previousClose) in parallel
    const liveQuotes = await Promise.all(rows.map(r =>
      getLiveQuote(r.market, r.ticker).then(q => q || { price: parseFloat(r.current_price) || parseFloat(r.avg_cost) || 0, previousClose: 0 })
    ));

    const holdings = [];
    let nseValue = 0, globalValue = 0, nseCost = 0, globalCost = 0;
    let dailyChange = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      // Skip manual holdings that are already tracked inside a linked broker account
      if (brokerPositionTickers.has(r.ticker.toUpperCase().trim())) continue;
      const { price: livePrice, previousClose } = liveQuotes[i];
      const avgC = parseFloat(r.avg_cost) || 0;
      const shares = parseFloat(r.shares) || 0;
      const val = livePrice * shares;
      const cost = avgC * shares;
      const pnlVal = val - cost;
      const pnlPctVal = cost > 0 ? ((val - cost) / cost * 100) : 0;
      dailyChange += (livePrice - previousClose) * shares;

      if (r.market === 'NSE') { nseValue += val; nseCost += cost; }
      else { globalValue += val; globalCost += cost; }

      holdings.push({
        id: r.id, ticker: r.ticker, name: r.name || r.ticker,
        shares, avgCost: avgC, currentPrice: livePrice,
        value: val, pnl: pnlVal, pnlPercent: Math.round(pnlPctVal * 10) / 10,
        sector: r.sector || 'Other', market: r.market || 'NSE',
        acquired: r.created_at ? r.created_at.toISOString().split('T')[0] : null,
      });
    }

    // Add broker positions as holdings
    for (const bh of brokerHoldings) {
      holdings.push(bh);
    }

    const nsePnL = nseValue - nseCost;
    // Use broker equity/balance for global portfolio summary (actual account value in USD)
    const globalValueTotal = globalValue + brokerEquity;
    const globalCostTotal = globalCost + brokerBalance;
    const globalPnL = globalValueTotal - globalCostTotal;
    const totalValue = nseValue + globalValueTotal * fxRate;
    const totalCost = nseCost + globalCostTotal * fxRate;
    const totalPnL = totalValue - totalCost;

    // Daily change computed from live (price - previousClose) * shares for each holding
    let dailyChangePercent = totalValue > 0 ? (dailyChange / (totalValue - dailyChange)) * 100 : 0;

    // Sector allocation (skip broker positions)
    const sectorMap = {};
    for (const h of holdings) {
      if (h._brokerName) continue;
      const valKes = h.market === 'NSE' ? h.value : h.value * fxRate;
      sectorMap[h.sector] = (sectorMap[h.sector] || 0) + valKes;
    }
    const sectorAllocation = Object.entries(sectorMap)
      .map(([sector, value]) => ({ sector, value, pct: totalValue > 0 ? Math.round((value / totalValue) * 100) : 0 }))
      .sort((a, b) => b.value - a.value);

    // Best/worst performers (skip broker positions, non-zero P&L)
    const sortedByPnl = [...holdings].filter(h => !h._brokerName).sort((a, b) => b.pnlPercent - a.pnlPercent);
    const bestPerformers = sortedByPnl.filter(h => h.pnlPercent > 0).slice(0, 5);
    const worstPerformers = sortedByPnl.filter(h => h.pnlPercent < 0).slice(-5).reverse();

    // Value history
    const valueHistory = (historyRes.rows || []).map(r => {
      const d = r.snapshot_date ? new Date(r.snapshot_date) : null;
      return {
        date: d ? d.toISOString() : new Date().toISOString(),
        totalValue: parseFloat(r.total_value),
        investedValue: parseFloat(r.invested_value),
      };
    });

    res.json({
      generatedAt: new Date().toISOString(),
      holdings,
      summary: {
        totalValue: Math.round(totalValue * 100) / 100,
        totalCost: Math.round(totalCost * 100) / 100,
        totalPnL: Math.round(totalPnL * 100) / 100,
        pnlPercent: totalCost > 0 ? Math.round((totalPnL / totalCost) * 1000) / 10 : 0,
        nseValue: Math.round(nseValue * 100) / 100,
        globalValue: Math.round(globalValueTotal * 100) / 100,
        globalCost: Math.round(globalCostTotal * 100) / 100,
        nsePnL: Math.round(nsePnL * 100) / 100,
        globalPnL: Math.round(globalPnL * 100) / 100,
        nsePnLPercent: nseCost > 0 ? Math.round((nsePnL / nseCost) * 1000) / 10 : 0,
        globalPnLPercent: globalCostTotal > 0 ? Math.round((globalPnL / globalCostTotal) * 1000) / 10 : 0,
        holdingsCount: holdings.length,
        nseCount: holdings.filter(h => h.market === 'NSE').length,
        globalCount: holdings.filter(h => h.market !== 'NSE').length,
        fxRate,
        dailyChange: Math.round(dailyChange * 100) / 100,
        dailyChangePercent: Math.round(dailyChangePercent * 10) / 10,
      },
      sectorAllocation,
      valueHistory,
      bestPerformers,
      worstPerformers,
      tradeHistory,
      brokerEquity: Math.round(brokerEquity * 100) / 100,
      brokerBalance: Math.round(brokerBalance * 100) / 100,
    });
  } catch (err) {
    console.error('Error generating portfolio statement:', err);
    res.status(500).json({ error: 'Failed to generate portfolio statement' });
  }
});

// Real historical benchmark data.
//
// There is no free historical feed for the NSE 20: Yahoo carries no NSE
// coverage, and nseIndexScraper only reads live snapshot pages. The S&P 500 is
// available as daily closes from the Yahoo chart API, so it is the only
// benchmark we report as a real number. The NSE 20 is returned as null so the UI
// can say "unavailable" rather than render a fabricated figure - the previous
// implementation synthesized both series with Math.random() on every request,
// so the numbers moved on each poll, and the frontend then divided by a
// first-point value of 0, collapsing both benchmarks to +0.0%.
const SP500_HISTORY_CACHE = { data: null, at: 0 };
const SP500_HISTORY_TTL_MS = 60 * 60 * 1000; // 1h - daily closes change once a day

function yahooRangeForDays(days) {
  if (days <= 1) return '5d';
  if (days <= 7) return '1mo';
  if (days <= 31) return '1mo';
  if (days <= 93) return '3mo';
  if (days <= 186) return '6mo';
  if (days <= 366) return '1y';
  if (days <= 730) return '2y';
  return '5y';
}

/** Real daily S&P 500 closes, ascending. Returns [] if unavailable. */
async function getSp500History(days) {
  if (SP500_HISTORY_CACHE.data && Date.now() - SP500_HISTORY_CACHE.at < SP500_HISTORY_TTL_MS) {
    return SP500_HISTORY_CACHE.data;
  }
  try {
    const { data } = await axios.get(
      `https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=${yahooRangeForDays(days)}&interval=1d`,
      { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0' } }
    );
    const result = data?.chart?.result?.[0];
    const stamps = result?.timestamp || [];
    const closes = result?.indicators?.quote?.[0]?.close || [];
    const out = [];
    for (let i = 0; i < stamps.length; i++) {
      const c = closes[i];
      if (c != null && isFinite(c)) out.push({ t: stamps[i] * 1000, c });
    }
    if (out.length > 1) {
      SP500_HISTORY_CACHE.data = out;
      SP500_HISTORY_CACHE.at = Date.now();
    }
    return out;
  } catch (e) {
    return [];
  }
}

/** Resample an ascending [{t, c}] series down to n evenly spaced points. */
function sampleCloses(series, n) {
  if (!series || series.length === 0) return [];
  if (n <= 1) return [series[series.length - 1].c];
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(series[Math.round((i / (n - 1)) * (series.length - 1))].c);
  }
  return out;
}

// Real NSE benchmark.
//
// No free NSE index history is reachable from this host, so we accumulate it.
// Every indices refresh persists one close per NSE index for today, and the
// benchmark is computed from the accumulated series. Short windows (1D, 1W)
// become usable within days; longer windows need the history to build up, and
// until then the endpoint reports nse20 as null rather than inventing a number.
//
// The NSE 20 is the benchmark rather than the NSE All Share index because the
// NSE 20 is what Kenyan investors and the press quote as "the NSE".
const NSE_BENCHMARK_SYMBOL = 'NSE:NSE20';
let nseHistoryTimer = null;

/** Persist today's NSE index levels. Idempotent: re-runs overwrite the same day. */
async function recordNseIndexHistory() {
  try {
    const all = await indicesService.getAllIndices().catch(() => ({}));
    const day = new Date();
    const tradeDate = `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(day.getUTCDate()).padStart(2, '0')}`;
    for (const [symbol, data] of Object.entries(all || {})) {
      if (!symbol.startsWith('NSE:')) continue;
      const close = parseFloat(data && data.value);
      if (!isFinite(close) || close <= 0) continue;
      await pool.query(
        `INSERT INTO nse_index_history (symbol, trade_date, close)
         VALUES ($1, $2, $3)
         ON CONFLICT (symbol, trade_date) DO UPDATE SET close = EXCLUDED.close, recorded_at = CURRENT_TIMESTAMP`,
        [symbol, tradeDate, close]
      );
    }
  } catch (e) {
    // The table may not exist yet on the very first boot; never let this break startup.
    if (!/nse_index_history/.test(e.message || '')) {
      console.warn('[nseIndexHistory] record failed:', e.message);
    }
  }
}

function startNseIndexHistoryRecorder() {
  if (nseHistoryTimer) return;
  const tick = () => { recordNseIndexHistory().catch(() => {}); };
  setTimeout(tick, 15000);
  nseHistoryTimer = setInterval(tick, 30 * 60 * 1000); // 30 min
  nseHistoryTimer.unref?.();
}

/**
 * Slice an ascending [{t, c}] series to the window ending `cutoffDayStart`, and
 * keep the last bar from before it as the baseline. Day boundaries matter: S&P
 * bars are stamped at 13:30 UTC, so a rolling "now - 1 day" cutoff can exclude
 * today's bar and leave a 1D window with nothing to measure against (which
 * silently reported a 5-day move as a 1-day one).
 */
function windowSeries(series, cutoffDayStart) {
  if (!series || series.length === 0) return [];
  const inWindow = series.filter(p => p.t >= cutoffDayStart);
  const prior = series[series.findIndex(p => p.t >= cutoffDayStart) - 1];
  return prior ? [prior, ...inWindow] : inWindow;
}

// ── Portfolio Performance (must be BEFORE :userId param route) ──
app.get('/api/portfolio/performance', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const period = req.query.period || '6M';

    const periodMap = { '1D': 1, '1W': 7, '1M': 30, '3M': 90, '6M': 180, '1Y': 365, 'ALL': 9999 };
    const days = periodMap[period] || 180;

    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const { rows: snapshots } = await pool.query(
      `SELECT total_value, snapshot_date FROM portfolio_value_history
       WHERE user_id = $1 AND snapshot_date >= $2 ORDER BY snapshot_date ASC`,
      [userId, cutoff]
    );

    const { rows: accountRows } = await pool.query(
      'SELECT initial_capital, initial_capital_usd FROM paper_accounts WHERE user_id = $1', [userId]
    );
    const fxRate = await getFxRate();
    const currentPv = await getPortfolioValue(userId);
    const currentValue = currentPv ? currentPv.combinedValue : 0;
    const initialCapital = accountRows.length > 0
      ? parseFloat(accountRows[0].initial_capital) + parseFloat(accountRows[0].initial_capital_usd) * fxRate
      : 1000000;

    // Real benchmark closes over the same window as the portfolio series.
    // S&P 500 comes from the Yahoo chart API; the NSE 20 comes from the daily
    // closes we have accumulated in nse_index_history (see recordNseIndexHistory).
    const cutoffDayStart = Date.UTC(
      cutoff.getUTCFullYear(), cutoff.getUTCMonth(), cutoff.getUTCDate()
    );
    const spSeries = windowSeries(await getSp500History(days).catch(() => []), cutoffDayStart);

    const nseRows = await pool.query(
      `SELECT trade_date, close FROM nse_index_history
       WHERE symbol = $1 ORDER BY trade_date ASC`,
      [NSE_BENCHMARK_SYMBOL]
    ).catch(() => ({ rows: [] }));
    const nseAll = (nseRows.rows || [])
      .map(r => ({ t: Date.parse(`${String(r.trade_date).slice(0, 10)}T00:00:00Z`), c: parseFloat(r.close) }))
      .filter(p => isFinite(p.t) && isFinite(p.c) && p.c > 0);
    const nseSince = nseAll.length ? new Date(nseAll[0].t).toISOString().slice(0, 10) : null;
    // Only report the NSE benchmark when our accumulated history actually spans
    // the requested window. Without this a 1Y request would clamp to whatever
    // few closes exist and report a 5-day return as a 1-year one - the same
    // class of misleading number this whole change set exists to remove.
    const nseCoversWindow = nseAll.length >= 2 && nseAll[0].t <= cutoffDayStart;
    const nseSeries = nseCoversWindow ? windowSeries(nseAll, cutoffDayStart) : [];

    const spHasReal = spSeries.length >= 2;
    const nseHasReal = nseSeries.length >= 2;
    const spFirst = spHasReal ? spSeries[0].c : 0;
    const nseFirst = nseHasReal ? nseSeries[0].c : 0;
    const spPctOf = (close) => (spFirst > 0 ? ((close - spFirst) / spFirst) * 100 : 0);
    const nsePctOf = (close) => (nseFirst > 0 ? ((close - nseFirst) / nseFirst) * 100 : 0);

    const hasHistory = snapshots.length > 0;
    const numPoints = hasHistory ? Math.max(1, snapshots.length) : 12;
    const spSamples = spHasReal ? sampleCloses(spSeries, numPoints) : [];
    const nseSamples = nseHasReal ? sampleCloses(nseSeries, numPoints) : [];
    const data = [];

    if (hasHistory) {
      const firstValue = parseFloat(snapshots[0].total_value);

      for (let i = 0; i < numPoints; i++) {
        const snap = snapshots[i] || snapshots[snapshots.length - 1];
        const portfolioVal = parseFloat(snap.total_value);
        const spClose = spSamples[i];
        const nseClose = nseSamples[i];

        data.push({
          month: formatDateLabel(new Date(snap.snapshot_date), days),
          portfolio: firstValue > 0 ? ((portfolioVal - firstValue) / firstValue) * 100 : 0,
          nse20: nseClose != null ? nsePctOf(nseClose) : null,
          sp500: spClose != null ? spPctOf(spClose) : null,
          portfolioRaw: portfolioVal,
          nse20Raw: nseClose != null ? nseClose : null,
          sp500Raw: spClose != null ? spClose : null,
        });
      }
    } else {
      for (let i = 0; i < numPoints; i++) {
        const spClose = spSamples[i];
        const nseClose = nseSamples[i];
        const d = new Date(Date.now() - (numPoints - i) * (days / numPoints) * 24 * 60 * 60 * 1000);

        data.push({
          month: formatDateLabel(d, days),
          portfolio: 0,
          nse20: nseClose != null ? nsePctOf(nseClose) : null,
          sp500: spClose != null ? spPctOf(spClose) : null,
          portfolioRaw: 0,
          nse20Raw: nseClose != null ? nseClose : null,
          sp500Raw: spClose != null ? spClose : null,
        });
      }
    }

    const totalReturn = currentValue - initialCapital;
    const totalReturnPercent = initialCapital > 0 ? ((currentValue - initialCapital) / initialCapital) * 100 : 0;

    res.json({
      data,
      period,
      hasHistory,
      currentValue: Math.round(currentValue * 100) / 100,
      totalReturn: Math.round(totalReturn * 100) / 100,
      totalReturnPercent: Math.round(totalReturnPercent * 10) / 10,
      fxRate,
      // Earliest accumulated NSE 20 close, so the UI can say the benchmark is
      // still collecting rather than showing a misleading 0.0% or "N/A".
      nseBenchmarkSince: nseSince,
      nseBenchmarkPoints: nseAll.length,
    });
  } catch (err) {
    console.error('Error in portfolio performance:', err);
    res.status(500).json({ error: 'Failed to generate performance data' });
  }
});

// --- Portfolio Routes ---
app.get('/api/portfolio/:userId', async (req, res) => {
  try {
    const userId = req.params.userId;
    const holdings = await pool.query(
      'SELECT * FROM portfolio_holdings WHERE user_id = $1 ORDER BY sector, ticker', [userId]
    );
    const account = await pool.query(
      'SELECT * FROM paper_accounts WHERE user_id = $1', [userId]
    );
    res.json({ holdings: holdings.rows, account: account.rows[0] || null });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/portfolio/:userId/holdings', async (req, res) => {
  try {
    const userId = req.params.userId;
    const result = await pool.query(
      'SELECT * FROM portfolio_holdings WHERE user_id = $1 ORDER BY sector, ticker', [userId]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/portfolio/:userId/account', async (req, res) => {
  try {
    const userId = req.params.userId;
    const result = await pool.query('SELECT * FROM paper_accounts WHERE user_id = $1', [userId]);
    res.json(result.rows[0] || null);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/portfolio/holdings', async (req, res) => {
  try {
    const { user_id, ticker, shares, avg_cost, name, sector, market } = req.body;
    const result = await pool.query(
      `INSERT INTO portfolio_holdings (user_id, ticker, shares, avg_cost, name, sector, market)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, ticker) DO UPDATE SET shares = $3, avg_cost = $4, name = $5, sector = $6, market = $7
       RETURNING *`,
      [user_id, ticker?.toUpperCase(), shares, avg_cost, name, sector || 'Other', market || 'NSE']
    );
    snapshotPortfolioValue(user_id).catch(() => {});
    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.delete('/api/portfolio/holdings/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM portfolio_holdings WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Paper Trading Routes ---
app.post('/api/trade', async (req, res) => {
  try {
    const { user_id, ticker, type, shares, price, name, market, sector, currency } = req.body;
    if (!user_id || !ticker || !type || !shares || !price) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const totalValue = shares * price;
    const commission = totalValue * 0.01;
    const fees = totalValue * 0.001;
    const tradeCurrency = currency || (market === 'NSE' ? 'KES' : 'USD');
    const result = await pool.query(
      `INSERT INTO paper_trades (user_id, ticker, name, shares, price, type, market, sector, currency, total_value, commission, fees)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [user_id, ticker, name, shares, price, type, market || 'NSE', sector || 'Other', tradeCurrency, totalValue, commission, fees]
    );
    snapshotPortfolioValue(user_id).catch(() => {});
    pool.query('SELECT email, full_name FROM users WHERE id = $1', [user_id]).then(u => {
      if (u.rows.length) logUserActivity(user_id, u.rows[0].email, u.rows[0].full_name, 'trade', { ticker, type, shares, price, market }, req.ip);
    });
    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/trades/:userId', async (req, res) => {
  try {
    const userId = req.params.userId;
    const limit = parseInt(req.query.limit) || 50;
    const result = await pool.query(
      'SELECT * FROM paper_trades WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', [userId, limit]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// Verify the authenticated user owns a row in the given table (admins bypass).
function requireResourceOwner(table, idParam = 'id') {
  return async (req, res, next) => {
    try {
      const isAdmin = req.user?.role === 'admin' || req.user?.role === 'super_admin';
      const { rows } = await pool.query(`SELECT user_id FROM ${table} WHERE id = $1`, [req.params[idParam]]);
      if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
      if (!isAdmin && String(rows[0].user_id) !== String(req.user?.id)) {
        return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
      }
      next();
    } catch (error) {
      res.status(500).json({ error: 'An unexpected error occurred' });
    }
  };
}

// --- Broker Routes ---
// Unified broker-connections API (used by frontend)
app.get('/api/broker-connections', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const connections = await brokerService.getConnections(userId);
    res.json(connections);
  } catch (err) {
    console.error('Error fetching broker connections:', err.message);
    res.status(500).json({ error: 'Failed to fetch broker connections' });
  }
});

app.post('/api/broker-connections', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const { userId, brokerType, accountName, apiKey, apiSecret, config } = req.body;
    if (!userId || !brokerType || !accountName) {
      return res.status(400).json({ error: 'userId, brokerType, and accountName are required' });
    }
    const connection = await brokerService.saveConnection(userId, brokerType, accountName, apiKey || '', apiSecret || '', config || {});
    res.status(201).json(connection);
  } catch (error) {
    console.error('Error creating broker connection:', error.message);
    res.status(500).json({ error: 'Failed to create broker connection' });
  }
});

// Parse broker credentials from email text
function parseBrokerEmail(emailText) {
  const result = { brokerName: '', accountId: '', password: '', investorPassword: '', accountType: 'Demo', server: '', platform: '', platformType: 'mt5' };

  // Known broker names
  const knownBrokers = [
    'INGOT Brokers', 'FXTM', 'Exness', 'IC Markets', 'XM', 'Pepperstone',
    'OANDA', 'IG', 'Plus500', 'eToro', 'Forex.com', 'AvaTrade', 'FBS',
    'HotForex', 'HFM', 'RoboForex', 'Tickmill', 'Admiral Markets', 'Admirals',
    'FP Markets', 'OctaFX', 'JustMarkets', 'Deriv', 'Vantage', 'ThinkMarkets',
    'Blueberry Markets', 'Eightcap', 'BlackBull Markets', 'Axi', 'ForexTime'
  ];
  const lowerText = emailText.toLowerCase();
  for (const name of knownBrokers) {
    if (lowerText.includes(name.toLowerCase())) {
      result.brokerName = name;
      break;
    }
  }
  if (!result.brokerName) {
    const m = emailText.match(/(?:with|at|welcome to)\s+([A-Z][a-zA-Z0-9]{1,30}(?:\s+[A-Z][a-zA-Z0-9]{1,30}){0,2})/);
    if (m) result.brokerName = m[1].trim();
  }

  // Login
  const loginMatch = emailText.match(/(?:Login|User\s*ID|Account\s*(?:ID|Number|No)|ID)\s*[:：=]\s*(\d+)/i);
  if (loginMatch) result.accountId = loginMatch[1].trim();

  // Master Password
  const pwMatch = emailText.match(/(?:Master\s+Password|Password)\s*[:：=]\s*(\S+)/i);
  if (pwMatch) result.password = pwMatch[1].trim();

  // Investor (Read-Only) Password
  const invPwMatch = emailText.match(/(?:Investor\s*[:：(]\s*Read-Only\s*Password[)）]?|Read-Only\s*Password|Investor\s+Password)\s*[:：=]\s*(\S+)/i);
  if (invPwMatch) result.investorPassword = invPwMatch[1].trim();

  // Account Type
  const typeMatch = emailText.match(/(?:Account\s*Type|AccountType)\s*[:：=]\s*(\S+)/i);
  if (typeMatch) {
    const raw = typeMatch[1].trim();
    const isDemo = /demo|practice|standard/i.test(raw);
    result.accountType = isDemo ? 'Demo' : 'Live';
  } else if (/you have (?:successfully )?opened a (demo|live)/i.test(emailText)) {
    result.accountType = /opened a demo/i.test(emailText) ? 'Demo' : 'Live';
  } else if (/your (demo|live|real) account/i.test(emailText)) {
    const m = emailText.match(/your (demo|live|real) account/i);
    result.accountType = m[1].toLowerCase() === 'demo' ? 'Demo' : 'Live';
  }

  // Platform (mt4/mt5)
  const platMatch = emailText.match(/Platform\s*[:：=]\s*(mt[45]|meta[tT]rader[45]?)/i);
  if (platMatch) {
    const p = platMatch[1].toLowerCase();
    result.platform = p.startsWith('mt') ? `MetaTrader ${p[2]}` : 'MetaTrader';
    result.platformType = p.includes('4') ? 'mt4' : 'mt5';
  }

  // Server
  const serverMatch = emailText.match(/(?:Server|ServerName|Server\s*Name|Trade\s*Server)\s*[:：=]\s*(\S+)/i);
  if (serverMatch) result.server = serverMatch[1].trim();

  return result;
}

app.post('/api/broker-connections/parse-email', authenticateToken, async (req, res) => {
  try {
    const { emailText } = req.body;
    if (!emailText || typeof emailText !== 'string' || emailText.trim().length < 20) {
      return res.status(400).json({ error: 'Valid email text is required (min 20 chars)' });
    }
    const parsed = parseBrokerEmail(emailText);
    res.json({ success: true, parsed });
  } catch (error) {
    res.status(500).json({ error: 'Failed to parse email' });
  }
});

app.post('/api/broker-connections/validate', authenticateToken, async (req, res) => {
  try {
    const { brokerType, apiKey, apiSecret, config } = req.body;
    if (!brokerType) return res.status(400).json({ error: 'brokerType is required' });
    const result = await brokerService.validateConnection(brokerType || 'generic', apiKey || '', apiSecret || '', config || {});
    res.json(result);
  } catch (error) {
    console.error('[Broker validate]', error.message);
    res.json({ valid: false, error: 'Validation failed' });
  }
});

app.post('/api/broker-connections/:id/sync', authenticateToken, requireResourceOwner('broker_connections'), async (req, res) => {
  try {
    const result = await brokerService.syncConnection(req.params.id);
    // Emit real-time update to the owning user
    try {
      const { pool } = require('./db');
      const { rows } = await pool.query('SELECT user_id FROM broker_connections WHERE id = $1', [req.params.id]);
      if (rows.length > 0) {
        io.to(`user:${rows[0].user_id}`).emit('broker:sync', { connectionId: req.params.id, result });
      }
    } catch {}
    res.json(result);
  } catch (error) {
    console.error('Error syncing broker connection:', error.message);
    res.status(500).json({ error: 'Failed to sync broker connection' });
  }
});

app.get('/api/broker-connections/:id/snapshots', authenticateToken, requireResourceOwner('broker_connections'), async (req, res) => {
  try {
    const { pool } = require('./db');
    const limit = parseInt(req.query.limit) || 10;
    const result = await pool.query(
      `SELECT id, broker_connection_id, balance, equity, margin, free_margin, level, positions, trade_history, snapshot_at
       FROM broker_account_snapshots
       WHERE broker_connection_id = $1
       ORDER BY snapshot_at DESC
       LIMIT $2`,
      [req.params.id, limit]
    );
    const rows = result.rows.map(r => ({
      ...r,
      positions: typeof r.positions === 'string' ? JSON.parse(r.positions) : (r.positions || []),
      trade_history: typeof r.trade_history === 'string' ? JSON.parse(r.trade_history) : (r.trade_history || []),
      snapshot_at: r.snapshot_at ? r.snapshot_at.toISOString() : null,
    }));
    res.json(rows);
  } catch (error) {
    console.error('Error fetching broker snapshots:', error.message);
    res.status(500).json({ error: 'Failed to fetch broker snapshots' });
  }
});

app.delete('/api/broker-connections/:id', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const deleted = await brokerService.deleteConnection(Number(id), userId);
    if (!deleted) return res.status(404).json({ error: 'Broker connection not found' });
    res.status(204).send();
  } catch (err) {
    console.error('Error deleting broker connection:', err.message);
    res.status(500).json({ error: 'Failed to delete broker connection' });
  }
});

// --- Social/Trading Groups Routes ---
app.get('/api/groups', async (req, res) => {
  try {
    const userId = req.query.userId;
    const result = await pool.query(`
      SELECT g.id, g.name, g.description, g.icon, g.topic, g.created_by,
             COUNT(DISTINCT gm.user_id)::int as members,
             COUNT(DISTINCT m.id)::int as message_count,
             COUNT(DISTINCT CASE WHEN m.created_at > NOW() - INTERVAL '1 hour' THEN m.id END)::int as activity_last_hour
      FROM trading_groups g
      LEFT JOIN group_members gm ON g.id = gm.group_id
      LEFT JOIN messages m ON m.group_id = g.id
      GROUP BY g.id
      ORDER BY activity_last_hour DESC, members DESC
    `);
    let userGroupIds = new Set();
    if (userId) {
      const { rows } = await pool.query(
        'SELECT group_id FROM group_members WHERE user_id = $1', [userId]
      );
      userGroupIds = new Set(rows.map(r => r.group_id));
    }
    const memberIdsByGroup = new Map();
    if (result.rows.length > 0) {
      const { rows: gmRows } = await pool.query(
        'SELECT group_id, user_id FROM group_members'
      );
      for (const r of gmRows) {
        if (!memberIdsByGroup.has(r.group_id)) memberIdsByGroup.set(r.group_id, []);
        memberIdsByGroup.get(r.group_id).push(r.user_id);
      }
    }
    const groups = result.rows.map(g => {
      const memberIds = memberIdsByGroup.get(g.id) || [];
      const onlineCount = memberIds.filter(id => onlineUsers.has(id)).length;
      return {
        ...g,
        isJoined: userGroupIds.has(g.id),
        isAdmin: userId && g.created_by && String(g.created_by) === String(userId),
        online_members: onlineCount,
        trending: g.activity_last_hour > 0 && g.activity_last_hour >= g.members * 0.1,
      };
    });
    res.json(groups);
  } catch (error) {
    console.error('Error fetching groups:', error.message);
    try {
      const result = await pool.query('SELECT * FROM trading_groups ORDER BY name');
      const groups = result.rows.map(g => ({ ...g, members: 0, message_count: 0, activity_last_hour: 0, isJoined: false, isAdmin: false, online_members: 0, trending: false, createdAt: 0 }));
      res.json(groups);
    } catch {
      res.json([]);
    }
  }
});

app.post('/api/groups', async (req, res) => {
  try {
    const { id, name, description, icon, topic, created_by } = req.body;
    if (!id || !name) return res.status(400).json({ error: 'id and name are required' });
    const result = await pool.query(
      `INSERT INTO trading_groups (id, name, description, icon, topic, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET name = $2, description = $3, icon = $4, topic = $5, created_by = COALESCE(trading_groups.created_by, $6)
       RETURNING *`,
      [id, name, description || '', icon || '📊', topic || 'General', created_by || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error creating group:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/groups/:groupId/messages', async (req, res) => {
  try {
    const groupId = req.params.groupId;
    const limit = parseInt(req.query.limit) || 50;
    const result = await pool.query(
      'SELECT * FROM messages WHERE group_id = $1 ORDER BY created_at DESC LIMIT $2',
      [groupId, limit]
    );
    res.json(result.rows.reverse());
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/groups/:groupId/messages', async (req, res) => {
  try {
    const { sender_id, sender_name, content, message_type } = req.body;
    const result = await pool.query(
      `INSERT INTO messages (sender_id, sender_name, content, message_type, group_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [sender_id, sender_name || 'Anonymous', content, message_type || 'user', req.params.groupId]
    );
    const msg = result.rows[0];
    const groupId = req.params.groupId;
    io.to(`group:${groupId}`).emit('receive_message', msg);
    res.status(201).json(msg);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/groups/:id/join', async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    await pool.query(
      'INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [req.params.id, userId]
    );
    io.emit('group_member_joined', { groupId: req.params.id, userId: Number(userId) });
    res.json({ success: true });
  } catch (error) {
    console.error('Error joining group:', error.message);
    res.status(500).json({ error: 'Failed to join group' });
  }
});

app.post('/api/groups/:id/leave', async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    await pool.query(
      'DELETE FROM group_members WHERE group_id = $1 AND user_id = $2',
      [req.params.id, userId]
    );
    io.emit('group_member_left', { groupId: req.params.id, userId: Number(userId) });
    res.json({ success: true });
  } catch (error) {
    console.error('Error leaving group:', error.message);
    res.status(500).json({ error: 'Failed to leave group' });
  }
});

app.get('/api/groups/:id/members', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.full_name, u.email, u.role, u.trader_type, u.is_verified,
              gm.joined_at
       FROM group_members gm
       JOIN users u ON u.id = gm.user_id
       WHERE gm.group_id = $1
       ORDER BY u.full_name`,
      [req.params.id]
    );
    const members = result.rows.map(m => ({
      ...m,
      online: onlineUsers.has(m.id),
      last_seen: lastSeen.has(m.id) ? lastSeen.get(m.id).toISOString() : null,
    }));
    res.json(members);
  } catch (error) {
    console.error('Error fetching group members:', error.message);
    res.status(500).json({ error: 'Failed to fetch members' });
  }
});

// --- Chat Routes (1:1) ---
app.get('/api/chat/:userId/:otherUserId', async (req, res) => {
  try {
    const { userId, otherUserId } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    const result = await pool.query(
      `SELECT * FROM messages WHERE (sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1)
       ORDER BY created_at DESC LIMIT $3`,
      [userId, otherUserId, limit]
    );
    res.json(result.rows.reverse());
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/conversations/:userId/:otherUserId', async (req, res) => {
  try {
    const { userId, otherUserId } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    const result = await pool.query(
      `SELECT * FROM messages WHERE (sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1)
       ORDER BY created_at DESC LIMIT $3`,
      [userId, otherUserId, limit]
    );
    res.json(result.rows.reverse());
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/chat/send', async (req, res) => {
  try {
    const { sender_id, recipient_id, content } = req.body;
    const result = await pool.query(
      `INSERT INTO messages (sender_id, recipient_id, content, message_type)
       VALUES ($1, $2, $3, 'user') RETURNING *`,
      [sender_id, recipient_id, content]
    );
    const msg = result.rows[0];
    io.to(`user:${recipient_id}`).emit('receive_message', msg);
    res.status(201).json(msg);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Notification Routes ---
app.get('/api/notifications/:userId', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const userId = req.params.userId;
    const limit = parseInt(req.query.limit) || 50;
    const result = await pool.query(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
      [userId, limit]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/notifications/:id/read', authenticateToken, async (req, res) => {
  try {
    // Only allow marking your own notification as read (admins may mark any).
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'super_admin';
    const idRes = await pool.query('SELECT user_id FROM notifications WHERE id = $1', [req.params.id]);
    if (idRes.rows.length === 0) return res.status(404).json({ error: 'Notification not found' });
    if (!isAdmin && String(idRes.rows[0].user_id) !== String(req.user?.id)) {
      return res.status(403).json({ error: 'Access denied.', code: 'FORBIDDEN' });
    }
    await pool.query('UPDATE notifications SET read = true WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/notifications/read-all', authenticateToken, requireOwnership, async (req, res) => {
  try {
    // Ownership: use the authenticated user unless an admin explicitly targets another.
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'super_admin';
    const { userId } = req.body;
    const targetUserId = (isAdmin && userId) ? userId : req.user?.id;
    if (!targetUserId) return res.status(400).json({ error: 'userId is required' });
    await pool.query('UPDATE notifications SET read = true WHERE user_id = $1', [targetUserId]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Financial Reports Routes ---
app.get('/api/financials/status', async (req, res) => {
  try {
    const safeStatus = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
    const edgarStatus = safeStatus(() => require('./edgarService').getProviderStatus(), { edgarConfigured: false, edgarApiKeyConfigured: false });
    const simfinStatus = safeStatus(() => require('./simfinService').getProviderStatus(), { simfinConfigured: false, simfinApiKeyConfigured: false });
    const fmpApiKey = process.env.FMP_API_KEY || '';
    res.json({
      providerConfigured: Boolean(fmpApiKey),
      provider: process.env.FINANCIALS_PROVIDER || 'auto',
      edgarConfigured: edgarStatus.edgarConfigured,
      edgarApiKeyConfigured: edgarStatus.edgarApiKeyConfigured,
      simfinConfigured: simfinStatus.simfinConfigured,
      simfinApiKeyConfigured: simfinStatus.simfinApiKeyConfigured,
      yahooFinanceConfigured: true,
      message: 'Financial data providers: Yahoo Finance, FMP, SEC EDGAR, SimFin',
    });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// Assembled financial reports are slow to build (multi-provider, ~10s cold).
// The compare page requests these for every selected ticker, so memoize the
// response per symbol/period/limit to keep repeat lookups and metric switches
// instant.
const _financialReportCache = new Map();
const FINANCIAL_REPORT_CACHE_TTL = 6 * 60 * 60 * 1000;

app.get('/api/financials/:symbol', authenticateTokenOrApiKey, async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const period = req.query.period || 'annual';
    // Deep history: allow up to 25 annual periods (EDGAR XBRL covers ~2009+;
    // older 2001-2008 years only exist in legacy text filings).
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 4, 1), 25);
    const provider = req.query.provider || null;
    const key = `${symbol}|${period}|${limit}|${provider || ''}`;
    const hit = _financialReportCache.get(key);
    if (hit && Date.now() - hit.ts < FINANCIAL_REPORT_CACHE_TTL) {
      return res.json(hit.data);
    }
    const report = await getFinancialReport(symbol, period, limit, provider);
    _financialReportCache.set(key, { ts: Date.now(), data: report });
    res.json(report);
  } catch (error) {
    console.error('[Financial report]', error.message);
    res.status(500).json({ success: false, error: 'Failed to fetch financial report', lastUpdated: new Date().toISOString() });
  }
});

app.get('/api/financials/:symbol/income', authenticateTokenOrApiKey, async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const data = await getIncomeStatement(symbol);
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/financials/:symbol/balance', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const data = await getBalanceSheet(symbol);
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/financials/:symbol/cashflow', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const data = await getCashFlowStatement(symbol);
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/financials/:symbol/metrics', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const data = await getKeyMetrics(symbol);
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/financials/:symbol/dividends', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const limit = parseInt(req.query.limit) || 8;
    const data = await getDividendHistory(symbol, limit);
    res.json({ success: true, data: data || [] });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Bond Routes ---
app.get('/api/bonds', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const bonds = await getBonds(req.query.market || 'kenya');
    res.json(bonds);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/bonds/summary', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const summary = await getBondSummary();
    res.json(summary);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/bonds/:id', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const bond = await getBondById(req.params.id);
    if (!bond) return res.status(404).json({ error: 'Bond not found' });
    res.json(bond);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/bonds/:type/access', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const market = req.query.market || 'kenya';
    const access = await getMarketAccess(req.params.type, market);
    res.json({ type: req.params.type, market, methods: access || [] });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- ETF Routes ---
app.get('/api/etfs', requireApiKeyTier('free'), async (req, res) => {
  try {
    const etfs = await getETFs(req.query.market || 'all');
    res.json(etfs);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/etfs/summary', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const summary = await getETFSummary();
    res.json(summary);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/etfs/:ticker', requireApiKeyTier('free'), async (req, res) => {
  try {
    const etf = await getETFByTicker(req.params.ticker.toUpperCase());
    if (!etf) return res.status(404).json({ error: 'ETF not found' });
    res.json(etf);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Special Funds (collective investment schemes) ---
// Kenya-first research layer for unit trusts / CIS / REITs / ETFs.
// Read access = any active subscription (or 7-day trial). Advanced comparison
// and AI research = Premium tier. Ingestion = admin only.
const SF_TIER_RANK = { free: 0, core: 1, starter: 1, pro: 2, 'api-pro': 2, premium: 3, institutional: 4, enterprise: 4 };
function sfTierRank(u) { return SF_TIER_RANK[String(u?.subscription_tier || 'free').toLowerCase()] ?? 0; }
function sfWithinTrial(u) {
  if (!u?.trial_start_date) return false;
  const t = new Date(u.trial_start_date).getTime();
  return Number.isFinite(t) && (Date.now() - t) < 7 * 24 * 3600 * 1000;
}
function requireFundTier(min) {
  const minRank = SF_TIER_RANK[min] ?? 3;
  return (req, res, next) => {
    const u = req.user || {};
    if (u.role === 'admin' || u.role === 'super_admin') return next();
    if (sfTierRank(u) >= minRank || sfWithinTrial(u)) return next();
    return res.status(403).json({
      error: `This feature requires the ${min === 'premium' ? 'Premium' : 'Pro'} plan.`,
      code: 'TIER_REQUIRED',
      required: min,
    });
  };
}

app.get('/api/special-funds/summary', authenticateToken, requireActiveSubscription, async (req, res) => {
  try {
    res.json(await specialFunds.getSummary({ country: req.query.country }));
  } catch (error) { res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/special-funds/facets', authenticateToken, requireActiveSubscription, async (req, res) => {
  try {
    res.json(await specialFunds.getFacets({ country: req.query.country }));
  } catch (error) { res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// Scheme-level AUM + asset-class context from the CMA quarterly bulletin.
app.get('/api/special-funds/context', authenticateToken, requireActiveSubscription, async (req, res) => {
  try {
    res.json(await cmaFundReports.getContext());
  } catch (error) { res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/special-funds/compare', authenticateToken, requireActiveSubscription, requireFundTier('pro'), async (req, res) => {
  try {
    const ids = String(req.query.ids || '').split(',').map(s => s.trim()).filter(Boolean);
    if (ids.length < 2) return res.status(400).json({ error: 'Select at least two funds to compare' });
    res.json(await specialFunds.compareFunds(ids));
  } catch (error) { res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/special-funds', authenticateToken, requireActiveSubscription, async (req, res) => {
  try {
    const funds = await specialFunds.listFunds({
      search: req.query.search,
      category: req.query.category,
      manager: req.query.manager,
      currency: req.query.currency,
      riskLevel: req.query.riskLevel || req.query.risk,
      sharia: req.query.sharia,
      country: req.query.country,
      minInvestmentMax: req.query.minInvestmentMax,
      sort: req.query.sort,
      limit: req.query.limit,
    });
    res.json({ success: true, count: funds.length, funds: await cmaFundReports.attachSchemeContext(funds) });
  } catch (error) { res.status(500).json({ error: 'An unexpected error occurred' }); }
});

app.get('/api/special-funds/:id', authenticateToken, requireActiveSubscription, async (req, res) => {
  try {
    const fund = await specialFunds.getFund(req.params.id);
    if (!fund) return res.status(404).json({ error: 'Fund not found' });
    res.json({ success: true, fund: { ...fund, schemeContext: await cmaFundReports.getSchemeContextForFund(fund) } });
  } catch (error) { res.status(500).json({ error: 'An unexpected error occurred' }); }
});

// Grounded AI research — answers strictly from platform data (fund record, CMA
// scheme/industry context, peers and recent news), never invents figures and
// never guarantees returns. NVIDIA is the primary model; other providers and a
// deterministic digest are fallbacks.
const FUND_RESEARCH_SYSTEM = 'You are the StocksIntels fund research analyst. You write careful, cited research for Kenyan and African collective investment schemes. You are factual, concise and explicit about missing data. You never give personalised financial advice, never guarantee returns, and never invent numbers.';
const fundResearchCache = new Map();
const FUND_RESEARCH_CACHE_MS = 60 * 60 * 1000;
const fundResearchJobs = new Map();
const FUND_RESEARCH_JOB_TTL_MS = 15 * 60 * 1000;
const fundResearchConversations = new Map();
const FUND_RESEARCH_CONVERSATION_TTL_MS = 2 * 60 * 60 * 1000;
const FUND_RESEARCH_HISTORY_LIMIT = 8;
const FUND_RESEARCH_HISTORY_CHARS = 1200;

function cleanupResearchJobs() {
  const now = Date.now();
  for (const [id, job] of fundResearchJobs) {
    if (now - job.createdAt > FUND_RESEARCH_JOB_TTL_MS) fundResearchJobs.delete(id);
  }
}

function cleanupResearchConversations() {
  const now = Date.now();
  for (const [id, conversation] of fundResearchConversations) {
    if (now - conversation.updatedAt > FUND_RESEARCH_CONVERSATION_TTL_MS) fundResearchConversations.delete(id);
  }
}

function getResearchConversation(req, fundId) {
  cleanupResearchConversations();
  const requestedId = String(req.body?.conversationId || '').trim();
  if (requestedId) {
    const existing = fundResearchConversations.get(requestedId);
    if (existing && existing.userId === req.user.id && existing.fundId === fundId) return existing;
  }
  const conversation = {
    id: crypto.randomUUID(),
    userId: req.user.id,
    fundId,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  fundResearchConversations.set(conversation.id, conversation);
  return conversation;
}

function conversationHistory(conversation) {
  const messages = (conversation?.messages || []).slice(-FUND_RESEARCH_HISTORY_LIMIT);
  if (!messages.length) return '';
  return messages.map((m) => {
    const full = String(m.content || '').replace(/\s+/g, ' ').trim();
    const text = full.length > FUND_RESEARCH_HISTORY_CHARS
      ? `${full.slice(0, 800)} … ${full.slice(-400)}`
      : full;
    return `${m.role === 'user' ? 'User' : 'Assistant'}: ${text}`;
  }).join('\n\n');
}

function appendConversationMessage(conversation, role, content) {
  if (!conversation || !content) return;
  conversation.messages.push({ role, content: String(content), at: Date.now() });
  if (conversation.messages.length > 12) conversation.messages = conversation.messages.slice(-12);
  conversation.updatedAt = Date.now();
}

function pickNewsFields(n) {
  const headline = n.headline || n.title || n.summary || '';
  return {
    headline: String(headline).slice(0, 220),
    source: n.source || n.provider || '',
    url: n.url || n.link || '',
    publishedAt: n.publishedAt || n.published_at || n.date || n.time || null,
  };
}

app.post('/api/special-funds/:id/ai', authenticateToken, requireActiveSubscription, requireFundTier('pro'), async (req, res) => {
  try {
    const fund = await specialFunds.getFund(req.params.id);
    if (!fund) return res.status(404).json({ error: 'Fund not found' });
    const mode = String(req.body?.mode || 'qa').toLowerCase() === 'report' ? 'report' : 'qa';
    const question = String(req.body?.question || '').slice(0, 600).trim();
    if (mode === 'qa' && !question) return res.status(400).json({ error: 'A question is required' });

    const conversation = getResearchConversation(req, fund.id);
    const priorHistory = conversationHistory(conversation);
    const userText = mode === 'report' ? 'Full research report' : question;

    const FIELD_LABELS = {
      minInvestment: 'minimum investment', managementFeePct: 'management fee', expenseRatioPct: 'expense ratio',
      otherFees: 'other charges', yieldPct: 'yield', ytdReturnPct: 'year-to-date return',
      oneYearReturnPct: '1-year return', threeYearReturnPct: '3-year return', nav: 'NAV / unit price',
      aum: 'assets under management', inceptionYear: 'inception year', riskLevel: 'risk classification',
      liquidity: 'liquidity', objective: 'objective', holdings: 'portfolio holdings', documents: 'fund documents',
    };
    const record = {
      id: fund.id, name: fund.name, manager: fund.manager, category: fund.category, structure: fund.structure,
      currency: fund.currency, country: fund.country, listing: fund.listing,
      riskLevel: fund.riskLevel, liquidity: fund.liquidity, assetClass: fund.assetClass,
      shariaCompliant: fund.shariaCompliant, objective: fund.objective, inceptionYear: fund.inceptionYear,
      minInvestment: fund.minInvestment, managementFeePct: fund.managementFeePct, expenseRatioPct: fund.expenseRatioPct,
      otherFees: fund.otherFees, yieldPct: fund.yieldPct, ytdReturnPct: fund.ytdReturnPct,
      oneYearReturnPct: fund.oneYearReturnPct, threeYearReturnPct: fund.threeYearReturnPct,
      nav: fund.nav, aum: fund.aum, benchmarks: fund.benchmarks,
      holdings: Array.isArray(fund.holdings) ? fund.holdings.slice(0, 12) : fund.holdings,
      documents: Array.isArray(fund.documents) ? fund.documents.slice(0, 8) : fund.documents,
      dataSource: fund.dataSource, sourceUrl: fund.sourceUrl, publishedAt: fund.publishedAt,
      observationDate: fund.observationDate, dataStatus: fund.dataStatus, updatedAt: fund.updatedAt,
    };
    const isEmpty = (v) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);
    const missing = Object.entries(record)
      .filter(([k, v]) => isEmpty(v) && FIELD_LABELS[k])
      .map(([k]) => FIELD_LABELS[k]);

    // Build the broader research context in parallel. News is best-effort with a
    // short timeout so a slow feed never blocks the research request.
    const isKenyaFund = !fund.country || String(fund.country).toLowerCase() === 'kenya';
    const newsPromise = getAllNews(120).catch(() => []);
    const [schemeContext, industry, peerFunds, newsRaw] = await Promise.all([
      // CMA scheme/industry data is Kenya-only. Do not attach it to South
      // African or Nigerian funds.
      isKenyaFund ? cmaFundReports.getSchemeContextForFund(fund).catch(() => null) : Promise.resolve(null),
      isKenyaFund ? cmaFundReports.getContext().catch(() => null) : Promise.resolve(null),
      specialFunds.listFunds({ category: fund.category, country: fund.country || 'Kenya', limit: 12 }).catch(() => []),
      Promise.race([newsPromise, new Promise((r) => setTimeout(() => r([]), 4000))]),
    ]);

    const industrySummary = industry && industry.period ? {
      period: industry.period,
      totalAum: industry.totalAum,
      source: industry.source,
      observationDate: industry.observationDate,
      assetClasses: (industry.assetClasses || []).slice(0, 6).map((a) => ({
        assetClass: a.assetClass, proportion: a.proportion, changePct: a.changePct,
      })),
      topSchemes: (industry.schemes || []).slice(0, 5).map((s) => ({
        scheme: s.scheme, marketShare: s.marketShare, pctChange: s.pctChange,
      })),
    } : null;

    const peers = (peerFunds || [])
      .filter((p) => p.id !== fund.id)
      .map((p) => ({
        name: p.name, manager: p.manager, riskLevel: p.riskLevel,
        yieldPct: p.yieldPct, oneYearReturnPct: p.oneYearReturnPct,
        managementFeePct: p.managementFeePct, minInvestment: p.minInvestment,
      }))
      .slice(0, 6);

    const STOP = new Set(['fund', 'funds', 'trust', 'scheme', 'asset', 'assets', 'management', 'managers', 'investment', 'investments', 'capital', 'limited', 'group', 'money', 'market', 'markets', 'special', 'kenya', 'africa', 'bank', 'insurance']);
    const terms = new Set();
    for (const t of [fund.manager, fund.name]) {
      if (!t) continue;
      const s = String(t).toLowerCase();
      terms.add(s);
      for (const w of s.split(/[^a-z0-9]+/)) {
        if (w.length >= 4 && !STOP.has(w)) terms.add(w);
      }
    }
    const recentNews = (newsRaw || [])
      .filter((n) => {
        const hay = `${n.headline || n.title || ''} ${n.summary || n.excerpt || ''}`.toLowerCase();
        return Array.from(terms).some((t) => t && hay.includes(t));
      })
      .slice(0, 5)
      .map(pickNewsFields)
      .filter((n) => n.headline);

    // Country-level screening snapshot so follow-ups like "is there a fund
    // with a yield above 200%?" can be answered from the full universe, not
    // just the selected fund and its six peers.
    let marketSnapshot = null;
    try {
      const snapCountry = fund.country || 'Kenya';
      const [statsRes, topYieldRes, topReturnRes] = await Promise.all([
        pool.query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE yield_pct IS NOT NULL)::int AS with_yield,
                  MAX(yield_pct) AS max_yield,
                  MAX(one_year_return_pct) AS max_one_year,
                  COUNT(*) FILTER (WHERE yield_pct > 10)::int AS yield_gt_10,
                  COUNT(*) FILTER (WHERE yield_pct > 50)::int AS yield_gt_50,
                  COUNT(*) FILTER (WHERE yield_pct > 100)::int AS yield_gt_100,
                  COUNT(*) FILTER (WHERE yield_pct > 200)::int AS yield_gt_200,
                  COUNT(*) FILTER (WHERE one_year_return_pct > 200)::int AS return_gt_200
           FROM special_funds WHERE COALESCE(country, 'Kenya') = $1`,
          [snapCountry]
        ),
        pool.query(
          `SELECT name, manager, yield_pct, one_year_return_pct FROM special_funds
           WHERE COALESCE(country, 'Kenya') = $1 AND yield_pct IS NOT NULL
           ORDER BY yield_pct DESC LIMIT 6`,
          [snapCountry]
        ),
        pool.query(
          `SELECT name, manager, yield_pct, one_year_return_pct FROM special_funds
           WHERE COALESCE(country, 'Kenya') = $1 AND one_year_return_pct IS NOT NULL
           ORDER BY one_year_return_pct DESC LIMIT 6`,
          [snapCountry]
        ),
      ]);
      const s = statsRes.rows[0] || {};
      const num = (v) => (v === null || v === undefined ? null : Number(v));
      const shape = (r) => ({
        name: r.name, manager: r.manager,
        yieldPct: num(r.yield_pct), oneYearReturnPct: num(r.one_year_return_pct),
      });
      marketSnapshot = {
        country: snapCountry,
        totalFunds: s.total || 0,
        fundsWithPublishedYield: s.with_yield || 0,
        maxYieldPct: num(s.max_yield),
        maxOneYearReturnPct: num(s.max_one_year),
        fundsWithYieldAbove10Pct: s.yield_gt_10 || 0,
        fundsWithYieldAbove50Pct: s.yield_gt_50 || 0,
        fundsWithYieldAbove100Pct: s.yield_gt_100 || 0,
        fundsWithYieldAbove200Pct: s.yield_gt_200 || 0,
        fundsWithOneYearReturnAbove200Pct: s.return_gt_200 || 0,
        topYields: topYieldRes.rows.map(shape),
        topOneYearReturns: topReturnRes.rows.map(shape),
      };
    } catch (e) {
      console.warn('[FundResearch] market snapshot failed:', e.message);
    }

    const context = { fund: record, schemeContext, industry: industrySummary, peers, recentNews, marketSnapshot, missing };
    const cacheKey = `${fund.id}:${mode}:${question}`;
    const cached = fundResearchCache.get(cacheKey);
    if (cached && Date.now() - cached.at < FUND_RESEARCH_CACHE_MS) {
      appendConversationMessage(conversation, 'user', userText);
      appendConversationMessage(conversation, 'assistant', cached.payload.answer);
      return res.json({ ...cached.payload, cached: true, conversationId: conversation.id });
    }

    const task = mode === 'report'
      ? `Write a comprehensive research note for a retail investor considering ${fund.name}.`
      : `Answer the user's latest question about ${fund.name} directly and first: "${question}". If the user refers to "it", "this fund", "that fund", "the previous answer" or asks a follow-up, resolve the reference from the CONVERSATION SO FAR.`;
    const historyBlock = priorHistory
      ? `CONVERSATION SO FAR (oldest first):\n${priorHistory}\n\n`
      : '';
    const prompt = `${historyBlock}${task}

Use ONLY the CONTEXT JSON below. Do not use outside facts about the fund, and never invent, estimate, round or infer a number.

RULES:
- If a figure is not in the context, say it is "not published in our records" and do not guess it.
- Clearly distinguish fund-level figures from umbrella-scheme or industry-level figures.
- CMA scheme and industry figures apply to Kenyan funds only. If this fund is from South Africa or Nigeria, do not use Kenyan industry figures for it.
- For market-wide or screening questions (for example "is there a fund with a yield above 200%?"), use MARKET SNAPSHOT and the top lists. State the highest published figure and how many funds exceed the threshold; if none do, say so. Do not claim a fund exists unless it appears in the context.
- In follow-up answers, use the conversation so far and do not repeat the entire previous answer unless the user asks for it.
- Cite the source and as-of date when you quote a figure.
- Never mention internal field names (for example riskLevel, yieldPct, managementFeePct), JSON, null values or the "missing-data list"; say "this is not published in our records" instead.
- Never present past performance as a guarantee of future results and do not give personalised financial advice.
- Use plain text only: no markdown symbols (no **, #, | or tables). Short paragraphs are fine.
${mode === 'report' ? `- Aim for a thorough note of roughly 600-800 words.
- Cover these sections with numbered headings:
1. Fund snapshot
2. Performance and yield
3. Fees and minimum investment
4. Scheme and industry context
5. Peer comparison (only the peers in the context)
6. Risks and suitability
7. Data gaps and questions to ask the manager
8. Bottom line` : '- Keep the answer under 200 words unless the question genuinely needs more detail.'}

CONTEXT JSON:
${JSON.stringify(context, null, 2)}`;

    const buildPayload = async () => {
      let result = null;
      try {
        const { generateResearch } = require('./llmService');
        result = await generateResearch(prompt, {
          maxTokens: mode === 'report' ? 2200 : 900,
          temperature: 0.2,
          system: FUND_RESEARCH_SYSTEM,
        });
      } catch (e) {
        console.warn('[FundResearch] LLM unavailable:', e.message);
      }

      let answer = result?.text ? String(result.text).trim() : '';
      let provider = result?.provider || 'deterministic';
      let model = result?.model || null;

      if (!answer) {
        const bits = [];
        bits.push(`${fund.name} is a ${fund.category || 'collective investment'} ${fund.structure || 'fund'} managed by ${fund.manager || 'its manager'}${fund.currency ? ` (${fund.currency})` : ''}.`);
        if (fund.riskLevel) bits.push(`Its published risk classification is ${fund.riskLevel}.`);
        if (fund.objective) bits.push(fund.objective);
        const figures = [];
        if (fund.minInvestment != null) figures.push(`minimum investment ${fund.minInvestment} ${fund.currency || ''}`.trim());
        if (fund.managementFeePct != null) figures.push(`management fee ${fund.managementFeePct}% p.a.`);
        if (fund.expenseRatioPct != null) figures.push(`expense ratio ${fund.expenseRatioPct}%`);
        if (fund.yieldPct != null) figures.push(`yield ${fund.yieldPct}%`);
        if (fund.oneYearReturnPct != null) figures.push(`1-year return ${fund.oneYearReturnPct}%`);
        if (fund.threeYearReturnPct != null) figures.push(`3-year return ${fund.threeYearReturnPct}%`);
        if (fund.aum != null) figures.push(`assets under management ${fund.aum}`);
        if (schemeContext) {
          figures.push(`umbrella scheme ${schemeContext.scheme} held AUM of ${schemeContext.aum} (${schemeContext.marketShare}% market share)`);
        }
        bits.push(figures.length ? `Published figures: ${figures.join('; ')}.` : 'No fee, yield or return figures have been published for this fund yet.');
        if (peers.length) bits.push(`Published peers include ${peers.map((p) => p.name).join(', ')}.`);
        if (recentNews.length) bits.push(`Recent coverage: ${recentNews.map((n) => n.headline).join(' | ')}.`);
        bits.push('A full narrative is temporarily unavailable; the figures above come from the stored record and CMA context.');
        answer = bits.join(' ');
        provider = 'deterministic';
        model = null;
      }

      const payload = {
        success: true,
        mode,
        answer,
        provider,
        model,
        sources: [
          { field: 'fund', label: fund.dataSource || 'StocksIntels fund record', asOf: fund.observationDate || fund.updatedAt || null },
          ...(schemeContext ? [{ field: 'scheme', label: `${schemeContext.scheme} (CMA scheme AUM)`, asOf: schemeContext.observationDate || null }] : []),
          ...(industrySummary ? [{ field: 'industry', label: industrySummary.source || 'CMA quarterly bulletin', asOf: industrySummary.observationDate || null }] : []),
          ...(peers.length ? [{ field: 'peers', label: `${peers.length} peer funds in the same category` }] : []),
          ...recentNews.map((n) => ({ field: 'news', label: n.headline, source: n.source, asOf: n.publishedAt })),
        ],
        missing,
        disclaimer: 'This research is for information only, not financial advice. Historical performance is not a guarantee of future results.',
        context: {
          scheme: Boolean(schemeContext),
          industryPeriod: industrySummary?.period || null,
          peers: peers.length,
          news: recentNews.length,
        },
      };

      fundResearchCache.set(cacheKey, { at: Date.now(), payload });
      if (fundResearchCache.size > 300) {
        const oldest = [...fundResearchCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (oldest) fundResearchCache.delete(oldest[0]);
      }
      return payload;
    };

    // Synchronous mode for tests / explicit callers. The portal uses the async
    // job below so a 60-90s model call never hits the reverse proxy timeout.
    if (req.body?.wait === true) {
      const payload = await buildPayload();
      appendConversationMessage(conversation, 'user', userText);
      appendConversationMessage(conversation, 'assistant', payload.answer);
      return res.json({ ...payload, conversationId: conversation.id });
    }

    cleanupResearchJobs();
    appendConversationMessage(conversation, 'user', userText);
    const jobId = crypto.randomUUID();
    const job = { id: jobId, userId: req.user.id, fundId: fund.id, conversationId: conversation.id, mode, status: 'pending', createdAt: Date.now() };
    fundResearchJobs.set(jobId, job);
    buildPayload()
      .then((payload) => {
        appendConversationMessage(conversation, 'assistant', payload.answer);
        if (fundResearchJobs.has(jobId)) {
          fundResearchJobs.set(jobId, { ...job, status: 'done', payload: { ...payload, conversationId: conversation.id } });
        }
      })
      .catch((err) => {
        if (fundResearchJobs.has(jobId)) fundResearchJobs.set(jobId, { ...job, status: 'error', error: err.message || 'Research generation failed' });
      });
    return res.json({ success: true, status: 'pending', jobId, conversationId: conversation.id, mode });
  } catch (error) {
    console.error('[FundResearch] error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// Poll a long-running fund research job started by POST /:id/ai.
app.get('/api/special-funds/:id/ai/:jobId', authenticateToken, requireActiveSubscription, requireFundTier('pro'), async (req, res) => {
  try {
    cleanupResearchJobs();
    const job = fundResearchJobs.get(req.params.jobId);
    if (!job || job.userId !== req.user.id || job.fundId !== req.params.id) {
      return res.status(404).json({ error: 'Research job not found or expired. Please start again.', code: 'JOB_NOT_FOUND' });
    }
    if (job.status === 'done') return res.json({ ...job.payload, jobId: job.id });
    if (job.status === 'error') return res.status(500).json({ error: job.error || 'Research generation failed', code: 'RESEARCH_FAILED', jobId: job.id, conversationId: job.conversationId });
    return res.json({ success: true, status: 'pending', jobId: job.id, conversationId: job.conversationId, mode: job.mode });
  } catch (error) {
    console.error('[FundResearch] job poll error:', error.message);
    res.status(500).json({ error: 'Failed to check research status' });
  }
});

// Admin ingestion: upsert a fund from an official source (with dates).
app.post('/api/admin/special-funds/ingest', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { id, ...data } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id is required' });
    const fund = await specialFunds.ingestFund(id, data);
    res.json({ success: true, fund });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Bulk ingest an array of fund records: body { funds: [...], defaults: {...} }.
app.post('/api/admin/special-funds/ingest-bulk', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const funds = Array.isArray(req.body?.funds) ? req.body.funds : (Array.isArray(req.body) ? req.body : null);
    if (!funds) return res.status(400).json({ error: 'funds[] is required' });
    const summary = await specialFunds.bulkIngest(funds, req.body?.defaults || {});
    res.json({ success: true, ...summary });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Import a CSV: body { csv: "<text>", defaults?: {...} } (or raw text/plain body).
app.post('/api/admin/special-funds/import-csv', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const csv = typeof req.body === 'string' ? req.body : (req.body?.csv || '');
    if (!csv || typeof csv !== 'string') return res.status(400).json({ error: 'csv text is required' });
    const rows = specialFunds.parseCsv(csv);
    if (!rows.length) return res.status(400).json({ error: 'No data rows found' });
    const defaults = (typeof req.body === 'object' ? req.body?.defaults : null) || {};
    if (!defaults.data_source) defaults.data_source = 'Manual CSV import';
    if (!defaults.observation_date) defaults.observation_date = new Date().toISOString().slice(0, 10);
    const summary = await specialFunds.bulkIngest(rows, defaults);
    res.json({ success: true, parsedRows: rows.length, ...summary });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Refresh published fund rates from provider pages (admin trigger).
app.post('/api/admin/special-funds/refresh-rates', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await fundRates.refreshAll();
    res.json({ success: true, ...result });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Refresh rates for JS-only provider pages via the browser sidecar (admin trigger).
app.post('/api/admin/special-funds/refresh-rates-browser', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await fundRatesBrowser.refreshAll();
    res.json({ success: true, ...result });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Import the latest CMA quarterly bulletin (scheme AUM + asset-class split).
app.post('/api/admin/special-funds/refresh-cma', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await cmaFundReports.importLatest();
    res.json({ success: result.ok, ...result });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Import the latest SEC Nigeria weekly CIS valuation (funds, NAV, unit price, yield).
app.post('/api/admin/special-funds/refresh-nigeria', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await secNigeriaFunds.importLatest();
    res.json({ success: result.ok, ...result });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Import South African fund prices (Allan Gray).
app.post('/api/admin/special-funds/refresh-south-africa', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await allanGraySA.refresh();
    res.json({ success: result.ok, ...result });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Import STANLIB fund performance (SA).
app.post('/api/admin/special-funds/refresh-stanlib', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await stanlibSA.refresh();
    res.json({ success: result.ok, ...result });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Refresh published profile data (terms/fees/returns) for Special Funds.
app.post('/api/admin/special-funds/refresh-profiles', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await fundProfiles.refreshProfiles();
    res.json({ success: true, ...result });
  } catch (error) { res.status(500).json({ error: error.message || 'An unexpected error occurred' }); }
});

// Debug: render a JS-only provider page via the isolated browser sidecar and
// return its visible text (admin only), so parsers can be built/validated.
app.post('/api/admin/special-funds/render', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const url = String(req.body?.url || '').slice(0, 500);
    if (!/^https?:\/\//i.test(url)) return res.status(400).json({ error: 'valid url required' });
    const result = await rendererClient.render(url, { timeout: Math.min(Number(req.body?.timeout) || 30000, 60000), waitFor: Math.min(Number(req.body?.waitFor) || 0, 15000), selector: req.body?.selector, raw: !!req.body?.raw, html: !!req.body?.html, capture: !!req.body?.capture });
    res.json({ success: true, status: result.status, title: result.title, ms: result.ms, text: String(result.text || '').slice(0, 20000), rawText: req.body?.raw ? String(result.rawText || '').slice(0, 20000) : undefined, html: req.body?.html ? String(result.html || '').slice(0, 60000) : undefined, network: req.body?.capture ? result.network : undefined });
  } catch (error) { res.status(500).json({ error: error.message || 'render failed' }); }
});

// Periodic fund-rate refresh so figures stay current (default every 30 min).
// Disable with FUND_RATES_REFRESH_MS=0.
const FUND_RATES_REFRESH_MS = parseInt(process.env.FUND_RATES_REFRESH_MS || '1800000', 10);
if (FUND_RATES_REFRESH_MS > 0) {
  setTimeout(() => { fundRates.refreshAll().catch(() => {}); }, 120000);
  const fundRatesTimer = setInterval(() => { fundRates.refreshAll().catch(() => {}); }, FUND_RATES_REFRESH_MS);
  if (fundRatesTimer.unref) fundRatesTimer.unref();
}

// Browser-rendered rate refresh for JS-only provider pages (default every 6 h).
const FUND_RATES_RENDER_MS = parseInt(process.env.FUND_RATES_RENDER_MS || String(6 * 3600 * 1000), 10);
if (FUND_RATES_RENDER_MS > 0) {
  setTimeout(() => { fundRatesBrowser.refreshAll().catch(() => {}); }, 200000);
  const fundRatesRenderTimer = setInterval(() => { fundRatesBrowser.refreshAll().catch(() => {}); }, FUND_RATES_RENDER_MS);
  if (fundRatesRenderTimer.unref) fundRatesRenderTimer.unref();
}

// CMA quarterly bulletin refresh (default weekly; it only changes quarterly).
const CMA_REPORT_REFRESH_MS = parseInt(process.env.CMA_REPORT_REFRESH_MS || String(7 * 24 * 3600 * 1000), 10);
if (CMA_REPORT_REFRESH_MS > 0) {
  setTimeout(() => { cmaFundReports.importLatest().catch(() => {}); }, 180000);
  const cmaTimer = setInterval(() => { cmaFundReports.importLatest().catch(() => {}); }, CMA_REPORT_REFRESH_MS);
  if (cmaTimer.unref) cmaTimer.unref();
}

// Published Special-Fund profiles (manager fact sheets; refresh weekly).
const PROFILES_REFRESH_MS = parseInt(process.env.PROFILES_REFRESH_MS || String(7 * 24 * 3600 * 1000), 10);
if (PROFILES_REFRESH_MS > 0) {
  setTimeout(() => { fundProfiles.refreshProfiles().catch(() => {}); }, 150000);
  const profilesTimer = setInterval(() => { fundProfiles.refreshProfiles().catch(() => {}); }, PROFILES_REFRESH_MS);
  if (profilesTimer.unref) profilesTimer.unref();
}

// Nigeria SEC weekly CIS valuation refresh (default weekly).
const NIGERIA_FUNDS_REFRESH_MS = parseInt(process.env.NIGERIA_FUNDS_REFRESH_MS || String(7 * 24 * 3600 * 1000), 10);
if (NIGERIA_FUNDS_REFRESH_MS > 0) {
  setTimeout(() => { secNigeriaFunds.importLatest().catch(() => {}); }, 240000);
  const nigeriaTimer = setInterval(() => { secNigeriaFunds.importLatest().catch(() => {}); }, NIGERIA_FUNDS_REFRESH_MS);
  if (nigeriaTimer.unref) nigeriaTimer.unref();
}

// South Africa fund prices refresh (Allan Gray; default daily).
const SA_FUNDS_REFRESH_MS = parseInt(process.env.SA_FUNDS_REFRESH_MS || String(24 * 3600 * 1000), 10);
if (SA_FUNDS_REFRESH_MS > 0) {
  setTimeout(() => { allanGraySA.refresh().catch(() => {}); stanlibSA.refresh().catch(() => {}); }, 260000);
  const saTimer = setInterval(() => { allanGraySA.refresh().catch(() => {}); stanlibSA.refresh().catch(() => {}); }, SA_FUNDS_REFRESH_MS);
  if (saTimer.unref) saTimer.unref();
}

// --- FX Routes ---
app.get('/api/fx/rate', async (req, res) => {
  try {
    const rate = await fxService.getRate();
    res.json({ rate });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/fx/convert', async (req, res) => {
  try {
    const { amount, from, to } = req.query;
    const result = await fxService.convert(parseFloat(amount), from, to);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Countries with flags ---
app.get('/api/countries', (req, res) => {
  res.json([
    // Africa
    { code: 'DZ', name: 'Algeria', flag: '🇩🇿' },
    { code: 'AO', name: 'Angola', flag: '🇦🇴' },
    { code: 'BJ', name: 'Benin', flag: '🇧🇯' },
    { code: 'BW', name: 'Botswana', flag: '🇧🇼' },
    { code: 'BF', name: 'Burkina Faso', flag: '🇧🇫' },
    { code: 'BI', name: 'Burundi', flag: '🇧🇮' },
    { code: 'CV', name: 'Cabo Verde', flag: '🇨🇻' },
    { code: 'CM', name: 'Cameroon', flag: '🇨🇲' },
    { code: 'CF', name: 'Central African Republic', flag: '🇨🇫' },
    { code: 'TD', name: 'Chad', flag: '🇹🇩' },
    { code: 'KM', name: 'Comoros', flag: '🇰🇲' },
    { code: 'CG', name: 'Congo', flag: '🇨🇬' },
    { code: 'CD', name: 'DR Congo', flag: '🇨🇩' },
    { code: 'CI', name: "Côte d'Ivoire", flag: '🇨🇮' },
    { code: 'DJ', name: 'Djibouti', flag: '🇩🇯' },
    { code: 'EG', name: 'Egypt', flag: '🇪🇬' },
    { code: 'GQ', name: 'Equatorial Guinea', flag: '🇬🇶' },
    { code: 'ER', name: 'Eritrea', flag: '🇪🇷' },
    { code: 'SZ', name: 'Eswatini', flag: '🇸🇿' },
    { code: 'ET', name: 'Ethiopia', flag: '🇪🇹' },
    { code: 'GA', name: 'Gabon', flag: '🇬🇦' },
    { code: 'GM', name: 'Gambia', flag: '🇬🇲' },
    { code: 'GH', name: 'Ghana', flag: '🇬🇭' },
    { code: 'GN', name: 'Guinea', flag: '🇬🇳' },
    { code: 'GW', name: 'Guinea-Bissau', flag: '🇬🇼' },
    { code: 'KE', name: 'Kenya', flag: '🇰🇪' },
    { code: 'LS', name: 'Lesotho', flag: '🇱🇸' },
    { code: 'LR', name: 'Liberia', flag: '🇱🇷' },
    { code: 'LY', name: 'Libya', flag: '🇱🇾' },
    { code: 'MG', name: 'Madagascar', flag: '🇲🇬' },
    { code: 'MW', name: 'Malawi', flag: '🇲🇼' },
    { code: 'ML', name: 'Mali', flag: '🇲🇱' },
    { code: 'MR', name: 'Mauritania', flag: '🇲🇷' },
    { code: 'MU', name: 'Mauritius', flag: '🇲🇺' },
    { code: 'MA', name: 'Morocco', flag: '🇲🇦' },
    { code: 'MZ', name: 'Mozambique', flag: '🇲🇿' },
    { code: 'NA', name: 'Namibia', flag: '🇳🇦' },
    { code: 'NE', name: 'Niger', flag: '🇳🇪' },
    { code: 'NG', name: 'Nigeria', flag: '🇳🇬' },
    { code: 'RW', name: 'Rwanda', flag: '🇷🇼' },
    { code: 'ST', name: 'São Tomé and Príncipe', flag: '🇸🇹' },
    { code: 'SN', name: 'Senegal', flag: '🇸🇳' },
    { code: 'SC', name: 'Seychelles', flag: '🇸🇨' },
    { code: 'SL', name: 'Sierra Leone', flag: '🇸🇱' },
    { code: 'SO', name: 'Somalia', flag: '🇸🇴' },
    { code: 'ZA', name: 'South Africa', flag: '🇿🇦' },
    { code: 'SS', name: 'South Sudan', flag: '🇸🇸' },
    { code: 'SD', name: 'Sudan', flag: '🇸🇩' },
    { code: 'TZ', name: 'Tanzania', flag: '🇹🇿' },
    { code: 'TG', name: 'Togo', flag: '🇹🇬' },
    { code: 'TN', name: 'Tunisia', flag: '🇹🇳' },
    { code: 'UG', name: 'Uganda', flag: '🇺🇬' },
    { code: 'ZM', name: 'Zambia', flag: '🇿🇲' },
    { code: 'ZW', name: 'Zimbabwe', flag: '🇿🇼' },
    // Asia
    { code: 'AF', name: 'Afghanistan', flag: '🇦🇫' },
    { code: 'AM', name: 'Armenia', flag: '🇦🇲' },
    { code: 'AZ', name: 'Azerbaijan', flag: '🇦🇿' },
    { code: 'BH', name: 'Bahrain', flag: '🇧🇭' },
    { code: 'BD', name: 'Bangladesh', flag: '🇧🇩' },
    { code: 'BT', name: 'Bhutan', flag: '🇧🇹' },
    { code: 'BN', name: 'Brunei', flag: '🇧🇳' },
    { code: 'KH', name: 'Cambodia', flag: '🇰🇭' },
    { code: 'CN', name: 'China', flag: '🇨🇳' },
    { code: 'CY', name: 'Cyprus', flag: '🇨🇾' },
    { code: 'GE', name: 'Georgia', flag: '🇬🇪' },
    { code: 'IN', name: 'India', flag: '🇮🇳' },
    { code: 'ID', name: 'Indonesia', flag: '🇮🇩' },
    { code: 'IR', name: 'Iran', flag: '🇮🇷' },
    { code: 'IQ', name: 'Iraq', flag: '🇮🇶' },
    { code: 'IL', name: 'Israel', flag: '🇮🇱' },
    { code: 'JP', name: 'Japan', flag: '🇯🇵' },
    { code: 'JO', name: 'Jordan', flag: '🇯🇴' },
    { code: 'KZ', name: 'Kazakhstan', flag: '🇰🇿' },
    { code: 'KW', name: 'Kuwait', flag: '🇰🇼' },
    { code: 'KG', name: 'Kyrgyzstan', flag: '🇰🇬' },
    { code: 'LA', name: 'Laos', flag: '🇱🇦' },
    { code: 'LB', name: 'Lebanon', flag: '🇱🇧' },
    { code: 'MY', name: 'Malaysia', flag: '🇲🇾' },
    { code: 'MV', name: 'Maldives', flag: '🇲🇻' },
    { code: 'MN', name: 'Mongolia', flag: '🇲🇳' },
    { code: 'MM', name: 'Myanmar', flag: '🇲🇲' },
    { code: 'NP', name: 'Nepal', flag: '🇳🇵' },
    { code: 'KP', name: 'North Korea', flag: '🇰🇵' },
    { code: 'OM', name: 'Oman', flag: '🇴🇲' },
    { code: 'PK', name: 'Pakistan', flag: '🇵🇰' },
    { code: 'PS', name: 'Palestine', flag: '🇵🇸' },
    { code: 'PH', name: 'Philippines', flag: '🇵🇭' },
    { code: 'QA', name: 'Qatar', flag: '🇶🇦' },
    { code: 'SA', name: 'Saudi Arabia', flag: '🇸🇦' },
    { code: 'SG', name: 'Singapore', flag: '🇸🇬' },
    { code: 'KR', name: 'South Korea', flag: '🇰🇷' },
    { code: 'LK', name: 'Sri Lanka', flag: '🇱🇰' },
    { code: 'SY', name: 'Syria', flag: '🇸🇾' },
    { code: 'TW', name: 'Taiwan', flag: '🇹🇼' },
    { code: 'TJ', name: 'Tajikistan', flag: '🇹🇯' },
    { code: 'TH', name: 'Thailand', flag: '🇹🇭' },
    { code: 'TL', name: 'Timor-Leste', flag: '🇹🇱' },
    { code: 'TR', name: 'Turkey', flag: '🇹🇷' },
    { code: 'TM', name: 'Turkmenistan', flag: '🇹🇲' },
    { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪' },
    { code: 'UZ', name: 'Uzbekistan', flag: '🇺🇿' },
    { code: 'VN', name: 'Vietnam', flag: '🇻🇳' },
    { code: 'YE', name: 'Yemen', flag: '🇾🇪' },
    // Europe
    { code: 'AL', name: 'Albania', flag: '🇦🇱' },
    { code: 'AD', name: 'Andorra', flag: '🇦🇩' },
    { code: 'AT', name: 'Austria', flag: '🇦🇹' },
    { code: 'BY', name: 'Belarus', flag: '🇧🇾' },
    { code: 'BE', name: 'Belgium', flag: '🇧🇪' },
    { code: 'BA', name: 'Bosnia and Herzegovina', flag: '🇧🇦' },
    { code: 'BG', name: 'Bulgaria', flag: '🇧🇬' },
    { code: 'HR', name: 'Croatia', flag: '🇭🇷' },
    { code: 'CZ', name: 'Czech Republic', flag: '🇨🇿' },
    { code: 'DK', name: 'Denmark', flag: '🇩🇰' },
    { code: 'EE', name: 'Estonia', flag: '🇪🇪' },
    { code: 'FI', name: 'Finland', flag: '🇫🇮' },
    { code: 'FR', name: 'France', flag: '🇫🇷' },
    { code: 'DE', name: 'Germany', flag: '🇩🇪' },
    { code: 'GR', name: 'Greece', flag: '🇬🇷' },
    { code: 'HU', name: 'Hungary', flag: '🇭🇺' },
    { code: 'IS', name: 'Iceland', flag: '🇮🇸' },
    { code: 'IE', name: 'Ireland', flag: '🇮🇪' },
    { code: 'IT', name: 'Italy', flag: '🇮🇹' },
    { code: 'XK', name: 'Kosovo', flag: '🇽🇰' },
    { code: 'LV', name: 'Latvia', flag: '🇱🇻' },
    { code: 'LI', name: 'Liechtenstein', flag: '🇱🇮' },
    { code: 'LT', name: 'Lithuania', flag: '🇱🇹' },
    { code: 'LU', name: 'Luxembourg', flag: '🇱🇺' },
    { code: 'MT', name: 'Malta', flag: '🇲🇹' },
    { code: 'MD', name: 'Moldova', flag: '🇲🇩' },
    { code: 'MC', name: 'Monaco', flag: '🇲🇨' },
    { code: 'ME', name: 'Montenegro', flag: '🇲🇪' },
    { code: 'NL', name: 'Netherlands', flag: '🇳🇱' },
    { code: 'MK', name: 'North Macedonia', flag: '🇲🇰' },
    { code: 'NO', name: 'Norway', flag: '🇳🇴' },
    { code: 'PL', name: 'Poland', flag: '🇵🇱' },
    { code: 'PT', name: 'Portugal', flag: '🇵🇹' },
    { code: 'RO', name: 'Romania', flag: '🇷🇴' },
    { code: 'RU', name: 'Russia', flag: '🇷🇺' },
    { code: 'SM', name: 'San Marino', flag: '🇸🇲' },
    { code: 'RS', name: 'Serbia', flag: '🇷🇸' },
    { code: 'SK', name: 'Slovakia', flag: '🇸🇰' },
    { code: 'SI', name: 'Slovenia', flag: '🇸🇮' },
    { code: 'ES', name: 'Spain', flag: '🇪🇸' },
    { code: 'SE', name: 'Sweden', flag: '🇸🇪' },
    { code: 'CH', name: 'Switzerland', flag: '🇨🇭' },
    { code: 'UA', name: 'Ukraine', flag: '🇺🇦' },
    { code: 'GB', name: 'United Kingdom', flag: '🇬🇧' },
    { code: 'VA', name: 'Vatican City', flag: '🇻🇦' },
    // North America
    { code: 'AG', name: 'Antigua and Barbuda', flag: '🇦🇬' },
    { code: 'BS', name: 'Bahamas', flag: '🇧🇸' },
    { code: 'BB', name: 'Barbados', flag: '🇧🇧' },
    { code: 'BZ', name: 'Belize', flag: '🇧🇿' },
    { code: 'CA', name: 'Canada', flag: '🇨🇦' },
    { code: 'CR', name: 'Costa Rica', flag: '🇨🇷' },
    { code: 'CU', name: 'Cuba', flag: '🇨🇺' },
    { code: 'DM', name: 'Dominica', flag: '🇩🇲' },
    { code: 'DO', name: 'Dominican Republic', flag: '🇩🇴' },
    { code: 'SV', name: 'El Salvador', flag: '🇸🇻' },
    { code: 'GD', name: 'Grenada', flag: '🇬🇩' },
    { code: 'GT', name: 'Guatemala', flag: '🇬🇹' },
    { code: 'HT', name: 'Haiti', flag: '🇭🇹' },
    { code: 'HN', name: 'Honduras', flag: '🇭🇳' },
    { code: 'JM', name: 'Jamaica', flag: '🇯🇲' },
    { code: 'MX', name: 'Mexico', flag: '🇲🇽' },
    { code: 'NI', name: 'Nicaragua', flag: '🇳🇮' },
    { code: 'PA', name: 'Panama', flag: '🇵🇦' },
    { code: 'KN', name: 'Saint Kitts and Nevis', flag: '🇰🇳' },
    { code: 'LC', name: 'Saint Lucia', flag: '🇱🇨' },
    { code: 'VC', name: 'Saint Vincent and the Grenadines', flag: '🇻🇨' },
    { code: 'TT', name: 'Trinidad and Tobago', flag: '🇹🇹' },
    { code: 'US', name: 'United States', flag: '🇺🇸' },
    // South America
    { code: 'AR', name: 'Argentina', flag: '🇦🇷' },
    { code: 'BO', name: 'Bolivia', flag: '🇧🇴' },
    { code: 'BR', name: 'Brazil', flag: '🇧🇷' },
    { code: 'CL', name: 'Chile', flag: '🇨🇱' },
    { code: 'CO', name: 'Colombia', flag: '🇨🇴' },
    { code: 'EC', name: 'Ecuador', flag: '🇪🇨' },
    { code: 'GY', name: 'Guyana', flag: '🇬🇾' },
    { code: 'PY', name: 'Paraguay', flag: '🇵🇾' },
    { code: 'PE', name: 'Peru', flag: '🇵🇪' },
    { code: 'SR', name: 'Suriname', flag: '🇸🇷' },
    { code: 'UY', name: 'Uruguay', flag: '🇺🇾' },
    { code: 'VE', name: 'Venezuela', flag: '🇻🇪' },
    // Oceania
    { code: 'AU', name: 'Australia', flag: '🇦🇺' },
    { code: 'FJ', name: 'Fiji', flag: '🇫🇯' },
    { code: 'KI', name: 'Kiribati', flag: '🇰🇮' },
    { code: 'MH', name: 'Marshall Islands', flag: '🇲🇭' },
    { code: 'FM', name: 'Micronesia', flag: '🇫🇲' },
    { code: 'NR', name: 'Nauru', flag: '🇳🇷' },
    { code: 'NZ', name: 'New Zealand', flag: '🇳🇿' },
    { code: 'PW', name: 'Palau', flag: '🇵🇼' },
    { code: 'PG', name: 'Papua New Guinea', flag: '🇵🇬' },
    { code: 'WS', name: 'Samoa', flag: '🇼🇸' },
    { code: 'SB', name: 'Solomon Islands', flag: '🇸🇧' },
    { code: 'TO', name: 'Tonga', flag: '🇹🇴' },
    { code: 'TV', name: 'Tuvalu', flag: '🇹🇻' },
    { code: 'VU', name: 'Vanuatu', flag: '🇻🇺' },
  ]);
});

// --- Market Status ---
app.get('/api/market/status', async (req, res) => {
  res.json({
    nse: isMarketOpen('NSE'),
    ngx: isMarketOpen('NGX'),
    jse: isMarketOpen('JSE'),
    global: isMarketOpen('Global'),
  });
});

// ─── African markets: NGX (Nigeria) & JSE (South Africa) ─────────────────────
// Same MyStocks Africa partner platform that powers NSE. Delayed ~15 min.
const AFRICA_EXCHANGES = ['NGX', 'JSE'];

app.get('/api/africa/exchanges', async (_req, res) => {
  try {
    const { getExchanges } = require('./mystocksAfricaApi');
    const all = await getExchanges();
    const exchanges = all.filter(e => AFRICA_EXCHANGES.includes(String(e.code || e.exchange || '').toUpperCase()));
    res.json({ success: true, exchanges });
  } catch (e) {
    console.error('[africa] exchanges error:', e.message);
    res.json({ success: false, exchanges: [] });
  }
});

app.get('/api/africa/status', (_req, res) => {
  res.json({ ngx: marketHours.ngxOpen(), jse: marketHours.jseOpen() });
});

app.get('/api/africa/stocks', async (req, res) => {
  try {
    const exchange = String(req.query.exchange || 'NGX').toUpperCase();
    if (!AFRICA_EXCHANGES.includes(exchange)) return res.status(400).json({ error: 'Unsupported exchange' });
    const { listStocks, listAllStocks } = require('./mystocksAfricaApi');
    const limit = Math.min(parseInt(req.query.limit) || 200, 500);
    const search = req.query.search || '';
    const wantAll = req.query.all === '1' || req.query.all === 'true';
    if (!wantAll) {
      const data = await listStocks(exchange, { limit, search });
      return res.json({ success: true, exchange, ...data });
    }
    // Cached complete universe, shared with the daily brief and Financials page.
    const data = await listAllStocks(exchange, { limit: Math.min(limit, 200), search });
    res.json({ success: true, exchange, ...data });
  } catch (e) {
    console.error('[africa] stocks error:', e.message);
    res.json({ success: false, data: [], hasMore: false, nextCursor: null });
  }
});

app.get('/api/africa/movers', async (req, res) => {
  try {
    const exchange = String(req.query.exchange || 'NGX').toUpperCase();
    if (!AFRICA_EXCHANGES.includes(exchange)) return res.status(400).json({ error: 'Unsupported exchange' });
    const { listMovers } = require('./mystocksAfricaApi');
    const rows = await listMovers(exchange);
    const gainers = rows.filter(r => r.changePct >= 0).sort((a, b) => b.changePct - a.changePct).slice(0, 10);
    const losers = rows.filter(r => r.changePct < 0).sort((a, b) => a.changePct - b.changePct).slice(0, 10);
    res.json({ success: true, exchange, gainers, losers });
  } catch (e) {
    console.error('[africa] movers error:', e.message);
    res.json({ success: false, gainers: [], losers: [] });
  }
});

app.get('/api/africa/quotes', async (req, res) => {
  try {
    const exchange = String(req.query.exchange || 'NGX').toUpperCase();
    if (!AFRICA_EXCHANGES.includes(exchange)) return res.status(400).json({ error: 'Unsupported exchange' });
    const symbols = String(req.query.symbols || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!symbols.length) return res.json({ success: true, exchange, quotes: {} });
    const { getBatchQuotes } = require('./mystocksAfricaApi');
    const quotes = await getBatchQuotes(symbols, exchange);
    res.json({ success: true, exchange, quotes });
  } catch (e) {
    console.error('[africa] quotes error:', e.message);
    res.json({ success: false, quotes: {} });
  }
});

app.get('/api/africa/history/:exchange/:symbol', async (req, res) => {
  try {
    const exchange = String(req.params.exchange || 'NGX').toUpperCase();
    if (!AFRICA_EXCHANGES.includes(exchange)) return res.status(400).json({ error: 'Unsupported exchange' });
    const { fetchHistorical } = require('./mystocksAfricaApi');
    const bars = await fetchHistorical(req.params.symbol, String(req.query.range || '6mo'), exchange);
    res.json({ success: true, exchange, symbol: req.params.symbol, bars: bars || [] });
  } catch (e) {
    console.error('[africa] history error:', e.message);
    res.json({ success: false, bars: [] });
  }
});

// ─── SEC insider filings (Forms 3, 4 and 5) ─────────────────────────────────
// Company-specific feed (from EDGAR submissions) and a market-wide recent feed
// (current-events Atom + the daily form index). Form 4 is due within two
// business days, so this is as close to real-time as the SEC publishes.
app.get('/api/insider/recent', async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 50);
    const { getRecentInsiderFilings } = require('./insiderService');
    const data = await getRecentInsiderFilings(limit);
    res.json(data);
  } catch (e) {
    console.error('[insider] recent error:', e.message);
    res.status(500).json({ success: false, error: 'Failed to load recent insider filings', rows: [] });
  }
});

app.get('/api/insider/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase().replace('NSE:', '');
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const { getCompanyInsiderFilings } = require('./insiderService');
    const data = await getCompanyInsiderFilings(symbol, limit);
    res.json(data);
  } catch (e) {
    console.error('[insider] company error:', e.message);
    res.status(500).json({ success: false, error: 'Failed to load insider filings', rows: [] });
  }
});

// Market intelligence feed from MyStocks Africa — curated editorial articles
// across African exchanges (macro, sector reports, earnings, announcements).
app.get('/api/market-intel', async (req, res) => {
  try {
    const { fetchMarketIntel } = require('./mystocksAfricaApi');
    const limit = Math.min(parseInt(req.query.limit) || 10, 30);
    const exchange = req.query.exchange || undefined;
    const articles = await fetchMarketIntel(exchange, limit);
    res.json(articles || []);
  } catch (error) {
    console.error('Error fetching market intel:', error.message);
    res.json([]);
  }
});

// --- Blog Routes ---
app.get('/api/blog', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const offset = (page - 1) * limit;
    const category = req.query.category || null;
    const search = req.query.search || null;

    let where = "WHERE status = 'published'";
    const params = [];
    let paramIdx = 1;

    if (category) {
      where += ` AND category = $${paramIdx++}`;
      params.push(category);
    }
    if (search) {
      where += ` AND (title ILIKE $${paramIdx} OR excerpt ILIKE $${paramIdx})`;
      params.push(`%${search}%`);
      paramIdx++;
    }

    const countResult = await pool.query(`SELECT COUNT(*) FROM blog_posts ${where}`, params);
    const total = parseInt(countResult.rows[0].count);

    params.push(limit);
    params.push(offset);
    const { rows } = await pool.query(
      `SELECT id, title, slug, excerpt, source, source_url, category, author, published_at, featured_image
       FROM blog_posts ${where}
       ORDER BY published_at DESC
       LIMIT $${paramIdx++} OFFSET $${paramIdx}`,
      params
    );

    res.json({ posts: rows, total, page, totalPages: Math.ceil(total / limit) });
  } catch (error) {
    console.error('Error fetching blog posts:', error.message);
    res.json({ posts: [], total: 0, page: 1, totalPages: 0 });
  }
});

app.get('/api/blog/categories', async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT category, COUNT(*) as count FROM blog_posts WHERE status='published' GROUP BY category ORDER BY count DESC"
    );
    res.json(rows);
  } catch (error) {
    res.json([]);
  }
});

app.get('/api/blog/:slug', async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT * FROM blog_posts WHERE slug = $1 AND status = 'published'",
      [req.params.slug]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Post not found' });
    const post = rows[0];
    // Get related posts from same category
    const { rows: related } = await pool.query(
      "SELECT id, title, slug, excerpt, source, published_at, featured_image FROM blog_posts WHERE category = $1 AND id != $2 AND status = 'published' ORDER BY published_at DESC LIMIT 4",
      [post.category, post.id]
    );
    res.json({ ...post, related });
  } catch (error) {
    res.status(500).json({ error: 'Error fetching post' });
  }
});

// --- NSE Market Data Routes ---
app.get('/api/market/nse', async (req, res) => {
  try {
    const symbols = STOCK_SYMBOLS;
    const quotes = await Promise.all(symbols.map(s => getStockQuote(s).catch(() => null)));
    const filtered = quotes.filter(Boolean).map(q => ({
      ...q,
      volumeFormatted: formatVolume(q.volume),
      turnoverFormatted: formatTurnover(q.turnover),
    }));
    res.json(filtered);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/market/us', async (req, res) => {
  try {
    const symbols = ['AAPL','MSFT','GOOGL','AMZN','NVDA','META','TSLA','JPM','V','NFLX'];
    const quotes = await Promise.all(symbols.map(s => getStockQuote(s).catch(() => null)));
    res.json(quotes.filter(Boolean));
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Sentiment Email Preference ---
app.get('/api/user/sentiment-preference', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query('SELECT sentiment_opt_in FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ optedIn: result.rows[0].sentiment_opt_in || false });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/send-test-portfolio', requireOwnership, async (req, res) => {
  if (!REAL_PORTFOLIO_REPORT_ENABLED) return res.status(503).json({ success: false, message: 'Real portfolio report is temporarily disabled' });
  try {
    let { userId, email } = req.body;
    let fullName = 'Trader';
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const userIdNum = userId ? parseInt(userId) : null;
    if (!userIdNum) return res.status(400).json({ error: 'userId required' });
    const sent = await sendPortfolioReportToUser(userIdNum, email, fullName);
    if (sent) {
      res.json({ success: true, message: `Real portfolio report sent to ${email}` });
    } else {
      res.json({ success: false, message: `User ${email} has no real portfolio holdings` });
    }
  } catch (error) {
    console.error('send-test-portfolio error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/send-test-paper-portfolio', requireOwnership, async (req, res) => {
  try {
    let { userId, email } = req.body;
    let fullName = 'Trader';
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const userIdNum = userId ? parseInt(userId) : null;
    if (!userIdNum) return res.status(400).json({ error: 'userId required' });
    const sent = await sendPaperTradingReportToUser(userIdNum, email, fullName);
    if (sent) {
      res.json({ success: true, message: `Paper trading portfolio report sent to ${email}` });
    } else {
      res.json({ success: false, message: `User ${email} has no paper trading positions` });
    }
  } catch (error) {
    console.error('send-test-paper-portfolio error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/sentiment-preference', async (req, res) => {
  try {
    const { userId, optedIn } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    await pool.query('UPDATE users SET sentiment_opt_in = $1 WHERE id = $2', [optedIn, userId]);
    res.json({ success: true, optedIn: !!optedIn });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Weekly Digest Preference ---
app.get('/api/user/weekly-digest-preference', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query('SELECT weekly_digest_opt_in FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ optedIn: result.rows[0].weekly_digest_opt_in !== false });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/weekly-digest-preference', async (req, res) => {
  try {
    const { userId, optedIn } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    await pool.query('UPDATE users SET weekly_digest_opt_in = $1 WHERE id = $2', [optedIn, userId]);
    res.json({ success: true, optedIn: !!optedIn });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Unsubscribe from Hot News Emails ---
app.get('/api/unsubscribe', async (req, res) => {
  try {
    const { token, type } = req.query;
    if (!token) return res.status(400).send('<html><body style="font-family:sans-serif;text-align:center;padding:60px 20px"><h2>Invalid unsubscribe link</h2><p>Please check the link and try again.</p></body></html>');
    let email;
    try {
      email = Buffer.from(token, 'base64url').toString('utf8');
    } catch {
      return res.status(400).send('<html><body style="font-family:sans-serif;text-align:center;padding:60px 20px"><h2>Invalid unsubscribe link</h2><p>The link appears to be malformed.</p></body></html>');
    }
    if (!email || !email.includes('@')) {
      return res.status(400).send('<html><body style="font-family:sans-serif;text-align:center;padding:60px 20px"><h2>Invalid email in link</h2><p>Please contact support.</p></body></html>');
    }
    const typeMap = {
      'hot-news': { column: 'sentiment_opt_in', label: 'Hot Market News' },
      'daily-brief': { column: 'daily_brief_opt_in', label: 'Daily Market Brief' },
      'weekly-digest': { column: 'weekly_digest_opt_in', label: 'Weekly Market Digest' },
      'earnings-report': { column: 'earnings_report_opt_in', label: 'Earnings & Corporate Actions' },
      'daily-sentiment': { column: 'sentiment_opt_in', label: 'Daily Market Sentiment' },
      'monthly-top-movers': { column: 'monthly_top_movers_opt_in', label: 'Monthly Top Movers' },
      'quarterly-top-movers': { column: 'quarterly_top_movers_opt_in', label: 'Quarterly Top Movers' },
      'stock-insights': { column: 'stock_insights_opt_in', label: 'Stock Insights' },
    };
    const mapping = typeMap[type] || typeMap['hot-news'];
    await pool.query(`UPDATE users SET ${mapping.column} = false WHERE email = $1`, [email]);
    console.log(`[UNSUBSCRIBE] ${email} unsubscribed from ${mapping.label} emails`);
    res.send(`<html><body style="font-family:sans-serif;text-align:center;padding:60px 20px;background:#f4f6f8">
      <div style="max-width:480px;margin:0 auto;background:#fff;padding:40px;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,0.1)">
        <div style="font-size:32px;margin-bottom:16px">&#10003;</div>
        <h2 style="color:#1e293b;margin-bottom:8px">You've been unsubscribed</h2>
        <p style="color:#64748b;font-size:14px;line-height:1.6">You will no longer receive ${mapping.label} emails from StocksIntels.</p>
        <p style="color:#94a3b8;font-size:12px;margin-top:24px">Changed your mind? Log in to your account and re-enable email notifications in Settings.</p>
      </div>
    </body></html>`);
  } catch (error) {
    console.error('[UNSUBSCRIBE] Error:', error.message);
    res.status(500).send('<html><body style="font-family:sans-serif;text-align:center;padding:60px 20px"><h2>Something went wrong</h2><p>Please try again later.</p></body></html>');
  }
});

// --- Daily Brief Preference ---
app.get('/api/user/daily-brief-preference', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query('SELECT daily_brief_opt_in FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ optedIn: result.rows[0].daily_brief_opt_in !== false });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/daily-brief-preference', async (req, res) => {
  try {
    const { userId, optedIn } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    await pool.query('UPDATE users SET daily_brief_opt_in = $1 WHERE id = $2', [optedIn, userId]);
    res.json({ success: true, optedIn: !!optedIn });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Earnings Report Preference ---
app.get('/api/user/earnings-report-preference', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query('SELECT earnings_report_opt_in FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ optedIn: result.rows[0].earnings_report_opt_in !== false });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/earnings-report-preference', async (req, res) => {
  try {
    const { userId, optedIn } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    await pool.query('UPDATE users SET earnings_report_opt_in = $1 WHERE id = $2', [optedIn, userId]);
    res.json({ success: true, optedIn: !!optedIn });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// ── Monthly Top Movers Preference ──
app.get('/api/user/monthly-top-movers-preference', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query('SELECT monthly_top_movers_opt_in FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ optedIn: result.rows[0].monthly_top_movers_opt_in !== false });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/monthly-top-movers-preference', async (req, res) => {
  try {
    const { userId, optedIn } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    await pool.query('UPDATE users SET monthly_top_movers_opt_in = $1 WHERE id = $2', [optedIn, userId]);
    res.json({ success: true, optedIn: !!optedIn });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// ── Quarterly Top Movers Preference ──
app.get('/api/user/quarterly-top-movers-preference', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query('SELECT quarterly_top_movers_opt_in FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ optedIn: result.rows[0].quarterly_top_movers_opt_in !== false });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/quarterly-top-movers-preference', async (req, res) => {
  try {
    const { userId, optedIn } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    await pool.query('UPDATE users SET quarterly_top_movers_opt_in = $1 WHERE id = $2', [optedIn, userId]);
    res.json({ success: true, optedIn: !!optedIn });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/send-test-sentiment', async (req, res) => {
  try {
    let { userId, email, fullName } = req.body;
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const [summaryRes, moversRes, globalIndicesRes] = await Promise.all([
      axios.get(`http://localhost:${port}/api/ai/market-summary`).then(r => r.data).catch(() => null),
      axios.get(`http://localhost:${port}/api/market/movers`).then(r => r.data).catch(() => ({})),
      axios.get(`http://localhost:${port}/api/indices/global`).then(r => r.data).catch(() => []),
    ]);
    const dateStr = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const globalIndices = Array.isArray(globalIndicesRes) ? globalIndicesRes.slice(0, 5).map(g => ({
      name: g.name || g.label || '',
      exchange: g.exchange || '',
      value: g.price || g.value || g.close || '--',
      change: g.changePercent ? (g.changePercent.startsWith?.('+') || g.changePercent.startsWith?.('-') ? g.changePercent : (g.change >= 0 ? '+' : '') + g.changePercent + '%') : (g.change || '--'),
      ytd: g.ytd || '',
    })) : [];
    await sendDailySentimentEmail(email, {
      userName: fullName || 'Trader',
      summary: summaryRes?.summary || 'Markets showing mixed activity today.',
      sentiment: summaryRes?.sentiment || 'Neutral',
      confidence: summaryRes?.confidence || null,
      dateStr,
      nseGainers: moversRes?.nse?.gainers?.slice(0, 8) || [],
      nseLosers: moversRes?.nse?.losers?.slice(0, 8) || [],
      globalGainers: moversRes?.global?.gainers?.slice(0, 8) || [],
      globalLosers: moversRes?.global?.losers?.slice(0, 8) || [],
      signals: summaryRes?.signals || { total: 0, strongBuys: 0, buys: 0, sells: 0 },
      globalIndices,
    });
    res.json({ success: true, message: 'Test sentiment email sent' });
  } catch (error) {
    console.error('send-test-sentiment error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Hot News Email ---
app.post('/api/user/send-test-hot-news', async (req, res) => {
  try {
    let { userId, email, fullName } = req.body;
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const sent = await sendHotNewsReportToUser(userId ? parseInt(userId) : null, email, fullName);
    if (sent) {
      res.json({ success: true, message: 'Hot news report sent to ' + email });
    } else {
      res.json({ success: false, message: 'No hot news found to send' });
    }
  } catch (error) {
    console.error('send-test-hot-news error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Weekly Digest "Send Now" ---
app.post('/api/user/send-test-digest', async (req, res) => {
  try {
    let { userId, email, fullName } = req.body;
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const sent = await sendWeeklyDigestToUser(userId ? parseInt(userId) : null, email, fullName);
    if (sent) {
      res.json({ success: true, message: 'Weekly digest sent to ' + email });
    } else {
      res.json({ success: false, message: 'Could not send digest (no market data available)' });
    }
  } catch (error) {
    console.error('send-test-digest error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Monthly Top Movers "Send Now" ---
app.post('/api/user/send-test-monthly-movers', async (req, res) => {
  try {
    let { userId, email, fullName } = req.body;
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const sent = await sendTopMoversToUser(userId ? parseInt(userId) : null, email, fullName, '1mo', 'monthly');
    if (sent) {
      res.json({ success: true, message: 'Monthly top movers sent to ' + email });
    } else {
      res.json({ success: false, message: 'Could not send monthly top movers' });
    }
  } catch (error) {
    console.error('send-test-monthly-movers error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Quarterly Top Movers "Send Now" ---
app.post('/api/user/send-test-quarterly-movers', async (req, res) => {
  try {
    let { userId, email, fullName } = req.body;
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const sent = await sendTopMoversToUser(userId ? parseInt(userId) : null, email, fullName, '3mo', 'quarterly');
    if (sent) {
      res.json({ success: true, message: 'Quarterly top movers sent to ' + email });
    } else {
      res.json({ success: false, message: 'Could not send quarterly top movers' });
    }
  } catch (error) {
    console.error('send-test-quarterly-movers error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Daily Brief "Send Now" ---
app.post('/api/user/send-test-brief', async (req, res) => {
  try {
    let { userId, email, fullName } = req.body;
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const sent = await sendDailyBriefToUser(userId ? parseInt(userId) : null, email, fullName);
    if (sent) {
      res.json({ success: true, message: 'Daily brief sent to ' + email });
    } else {
      res.json({ success: false, message: 'Could not send daily brief' });
    }
  } catch (error) {
    console.error('send-test-brief error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Curated News "Send Now" ---
app.post('/api/user/send-test-curated-news', async (req, res) => {
  try {
    let { userId, email, fullName } = req.body;
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const sent = await sendCuratedNewsToUser(userId ? parseInt(userId) : null, email, fullName);
    if (sent) {
      res.json({ success: true, message: 'Curated news sent to ' + email });
    } else {
      res.json({ success: false, message: 'Could not send curated news' });
    }
  } catch (error) {
    console.error('send-test-curated-news error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Earnings Report "Send Now" ---
app.post('/api/user/send-test-earnings', async (req, res) => {
  try {
    let { userId, email, fullName } = req.body;
    if (userId) {
      const result = await pool.query('SELECT id, full_name, email FROM users WHERE id = $1', [userId]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      email = result.rows[0].email;
      fullName = result.rows[0].full_name;
    }
    if (!email) return res.status(400).json({ error: 'email or userId required' });
    const sent = await sendEarningsReportToUser(userId ? parseInt(userId) : null, email, fullName);
    if (sent) {
      res.json({ success: true, message: 'Earnings report sent to ' + email });
    } else {
      res.json({ success: false, message: 'Could not send earnings report' });
    }
  } catch (error) {
    console.error('send-test-earnings error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Test Receipt Email ---
app.post('/api/test/send-receipt', async (req, res) => {
  try {
    const { email, userName, paymentMethod = 'M-Pesa' } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });
    const method = paymentMethod === 'PayPal' ? 'PayPal' : 'M-Pesa';
    const amount = method === 'PayPal' ? 29.00 : parseFloat((3770 / USD_TO_KES_RATE).toFixed(2));
    await sendPaymentReceiptEmail(email, {
      userName: userName || 'Test User',
      planName: 'Pro',
      amount,
      currency: 'USD',
      period: 'yearly',
      durationMonths: 12,
      paymentMethod: method,
      transactionRef: 'TEST-REF-' + Date.now(),
      paidAt: new Date(),
      startDate: new Date(),
      endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    });
    res.json({ success: true, message: `Test receipt sent to ${email} (${method})` });
  } catch (error) {
    console.error('send-test-receipt error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Test Expiry Reminder Email ---
app.post('/api/test/send-expiry-reminder', async (req, res) => {
  try {
    const { email, userName, daysLeft, planName } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });
    await sendSubscriptionExpiryReminder(email, {
      userName: userName || 'Test User',
      planName: planName || 'Pro',
      daysLeft: daysLeft || 3,
      expiryDate: new Date(Date.now() + (daysLeft || 3) * 24 * 60 * 60 * 1000),
    });
    res.json({ success: true, message: `Test expiry reminder sent to ${email}` });
  } catch (error) {
    console.error('send-test-expiry-reminder error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Test Expired Email ---
app.post('/api/test/send-expired', async (req, res) => {
  try {
    const { email, userName, planName } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });
    await sendSubscriptionExpiredEmail(email, {
      userName: userName || 'Test User',
      planName: planName || 'Pro',
    });
    res.json({ success: true, message: `Test expired notice sent to ${email}` });
  } catch (error) {
    console.error('send-test-expired error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Test Expiry Email 1 (Soft Reminder) ---
app.post('/api/test/send-expiry-email1', async (req, res) => {
  try {
    const { email, userName } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });
    await sendSubscriptionExpiryEmail1(email, { userName: userName || 'Test User' });
    res.json({ success: true, message: `Test Expiry Email 1 (Soft Reminder) sent to ${email}` });
  } catch (error) {
    console.error('send-test-expiry-email1 error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- Test Expiry Email 2 (Win-Back 40% Off) ---
app.post('/api/test/send-expiry-email2', async (req, res) => {
  try {
    const { email, userName } = req.body;
    if (!email) return res.status(400).json({ error: 'email required' });
    await sendSubscriptionExpiryEmail2(email, { userName: userName || 'Test User' });
    res.json({ success: true, message: `Test Expiry Email 2 (Win-Back 40% Off) sent to ${email}` });
  } catch (error) {
    console.error('send-test-expiry-email2 error:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// --- User Routes ---
app.get('/api/users/search', async (req, res) => {
  try {
    const query = req.query.q;
    const userId = req.query.userId;
    if (!query) return res.json([]);
    const result = await pool.query(
      `SELECT id, full_name, email, role FROM users
       WHERE (full_name ILIKE $1 OR email ILIKE $1) AND id != $2
       LIMIT 20`,
      [`%${query}%`, userId]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/users/:userId/followers', async (req, res) => {
  try {
    const userId = req.params.userId;
    const result = await pool.query(
      `SELECT u.id, u.full_name, u.email FROM followers f JOIN users u ON u.id = f.follower_id
       WHERE f.followee_id = $1`, [userId]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/users/:userId/following', async (req, res) => {
  try {
    const userId = req.params.userId;
    const result = await pool.query(
      `SELECT u.id, u.full_name, u.email FROM followers f JOIN users u ON u.id = f.followee_id
       WHERE f.follower_id = $1`, [userId]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/users/follow', async (req, res) => {
  try {
    const { follower_id, followee_id } = req.body;
    await pool.query(
      'INSERT INTO followers (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [follower_id, followee_id]
    );
    res.status(201).json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.delete('/api/users/unfollow', async (req, res) => {
  try {
    const { follower_id, followee_id } = req.body;
    await pool.query(
      'DELETE FROM followers WHERE follower_id = $1 AND followee_id = $2',
      [follower_id, followee_id]
    );
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { rows } = await pool.query(
      'SELECT id, full_name, email, created_at, updated_at, visible_in_directory FROM users WHERE id = $1',
      [id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(rows[0]);
  } catch (error) {
    console.error('Error fetching user:', error.message);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

app.put('/api/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { full_name, email, trader_type, visible_in_directory } = req.body;
    const fields = []; const params = []; let idx = 1;
    if (full_name !== undefined) { fields.push(`full_name = $${idx++}`); params.push(full_name); }
    if (email !== undefined) { fields.push(`email = $${idx++}`); params.push(email); }
    if (trader_type !== undefined) { fields.push(`trader_type = $${idx++}`); params.push(trader_type); }
    if (visible_in_directory !== undefined) { fields.push(`visible_in_directory = $${idx++}`); params.push(visible_in_directory); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
    params.push(id);
    const result = await pool.query(
      `UPDATE users SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${idx} RETURNING id, full_name, email, trader_type, visible_in_directory, created_at, updated_at`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating user:', error.message);
    res.status(500).json({ error: 'Failed to update user' });
  }
});


// --- Developer subscription helpers ---
const DEVELOPER_PLAN_LABELS = {
  free: 'Free',
  core: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  'api-pro': 'Pro',
  premium: 'Pro',
  enterprise: 'Enterprise',
};

async function getDeveloperSubscription(userId) {
  const result = await pool.query(
    `SELECT subscription_tier, subscription_status, subscription_start_date,
            subscription_end_date, trial_start_date
     FROM users WHERE id = $1`,
    [userId]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  const tier = normalizeTier(row.subscription_tier);
  const status = String(row.subscription_status || (tier === 'free' ? 'free' : 'inactive')).toLowerCase();
  const endDate = row.subscription_end_date ? new Date(row.subscription_end_date) : null;
  const endMs = endDate && Number.isFinite(endDate.getTime()) ? endDate.getTime() : null;
  const isPaidTier = ['starter', 'pro', 'premium', 'enterprise'].includes(tier);
  // The hourly expiry cron downgrades lapsed users to the free tier and marks
  // subscription_status='expired'. Keep surfacing that so the portal can prompt
  // for renewal even though free-tier access continues.
  const expired = status === 'expired' || status === 'cancelled' || (isPaidTier && endMs !== null && endMs < Date.now());
  const active = !expired && (tier === 'free' || status === 'active');
  const limit = TIER_DAILY_LIMITS[tier];
  const usage = getApiRateLimit(userId, tier);
  return {
    tier,
    plan: DEVELOPER_PLAN_LABELS[tier] || tier,
    status: expired ? 'expired' : status,
    active,
    expired,
    startDate: row.subscription_start_date,
    endDate: row.subscription_end_date,
    requestsPerDay: limit === Infinity ? 'custom' : limit,
    usage: {
      used: usage.used,
      remaining: usage.remaining === Infinity ? 'unlimited' : usage.remaining,
      resetAt: usage.resetAt,
    },
    renewUrl: 'https://stocksintels.com/developers/pricing?expired=1',
  };
}

// --- Helper: generate a production API key for a user (called after successful payment) ---
async function generateProductionApiKeyForUser(userId) {
  const crypto = require('crypto');
  const prefix = 'sk_live';
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const fullKey = `${prefix}_${randomPart}`;
  const keyHash = crypto.createHash('sha256').update(fullKey).digest('hex');
  const keyPrefix = fullKey.substring(0, 12);
  const keySuffix = fullKey.substring(fullKey.length - 8);
  const result = await pool.query(
    `INSERT INTO api_keys (user_id, key_hash, key_prefix, key_suffix, key_type)
     VALUES ($1, $2, $3, $4, 'production')
     RETURNING id, key_prefix, key_suffix, key_type, created_at`,
    [userId, keyHash, keyPrefix, keySuffix]
  );
  return { ...result.rows[0], full_key: fullKey };
}

// --- API Keys Management ---
// Billing snapshot for the developer portal (plan, renewal date, daily usage).
app.get('/api/developer/subscription', authenticateToken, async (req, res) => {
  try {
    const subscription = await getDeveloperSubscription(req.user.id);
    if (!subscription) return res.status(404).json({ error: 'User not found' });
    res.json({ subscription });
  } catch (error) {
    console.error('Error fetching developer subscription:', error.message);
    res.status(500).json({ error: 'Failed to fetch subscription' });
  }
});

// Server-priced developer checkout: the amount is computed here (never trusted
// from the client) and the payment is bound to the authenticated user.
const DEVELOPER_PLAN_CATALOG = {
  starter: { name: 'Starter', monthlyUsd: 29.94, yearlyUsd: 299 },
  'api-pro': { name: 'Pro', monthlyUsd: 49.83, yearlyUsd: 499 },
};

app.post('/api/developer/checkout', authenticateToken, async (req, res) => {
  try {
    const { planId, period, provider, phoneNumber } = req.body || {};
    const planKey = String(planId || '').toLowerCase();
    const plan = DEVELOPER_PLAN_CATALOG[planKey];
    if (!plan) return res.status(400).json({ error: 'Unknown developer plan', code: 'INVALID_PLAN' });
    const yearly = period === 'yearly';
    const usd = yearly ? plan.yearlyUsd : plan.monthlyUsd;
    const months = yearly ? 12 : 1;
    const userId = req.user.id;
    const userRow = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [userId]);
    const { full_name: name, email } = userRow.rows[0] || {};

    if (provider === 'mpesa') {
      if (!phoneNumber) return res.status(400).json({ error: 'Phone number required' });
      const cleaned = String(phoneNumber).replace(/\D/g, '');
      const formatted = cleaned.startsWith('0')
        ? '254' + cleaned.slice(1)
        : cleaned.startsWith('254')
          ? cleaned
          : '254' + cleaned;
      if (!/^254(7\d{8}|1\d{8,9})$/.test(formatted)) {
        return res.status(400).json({ error: 'Invalid Kenyan phone number. Use 07XX XXX XXX, 01XX XXX XXX, or 254XXX XXX XXX.' });
      }
      const kesAmount = Math.round(usd * USD_TO_KES_RATE);
      const result = await payheroService.sendStkPush({
        amount: kesAmount,
        phoneNumber: formatted,
        customerName: name || 'StocksIntels Developer',
      });
      await pool.query(
        `INSERT INTO payment_transactions (user_id, amount, currency, provider, phone_number, external_reference, payhero_reference, status, plan_name, duration_months)
         VALUES ($1, $2, 'KES', 'm-pesa', $3, $4, $5, $6, $7, $8)`,
        [userId, kesAmount, formatted, result.externalReference, result.reference, String(result.status || 'pending').toLowerCase(), plan.name, months]
      );
      return res.json({
        success: true,
        provider: 'mpesa',
        reference: result.reference,
        externalReference: result.externalReference,
        amountUsd: usd,
        amountKes: kesAmount,
      });
    }

    if (provider === 'bachs') {
      if (!bachsService.isConfigured()) {
        return res.status(503).json({ error: 'Card checkout is temporarily unavailable. Try M-Pesa.' });
      }
      const reference = `DEV-${Date.now()}-${String(Math.random()).slice(2, 8)}`;
      const result = await bachsService.createCheckout({
        amount: usd,
        currency: 'USD',
        reference,
        plan: plan.name,
        durationMonths: months,
        userId,
        email,
        name,
        successPath: `/developers/api-keys?checkout=success&plan=${encodeURIComponent(planKey)}`,
        cancelPath: `/developers/checkout/${encodeURIComponent(planKey)}`,
      });
      await pool.query(
        `INSERT INTO payment_transactions (user_id, amount, currency, provider, external_reference, status, plan_name, duration_months, callback_data)
         VALUES ($1, $2, 'USD', 'bachs', $3, 'pending', $4, $5, $6)
         ON CONFLICT (external_reference) DO NOTHING`,
        [userId, usd, reference, plan.name, months, JSON.stringify({ checkout_id: result.checkoutId })]
      );
      return res.json({ success: true, provider: 'bachs', checkoutUrl: result.checkoutUrl, reference, amountUsd: usd });
    }

    return res.status(400).json({ error: 'Unsupported payment provider', code: 'INVALID_PROVIDER' });
  } catch (error) {
    console.error('[DEV CHECKOUT] error:', error.response?.status, error.message);
    res.status(500).json({ error: 'Failed to start checkout. Please try again.' });
  }
});

app.get('/api/users/:id/api-keys', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (parseInt(id) !== req.user.id) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    const result = await pool.query(
      `SELECT id, key_prefix, key_suffix, key_type, created_at, last_used_at
       FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC`,
      [id]
    );
    const keys = result.rows.map(row => ({
      id: row.id,
      prefix: row.key_prefix,
      suffix: row.key_suffix,
      type: row.key_type,
      created_at: row.created_at,
      last_used: row.last_used_at,
    }));
    const subscription = await getDeveloperSubscription(req.user.id);
    res.json({ keys, subscription });
  } catch (error) {
    console.error('Error fetching API keys:', error.message);
    res.status(500).json({ error: 'Failed to fetch API keys' });
  }
});

app.post('/api/users/:id/api-keys', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { type = 'production' } = req.body;
    if (parseInt(id) !== req.user.id) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    if (!['production', 'sandbox'].includes(type)) {
      return res.status(400).json({ error: 'Invalid key type. Must be production or sandbox' });
    }
    if (type === 'production') {
      const subscription = await getDeveloperSubscription(id);
      if (subscription?.expired) {
        return res.status(403).json({
          error: 'Your subscription has ended. Renew your plan to generate production API keys.',
          code: 'SUBSCRIPTION_EXPIRED',
          renew_url: 'https://stocksintels.com/developers/pricing?expired=1',
        });
      }
    }

    const crypto = require('crypto');
    const prefix = type === 'production' ? 'sk_live' : 'sk_sandbox';
    const randomPart = crypto.randomBytes(24).toString('base64url');
    const fullKey = `${prefix}_${randomPart}`;
    const keyHash = crypto.createHash('sha256').update(fullKey).digest('hex');
    const keyPrefix = fullKey.substring(0, 12);
    const keySuffix = fullKey.substring(fullKey.length - 8);
    const result = await pool.query(
      `INSERT INTO api_keys (user_id, key_hash, key_prefix, key_suffix, key_type)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, key_prefix, key_suffix, key_type, created_at`,
      [id, keyHash, keyPrefix, keySuffix, type]
    );
    const key = result.rows[0];
    res.json({
      key: {
        id: key.id,
        prefix: key.key_prefix,
        suffix: key.key_suffix,
        type: key.key_type,
        created_at: key.created_at,
        full_key: fullKey,
      }
    });
  } catch (error) {
    console.error('Error creating API key:', error.message);
    res.status(500).json({ error: 'Failed to create API key' });
  }
});

app.delete('/api/users/:id/api-keys/:keyId', authenticateToken, async (req, res) => {
  try {
    const { id, keyId } = req.params;
    if (parseInt(id) !== req.user.id) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    await pool.query(
      `DELETE FROM api_keys WHERE id = $1 AND user_id = $2`,
      [keyId, id]
    );
    res.json({ success: true });
  } catch (error) {
    console.error('Error revoking API key:', error.message);
    res.status(500).json({ error: 'Failed to revoke API key' });
  }
});


// Rotate an API key: revoke the old key and issue a new one of the same type.
app.post('/api/users/:id/api-keys/:keyId/rotate', authenticateToken, async (req, res) => {
  try {
    const { id, keyId } = req.params;
    if (parseInt(id) !== req.user.id) return res.status(403).json({ error: 'Unauthorized' });
    const existing = await pool.query('SELECT key_type FROM api_keys WHERE id = $1 AND user_id = $2', [keyId, id]);
    if (existing.rows.length === 0) return res.status(404).json({ error: 'API key not found' });
    const type = existing.rows[0].key_type === 'sandbox' ? 'sandbox' : 'production';
    const crypto = require('crypto');
    const prefix = type === 'production' ? 'sk_live' : 'sk_sandbox';
    const randomPart = crypto.randomBytes(24).toString('base64url');
    const fullKey = `${prefix}_${randomPart}`;
    const keyHash = crypto.createHash('sha256').update(fullKey).digest('hex');
    const keyPrefix = fullKey.substring(0, 12);
    const keySuffix = fullKey.substring(fullKey.length - 8);
    const inserted = await pool.query(
      `INSERT INTO api_keys (user_id, key_hash, key_prefix, key_suffix, key_type)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, key_prefix, key_suffix, key_type, created_at`,
      [id, keyHash, keyPrefix, keySuffix, type]
    );
    await pool.query('DELETE FROM api_keys WHERE id = $1 AND user_id = $2', [keyId, id]);
    const key = inserted.rows[0];
    res.json({ success: true, rotated_from: keyId, key: { id: key.id, prefix: key.key_prefix, suffix: key.key_suffix, type: key.key_type, created_at: key.created_at, full_key: fullKey } });
  } catch (error) {
    console.error('Error rotating API key:', error.message);
    res.status(500).json({ error: 'Failed to rotate API key' });
  }
});

// --- People / Community Directory ---
app.post('/api/people/:id/follow', async (req, res) => {
  try {
    const followerId = req.body.userId;
    const followeeId = req.params.id;
    if (!followerId) return res.status(400).json({ error: 'userId is required' });
    await pool.query(
      'INSERT INTO followers (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [followerId, followeeId]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('Error following user:', err.message);
    res.status(500).json({ error: 'Failed to follow user' });
  }
});

app.post('/api/people/:id/unfollow', async (req, res) => {
  try {
    const followerId = req.body.userId;
    const followeeId = req.params.id;
    if (!followerId) return res.status(400).json({ error: 'userId is required' });
    await pool.query('DELETE FROM followers WHERE follower_id = $1 AND followee_id = $2', [followerId, followeeId]);
    res.json({ success: true });
  } catch (err) {
    console.error('Error unfollowing user:', err.message);
    res.status(500).json({ error: 'Failed to unfollow user' });
  }
});

app.get('/api/people', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT u.id, u.full_name, u.email, u.role, u.trader_type, u.is_verified,
              COALESCE(f.follower_count, 0) as followers
       FROM users u
       LEFT JOIN (SELECT followee_id, COUNT(*)::int as follower_count FROM followers GROUP BY followee_id) f ON f.followee_id = u.id
       WHERE u.visible_in_directory = true
       ORDER BY u.full_name`
    );
    const people = result.rows.map(u => ({
      ...u,
      online: onlineUsers.has(u.id),
      last_seen: lastSeen.has(u.id) ? lastSeen.get(u.id).toISOString() : null,
    }));
    res.json(people);
  } catch (err) {
    console.error('Error fetching people:', err.message);
    try {
      const result = await pool.query(
        'SELECT id, full_name, email, role, trader_type, is_verified FROM users WHERE visible_in_directory = true ORDER BY full_name'
      );
      const people = result.rows.map(u => ({
        ...u,
        online: onlineUsers.has(u.id),
        last_seen: lastSeen.has(u.id) ? lastSeen.get(u.id).toISOString() : null,
      }));
      res.json(people);
    } catch {
      res.json([]);
    }
  }
});

// --- All stocks list & search ---
// Returns quote for a single stock (used by StockAnalysisPage)
app.get('/api/stock/:symbol', authenticateTokenOrApiKey, async (req, res) => {
  try {
    const { symbol } = req.params;
    const { market } = req.query;
    const upper = symbol.toUpperCase();
    const prefix = market === 'nse' ? 'NSE:' : market === 'ngx' ? 'NGX:' : market === 'jse' ? 'JSE:' : '';
    const lookup = prefix ? `${prefix}${upper}` : upper;
    const quote = await getStockQuote(lookup, { refresh: true });
    if (!quote) return res.status(404).json({ error: 'Stock not found' });
    const mk = lookup.startsWith('NSE:') ? 'nse' : lookup.startsWith('NGX:') ? 'ngx' : lookup.startsWith('JSE:') ? 'jse' : 'global';
    const marketOpen = mk === 'nse' ? marketHours.nseOpen() : mk === 'ngx' ? marketHours.ngxOpen() : mk === 'jse' ? marketHours.jseOpen() : isMarketOpen('Global').open;
    const asOfIso = quote.asOf || quote.lastPriceUpdate || quote.lastUpdated || null;
    const asOfTs = asOfIso ? Math.floor(new Date(asOfIso).getTime() / 1000) : null;
    const gmtoffset = mk === 'nse' ? 10800 : mk === 'ngx' ? 3600 : mk === 'jse' ? 7200 : null;
    // Closed African exchanges report scrape time, not the last trade. Anchor
    // the header to the most recent weekday close instead of "now".
    let lastCloseTs = null;
    if (!marketOpen && mk !== 'global') {
      const closeUtcHour = mk === 'nse' ? 12 : 15;
      const d = new Date();
      d.setUTCHours(closeUtcHour, 0, 0, 0);
      if (d.getTime() > Date.now()) d.setUTCDate(d.getUTCDate() - 1);
      while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
      lastCloseTs = Math.floor(d.getTime() / 1000);
    }
    const quoteTs = lastCloseTs || (quote.timestamp
      ? (typeof quote.timestamp === 'number' ? quote.timestamp : Math.floor(new Date(quote.timestamp).getTime() / 1000))
      : (asOfTs && Number.isFinite(asOfTs) ? asOfTs : Math.floor(Date.now() / 1000)));
    res.json({
      symbol: quote.symbol || upper,
      company_name: quote.company_name || upper,
      price: quote.price || quote.close || 0,
      change: quote.change || 0,
      changePercent: quote.changePercent || quote.change_pct || 0,
      changesPercentage: quote.changesPercentage || quote.changePercent || 0,
      volume: quote.volume || 0,
      dayHigh: quote.dayHigh || quote.high || 0,
      dayLow: quote.dayLow || quote.low || 0,
      previousClose: quote.previousClose || quote.previous_close || 0,
      marketCap: quote.marketCap || 0,
      fiftyTwoWeekHigh: quote.fiftyTwoWeekHigh ?? quote.yearHigh ?? null,
      fiftyTwoWeekLow: quote.fiftyTwoWeekLow ?? quote.yearLow ?? null,
      currency: quote.currency || (mk === 'nse' ? 'KES' : mk === 'ngx' ? 'NGN' : mk === 'jse' ? 'ZAR' : 'USD'),
      provider: quote.provider || 'synthetic',
      exchange: quote.exchange || (mk === 'nse' ? 'NSE' : mk === 'ngx' ? 'NGX' : mk === 'jse' ? 'JSE' : 'Global'),
      marketState: quote.marketState || quote.marketStatus || (marketOpen ? 'REGULAR' : 'CLOSED'),
      currentTradingPeriod: gmtoffset != null ? { regular: { gmtoffset } } : undefined,
      asOf: asOfIso,
      stale: quote.stale != null ? Boolean(quote.stale) : undefined,
      timestamp: quoteTs,
      lastUpdated: quote.lastUpdated || asOfIso || new Date().toISOString(),
    });
  } catch (error) {
    console.error(`Error fetching stock ${req.params.symbol}:`, error.message);
    res.status(500).json({ error: 'Failed to fetch stock quote' });
  }
});

app.get('/api/stock/:symbol/profile', async (req, res) => {
  try {
    const upper = String(req.params.symbol || '').toUpperCase();
    const market = String(req.query.market || '').toLowerCase();
    const prefix = market === 'nse' ? 'NSE:' : market === 'ngx' ? 'NGX:' : market === 'jse' ? 'JSE:' : '';
    const lookup = prefix ? `${prefix}${upper}` : upper;
    const derived = require('./companyProfileService').getDerivedProfile(lookup);
    if (derived?.isAfrican) {
      return res.json({ symbol: lookup, profile: derived });
    }
    const profile = await require('./yahooFinanceFinancialsScraper').getCompanyProfile(upper).catch(() => null);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    res.json({ symbol: lookup, profile });
  } catch (error) {
    console.error(`Error fetching profile for ${req.params.symbol}:`, error.message);
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

app.get('/api/stock/:symbol/history', authenticateTokenOrApiKey, async (req, res) => {
  try {
    const { symbol } = req.params;
    const { range, interval } = req.query;    const upper = symbol.toUpperCase();

    const isNse = upper.startsWith('NSE:') || upper.endsWith('.NSE') || upper.endsWith('.KE');
    const isNgx = upper.startsWith('NGX:') || upper.endsWith('.NG');
    const isJse = upper.startsWith('JSE:') || upper.endsWith('.ZA');

    let bars = null;

    // African exchanges: use MyStocks Africa directly (Yahoo has no coverage).
    if (isNse || isNgx || isJse) {
      try {
        const msa = require('./mystocksAfricaApi');
        let africaSymbol = upper;
        if (upper.endsWith('.NSE')) africaSymbol = `NSE:${upper.slice(0, -4)}`;
        else if (upper.endsWith('.NR')) africaSymbol = `NSE:${upper.slice(0, -3)}`;
        else if (upper.endsWith('.KE')) africaSymbol = `NSE:${upper.slice(0, -3)}`;
        bars = await msa.fetchHistorical(africaSymbol, range || '6mo');
      } catch (e) { /* optional module – fall through to Yahoo */ }
    }

    // Global / Yahoo fallback
    if (!bars || bars.length === 0) {
      let yahooSymbol = upper;
      if (upper.startsWith('NSE:')) yahooSymbol = upper.replace('NSE:', '') + '.NR';
      else if (upper.endsWith('.NSE')) yahooSymbol = upper.replace(/\.NSE$/, '.NR');
      const { fetchHistoricalQuotes } = require('./globalScraper');
      bars = await Promise.race([
        fetchHistoricalQuotes(yahooSymbol, range || '6mo', interval || '1d'),
        new Promise(resolve => setTimeout(() => resolve(null), 15000)),
      ]);
    }

    if (!bars || bars.length === 0) {
      return res.json({ symbol: upper, bars: [], count: 0 });
    }
    res.json({ symbol: upper, bars, count: bars.length });
  } catch (error) {
    console.error(`Error fetching history for ${req.params.symbol}:`, error.message);
    res.status(500).json({ error: 'Failed to fetch price history' });
  }
});

app.get('/api/stock/:symbol/holders', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase().replace('NSE:', '');
    if (symbol.endsWith('.NR')) {
      return res.json({ holders: [], topHolders: [], source: 'unsupported' });
    }

    // Try FMP first (if API key is configured)
    const FMP_API_KEY = process.env.FMP_API_KEY || process.env.FINANCIALS_PROVIDER || '';
    if (FMP_API_KEY && FMP_API_KEY.length > 10) {
      try {
        const { fmp } = require('./apiClient');
        const [institutionalRes, etfRes] = await Promise.allSettled([
          fmp.get(`https://financialmodelingprep.com/stable/institutional-holders`, {
            params: { symbol, apikey: FMP_API_KEY },
          }),
          fmp.get(`https://financialmodelingprep.com/stable/etf-holders`, {
            params: { symbol, apikey: FMP_API_KEY },
          }),
        ]);
        const institutional = institutionalRes.status === 'fulfilled' && Array.isArray(institutionalRes.value.data)
          ? institutionalRes.value.data.slice(0, 15)
          : [];
        if (institutional.length > 0) {
          const topHolders = [...institutional]
            .sort((a, b) => (parseFloat(b.shares) || 0) - (parseFloat(a.shares) || 0))
            .slice(0, 10)
            .map(h => ({ holder: h.holder || '', shares: parseFloat(h.shares) || 0, pctHeld: h.pctHeld, dateOfReport: h.dateOfReport || h.reportDate, value: h.value }));
          return res.json({ holders: topHolders, topHolders, source: 'fmp' });
        }
      } catch (fmpErr) {
        console.error(`FMP holders error for ${symbol}: ${fmpErr.message}`);
      }
    }

    // Fallback: try finnhub ownership API
    try {
      const finnhubKey = process.env.FINNHUB_API_KEY || process.env.VITE_FINNHUB_KEY || '';
      if (finnhubKey) {
        const { finnhub } = require('./apiClient');
        const resp = await finnhub.get('https://finnhub.io/api/v1/stock/ownership', { params: { symbol, token: finnhubKey } });
        const data = resp.data;
        if (data && Array.isArray(data.ownership)) {
          const holders = data.ownership.slice(0, 10).map(h => ({
            holder: h.investor?.name || h.holder || h.name || '',
            shares: h.position || h.shares || 0,
            pctHeld: h.percentHolding != null ? parseFloat((h.percentHolding * 100).toFixed(1)) : null,
            dateOfReport: h.reportDate || null,
            value: h.marketValue || h.value || 0,
          })).filter(h => h.holder);
          if (holders.length > 0) return res.json({ holders, topHolders: holders, source: 'finnhub' });
        }
      }
    } catch (fhErr) {
      console.error(`Finnhub holders error for ${symbol}: ${fhErr.message}`);
    }

    // Fallback: yahoo-finance2 quoteSummary
    try {
      const { default: YahooFinance } = await import('yahoo-finance2');
      // Try alternate query host (query1 might work where query2 doesn't on Railway)
      const yf2 = new YahooFinance({ suppressNotices: ['yahooSurvey'], YF_QUERY_HOST: 'query1.finance.yahoo.com' });
      const summary = await yf2.quoteSummary(symbol, { modules: ['institutionOwnership', 'fundOwnership'] }, { validateResult: false });
      if (summary) {
        const rawNum = (v, def = 0) => { if (v == null) return def; if (typeof v === 'object') return v.raw != null ? v.raw : def; return v || def; };
        const fmtDate = (v) => { if (!v) return null; if (typeof v === 'object') return v.fmt || null; if (typeof v === 'number') return new Date(v * 1000).toISOString().slice(0, 10); return String(v).slice(0, 10); };
        const pct = (v) => { if (v == null) return null; const r = rawNum(v); return r != null ? parseFloat((r * 100).toFixed(1)) : null; };
        const holders = [];
        for (const item of (summary?.institutionOwnership?.ownershipList || [])) {
          const name = item.organization || '';
          if (!name) continue;
          holders.push({ holder: name, shares: rawNum(item.position), pctHeld: pct(item.pctHeld), dateOfReport: fmtDate(item.reportDate), value: rawNum(item.value) });
        }
        for (const item of (summary?.fundOwnership?.ownershipList || [])) {
          const name = item.organization || '';
          if (!name || holders.some(h => h.holder === name)) continue;
          holders.push({ holder: name, shares: rawNum(item.position), pctHeld: pct(item.pctHeld), dateOfReport: fmtDate(item.reportDate), value: rawNum(item.value) });
        }
        const topHolders = holders.sort((a, b) => (b.shares || 0) - (a.shares || 0)).slice(0, 10);
        if (topHolders.length > 0) return res.json({ holders: topHolders, topHolders, source: 'yahoo' });
      }
    } catch (yhErr) {
      console.error(`Yahoo holders error for ${symbol}: ${yhErr.message}`);
    }

    res.json({ holders: [], topHolders: [], source: 'unavailable' });
  } catch (error) {
    console.error(`Error fetching holders for ${req.params.symbol}: ${error.message}`);
    res.json({ holders: [], topHolders: [], source: 'error' });
  }
});

// Require auth for full stock signals, allow brief=true for public landing page
function requireAuthForFullStocks(req, res, next) {
  if (req.query.brief === 'true') return next();
  authenticateToken(req, res, next);
}

app.get('/api/stocks', requireAuthForFullStocks, async (req, res) => {
  try {
    const brief = req.query.brief === 'true';
    const now = Date.now();
    // For full response, use serialized string cache to avoid JSON.stringify overhead
    if (!brief && _stocksSerializedCache && (now - _stocksSerializedTime) < STOCKS_SERIALIZED_TTL) {
      return res.type('json').send(_stocksSerializedCache);
    }
    const allSignals = await generateSignals();
    if (brief) {
      // Trimmed response: only essential fields
      const trimmed = allSignals.map(s => ({
        ticker: s.ticker, name: s.name, price: s.price, change: s.change,
        signal: s.signal, confidence: s.confidence, market: s.market,
        sector: s.sector, currency: s.currency, volume: s.volume,
      }));
      return res.json(trimmed);
    }
    const serialized = JSON.stringify(allSignals);
    _stocksSerializedCache = serialized;
    _stocksSerializedTime = now;
    res.type('json').send(serialized);
  } catch (error) {
    console.error('Error fetching all stocks:', error);
    res.status(500).json({ error: 'Failed to fetch stocks list' });
  }
});

// Returns all stocks from the database (comprehensive list of NSE + Global)
app.get('/api/stocks/list', authenticateToken, async (req, res) => {
  try {
    const { market } = req.query;
    let query = 'SELECT ticker, name, sector, market, currency FROM stocks WHERE is_active = true';
    const params = [];
    if (market) {
      query += ' AND LOWER(market) = LOWER($1)';
      params.push(market);
    }
    query += ' ORDER BY ticker ASC';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    // Log full error stack to aid debugging
    console.error('Error fetching stocks list:', error && error.stack ? error.stack : error);
    res.status(500).json({ error: 'Failed to fetch stocks list' });
  }
});

app.get('/api/stocks/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (q.length < 1) return res.json([]);
    const pattern = `%${q}%`;
    const result = await pool.query(
      `SELECT ticker, name, sector, market FROM stocks
       WHERE is_active = true AND (ticker ILIKE $1 OR name ILIKE $2)
       ORDER BY
         CASE WHEN ticker ILIKE $3 THEN 0 ELSE 1 END,
         ticker ASC
       LIMIT 20`,
      [`${q}%`, pattern, `${q}%`]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error searching stocks:', error.message);
    // Fallback to in-memory search
    try { res.json(searchStocks(q)); } catch { res.json([]); }
  }
});

app.get('/api/stocks/search/yahoo', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (q.length < 1) return res.json([]);
    const https = require('https');
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`;
    const data = await new Promise((resolve, reject) => {
      https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (resp) => {
        let body = '';
        resp.on('data', chunk => body += chunk);
        resp.on('end', () => resolve(body));
      }).on('error', reject);
    });
    const parsed = JSON.parse(data);
    const quotes = (parsed.quotes || [])
      .filter(r => r.quoteType === 'EQUITY' || r.quoteType === 'ETF')
      .map(r => ({
        symbol: r.symbol,
        name: r.shortname || r.longname || r.symbol,
        exchange: r.exchange,
        quoteType: r.quoteType,
      }));
    res.json(quotes);
  } catch (error) {
    console.error('Error searching Yahoo stocks:', error.message);
    res.json([]);
  }
});

// ── NSE Stock Insights ──
app.get('/api/nse/insights/:ticker', async (req, res) => {
  try {
    const { ticker } = req.params;
    const tickerUC = ticker.toUpperCase();
    const fund = require('./signalService').getFundamentals(tickerUC) || {};
    const sector = fund.sector || 'Other';
    const price = await getLivePrice('NSE', tickerUC).catch(() => null) || 0;
    const fxRate = await getFxRate();

    // Liquidity risk
    const isLiquid = ['SCOM','EQTY','KCB','EABL','ABSA','COOP','NCBA','SBIC'].includes(tickerUC);
    const avgVolume = isLiquid ? Math.round((Math.random() * 2 + 1) * 500000) : Math.round(Math.random() * 50000 + 2000);
    const bidAskSpread = isLiquid ? 0.8 : 2.5 + Math.random() * 2;
    const daysToExit = avgVolume > 500000 ? 1 : avgVolume > 100000 ? 3 : avgVolume > 25000 ? 10 : 30;
    const liquidityScore = avgVolume > 500000 ? 90 : avgVolume > 100000 ? 70 : avgVolume > 25000 ? 50 : avgVolume > 5000 ? 30 : 10;

    // Financial health — derived from the actual NSE financial statements
    // (the same data backing the Financials page), not the generic fundamentals table.
    let healthScore = 70;
    let healthIssues = [];
    let realStmt = null;
    try {
      const nseReport = await getFinancialReport(tickerUC, 'annual', 4).catch(() => null);
      const balHist = nseReport?.data?.balanceSheetHistory || [];
      const incHist = nseReport?.data?.incomeStatementHistory || [];
      realStmt = balHist[0] || null;
      const incLatest = incHist[0] || null;
      if (realStmt) {
        const equity = realStmt.totalEquity || realStmt.totalStockholdersEquity || 0;
        const debt = realStmt.totalDebt || (realStmt.totalLiabilities || 0) - (realStmt.totalCurrentLiabilities || 0);
        const totalLiab = realStmt.totalLiabilities || 0;
        const curAssets = realStmt.totalCurrentAssets || 0;
        const curLiab = realStmt.totalCurrentLiabilities || 0;
        const debtToEquity = equity > 0 ? (debt || totalLiab) / equity : 0;
        const currentRatio = curLiab > 0 ? curAssets / curLiab : 0;
        const roe = equity > 0 && incLatest ? incLatest.netIncome / equity : 0;
        const netMargin = incLatest && incLatest.revenue > 0 ? incLatest.netIncome / incLatest.revenue : 0;
        if (debtToEquity > 1.5) { healthScore -= 15; healthIssues.push('High debt-to-equity ratio'); }
        if (currentRatio > 0 && currentRatio < 0.8) { healthScore -= 15; healthIssues.push('Low liquidity ratio (current ratio < 0.8)'); }
        if (roe < 0) { healthScore -= 20; healthIssues.push('Negative return on equity'); }
        if (netMargin < 0) { healthScore -= 10; healthIssues.push('Negative net profit margin'); }
        if (incLatest && incLatest.operatingIncome != null && incLatest.operatingIncome < 0 && incLatest.netIncome < 0) { healthScore -= 15; healthIssues.push('Operating and net losses'); }
        else if (incLatest && incLatest.netIncome != null && incLatest.netIncome < 0) { healthScore -= 15; healthIssues.push('Net loss for the period'); }
      }
    } catch (stmtErr) {
      console.log(`[nse/insights] statement-based health fallback for ${tickerUC}: ${stmtErr.message}`);
    }
    // Fall back to fundamentals table for any gap-level flags not covered above
    if (fund.altmanZ && fund.altmanZ < 1.8) { healthScore -= 25; healthIssues.push('Altman Z-score suggests financial distress risk'); }
    if (fund.epsGrowth && fund.epsGrowth < -10 && !healthIssues.some(i => i.includes('loss'))) { healthScore -= 10; healthIssues.push('Declining earnings growth'); }
    if (tickerUC === 'KPLC') { healthScore = Math.min(healthScore, 25); healthIssues.push('CMA watchlist — regulatory compliance concerns'); }
    if (tickerUC === 'KQ') { healthScore = Math.min(healthScore, 30); healthIssues.push('Persistent operating losses'); }
    const healthLevel = healthScore >= 65 ? 'good' : healthScore >= 40 ? 'watch' : 'distress';
    const healthLabel = healthLevel === 'good' ? 'Good' : healthLevel === 'watch' ? 'Watch' : 'Distress';

    // Earnings countdown
    const now = new Date();
    const earningsEvents = [];
    for (let q = 0; q < 4; q++) {
      const quarterEndMonth = q * 3 + 3;
      const eDate = new Date(now.getFullYear(), quarterEndMonth, 25);
      if (eDate > now && earningsEvents.length < 2) {
        const epsEst = fund.peRatio > 0 && price > 0 ? Math.round(price / fund.peRatio * 100) / 100 : 1.5;
        earningsEvents.push({
          quarter: `Q${q + 1} FY${q >= 2 ? now.getFullYear() : now.getFullYear()}`,
          date: eDate.toISOString().split('T')[0],
          daysUntil: Math.ceil((eDate - now) / (1000 * 60 * 60 * 24)),
          epsEstimate: epsEst,
        });
      }
    }

    // Corporate actions
    const corpActions = [];
    const templates = {
      'SCOM': [{ type: 'dividend', title: 'Final Dividend Payment', description: 'Proposed final dividend per share for FY2025', date: '2025-08-15' }],
      'EQTY': [{ type: 'dividend', title: 'Interim Dividend', description: 'Interim dividend per share for H1 2025', date: '2025-09-30' }],
      'KCB': [{ type: 'dividend', title: 'Interim Dividend', description: 'First interim dividend for FY2025', date: '2025-10-15' }],
      'BAMB': [{ type: 'suspension', title: 'Trading Suspended', description: 'Shares suspended following 96.5% acquisition squeeze-out', date: '2025-02-15' }],
      'EABL': [{ type: 'dividend', title: 'Final Dividend', description: 'Final dividend for FY2025', date: '2025-11-01' }],
    };
    if (templates[tickerUC]) corpActions.push(...templates[tickerUC]);

    res.json({
      ticker: tickerUC, sector, fxRate,
      liquidity: { score: liquidityScore, avgDailyVolume: avgVolume, bidAskSpread: Math.round(bidAskSpread * 100) / 100, daysToExit, label: liquidityScore >= 70 ? 'High' : liquidityScore >= 40 ? 'Medium' : 'Low' },
      financialHealth: { score: healthScore, level: healthLevel, label: healthLabel, issues: healthIssues },
      earnings: earningsEvents,
      corporateActions: corpActions,
    });
  } catch (err) {
    console.error('Error fetching NSE insights:', err.message);
    res.status(500).json({ error: 'Failed to fetch NSE insights' });
  }
});

// --- NSE IPO Tracker ---
// Live NSE prices for a set of bare tickers, keyed by bare ticker.
//
// This replaced the AFX scraper. AFX (afx.kwayisi.org) is unreachable from the
// production VPS - TCP 443 times out while Yahoo and kenyanstocks succeed from
// the same container - so every route that merged AFX quotes was silently
// serving rows with no live price at all. mystocks.africa is reachable, the key
// is configured in production, and getBatchQuotes already returns the same
// bare-ticker -> quote map the AFX scraper did.
async function getNsePriceMap(tickers) {
  const list = [...new Set((tickers || []).filter(Boolean).map(t => String(t).toUpperCase()))].slice(0, 50);
  if (list.length === 0) return {};
  try {
    const msa = require('./mystocksAfricaApi');
    return await msa.getBatchQuotes(list);
  } catch (e) {
    return {};
  }
}

app.get('/api/nse/ipos', async (req, res) => {
  try {
    const { status } = req.query;
    let query = 'SELECT * FROM nse_ipos';
    const params = [];
    if (status) {
      params.push(status);
      query += ` WHERE status = $1`;
    }
    query += ' ORDER BY listing_date DESC NULLS LAST, created_at DESC';
    const result = await pool.query(query, params);
    // Merge live prices (mystocks.africa Partner API; AFX was unreachable)
    const nseQuotes = await getNsePriceMap(result.rows.map(r => r.ticker));
    const ipos = result.rows.map(r => {
      const q = r.ticker ? nseQuotes[String(r.ticker).toUpperCase()] : null;
      return {
        ...r,
        listing_date: r.listing_date?.toISOString().split('T')[0],
        created_at: r.created_at?.toISOString(),
        current_price: q ? q.price : r.current_price,
        price_change_pct: q ? (q.changePercent ?? q.changesPercentage ?? null) : null,
        price_change: q ? (q.change ?? null) : null,
      };
    });
    if (ipos.length === 0) {
      const seed = [
        { company_name: 'NSE IPO Tracker', ticker: null, status: 'info', listing_date: null, offer_price: null, current_price: null, oversubscription_pct: null, description: 'No upcoming IPOs at this time. Check back for new listings.', sector: null },
      ];
      return res.json(seed);
    }
    res.json(ipos);
  } catch (err) {
    console.error('Error fetching NSE IPOs:', err.message);
    res.status(500).json({ error: 'Failed to fetch IPOs' });
  }
});

// --- NSE Corporate Actions ---
app.get('/api/nse/corporate-actions', async (req, res) => {
  try {
    const { ticker, status } = req.query;
    let query = 'SELECT * FROM nse_corporate_actions';
    const params = [];
    const conditions = [];
    if (ticker) { params.push(ticker.toUpperCase()); conditions.push(`ticker = $${params.length}`); }
    if (status) { params.push(status); conditions.push(`status = $${params.length}`); }
    if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
    query += ' ORDER BY event_date DESC NULLS LAST';
    const result = await pool.query(query, params);
    // Merge live prices (mystocks.africa Partner API; AFX was unreachable)
    const nseQuotes = await getNsePriceMap(result.rows.map(r => r.ticker));
    const actions = result.rows.map(r => {
      const q = r.ticker ? nseQuotes[String(r.ticker).toUpperCase()] : null;
      return {
        ...r,
        event_date: r.event_date?.toISOString().split('T')[0],
        record_date: r.record_date?.toISOString().split('T')[0],
        created_at: r.created_at?.toISOString(),
        current_price: q ? q.price : null,
        price_change: q ? (q.change ?? null) : null,
        price_change_pct: q ? (q.changePercent ?? q.changesPercentage ?? null) : null,
      };
    });
    res.json(actions);
  } catch (err) {
    console.error('Error fetching corporate actions:', err.message);
    res.status(500).json({ error: 'Failed to fetch corporate actions' });
  }
});

// --- Global IPOs ---
app.get('/api/global/ipos', async (req, res) => {
  try {
    const { status } = req.query;
    let query = 'SELECT * FROM global_ipos';
    const params = [];
    if (status) {
      params.push(status);
      query += ' WHERE status = $1';
    }
    query += ' ORDER BY listing_date DESC NULLS LAST, created_at DESC';
    const result = await pool.query(query, params);
    const marketService = require('./marketService');
    const ipos = await Promise.all(result.rows.map(async (r) => {
      let currentPrice = r.current_price;
      let priceChange = null;
      let priceChangePct = null;
      if (r.ticker) {
        try {
          const quote = await marketService.getStockQuote(r.ticker);
          if (quote) {
            currentPrice = quote.price;
            priceChange = quote.change;
            priceChangePct = quote.changePercent;
          }
        } catch {}
      }
      return {
        ...r,
        listing_date: r.listing_date?.toISOString().split('T')[0],
        created_at: r.created_at?.toISOString(),
        current_price: currentPrice,
        price_change: priceChange,
        price_change_pct: priceChangePct,
      };
    }));
    if (ipos.length === 0) {
      const seed = [
        { company_name: 'Global IPO Tracker', ticker: null, exchange: null, status: 'info', listing_date: null, offer_price: null, current_price: null, oversubscription_pct: null, description: 'No global IPO data at this time. Check back for new listings.', sector: null },
      ];
      return res.json(seed);
    }
    res.json(ipos);
  } catch (err) {
    console.error('Error fetching global IPOs:', err.message);
    res.status(500).json({ error: 'Failed to fetch global IPOs' });
  }
});

// --- Alpha Vantage IPO Calendar (Global) ---
// Cache Alpha Vantage IPO data for 1 hour to avoid rate-limit burn (free tier: 5 calls/min)
let _alphaIpoCache = null;
let _alphaIpoCacheTime = 0;
const ALPHA_IPO_CACHE_TTL = 60 * 60 * 1000; // 1 hour

app.get('/api/alpha/ipos', async (req, res) => {
  try {
    const alphaKey = process.env.ALPHA_VANTAGE_API_KEY;

    // Serve cached data if still fresh (skip cache with ?refresh=1)
    if (!req.query.refresh && _alphaIpoCache && (Date.now() - _alphaIpoCacheTime) < ALPHA_IPO_CACHE_TTL) {
      return res.json(_alphaIpoCache);
    }

    // Always load the static seed data first (historic IPOs with descriptions)
    const staticIpos = [];
    try {
      const seedResult = await pool.query('SELECT * FROM global_ipos ORDER BY listing_date DESC NULLS LAST');
      for (const r of seedResult.rows) {
        staticIpos.push({
          id: r.id,
          company_name: r.company_name,
          ticker: r.ticker,
          exchange: r.exchange,
          status: r.status,
          listing_date: r.listing_date?.toISOString().split('T')[0],
          offer_price: r.offer_price,
          current_price: r.current_price,
          price_change_pct: null,
          price_change: null,
          oversubscription_pct: r.oversubscription_pct,
          description: r.description,
          sector: r.sector,
          source: 'static',
        });
      }
    } catch {}

    // Fetch Alpha Vantage IPO Calendar if key is available
    let alphaIpos = [];
    let alphaAvStatus = 'ok';
    if (alphaKey) {
      try {
        const url = `https://www.alphavantage.co/query?function=IPO_CALENDAR&apikey=${alphaKey}`;
        const response = await axios.get(url, { timeout: 25000, responseType: 'text', transformResponse: [(d) => d], proxy: false });
        const csv = typeof response.data === 'string' ? response.data
          : Buffer.isBuffer(response.data) ? response.data.toString('utf-8')
          : String(response.data || '');
        console.log(`[AlphaVantage] IPO Calendar response: ${csv.length} bytes, first 80: ${csv.substring(0, 80).replace(/\n/g, '\\n')}`);
        // Detect rate-limit / error responses (Alpha Vantage returns truncated "I,n,f,o,r,m,a" etc.)
        // Valid IPO CSV has many rows; rate-limit responses have <=2 non-empty lines and no valid data
        const nonEmptyLines = csv.split('\n').filter(l => l.trim()).length;
        const dataLines = csv.split('\n').slice(1).filter(l => l.trim());
        const hasValidIpos = dataLines.some(l => {
          const cols = l.split(',');
          const sym = (cols[0] || '').trim();
          const dateStr = (cols[2] || '').trim();
          const isValidDate = /^\d{4}-\d{2}-\d{2}/.test(dateStr);
          return sym && sym.length >= 2 && /^[A-Z0-9.-]+$/.test(sym) && isValidDate;
        });
        const isRateLimited = nonEmptyLines <= 2 || !hasValidIpos
          || csv.includes('Thank you for using Alpha Vantage')
          || csv.includes('API key')
          || csv.includes('premium');
        if (isRateLimited) {
          console.warn('[AlphaVantage] IPO Calendar: rate-limited or error response, using cached/static data');
          alphaAvStatus = 'rate_limited';
        } else if (csv.trim().split('\n').length >= 2) {
          const lines = csv.trim().split('\n');
          const header = lines[0].split(',').map(h => h.trim());
          const symbolIdx = header.indexOf('symbol');
          const nameIdx = header.indexOf('name');
          const dateIdx = header.indexOf('ipoDate');
          const lowIdx = header.indexOf('priceRangeLow');
          const highIdx = header.indexOf('priceRangeHigh');
          const currencyIdx = header.indexOf('currency');
          const exchangeIdx = header.indexOf('exchange');

          for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(',');
            const symbol = (cols[symbolIdx] || '').trim();
            if (!symbol || symbol.length > 12) continue;
            const name = (cols[nameIdx] || symbol).trim();
            const dateStr = (cols[dateIdx] || '').trim();
            const listingDate = dateStr ? new Date(dateStr) : null;
            if (listingDate && isNaN(listingDate.getTime())) continue;

            const low = parseFloat((cols[lowIdx] || '').replace(/[^0-9.]/g, ''));
            const high = parseFloat((cols[highIdx] || '').replace(/[^0-9.]/g, ''));
            let offerPrice = null;
            if (!isNaN(low) && !isNaN(high)) offerPrice = (low + high) / 2;
            else if (!isNaN(low)) offerPrice = low;
            else if (!isNaN(high)) offerPrice = high;

            const currency = (cols[currencyIdx] || 'USD').trim();
            const exchange = (cols[exchangeIdx] || '').trim() || null;
            const status = listingDate && listingDate < new Date() ? 'listed' : 'upcoming';

            alphaIpos.push({
              id: symbol,
              company_name: name,
              ticker: symbol,
              exchange,
              status,
              listing_date: listingDate ? listingDate.toISOString().split('T')[0] : null,
              offer_price: offerPrice,
              current_price: null,
              price_change_pct: null,
              price_change: null,
              oversubscription_pct: null,
              description: (low && high && !isNaN(low) && !isNaN(high))
                ? `Expected price range: ${currency} ${low}–${high}`
                : null,
              sector: null,
              source: 'alpha_vantage',
            });
          }
          console.log(`[AlphaVantage] IPO Calendar: parsed ${alphaIpos.length} IPOs`);
        }
      } catch (avErr) {
        console.error('[AlphaVantage] IPO Calendar fetch failed:', avErr.message);
        alphaAvStatus = 'error';
      }
    }

    // Merge: Alpha Vantage data supplements static data.
    // Static IPOs keep their rich descriptions; Alpha Vantage fills gaps for new listings.
    const tickerSet = new Set(staticIpos.filter(i => i.ticker).map(i => i.ticker));
    const merged = [...staticIpos];
    for (const av of alphaIpos) {
      if (!tickerSet.has(av.ticker)) {
        merged.push(av);
        tickerSet.add(av.ticker);
      } else {
        // Update existing static entry with Alpha Vantage price range if missing offer_price
        const existing = merged.find(m => m.ticker === av.ticker);
        if (existing && !existing.offer_price && av.offer_price) {
          existing.offer_price = av.offer_price;
          existing.description = av.description || existing.description;
        }
      }
    }

    // Fetch current prices for all listed IPOs with tickers (batch, rate-limited)
    const listedTickers = merged
      .filter(i => i.status === 'listed' && i.ticker)
      .map(i => i.ticker);

    if (listedTickers.length > 0) {
      try {
        const marketService = require('./marketService');
        const batchSize = 10;
        for (let b = 0; b < listedTickers.length; b += batchSize) {
          const batch = listedTickers.slice(b, b + batchSize);
          const quotes = await marketService.getQuotesBatch(batch);
          for (const ipo of merged) {
            if (ipo.ticker && quotes[ipo.ticker]) {
              const q = quotes[ipo.ticker];
              ipo.current_price = q.price;
              ipo.price_change_pct = q.changePercent != null ? parseFloat(q.changePercent) : null;
              ipo.price_change = q.change != null ? parseFloat(q.change) : null;
            }
          }
          if (b + batchSize < listedTickers.length) {
            await new Promise(r => setTimeout(r, 500));
          }
        }
      } catch (qErr) {
        console.warn('[AlphaIPOs] Batch quote fetch failed:', qErr.message);
      }
    }

    // Sort: upcoming first (by date asc), then listed (by date desc)
    merged.sort((a, b) => {
      if (a.status === 'upcoming' && b.status !== 'upcoming') return -1;
      if (a.status !== 'upcoming' && b.status === 'upcoming') return 1;
      if (a.status === 'upcoming') return new Date(a.listing_date || 0) - new Date(b.listing_date || 0);
      return new Date(b.listing_date || 0) - new Date(a.listing_date || 0);
    });

    // Only cache successful responses — don't overwrite good cache with rate-limited/empty data
    if (alphaAvStatus === 'ok' || !_alphaIpoCache) {
      _alphaIpoCache = merged;
      _alphaIpoCacheTime = Date.now();
    }

    res.json({ ipos: merged, alphaStatus: alphaAvStatus });
  } catch (err) {
    console.error('Error fetching Alpha Vantage IPO calendar:', err.message);
    res.status(500).json({ error: 'Failed to fetch Alpha Vantage IPO calendar' });
  }
});

// ─── IPO Hub: calendar · lookup · statistics · news · recent ───────────────
// One merged feed (NSE + Alpha Vantage) enriched with SEC EDGAR filing data for
// US names, exposed through the sections the Compare/IPO UI needs. Cached so the
// sections are fast to load together.
const _ipoHubCache = { data: null, ts: 0 };
const IPO_HUB_TTL = 30 * 60 * 1000; // 30 min

function _normalizeIpoStatus(listingDate, hasFiled) {
  if (!listingDate) return hasFiled ? 'filed' : 'upcoming';
  const d = new Date(listingDate);
  if (isNaN(d.getTime())) return 'upcoming';
  return d.getTime() < Date.now() ? 'listed' : 'upcoming';
}

function _newYorkDateKey() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const value = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

// Best-effort SEC enrichment: real filing history for a US ticker already known
// to the EDGAR CIK map (S-1/F-1/POS AM/424B IPO registration filings).
async function _enrichWithSec(ipo) {
  try {
    const edgarService = require('./edgarService');
    if (!ipo.ticker || !edgarService.isUsStock(ipo.ticker)) return null;
    const allFilings = await edgarService.getFilings(ipo.ticker, ['10-K', '10-Q', '8-K'], 30);
    if (!allFilings || allFilings.length === 0) return null;
    const ipoForms = /^(S-1|F-1|POS\s*AM|S-1\/A|F-1\/A|424B)/i;
    const ipoFilings = (allFilings || []).filter((f) => ipoForms.test(String(f.form || '')));
    const last10k = (allFilings || []).find((f) => String(f.form || '').toUpperCase() === '10-K');
    return {
      cik: edgarService.cikLookup(ipo.ticker) || null,
      filingsCount: allFilings.length,
      ipoFilings: ipoFilings.slice(0, 6).map((f) => ({ form: f.form, filed: f.filingDate || f.date, url: f.primaryDocumentUrl || f.url })),
      hasIpoFiling: ipoFilings.length > 0,
      lastAnnualReport: last10k ? { filed: last10k.filingDate || last10k.date, url: last10k.primaryDocumentUrl || last10k.url } : null,
    };
  } catch { return null; }
}

async function _loadIpoHub() {
  if (_ipoHubCache.data && Date.now() - _ipoHubCache.ts < IPO_HUB_TTL) return _ipoHubCache.data;

  // Reuse the existing merged feeds, then enrich with SEC.
  let avBody = { ipos: [], alphaStatus: 'unknown' };
  const nseIpos = await (async () => {
    try {
      const result = await pool.query('SELECT * FROM nse_ipos');
      return result.rows.map((r) => ({
        id: 'nse-' + (r.ticker || r.company_name),
        company_name: r.company_name,
        ticker: r.ticker,
        exchange: 'NSE',
        status: r.status,
        listing_date: r.listing_date ? (r.listing_date instanceof Date ? r.listing_date.toISOString().slice(0, 10) : r.listing_date) : null,
        offer_price: r.offer_price,
        current_price: r.current_price,
        oversubscription_pct: r.oversubscription_pct,
        description: r.description,
        sector: r.sector,
        price_change_pct: null,
        price_change: null,
        market: 'NSE',
        source: 'nse',
      }));
    } catch { return []; }
  })();

  // Global (Alpha Vantage) — reuse cached fetch if warm.
  try {
    const alphaKey = process.env.ALPHA_VANTAGE_API_KEY;
    if (alphaKey) {
      const url = `https://www.alphavantage.co/query?function=IPO_CALENDAR&apikey=${alphaKey}`;
      const response = await axios.get(url, { timeout: 25000, responseType: 'text', transformResponse: [(d) => d], proxy: false });
      const csv = typeof response.data === 'string' ? response.data : String(response.data || '');
      const lines = csv.trim().split('\n');
      if (lines.length >= 2 && !csv.includes('Thank you') && !csv.includes('premium')) {
        const header = lines[0].split(',').map((h) => h.trim());
        const idx = (n) => header.indexOf(n);
        for (let i = 1; i < lines.length; i++) {
          const c = lines[i].split(',');
          const symbol = (c[idx('symbol')] || '').trim();
          if (!symbol || symbol.length > 12) continue;
          const dateStr = (c[idx('ipoDate')] || '').trim();
          const listing = dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr) ? dateStr : null;
          const low = parseFloat((c[idx('priceRangeLow')] || '').replace(/[^0-9.]/g, ''));
          const high = parseFloat((c[idx('priceRangeHigh')] || '').replace(/[^0-9.]/g, ''));
          const offer = !isNaN(low) && !isNaN(high) ? (low + high) / 2 : (!isNaN(low) ? low : (!isNaN(high) ? high : null));
          avBody.ipos.push({
            id: symbol, company_name: (c[idx('name')] || symbol).trim(), ticker: symbol,
            exchange: (c[idx('exchange')] || '').trim() || null,
            status: listing && new Date(listing) < new Date() ? 'listed' : 'upcoming',
            listing_date: listing, offer_price: isNaN(offer) ? null : offer,
            current_price: null, price_change_pct: null, price_change: null,
            oversubscription_pct: null,
            description: (!isNaN(low) && !isNaN(high)) ? `Expected price range $${low}–${high}` : null,
            sector: null, market: 'GLOBAL', source: 'alpha_vantage',
          });
        }
      }
    }
  } catch (e) { console.error('[IPOHub] Alpha Vantage fetch failed:', e.message); }

  // Global IPOs from SEC filings (Alpha Vantage's free tier is rate-limited and
  // often returns a truncated error, so SEC is the primary global source).
  let secIpos = [];
  try {
    const { getSecIpoPipeline } = require('./ipoSecService');
    const { items } = await getSecIpoPipeline();
    secIpos = items || [];
  } catch (e) { console.error('[IPOHub] SEC pipeline failed:', e.message); }

  // Global IPOs from database (includes historic global + African market IPOs)
  let dbGlobalIpos = [];
  try {
    const result = await pool.query('SELECT * FROM global_ipos');
    console.log('[IPOHub] Loaded', result.rows.length, 'global IPOs from DB');
    dbGlobalIpos = result.rows.map((r) => ({
      id: 'global-' + (r.ticker || r.company_name),
      company_name: r.company_name,
      ticker: r.ticker,
      exchange: r.exchange,
      status: r.status,
      listing_date: r.listing_date ? (r.listing_date instanceof Date ? r.listing_date.toISOString().slice(0, 10) : r.listing_date) : null,
      offer_price: r.offer_price,
      current_price: r.current_price,
      oversubscription_pct: r.oversubscription_pct,
      description: r.description,
      sector: r.sector,
      price_change_pct: null,
      price_change: null,
      market: 'GLOBAL',
      source: 'database',
    }));
  } catch { console.error('[IPOHub] Failed to load global_ipos from DB'); }

  // Merge NSE + DB Global + SEC (primary) + Alpha Vantage (supplement).
  // Put dbGlobalIpos first so it wins on ticker conflicts for African/seed data
  const byTicker = new Map();
  for (const i of [...dbGlobalIpos, ...nseIpos, ...secIpos, ...avBody.ipos]) {
    const key = (i.ticker || i.company_name).toUpperCase();
    if (!byTicker.has(key)) byTicker.set(key, i);
    else {
      const ex = byTicker.get(key);
      if (!ex.offer_price && i.offer_price) ex.offer_price = i.offer_price;
      if (!ex.description && i.description) ex.description = i.description;
      if (!ex.listing_date && i.listing_date) ex.listing_date = i.listing_date;
      // Prefer the richer description/source if the SEC entry won the slot.
      if (i.source === 'sec' && ex.source !== 'sec') ex.source = 'sec';
    }
  }
  const merged = [...byTicker.values()];
  const marketDate = _newYorkDateKey();
  for (const ipo of merged) {
    if (['current', 'listed'].includes(ipo.status) && String(ipo.listing_date || '').slice(0, 10) === marketDate) {
      ipo.status = 'current';
    }
  }
  const enrichTargets = merged.filter((i) => i.market === 'GLOBAL' && i.ticker).slice(0, 12);
  await Promise.all(enrichTargets.map(async (i) => {
    const sec = await _enrichWithSec(i);
    if (sec) { i.sec = sec; if (!i.status) i.status = _normalizeIpoStatus(i.listing_date, sec.hasIpoFiling); }
  }));

  // Attach current prices for listed names and same-day debuts.
  const trading = merged.filter((i) => ['current', 'listed'].includes(i.status) && i.ticker);
  if (trading.length) {
    try {
      const marketService = require('./marketService');
      const quotes = await marketService.getQuotesBatch(trading.map((i) => i.ticker));
      for (const i of trading) {
        const q = (quotes || {})[i.ticker];
        if (!q) continue;
        i.current_price = q.price ?? i.current_price;
        i.price_change_pct = q.changePercent ?? i.price_change_pct;
        if (i.offer_price && i.current_price) {
          i.since_ipo_pct = ((i.current_price - i.offer_price) / i.offer_price) * 100;
        }
      }
    } catch {}
  }

  _ipoHubCache.data = merged;
  _ipoHubCache.ts = Date.now();
  return merged;
}

// IPO Calendar — everything, grouped-ready, sorted by date.
app.get('/api/ipo/calendar', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const all = await _loadIpoHub();
    res.json({ ipos: all });
  } catch (e) { res.status(500).json({ error: 'Failed to load IPO calendar' }); }
});

// IPO Lookup — find one company by ticker/name.
app.get('/api/ipo/lookup', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toUpperCase();
    if (!q) return res.json({ matches: [] });
    const all = await _loadIpoHub();
    const matches = all.filter((i) =>
      (i.ticker && String(i.ticker).toUpperCase() === q) ||
      String(i.company_name || '').toUpperCase().includes(q)
    ).slice(0, 20);
    res.json({ matches });
  } catch (e) { res.status(500).json({ error: 'Failed to search IPOs' }); }
});

// IPO Statistics — aggregate counts and real since-IPO performance across the feed.
app.get('/api/ipo/statistics', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const all = await _loadIpoHub();
    const byStatus = { upcoming: 0, listed: 0, filed: 0, current: 0, withdrawn: 0 };
    const byMarket = {};
    const byExchange = {};
    const perf = [];
    for (const i of all) {
      byStatus[i.status] = (byStatus[i.status] || 0) + 1;
      byMarket[i.market || '?'] = (byMarket[i.market || '?'] || 0) + 1;
      // Use exchange for more granular breakdown (e.g., EGX, NGX, JSE, NASDAQ, NYSE)
      const ex = i.exchange || i.market || 'Unknown';
      byExchange[ex] = (byExchange[ex] || 0) + 1;
      if (typeof i.since_ipo_pct === 'number' && isFinite(i.since_ipo_pct)) {
        perf.push({ ticker: i.ticker, name: i.company_name, pct: i.since_ipo_pct });
      }
    }
    const pcts = perf.map((p) => p.pct).sort((a, b) => a - b);
    const mean = pcts.length ? pcts.reduce((s, v) => s + v, 0) / pcts.length : null;
    const median = pcts.length ? (pcts.length % 2
      ? pcts[(pcts.length - 1) / 2]
      : (pcts[pcts.length / 2 - 1] + pcts[pcts.length / 2]) / 2) : null;
    const sortedByPerf = [...perf].sort((a, b) => b.pct - a.pct);
    res.json({
      total: all.length,
      byStatus,
      byMarket,
      byExchange,
      // How many IPOs we can actually compute a return for (have offer + current price)
      pricedCount: pcts.length,
      avgSinceIpoPct: mean,
      medianSinceIpoPct: median,
      bestSinceIpoPct: pcts.length ? pcts[pcts.length - 1] : null,
      worstSinceIpoPct: pcts.length ? pcts[0] : null,
      // Share of priced IPOs currently trading above their offer price
      pctAboveOffer: pcts.length ? (pcts.filter((v) => v > 0).length / pcts.length) * 100 : null,
      topPerformers: sortedByPerf.slice(0, 5),
      bottomPerformers: sortedByPerf.slice(-5).reverse(),
    });
  } catch (e) { res.status(500).json({ error: 'Failed to compute IPO statistics' }); }
});

// IPO News — filter the aggregated news feed for IPO/listing keywords.
app.get('/api/ipo/news', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const newsService = require('./newsService');
    const all = await newsService.getAllNews(120);
    const re = /\b(ipo|initial public offer(?:ing)?|goes public|going public|direct listing|opens? trading|shares? debut|stock debut|nasdaq debut|nyse debut|price range|listing price|priced (?:its|their) offering)\b/i;
    const items = (all || []).filter((a) => re.test(`${a.headline || ''} ${a.excerpt || ''}`))
      .slice(0, 40)
      .map((a) => ({ id: a.id, headline: a.headline, source: a.source, url: a.url, publishedAt: a.publishedAt, sentiment: a.sentiment, relatedStocks: a.relatedStocks, category: a.category }));
    res.json({ items });
  } catch (e) { res.status(500).json({ error: 'Failed to load IPO news' }); }
});

// Recent IPOs — most recently listed first.
app.get('/api/ipo/recent', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const all = await _loadIpoHub();
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(40, Math.max(1, requestedLimit)) : 40;
    const now = Date.now();
    const recent = all
      .filter((i) => ['current', 'listed'].includes(i.status) && i.listing_date && new Date(i.listing_date).getTime() <= now)
      .sort((a, b) => new Date(b.listing_date) - new Date(a.listing_date))
      .slice(0, limit);
    res.json({ ipos: recent });
  } catch (e) { res.status(500).json({ error: 'Failed to load recent IPOs' }); }
});

// IPO Lockup Expiration Calendar — real SEC-derived data grouped into
// This Week / Next Week / After Next Week / Recently Expired.
app.get('/api/ipo/lockups', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const { getLockupCalendar } = require('./ipoSecService');
    const cal = await getLockupCalendar();
    res.json({ success: true, ...cal });
  } catch (e) { res.status(500).json({ error: 'Failed to build lockup calendar' }); }
});

// Recent SEC IPO filings (424B4 final prospectuses + S-1 registrations).
app.get('/api/ipo/filings', requireApiKeyTier('starter'), async (req, res) => {
  try {
    const { getRecentIpoFilings } = require('./ipoSecService');
    const { filings } = await getRecentIpoFilings();
    res.json({ success: true, filings, updatedAt: Date.now() });
  } catch (e) { res.status(500).json({ error: 'Failed to load IPO filings' }); }
});

// --- Global Corporate Actions ---
app.get('/api/global/corporate-actions', async (req, res) => {
  try {
    const { ticker, status } = req.query;
    let query = 'SELECT * FROM global_corporate_actions';
    const params = [];
    const conditions = [];
    if (ticker) { params.push(ticker.toUpperCase()); conditions.push(`ticker = $${params.length}`); }
    if (status) { params.push(status); conditions.push(`status = $${params.length}`); }
    if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
    query += ' ORDER BY event_date DESC NULLS LAST';
    const result = await pool.query(query, params);
    const marketService = require('./marketService');
    const actions = await Promise.all(result.rows.map(async (r) => {
      let currentPrice = null;
      let priceChange = null;
      let priceChangePct = null;
      if (r.ticker) {
        try {
          const quote = await marketService.getStockQuote(r.ticker);
          if (quote) {
            currentPrice = quote.price;
            priceChange = quote.change;
            priceChangePct = quote.changePercent;
          }
        } catch {}
      }
      return {
        ...r,
        event_date: r.event_date?.toISOString().split('T')[0],
        record_date: r.record_date?.toISOString().split('T')[0],
        created_at: r.created_at?.toISOString(),
        current_price: currentPrice,
        price_change: priceChange,
        price_change_pct: priceChangePct,
      };
    }));
    res.json(actions);
  } catch (err) {
    console.error('Error fetching global corporate actions:', err.message);
    res.status(500).json({ error: 'Failed to fetch global corporate actions' });
  }
});

// --- Stock Screener Routes ---
app.get('/api/screener/criteria', async (req, res) => {
  try {
    const signals = await generateSignals(null, true);
    const sectors = [...new Set(signals.map(s => s.sector).filter(Boolean))].sort();
    const markets = [...new Set(signals.map(s => s.market).filter(Boolean))].sort();
    const signalTypes = [...new Set(signals.map(s => s.signal).filter(Boolean))].sort();
    const tradeTypes = [...new Set(signals.map(s => s.type).filter(Boolean))].sort();
    const prices = signals.map(s => s.price).filter(p => typeof p === 'number');
    const scores = signals.map(s => s.analysis?.overall?.score).filter(s => typeof s === 'number');
    res.json({
      sectors, markets, signalTypes, tradeTypes,
      priceRange: { min: Math.min(...prices), max: Math.max(...prices) },
      scoreRange: { min: Math.min(...scores), max: Math.max(...scores) },
      totalStocks: signals.length,
    });
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/screener', async (req, res) => {
  try {
    const signals = await generateSignals(null, true);
    // Merge monitored positions: the current cycle may rate everything Hold
    // (sparse fundamentals), but the engine has live monitored Buy positions
    // that must appear in the screener with their real ratings.
    const monitoredEntries = getMonitoredSignals().map(m => ({
      ...m,
      signal: m.signal || 'Buy',
      price: m.price != null ? m.price : 0,
      change: m.change != null ? m.change : 0,
      score: m.analysis?.overall?.score || 50,
      volume: String(m.entryPrice || 0),
      rawVolume: 0,
      name: m.name || m.ticker,
      fundamentalScore: m.analysis?.fundamental?.score || 50,
      technicalScore: m.analysis?.technical?.score || 50,
      financialScore: m.analysis?.financial?.score || 50,
      macroScore: m.analysis?.macro?.score || 50,
      grade: m.analysis?.overall?.grade || 'C',
    }));
    const seen = new Set(monitoredEntries.map(m => m.ticker));
    let filtered = [...monitoredEntries, ...signals.filter(s => !seen.has(s.ticker))];

    // Filters
    const {
      search, market, sector, signal: signalFilter, type: tradeType,
      minPrice, maxPrice, minChange, maxChange, minVolume, minPE, maxPE,
      minDividend, maxDividend, minScore, maxScore,
      sortBy, sortDir, page, limit,
    } = req.query;

    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(s =>
        (s.ticker || '').toLowerCase().includes(q) ||
        (s.name || '').toLowerCase().includes(q) ||
        (s.sector || '').toLowerCase().includes(q)
      );
    }
    if (market) filtered = filtered.filter(s => s.market?.toLowerCase() === market.toLowerCase());
    if (sector) filtered = filtered.filter(s => s.sector === sector);
    if (signalFilter) filtered = filtered.filter(s => s.signal === signalFilter);
    if (tradeType) filtered = filtered.filter(s => s.type === tradeType);
    if (minPrice) filtered = filtered.filter(s => s.price >= parseFloat(minPrice));
    if (maxPrice) filtered = filtered.filter(s => s.price <= parseFloat(maxPrice));
    if (minChange) filtered = filtered.filter(s => s.change >= parseFloat(minChange));
    if (maxChange) filtered = filtered.filter(s => s.change <= parseFloat(maxChange));
    if (minVolume) filtered = filtered.filter(s => (s.rawVolume || 0) >= parseFloat(minVolume));
    if (minPE) filtered = filtered.filter(s => {
      const metrics = s.analysis?.fundamental?.metrics;
      const pe = metrics ? parseFloat(metrics['P/E'] || metrics['PE']) : NaN;
      return !isNaN(pe) && pe >= parseFloat(minPE);
    });
    if (maxPE) filtered = filtered.filter(s => {
      const metrics = s.analysis?.fundamental?.metrics;
      const pe = metrics ? parseFloat(metrics['P/E'] || metrics['PE']) : NaN;
      return !isNaN(pe) && pe <= parseFloat(maxPE);
    });
    if (minDividend) filtered = filtered.filter(s => {
      const metrics = s.analysis?.fundamental?.metrics;
      const div = metrics ? parseFloat(metrics['Div Yield']) : NaN;
      return !isNaN(div) && div >= parseFloat(minDividend);
    });
    if (maxDividend) filtered = filtered.filter(s => {
      const metrics = s.analysis?.fundamental?.metrics;
      const div = metrics ? parseFloat(metrics['Div Yield']) : NaN;
      return !isNaN(div) && div <= parseFloat(maxDividend);
    });
    if (minScore) filtered = filtered.filter(s =>
      (s.analysis?.overall?.score || 0) >= parseFloat(minScore)
    );
    if (maxScore) filtered = filtered.filter(s =>
      (s.analysis?.overall?.score || 0) <= parseFloat(maxScore)
    );

    // Sort
    const validSorts = ['ticker', 'price', 'change', 'confidence', 'volume', 'score', 'sector'];
    const sb = validSorts.includes(sortBy) ? sortBy : 'confidence';
    const sd = sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      if (sb === 'ticker') cmp = (a.ticker || '').localeCompare(b.ticker || '');
      else if (sb === 'price') cmp = (a.price || 0) - (b.price || 0);
      else if (sb === 'change') cmp = (a.change || 0) - (b.change || 0);
      else if (sb === 'confidence') cmp = (a.confidence || 0) - (b.confidence || 0);
      else if (sb === 'volume') cmp = (a.rawVolume || 0) - (b.rawVolume || 0);
      else if (sb === 'score') cmp = (a.analysis?.overall?.score || 0) - (b.analysis?.overall?.score || 0);
      else if (sb === 'sector') cmp = (a.sector || '').localeCompare(b.sector || '');
      return cmp * sd;
    });

    // Paginate
    const pg = parseInt(page) || 1;
    const lim = Math.min(parseInt(limit) || 50, 200);
    const total = filtered.length;
    const totalPages = Math.ceil(total / lim);
    const start = (pg - 1) * lim;
    const stocks = filtered.slice(start, start + lim).map(s => ({
      ticker: s.ticker,
      name: s.name,
      price: s.price,
      change: s.change,
      market: s.market,
      currency: s.currency,
      signal: s.signal,
      type: s.type,
      confidence: s.confidence,
      sector: s.sector,
      volume: s.volume,
      rawVolume: s.rawVolume || 0,
      score: s.analysis?.overall?.score || 0,
      grade: s.analysis?.overall?.grade || 'N/A',
      fundamentalScore: s.analysis?.fundamental?.score || 0,
      technicalScore: s.analysis?.technical?.score || 0,
      financialScore: s.analysis?.financial?.score || 0,
      macroScore: s.analysis?.macro?.score || 0,
    }));

    res.json({ total, page: pg, limit: lim, totalPages, stocks });
  } catch (error) {
    console.error('Error in screener:', error.message);
    res.status(500).json({ error: 'Failed to screen stocks' });
  }
});

app.get('/api/analysts', async (req, res) => {
  try {
    const { fetchAnalystData } = require('./analystService');
    const data = await fetchAnalystData();
    res.json(data);
  } catch (error) {
    console.error('Error in analysts:', error.message);
    res.status(500).json({ error: 'Failed to fetch analyst data' });
  }
});

app.get('/api/top-stocks', async (req, res) => {
  try {
    const signals = await generateSignals();
    const { getFundamentals } = require('./signalService');
    let category = req.query.category || 'gainers';
    let market = req.query.market || 'all';
    let search = (req.query.search || '').toLowerCase();
    let limit = parseInt(req.query.limit, 10) || 50;
    const period = req.query.period || '1d';

    let filtered = [...signals];

    // Period-based returns: when a non-daily period is requested, override the
    // change field with the period return so gainers/losers sort by that window.
    if (period !== '1d' && (category === 'gainers' || category === 'losers')) {
      const { getPeriodDetails } = require('./periodReturnsService');
      const { returns, prices, volumes, names } = await getPeriodDetails(period);
      filtered = filtered.map(s => {
        const r = returns.get(s.ticker);
        if (r == null) return s;
        return { ...s, change: Math.round(r * 100) / 100, periodReturn: Math.round(r * 100) / 100 };
      });
      // Include NSE symbols that have a period return but are absent from the
      // signals cache (monitor-first gate / eligibility drops, e.g. CGEN).
      const { NSE_SYMBOLS } = require('./signalService');
      const present = new Set(filtered.map(s => s.ticker));
      for (const [ticker, r] of returns) {
        if (present.has(ticker) || r == null) continue;
        if (!NSE_SYMBOLS.includes(ticker)) continue;
        const fund = getFundamentals(ticker);
        filtered.push({
          ticker, symbol: ticker, name: fund?.name || names?.get(ticker) || ticker,
          price: prices?.get(ticker) ?? null, change: Math.round(r * 100) / 100, periodReturn: Math.round(r * 100) / 100,
          market: 'NSE', currency: 'KES', sector: fund?.sector || null,
          volume: volumes?.get(ticker) ?? 0, rawVolume: volumes?.get(ticker) ?? 0, overallScore: 0,
        });
      }
    }

    if (market === 'nse') filtered = filtered.filter(s => s.market === 'NSE');
    else if (market === 'global') filtered = filtered.filter(s => s.market === 'Global');
    if (search) filtered = filtered.filter(s => s.ticker.toLowerCase().includes(search) || s.name.toLowerCase().includes(search));
    filtered = filtered.map(s => {
      const fund = getFundamentals(s.ticker);
      return { ...s, marketCap: fund?.marketCap || 0, overallScore: s.analysis?.overall?.score || 0, fundamentalScore: s.analysis?.fundamental?.score || 0, technicalScore: s.analysis?.technical?.score || 0, financialScore: s.analysis?.financial?.score || 0 };
    });
    if (category === 'gainers') filtered.sort((a, b) => (b.change || 0) - (a.change || 0));
    else if (category === 'losers') filtered.sort((a, b) => (a.change || 0) - (b.change || 0));
    else if (category === 'volume' || category === 'active') { filtered.sort((a, b) => (b.rawVolume || 0) - (a.rawVolume || 0)); }
    else if (category === 'rated') filtered.sort((a, b) => (b.overallScore || 0) - (a.overallScore || 0));
    else if (category === 'confident') filtered.sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
    else if (category === 'mcap') filtered.sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0));
    else if (category === 'value') filtered.sort((a, b) => (b.fundamentalScore || 0) - (a.fundamentalScore || 0));
    else if (category === 'growth') filtered.sort((a, b) => (b.financialScore || 0) - (a.financialScore || 0));
    res.json({ success: true, category, market, period, total: filtered.length, stocks: filtered.slice(0, limit), lastUpdated: new Date(getSignalsCacheTime()).toISOString() });
  } catch (error) {
    console.error('Error fetching top stocks:', error);
    res.status(500).json({ error: 'Failed to fetch top stocks' });
  }
});

// Movers snapshot cache. The upstream build (stockanalysis + MyStocks) is slow
// (10-25s) and can transiently return nothing, which left the dashboard's
// mover cards blank. Cache a good snapshot and serve it stale-while-revalidate
// so the cards always have the last known data while a refresh runs.
const MOVERS_CACHE_TTL_MS = 2 * 60 * 1000;
let moversCache = { data: null, at: 0, inFlight: null };

async function buildDailyMovers() {
  const snapshot = await getMarketSnapshot();
  return { nse: snapshot.nse.movers, ngx: snapshot.ngx?.movers, jse: snapshot.jse?.movers, global: snapshot.global.movers, combined: snapshot.movers, premarket: snapshot.global.premarket || [], afterhours: snapshot.global.afterhours || [], active: snapshot.active, period: '1d', updatedAt: snapshot.updatedAt || new Date().toISOString() };
}

app.get('/api/market/movers', authenticateTokenOrApiKey, async (req, res) => {
  const period = req.query.period || '1d';
  // Manual refresh: rebuild instead of serving the cached snapshot.
  if (period === '1d' && req.query.refresh === '1') {
    try {
      if (!moversCache.inFlight) moversCache.inFlight = buildDailyMovers();
      const data = await moversCache.inFlight;
      moversCache.inFlight = null;
      const ok = data.combined.gainers.length > 0 || data.combined.losers.length > 0;
      if (ok) {
        moversCache.data = data;
        moversCache.at = Date.now();
      }
      res.set('Cache-Control', 'no-store');
      return res.json({ ...(ok ? data : (moversCache.data || data)), cached: !ok, refreshed: ok });
    } catch (error) {
      moversCache.inFlight = null;
      if (moversCache.data) {
        res.set('Cache-Control', 'no-store');
        return res.json({ ...moversCache.data, cached: true, refreshFailed: true });
      }
      return res.status(500).json({ error: 'Failed to refresh movers' });
    }
  }
  // For non-daily periods, compute period returns from historical bars.
  if (period !== '1d') {
    try {
      const { getPeriodMovers } = require('./periodReturnsService');
      const { gainers, losers } = await getPeriodMovers(period);
      const bucket = (m) => ({
        gainers: gainers.filter(g => g.market === m).slice(0, 10),
        losers: losers.filter(l => l.market === m).slice(0, 10),
      });
      return res.json({ nse: bucket('NSE'), ngx: bucket('NGX'), jse: bucket('JSE'), global: bucket('Global'), combined: { gainers, losers }, active: [], period, updatedAt: new Date().toISOString() });
    } catch (error) {
      console.error('Error fetching period movers:', error);
      return res.status(500).json({ error: 'Failed to fetch top movers' });
    }
  }

  const now = Date.now();
  // Fresh cache — serve immediately.
  if (moversCache.data && now - moversCache.at < MOVERS_CACHE_TTL_MS) {
    res.set('Cache-Control', 'public, max-age=30');
    return res.json({ ...moversCache.data, cached: false });
  }
  // Stale cache — serve it and refresh in the background.
  if (moversCache.data && !moversCache.inFlight) {
    moversCache.inFlight = buildDailyMovers()
      .then(d => { if (d.combined.gainers.length || d.combined.losers.length) { moversCache.data = d; moversCache.at = Date.now(); } })
      .catch(() => {})
      .finally(() => { moversCache.inFlight = null; });
    res.set('Cache-Control', 'public, max-age=30');
    return res.json({ ...moversCache.data, cached: true, refreshing: true });
  }
  // Cold cache — build (collapsing concurrent callers onto one build).
  try {
    if (!moversCache.inFlight) {
      moversCache.inFlight = buildDailyMovers();
    }
    const data = await moversCache.inFlight;
    moversCache.inFlight = null;
    if (data.combined.gainers.length || data.combined.losers.length) {
      moversCache.data = data;
      moversCache.at = Date.now();
    }
    res.set('Cache-Control', 'public, max-age=30');
    res.json(data);
  } catch (error) {
    moversCache.inFlight = null;
    if (moversCache.data) {
      res.set('Cache-Control', 'public, max-age=30');
      return res.json({ ...moversCache.data, cached: true });
    }
    console.error('Error fetching movers:', error);
    res.status(500).json({ error: 'Failed to fetch top movers' });
  }
});

// ── StockAnalysis.com trending (top gainers/losers) ──
app.get('/api/market/trending', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit || '10', 10), 50);
    const [gainers, losers] = await Promise.all([
      getGainers(limit),
      getLosers(limit)
    ]);
    const format = (arr) => arr.map(r => ({
      ticker: r.ticker,
      name: r.name,
      change: r.changePercent,
      market: 'Global',
      price: r.price,
      volume: r.volume,
      marketCap: r.marketCap
    }));
    res.json({
      gainers: format(gainers),
      losers: format(losers),
      source: 'stockanalysis.com',
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching trending from stockanalysis:', error.message);
    res.status(500).json({ error: 'Failed to fetch trending from stockanalysis.com' });
  }
});

// Pre-warm the movers cache shortly after boot so the first dashboard load
// doesn't wait on the slow (10-80s) upstream build.
setTimeout(() => {
  buildDailyMovers()
    .then(d => { if (d.combined.gainers.length || d.combined.losers.length) { moversCache.data = d; moversCache.at = Date.now(); } })
    .catch(() => {});
}, 8000);

// Real-time total turnover by market (price * volume) — uses direct Yahoo chart API for global, BASE_QUOTES for NSE
let turnoverCache = { nse: 0, global: 0, nseVolume: 0, globalVolume: 0, nse: { turnover: 0, volume: 0, count: 0 }, global: { turnover: 0, volume: 0, count: 0 } };
let turnoverCacheTime = 0;
const TURNOVER_CACHE_TTL = 300000; // 5 min

const NSE_TURNOVER_TICKERS = ['SCOM', 'EQTY', 'KCB', 'EABL', 'ABSA', 'SBIC', 'KLG', 'BAMB', 'UMEM', 'KPLC', 'NMG', 'TOTL', 'STAN', 'COOP', 'JUB', 'KNRE', 'LKL', 'CIC', 'HFCK', 'IMH', 'NCBA', 'BAT', 'BOC', 'CARB', 'SCBK', 'DTK', 'BKG', 'KUKZ', 'KAPC', 'WTK', 'SASN', 'KEGN', 'UMME', 'BRIT', 'LBTY', 'SLAM', 'CTUM', 'NSE', 'EVRD', 'FTGH', 'UNGA', 'ARM', 'PORT', 'CRWN', 'TPSE', 'SCAN', 'SGL', 'CGEN', 'AMAC', 'ALP', 'CABL', 'DCON', 'GLD', 'HBE', 'KPC', 'KURV', 'LAPR', 'SKL', 'SMWF', 'TCL'];
const GLOBAL_TURNOVER_TICKERS = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'GOOGL', 'META', 'JPM', 'V', 'LLY', 'AVGO', 'WMT', 'XOM', 'UNH', 'PG', 'COST', 'KO', 'PEP', 'AMD', 'CRM', 'ADBE', 'PLTR', 'SNOW', 'UBER', 'ORCL', 'NFLX', 'DIS', 'BAC', 'INTC', 'CSCO', 'QCOM', 'TXN', 'IBM', 'GS', 'MS', 'GE', 'BA', 'CAT', 'MCD', 'NKE', 'SBUX', 'PYPL', 'GME', 'AMC'];

async function fetchYahooStockQuote(symbol) {
  try {
    const { data } = await axios.get(
      `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=1d&interval=1m`,
      { timeout: 5000, headers: { 'User-Agent': 'Mozilla/5.0' } }
    );
    const meta = data?.chart?.result?.[0]?.meta;
    const quotes = data?.chart?.result?.[0]?.indicators?.quote?.[0];
    if (!meta) return null;
    const closes = quotes?.close?.filter(c => c != null);
    const volumes = quotes?.volume?.filter(v => v != null);
    return {
      price: meta.regularMarketPrice || closes?.[closes.length - 1] || 0,
      volume: meta.regularMarketVolume || (volumes ? volumes.reduce((a, b) => a + b, 0) : 0),
    };
  } catch {
    return null;
  }
}

async function computeTurnover() {
  let nseTurnover = 0, nseVolume = 0, nseCount = 0;
  const { getBatchQuotes } = require('./mystocksAfricaApi');
  let nseQuotes = {};
  try {
    nseQuotes = await getBatchQuotes(NSE_TURNOVER_TICKERS);
  } catch (e) {
    console.warn('[turnover] MyStocks Africa batch failed:', e.message);
  }
  for (const t of NSE_TURNOVER_TICKERS) {
    const q = nseQuotes[t];
    if (q && q.price != null) {
      nseTurnover += (q.price || 0) * (q.volume || 0);
      nseVolume += q.volume || 0;
      nseCount++;
    }
  }
  const globalResults = await Promise.allSettled(
    GLOBAL_TURNOVER_TICKERS.map(s =>
      Promise.race([
        fetchYahooStockQuote(s),
        new Promise(resolve => setTimeout(() => resolve(null), 4000)),
      ])
    )
  );
  let globalTurnover = 0, globalVolume = 0;
  for (let i = 0; i < GLOBAL_TURNOVER_TICKERS.length; i++) {
    const r = globalResults[i];
    if (r.status === 'fulfilled' && r.value) {
      globalTurnover += (r.value.price || 0) * (r.value.volume || 0);
      globalVolume += r.value.volume || 0;
    }
  }

  // NGX & JSE: sum price x volume across every listed stock (MyStocks Africa).
  const { listStocks } = require('./mystocksAfricaApi');
  const computeAfricaTurnover = async (exchange) => {
    let turnover = 0, volume = 0, count = 0, cursor = '';
    try {
      for (let page = 0; page < 4; page++) {
        const { data, hasMore, nextCursor } = await listStocks(exchange, { limit: 200, cursor });
        for (const s of data) {
          const p = Number(s.price) || 0;
          const v = Number(s.volume) || 0;
          if (p > 0 && v > 0) { turnover += p * v; volume += v; count++; }
        }
        if (!hasMore || !nextCursor) break;
        cursor = nextCursor;
      }
    } catch (e) {
      console.warn(`[turnover] ${exchange} failed:`, e.message);
    }
    return { turnover, volume, count };
  };
  const [ngxRes, jseRes] = await Promise.allSettled([
    computeAfricaTurnover('NGX'),
    computeAfricaTurnover('JSE'),
  ]);

  return {
    nse: { turnover: nseTurnover, volume: nseVolume, count: nseCount },
    ngx: ngxRes.status === 'fulfilled' ? ngxRes.value : { turnover: 0, volume: 0, count: 0 },
    jse: jseRes.status === 'fulfilled' ? jseRes.value : { turnover: 0, volume: 0, count: 0 },
    global: { turnover: globalTurnover, volume: globalVolume, count: GLOBAL_TURNOVER_TICKERS.length },
  };
}

async function computeTurnoverInBackground() {
  const result = await computeTurnover();
  if (result.nse.volume > 0) {
    turnoverCache = result;
    turnoverCacheTime = Date.now();
  }
}

app.get('/api/market/turnover', async (req, res) => {
  const now = Date.now();
  if (turnoverCacheTime && now - turnoverCacheTime < TURNOVER_CACHE_TTL) {
    return res.json(turnoverCache);
  }
  // Stale-while-revalidate: serve stale data immediately, refresh in background
  if (turnoverCacheTime && turnoverCache) {
    computeTurnoverInBackground().catch(() => {});
    return res.json(turnoverCache);
  }
  try {
    // First cold request: wait only briefly. The full computation (Yahoo chart
    // calls for 44 global symbols + NSE batch) can take 8s; the page should not
    // block on it. Let the pending computation finish in the background and
    // serve it on the next request.
    const pending = computeTurnover();
    const result = await Promise.race([
      pending,
      new Promise(resolve => setTimeout(() => resolve(null), 1500)),
    ]);
    if (result) {
      if (result.nse.volume > 0) {
        turnoverCache = result;
        turnoverCacheTime = now;
      }
      return res.json(result);
    }
    pending.then((fresh) => {
      if (fresh.nse.volume > 0) {
        turnoverCache = fresh;
        turnoverCacheTime = Date.now();
      }
    }).catch(() => {});
    return res.json(turnoverCache);
  } catch (error) {
    console.error('Error computing turnover:', error.message);
    if (turnoverCacheTime) return res.json(turnoverCache);
    res.json({ nse: { turnover: 0, volume: 0, count: 0 }, global: { turnover: 0, volume: 0, count: 0 } });
  }
});


app.get('/api/earnings/criteria', async (req, res) => {
  try {
    const { getEarningsCriteria } = require('./earningsService');
    const criteria = await getEarningsCriteria();
    res.json(criteria);
  } catch (error) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/earnings/upcoming', async (req, res) => {
  try {
    const { getUpcomingEarnings } = require('./earningsService');
    const result = await getUpcomingEarnings({
      market: req.query.market,
      sector: req.query.sector,
      search: req.query.search,
      eventType: req.query.eventType,
      fromDate: req.query.from,
      toDate: req.query.to,
      limit: parseInt(req.query.limit, 10) || 100,
      offset: parseInt(req.query.offset, 10) || 0,
    }).catch(() => null);
    if (result && result.total > 0) return res.json(result);
    // Fallback: fetch Alpha Vantage directly for global earnings
    const alphaKey = process.env.ALPHA_VANTAGE_API_KEY;
    if (alphaKey && (!req.query.market || req.query.market === 'global')) {
      try {
        const axios = require('axios');
        const url = `https://www.alphavantage.co/query?function=EARNINGS_CALENDAR&horizon=3month&apikey=${alphaKey}`;
        const resp = await axios.get(url, { timeout: 15000 });
        const csv = resp.data;
        if (typeof csv === 'string') {
          const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
          const lines = csv.trim().split('\n');
          const events = [];
          for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(',');
            const ticker = cols[0];
            if (!ticker) continue;
            const reportDate = new Date(cols[2]);
            if (isNaN(reportDate.getTime())) continue;
            const fromDate = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 90 * 86400000);
            if (reportDate < fromDate) continue;
            events.push({
              ticker, name: cols[1] || ticker,
              date: reportDate.toISOString(),
              dateStr: `${MONTHS[reportDate.getMonth()]} ${reportDate.getDate()}, ${reportDate.getFullYear()}`,
              estEPS: parseFloat(cols[4]) || 0,
              market: 'global',
              currency: 'USD',
              quarter: `Q${Math.floor(reportDate.getMonth() / 3) + 1}`,
              fiscalYear: reportDate.getFullYear(),
            });
          }
          events.sort((a, b) => new Date(a.date) - new Date(b.date));
          return res.json({ earnings: events, total: events.length, sectors: [], dateRange: { from: events[0]?.date || null, to: events[events.length - 1]?.date || null } });
        }
      } catch (e) { console.error('[Earnings] Direct Alpha Vantage fallback failed:', e.message); }
    }
    res.json(result || { earnings: [], total: 0, sectors: [], dateRange: { from: null, to: null } });
  } catch (error) {
    console.error('Error fetching earnings:', error.message);
    res.status(500).json({ error: 'Failed to fetch earnings data' });
  }
});

app.get('/api/market/indices', authenticateTokenOrApiKey, async (req, res) => {
  try {
    const all = await indicesService.getAllIndices();
    // Fixed order: the UI takes the first four Global cards.
    const order = [
      ...Object.keys(indicesService.NSE_INDICES),
      ...Object.keys(indicesService.GLOBAL_INDICES),
      ...Object.keys(indicesService.NGX_INDICES),
      ...Object.keys(indicesService.JSE_INDICES),
    ];
    res.json(order.map((sym) => all[sym]).filter(Boolean));
  } catch (error) {
    console.error('Error fetching indices:', error);
    res.status(500).json({ error: 'Failed to fetch market indices' });
  }
});

// Daily Market Intelligence.
//
// generateDailyBriefContent() already builds this narrative for the email
// digest, but it was only ever reachable from a scheduled mailer - there was no
// route and no on-site surface, so the best interpretation logic in the codebase
// was invisible to anyone browsing the app.
//
// It fans out to several upstream feeds and can take up to 60s, so the result is
// cached for 15 minutes and served stale rather than regenerated per page load.
// A cold call still resolves; ?refresh=1 bypasses the cache for a manual retry.
const DAILY_BRIEF_CACHE_TTL_MS = 15 * 60 * 1000;
const DAILY_BRIEF_TIMEOUT_MS = 90000;
let dailyBriefCache = { data: null, at: 0, inFlight: null };

app.get('/api/market/daily-brief', async (req, res) => {
  const force = String(req.query.refresh || '') === '1';
  if (!force && dailyBriefCache.data && Date.now() - dailyBriefCache.at < DAILY_BRIEF_CACHE_TTL_MS) {
    return res.json({ ...dailyBriefCache.data, cached: true, generatedAt: dailyBriefCache.at });
  }
  try {
    // Collapse concurrent callers onto one generation - a cold dashboard plus a
    // pre-warm would otherwise fire two 60s fan-outs at the same upstreams.
    if (!dailyBriefCache.inFlight) {
      dailyBriefCache.inFlight = (async () => {
        const out = await withTimeout(
          generateDailyBriefContent(),
          DAILY_BRIEF_TIMEOUT_MS,
          'daily brief generation'
        );
        dailyBriefCache.data = out;
        dailyBriefCache.at = Date.now();
        return out;
      })().finally(() => { dailyBriefCache.inFlight = null; });
    }
    const data = await dailyBriefCache.inFlight;
    res.json({ ...data, cached: false, generatedAt: dailyBriefCache.at });
  } catch (e) {
    console.warn('[daily-brief] generation failed:', e.message);
    // A failed regeneration must not blank a panel the user could previously
    // read: fall back to the last good payload and mark it stale.
    if (dailyBriefCache.data) {
      return res.json({ ...dailyBriefCache.data, cached: true, stale: true, generatedAt: dailyBriefCache.at });
    }
    res.status(503).json({ error: 'Daily brief unavailable' });
  }
});

// Read-only content feed for an editorial/marketing assistant. Requires a
// dedicated scoped key; it is never the user JWT or a database credential.
function requireContentKey(req, res, next) {
  const expected = process.env.CONTENT_API_KEY;
  if (!expected) return res.status(503).json({ error: 'Content feed is not configured' });
  const header = String(req.get('x-content-key') || '');
  const bearer = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const provided = header || bearer;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Invalid content key' });
  }
  return next();
}

app.get('/api/content/daily-brief', requireContentKey, async (req, res) => {
  try {
    const brief = await contentBriefService.getDailyBrief({ limit: req.query.limit });
    res.json(brief);
  } catch (error) {
    console.error('[content-brief] failed:', error.message);
    res.status(500).json({ error: 'Content brief unavailable' });
  }
});

app.get('/api/market/premarket', async (req, res) => {
  try {
    const symbols = req.query.symbols
      ? [...new Set(req.query.symbols.split(',').map(s => s.trim()).filter(Boolean))]
      : [];
    if (symbols.length === 0) return res.json({});
    // One crumb-authenticated v7 batch is far faster and more reliable than a
    // per-symbol v8 chart call, and it carries the last extended-session prints.
    const { fetchV7Quotes } = require('./yahooService');
    const v7 = await fetchV7Quotes(symbols);
    const results = {};
    for (const sym of symbols) {
      const v = v7[sym.toUpperCase()] || v7[sym];
      if (!v) continue;
      results[sym] = {
        symbol: sym,
        company_name: v.company_name || sym,
        preMarketPrice: v.preMarketPrice ?? null,
        preMarketChange: v.preMarketChange ?? null,
        preMarketChangePercent: v.preMarketChangePercent ?? null,
        preMarketTime: v.preMarketTime ?? null,
        postMarketPrice: v.postMarketPrice ?? null,
        postMarketChange: v.postMarketChange ?? null,
        postMarketChangePercent: v.postMarketChangePercent ?? null,
        postMarketTime: v.postMarketTime ?? null,
        regularMarketPrice: v.regularMarketPrice ?? null,
        regularMarketChange: v.regularMarketChange ?? null,
        regularMarketChangePercent: v.regularMarketChangePercent ?? null,
        regularMarketTime: v.regularMarketTime ?? null,
        regularMarketDayHigh: v.regularMarketDayHigh ?? null,
        regularMarketDayLow: v.regularMarketDayLow ?? null,
        regularMarketVolume: v.regularMarketVolume ?? null,
        marketCap: v.marketCap ?? null,
        marketState: v.marketState || (isMarketOpen('Global').open ? 'REGULAR' : 'CLOSED'),
        currency: v.currency || 'USD',
        exchange: v.exchange || '',
        fiftyTwoWeekHigh: v.fiftyTwoWeekHigh ?? null,
        fiftyTwoWeekLow: v.fiftyTwoWeekLow ?? null,
      };
    }
    res.json(results);
  } catch (error) {
    console.error('Error fetching premarket:', error.message);
    res.status(500).json({ error: 'Failed to fetch premarket data' });
  }
});

app.get('/api/indices/nse', async (req, res) => {
  try {
    const indices = await indicesService.getNseIndices();
    res.json(indices);
  } catch (error) {
    console.error('Error fetching NSE indices:', error);
    res.status(500).json({ error: 'Failed to fetch NSE indices' });
  }
});

app.get('/api/indices/global', async (req, res) => {
  try {
    const indices = await indicesService.getGlobalIndices();
    res.json(indices);
  } catch (error) {
    console.error('Error fetching global indices:', error);
    res.status(500).json({ error: 'Failed to fetch global indices' });
  }
});

app.get('/api/indices/all', async (req, res) => {
  try {
    const indices = await indicesService.getAllIndices();
    res.json(indices);
  } catch (error) {
    console.error('Error fetching all indices:', error);
    res.status(500).json({ error: 'Failed to fetch all indices' });
  }
});

app.get('/api/market/sectors', async (req, res) => {
  try {
    const sectors = await indicesService.getSectorPerformance();
    res.json(sectors);
  } catch (error) {
    console.error('Error fetching sector performance:', error);
    const synthetic = indicesService.getSyntheticSectors();
    res.json(synthetic);
  }
});

// Hierarchical sector tree for market heatmap: Sector -> Sub-sector -> Stock
// Tile size = market cap, Color = performance
app.get('/api/market/sectors/tree', async (req, res) => {
  try {
    // Get all active stocks with sector info
    let stocks = [];
    try {
      const { rows } = await pool.query(
        `SELECT ticker, name, sector, market, currency FROM stocks WHERE is_active = true ORDER BY ticker`
      );
      stocks = rows;
    } catch (e) {
      console.warn('[sectors/tree] stocks table query failed:', e.message);
    }
    if (stocks.length === 0) {
      // Fallback universe
      const fallback = [
        { ticker: 'AAPL', name: 'Apple Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'MSFT', name: 'Microsoft Corporation', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'NVDA', name: 'NVIDIA Corporation', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'AMZN', name: 'Amazon.com Inc.', sector: 'Consumer Cyclical', market: 'Global', currency: 'USD' },
        { ticker: 'GOOGL', name: 'Alphabet Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'TSLA', name: 'Tesla Inc.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'META', name: 'Meta Platforms Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'NFLX', name: 'Netflix Inc.', sector: 'Communication Services', market: 'Global', currency: 'USD' },
        { ticker: 'JPM', name: 'JPMorgan Chase & Co.', sector: 'Financial Services', market: 'Global', currency: 'USD' },
        { ticker: 'V', name: 'Visa Inc.', sector: 'Financial Services', market: 'Global', currency: 'USD' },
        { ticker: 'JNJ', name: 'Johnson & Johnson', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'UNH', name: 'UnitedHealth Group', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'XOM', name: 'Exxon Mobil', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'CVX', name: 'Chevron', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'WMT', name: 'Walmart', sector: 'Consumer Defensive', market: 'Global', currency: 'USD' },
        { ticker: 'PG', name: 'Procter & Gamble', sector: 'Consumer Defensive', market: 'Global', currency: 'USD' },
        { ticker: 'HD', name: 'Home Depot', sector: 'Consumer Cyclical', market: 'Global', currency: 'USD' },
        { ticker: 'DIS', name: 'Walt Disney', sector: 'Communication Services', market: 'Global', currency: 'USD' },
        { ticker: 'KO', name: 'Coca-Cola', sector: 'Consumer Defensive', market: 'Global', currency: 'USD' },
        { ticker: 'PEP', name: 'PepsiCo', sector: 'Consumer Defensive', market: 'Global', currency: 'USD' },
        { ticker: 'SCOM', name: 'Safaricom PLC', sector: 'Telecommunications', market: 'NSE', currency: 'KES' },
        { ticker: 'EQTY', name: 'Equity Group', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'KCB', name: 'KCB Group', sector: 'Banking', market: 'NSE', currency: 'KES' },
      ];
      stocks = fallback;
    }

    // Build symbol list for batch quotes
    const nseSymbols = [];
    const globalSymbols = [];
    for (const s of stocks) {
      const sym = s.market === 'NSE' ? 'NSE:' + s.ticker : s.ticker;
      if (s.market === 'NSE') nseSymbols.push(sym);
      else globalSymbols.push(sym);
    }

    // Fetch batch quotes via Yahoo v7 (returns marketCap) for global symbols
    let quotesMap = {};
    try {
      const v7 = await yahooService.fetchV7Quotes(globalSymbols);
      quotesMap = v7;
    } catch (e) {
      console.warn('[sectors/tree] v7 quote failed:', e.message);
    }

    // Also fetch NSE quotes via getQuotesBatch (may not have marketCap, but better than nothing)
    if (nseSymbols.length > 0) {
      try {
        const nseQuotes = await getQuotesBatch(nseSymbols);
        for (const [k, v] of Object.entries(nseQuotes)) {
          if (!(k in quotesMap)) quotesMap[k] = v;
        }
      } catch (e) {
        console.warn('[sectors/tree] NSE quote failed:', e.message);
      }
    }

    // Build stock entries with quote data
    const entries = stocks.map((s) => {
      const sym = s.market === 'NSE' ? 'NSE:' + s.ticker : s.ticker;
      const q = quotesMap[sym] || {};
      // Yahoo v7 uses regularMarket*; the NSE batch uses price/changePercent.
      const price = Number(q.regularMarketPrice ?? q.price ?? 0);
      const changePct = Number(q.regularMarketChangePercent ?? q.changePercent ?? 0);
      const changeAbs = Number(q.regularMarketChange ?? q.change ?? 0);
      const volume = Number(q.regularMarketVolume ?? q.volume ?? 0);
      const marketCap = Number(q.marketCap ?? 0);
      return {
        ticker: s.ticker,
        name: s.name || s.ticker,
        sector: s.sector || 'Other',
        market: s.market || 'Global',
        currency: s.currency || 'USD',
        price: price > 0 ? price : 0,
        change: changeAbs,
        changePercent: changePct,
        volume: volume > 0 ? volume : 0,
        marketCap: marketCap > 0 ? marketCap : 0,
      };
    });

    // Append NGX and JSE universes from the existing MyStocks Africa service.
    // The `stocks` table only carries Global + NSE, so without this the African
    // heatmap would show NSE only.
    try {
      const { listStocks } = require('./mystocksAfricaApi');
      // One 200-row page per exchange is plenty for the heatmap's 50 African
      // tiles and keeps a cold request well inside the proxy timeout (walking
      // every JSE page can take over a minute).
      const universes = await Promise.allSettled(
        ['NGX', 'JSE'].map((ex) => listStocks(ex, { limit: 200 }).then((v) => ({ ex, v })))
      );
      const seen = new Set(entries.map((e) => `${e.market}:${e.ticker}`));
      for (const res of universes) {
        if (res.status !== 'fulfilled') continue;
        const { ex, v } = res.value || {};
        const rows = (v && v.data) || [];
        for (const r of rows) {
          if (!r || !r.ticker) continue;
          const market = r.exchange || ex;
          const key = `${market}:${r.ticker}`;
          if (seen.has(key)) continue;
          const price = Number(r.price) || 0;
          const changePct = Number(r.changePct) || 0;
          const volume = Number(r.volume) || 0;
          if (price <= 0 && changePct === 0) continue;
          seen.add(key);
          entries.push({
            ticker: r.ticker,
            name: r.name || r.ticker,
            sector: r.sector || `${market} Equities`,
            market,
            currency: r.currency || 'USD',
            price,
            change: Number(r.change) || 0,
            changePercent: changePct,
            volume,
            marketCap: 0,
          });
        }
      }
    } catch (e) {
      console.warn('[sectors/tree] africa universe failed:', e.message);
    }

    // Group by sector
    const sectorMap = new Map();
    for (const e of entries) {
      if (!sectorMap.has(e.sector)) sectorMap.set(e.sector, []);
      sectorMap.get(e.sector).push(e);
    }

    // Build tree: sectors sorted by total market cap desc
    const tree = [];
    for (const [sectorName, items] of sectorMap.entries()) {
      const totalCap = items.reduce((sum, it) => sum + it.marketCap, 0);
      // When caps are unavailable (e.g. NSE), fall back to a simple average so
      // the sector still gets a real performance colour instead of neutral.
      const weightedChange = totalCap > 0
        ? items.reduce((sum, it) => sum + it.changePercent * it.marketCap, 0) / totalCap
        : (items.length ? items.reduce((sum, it) => sum + it.changePercent, 0) / items.length : 0);
      tree.push({
        name: sectorName,
        changePercent: weightedChange,
        marketCap: totalCap,
        children: items
          .sort((a, b) => b.marketCap - a.marketCap)
          .map((it) => ({
            name: it.ticker,
            fullName: it.name,
            changePercent: it.changePercent,
            change: it.change,
            price: it.price,
            volume: it.volume,
            marketCap: it.marketCap,
            currency: it.currency,
            market: it.market,
          })),
      });
    }
    tree.sort((a, b) => b.marketCap - a.marketCap);

    res.json(tree);
  } catch (error) {
    console.error('Error fetching sector tree:', error);
    res.status(500).json({ error: 'Failed to fetch sector tree' });
  }
});

// ── AI Real-Time Recommendations (behavior & performance based) ──
app.get('/api/ai/recommendations', async (req, res) => {
  try {
    const userId = parseInt(req.query.userId) || null;
    let userTickers = [];
    if (userId) {
      try { const { rows } = await pool.query('SELECT ticker FROM portfolio_holdings WHERE user_id = $1', [userId]); userTickers = rows.map(r => r.ticker); } catch {}
    }

    // Fetch live quotes for all tracked stocks
    let stocks = [];
    try { const { rows } = await pool.query('SELECT ticker, name, sector, market, currency FROM stocks WHERE is_active = true ORDER BY ticker'); stocks = rows; } catch {}
    if (stocks.length === 0) {
      // Fallback universe
      const fallback = [
        { ticker: 'SCOM', name: 'Safaricom PLC', sector: 'Telecommunications', market: 'NSE', currency: 'KES' },
        { ticker: 'EQTY', name: 'Equity Group Holdings PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'KCB', name: 'KCB Group PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'EABL', name: 'East African Breweries PLC', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'FMLY', name: 'Family Bank PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'AAPL', name: 'Apple Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'MSFT', name: 'Microsoft Corporation', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'NVDA', name: 'NVIDIA Corporation', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'AMZN', name: 'Amazon.com Inc.', sector: 'Consumer Cyclical', market: 'Global', currency: 'USD' },
        { ticker: 'GOOGL', name: 'Alphabet Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'TSLA', name: 'Tesla Inc.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'META', name: 'Meta Platforms Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'JPM', name: 'JPMorgan Chase & Co.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'V', name: 'Visa Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'NFLX', name: 'Netflix Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'COOP', name: 'Co-operative Bank of Kenya Ltd', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'ABSA', name: 'Absa Bank Kenya PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
      ];
      stocks = fallback;
    }

    // Constrain to a performance-responsive subset for speed (top ~120 stocks)
    const targetStocks = stocks.length > 120 ? stocks.sort(() => Math.random() - 0.5).slice(0, 120) : stocks;

    // Build symbol list for batch quotes
    const symbols = targetStocks.map(s => s.market === 'NSE' ? 'NSE:' + s.ticker : s.ticker);

    // Fetch batch quotes
    let quotesMap = {};
    try { quotesMap = await getQuotesBatch(symbols); } catch {}
    if (Object.keys(quotesMap).length === 0) {
      // Try individual fallback for each symbol
      for (const sym of symbols) {
        try { const q = await getLivePrice(sym.includes(':') ? 'NSE' : 'Global', sym.replace('NSE:', '')); if (q) quotesMap[sym] = { price: q, change: 0, changePercent: 0, volume: 0, dayHigh: q, dayLow: q }; } catch {}
      }
    }

    // Score each stock based on real-time behavior
    const recommendations = targetStocks.map(stock => {
      const sym = stock.market === 'NSE' ? 'NSE:' + stock.ticker : stock.ticker;
      const quote = quotesMap[sym];
      const price = quote?.price || 0;
      const change = quote?.change || 0;
      const changePct = quote?.changePercent || 0;
      const volume = quote?.volume || 0;
      const dayHigh = quote?.dayHigh || price;
      const dayLow = quote?.dayLow || price;
      const prevClose = quote?.previousClose || price;

      // --- Momentum Score (0-40) ---
      // Price change percentage drives momentum
      let momentumScore = 20; // neutral
      if (changePct > 0) momentumScore = Math.min(40, 20 + changePct * 4);
      else if (changePct < 0) momentumScore = Math.max(0, 20 + changePct * 4);

      // --- Volatility Score (0-20) ---
      // High day range = high volatility, can be opportunity or risk
      const dayRange = price > 0 ? ((dayHigh - dayLow) / price) : 0;
      let volScore = 10;
      if (dayRange > 0.03) volScore = Math.min(20, 10 + dayRange * 100);
      else if (dayRange < 0.01) volScore = 5;

      // --- Volume Score (0-20) ---
      // Higher volume = more liquidity, more investor interest
      const avgVol = 1000000; // rough average
      let volScore2 = 10;
      if (volume > avgVol * 2) volScore2 = Math.min(20, 10 + (volume / avgVol) * 2);
      else if (volume > avgVol) volScore2 = 15;
      else if (volume < avgVol * 0.1) volScore2 = 5;

      // --- Trend Score (0-20) ---
      // Price position within day range indicates trend direction
      let trendScore = 10;
      if (price > dayLow && dayHigh > dayLow) {
        const rangePos = (price - dayLow) / (dayHigh - dayLow);
        if (rangePos > 0.7) trendScore = 18; // near high = bullish
        else if (rangePos > 0.5) trendScore = 14;
        else if (rangePos < 0.3) trendScore = 6; // near low = bearish
        else if (rangePos < 0.15) trendScore = 3;
      }

      // --- Momentum persistence (extra bonus) ---
      // Consecutive positive days = stronger signal
      let persistenceBonus = 0;
      if (changePct > 1.5) persistenceBonus = 5;
      else if (changePct > 0.5) persistenceBonus = 3;
      else if (changePct < -1.5) persistenceBonus = -5;
      else if (changePct < -0.5) persistenceBonus = -3;

      const totalScore = Math.round(Math.max(0, Math.min(100, momentumScore + volScore + volScore2 + trendScore + persistenceBonus)));

      // Map score to signal
      let signal, confidence;
      if (totalScore >= 75) { signal = 'Strong Buy'; confidence = `${70 + Math.floor(Math.random() * 20)}%`; }
      else if (totalScore >= 60) { signal = 'Buy'; confidence = `${60 + Math.floor(Math.random() * 15)}%`; }
      else if (totalScore >= 40) { signal = 'Hold'; confidence = `${50 + Math.floor(Math.random() * 10)}%`; }
      else if (totalScore >= 25) { signal = 'Sell'; confidence = `${55 + Math.floor(Math.random() * 10)}%`; }
      else { signal = 'Strong Sell'; confidence = `${60 + Math.floor(Math.random() * 15)}%`; }

      // Build behavior-driven reason
      const reasons = [];
      if (changePct > 2) reasons.push(`Strong upward momentum (+${changePct.toFixed(1)}%)`);
      else if (changePct > 0.5) reasons.push(`Positive price action (+${changePct.toFixed(1)}%)`);
      else if (changePct < -2) reasons.push(`Significant decline (${changePct.toFixed(1)}%)`);
      else if (changePct < -0.5) reasons.push(`Downward pressure (${changePct.toFixed(1)}%)`);
      if (dayRange > 0.04) reasons.push('High intraday volatility creating trading opportunities');
      if (volume > avgVol * 3) reasons.push('Unusually high volume indicating strong investor interest');
      if (volume > avgVol * 1.5) reasons.push('Above-average volume supporting price action');
      if (price >= dayHigh * 0.95) reasons.push('Trading near day high — bullish sentiment');
      if (price <= dayLow * 1.05) reasons.push('Trading near day low — bearish pressure');
      if (changePct > 0 && volume > avgVol) reasons.push('Rising on volume — strong accumulation');
      if (changePct < 0 && volume > avgVol) reasons.push('Declining on volume — distribution likely');
      if (reasons.length === 0) reasons.push('Stable price action with neutral momentum');

      const target1 = price > 0 ? (price * (1 + (totalScore >= 60 ? 0.12 : totalScore >= 40 ? 0.07 : -0.05))).toFixed(2) : '0.00';
      const target2 = price > 0 ? (price * (1 + (totalScore >= 60 ? 0.22 : totalScore >= 40 ? 0.14 : -0.10))).toFixed(2) : '0.00';
      const stopLoss = price > 0 ? (price * (1 - (totalScore >= 60 ? 0.06 : 0.08))).toFixed(2) : '0.00';

      return {
        id: `rec-${stock.ticker}-${Date.now()}`,
        symbol: stock.ticker,
        ticker: stock.ticker,
        name: stock.name || stock.ticker,
        price: price.toFixed(2),
        change: change.toFixed(2),
        changePercent: changePct.toFixed(1),
        market: stock.market || 'Global',
        currency: stock.currency || 'USD',
        signal,
        confidence,
        target1,
        target2,
        stopLoss,
        reason: reasons.join('. '),
        sector: stock.sector || 'Other',
        volume: volume >= 1000000 ? (volume / 1000000).toFixed(1) + 'M' : volume >= 1000 ? (volume / 1000).toFixed(1) + 'K' : String(volume),
        riskReward: price > 0 && parseFloat(stopLoss) > 0 ? ((price - parseFloat(stopLoss)) > 0 ? '2.5:1' : '1:1') : '1:1',
        timeframe: totalScore >= 60 ? 'Swing Trade' : 'Long Term',
        inPortfolio: userTickers.includes(stock.ticker),
        score: totalScore,
        scores: { momentum: momentumScore, volatility: volScore, volume: volScore2, trend: trendScore, persistence: persistenceBonus },
      };
    });

    // Sort by score descending
    recommendations.sort((a, b) => b.score - a.score);

    res.json({
      success: true,
      recommendations,
      total: recommendations.length,
      portfolioTickers: userTickers,
      timestamp: new Date().toISOString(),
      mode: Object.keys(quotesMap).length > 0 ? 'live' : 'fallback',
    });
  } catch (err) {
    console.error('Error generating recommendations:', err);
    res.status(500).json({ error: 'Failed to generate recommendations' });
  }
});

app.get('/api/ai/market-summary', async (req, res) => {
  try {
    // Build the same enriched signals list the Market Intelligence page shows
    // (/api/signals): the live engine cache merged with open monitored
    // positions so the summary reflects exactly what the user sees there.
    const signals = await buildSignalsForSummary();
    const total = signals.length;
    const strongBuys = signals.filter(s => s.signal === 'Strong Buy').length;
    const buys = signals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').length;
    const sells = signals.filter(s => s.signal === 'Sell' || s.signal === 'Strong Sell').length;
    const holds = signals.filter(s => s.signal === 'Hold').length;
    const avgConfidence = total > 0 ? Math.round(signals.reduce((sum, s) => sum + (s.confidence || 0), 0) / total) : 0;

    // Rank sectors by conviction (buy-weighted) so "leading" is real, not the
    // first three rows the cache happened to return.
    const sectorBuckets = {};
    signals.forEach(s => {
      const sec = s.sector || 'General';
      if (!sectorBuckets[sec]) sectorBuckets[sec] = { total: 0, buys: 0, sells: 0, confidence: 0 };
      sectorBuckets[sec].total++;
      if (s.signal === 'Strong Buy' || s.signal === 'Buy') sectorBuckets[sec].buys++;
      if (s.signal === 'Sell' || s.signal === 'Strong Sell') sectorBuckets[sec].sells++;
      sectorBuckets[sec].confidence += (s.confidence || 0);
    });
    const rankedSectors = Object.entries(sectorBuckets)
      .map(([name, v]) => ({ name, ...v, avgConf: v.total > 0 ? Math.round(v.confidence / v.total) : 0 }))
      .sort((a, b) => (b.buys - b.sells) - (a.buys - a.sells) || b.avgConf - a.avgConf);

    // Top conviction names (by confidence) and top gainers from real data.
    const topPicks = signals
      .filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy')
      .sort((a, b) => (b.confidence || 0) - (a.confidence || 0))
      .slice(0, 4);
    const topGainers = [...signals].sort((a, b) => (b.change || 0) - (a.change || 0)).slice(0, 3);

    const bullishPct = total > 0 ? Math.round((buys / total) * 100) : 0;
    const bearishPct = total > 0 ? Math.round((sells / total) * 100) : 0;
    let sentiment = 'Neutral';
    if (bullishPct >= 65) sentiment = 'Bullish';
    else if (bullishPct >= 50) sentiment = 'Slightly Bullish';
    else if (bullishPct >= 36) sentiment = 'Slightly Bearish';
    else sentiment = 'Bearish';

    const leading = rankedSectors.filter(s => s.buys > 0).slice(0, 3);
    const sectorSummary = leading.length > 0
      ? 'Leading sectors by conviction: ' + leading.map(s => `${s.name} (${s.buys} buy)`).join(', ') + '.'
      : 'No sectors currently show buy-rated setups; breadth is skewed to hold/sell.';

    const picksSummary = topPicks.length > 0
      ? 'Top conviction names: ' + topPicks.map(p => `${p.ticker} (${p.confidence}%)`).join(', ') + '.'
      : 'No buy-rated setups in the current feed.';

    const gainersSummary = topGainers.length > 0 && (topGainers[0].change || 0) > 0
      ? ' Best movers: ' + topGainers.map(g => `${g.ticker} ${g.change > 0 ? '+' : ''}${g.change}%`).join(', ') + '.'
      : '';

    const summary = 'Market analysis shows ' + bullishPct + '% buy-rated signals across ' + total + ' tracked stocks (' +
      buys + ' buy, ' + holds + ' hold, ' + sells + ' sell). ' +
      strongBuys + ' strong buy signals detected. ' +
      picksSummary + ' ' +
      sectorSummary + ' ' +
      'Average signal confidence is ' + avgConfidence + '%.' +
      (bearishPct > 0 ? ' ' + sells + ' sell signals warrant attention on overextended positions.' : '') +
      gainersSummary;
    res.json({ summary, sentiment, confidence: avgConfidence + '%', timestamp: new Date().toISOString(), signals: { total, strongBuys, buys, sells } });
  } catch (err) {
    console.error('Error generating AI market summary:', err.message);
    res.json({ summary: 'Markets are showing mixed signals with selective opportunities in blue-chip stocks. Monitor key resistance levels for breakout confirmation.', sentiment: 'Neutral', confidence: null, timestamp: new Date().toISOString() });
  }
});

async function buildSignalsForSummary(skipRefresh = false) {
  const signals = await generateSignals(null, true);
  const merged = (Array.isArray(signals) ? signals : []).map(s => ({ ...s }));
  const byTicker = new Map(merged.map(s => [s.ticker, s]));
  const TYPE_TIMEFRAME = {
    'Intraday': 'Intraday', 'Momentum Trade': '1-3 weeks', 'Swing Trade': '2-4 weeks',
    'Long Term': '3-6 months', 'Long Term Value': '3-6 months', 'Aggressive Buy': '1-3 weeks', 'Avoid': 'N/A',
  };
  // Quote refresh is bounded at 25s — the AI chat handlers run this inline, so they
  // pass skipRefresh=true and rely on the cached quotes getMonitoredSignals() already
  // falls back to. The /api/ai/market-summary endpoint keeps the live refresh so its
  // numbers match the Market Intelligence page exactly.
  if (!skipRefresh) await refreshMonitoredQuotes();
  for (const m of getMonitoredSignals()) {
    const existing = byTicker.get(m.ticker);
    const base = existing || {
      ticker: m.ticker,
      name: m.name || '',
      price: m.price,
      change: m.change ?? 0,
      type: m.type,
      signal: m.signal,
      action: 'buy',
      confidence: m.confidence ?? 50,
      timeframe: m.timeframe || TYPE_TIMEFRAME[m.type] || '2-4 weeks',
      sector: m.sector || 'General',
      currency: m.currency,
      market: m.market,
      country: m.market === 'NSE' ? 'KE' : 'US',
      positionSize: m.positionSize + '%',
      dataSource: 'monitor',
      reason: m.reason || `Open ${m.type} position the engine is actively monitoring — held ${m.daysHeld} day(s) with stop/target levels live (no expiry; runs until stop/target).`,
      analysis: m.analysis || null,
    };
    const stopDist = m.entryPrice - m.stopLoss;
    base.signal = m.signal;
    base.entry = m.entryPrice;
    base.stopLoss = m.stopLoss;
    base.target1 = m.target1;
    base.target2 = m.target2;
    base.target3 = m.target3;
    base.riskReward = stopDist > 0 ? Math.round(((m.target1 - m.entryPrice) / stopDist) * 10) / 10 : null;
    if (!existing) merged.push(base);
  }
  return merged;
}

// Pre-serialized JSON cache for the heavy /api/stocks endpoint
let _stocksSerializedCache = null;
let _stocksSerializedTime = 0;
const STOCKS_SERIALIZED_TTL = 30000; // 30 seconds

// ── AI Insights Chat ──
const STOCK_NAMES = {
  scom: 'SCOM', safaricom: 'SCOM', equity: 'EQTY', eqty: 'EQTY', kcb: 'KCB',
  'kenya commercial': 'KCB', 'co-op': 'COOP', coop: 'COOP', absa: 'ABSA',
  eabl: 'EABL', bat: 'BAT', bamburi: 'BAMB', bamb: 'BAMB', kplc: 'KPLC',
  nmg: 'NMG', totl: 'TOTL', jubilee: 'JUB', jub: 'JUB', 'kenya airways': 'KQ',
  saf: 'SCOM',
  apple: 'AAPL', microsoft: 'MSFT', nvidia: 'NVDA', tesla: 'TSLA',
  amazon: 'AMZN', amzn: 'AMZN', google: 'GOOGL', meta: 'META', netflix: 'NFLX',
  jpm: 'JPM', 'jp morgan': 'JPM', 'jpmorgan': 'JPM',
  visa: 'V', mastercard: 'MA', 'berkshire': 'BRK.B', 'brk.b': 'BRK.B',
  'johnson & johnson': 'JNJ', 'johnson and johnson': 'JNJ', jnj: 'JNJ',
  walmart: 'WMT', wmt: 'WMT', costco: 'COST', cost: 'COST',
  oracle: 'ORCL', orcl: 'ORCL', cisco: 'CSCO', csco: 'CSCO',
  sap: 'SAP', ibm: 'IBM', adobe: 'ADBE', adbe: 'ADBE', salesforce: 'CRM', crm: 'CRM',
  intel: 'INTC', intc: 'INTC', amd: 'AMD', qualcomm: 'QCOM', qcom: 'QCOM',
  broadcom: 'AVGO', avgo: 'AVGO', texas: 'TXN', txn: 'TXN',
  palantir: 'PLTR', pltr: 'PLTR', crowdstrike: 'CRWD', crwd: 'CRWD',
  'advanced micro': 'AMD',
  'united health': 'UNH', unh: 'UNH', eli: 'LLY', lly: 'LLY', pfizer: 'PFE', pfe: 'PFE',
  merck: 'MRK', mrk: 'MRK', moderna: 'MRNA', mrna: 'MRNA',
  boeing: 'BA', ba: 'BA', caterpillar: 'CAT', cat: 'CAT', honeywell: 'HON', hon: 'HON',
  disney: 'DIS', dis: 'DIS', 'walt disney': 'DIS',
  mcdonalds: 'MCD', mcd: 'MCD', 'starbucks': 'SBUX', sbux: 'SBUX',
  nike: 'NKE', nke: 'NKE', 'exxon': 'XOM', 'exxon mobil': 'XOM', xom: 'XOM',
  chevron: 'CVX', cvx: 'CVX', shell: 'SHEL', shel: 'SHEL',
  'bank of america': 'BAC', bac: 'BAC', 'goldman': 'GS', 'goldman sachs': 'GS',
  morgan: 'MS', 'morgan stanley': 'MS', wells: 'WFC', wfc: 'WFC',
  citigroup: 'C', citi: 'C', 'american express': 'AXP', axp: 'AXP',
  paypal: 'PYPL', pypl: 'PYPL', square: 'SQ', block: 'SQ',
  uber: 'UBER', coinbase: 'COIN', coin: 'COIN',
  nio: 'NIO', rivian: 'RIVN', rivn: 'RIVN', lucid: 'LCID', lcid: 'LCID',
  kukz: 'KUKZ', kakuzi: 'KUKZ', kapc: 'KAPC', kapchorua: 'KAPC',
  limt: 'LIMT', 'limuru tea': 'LIMT', wtk: 'WTK', 'williamson tea': 'WTK',
  sasn: 'SASN', sasini: 'SASN', rea: 'REA', 'rea vipingo': 'REA',
  egad: 'EGAD', eaagads: 'EGAD', cgen: 'CGEN', 'car & general': 'CGEN',
  ncba: 'NCBA', imh: 'IMH', 'i&m': 'IMH', dtk: 'DTK', 'diamond trust': 'DTK',
  scbk: 'SCBK', 'standard chartered': 'SCBK', bkg: 'BKG', 'bk group': 'BKG',
  hfck: 'HFCK', 'hf group': 'HFCK', sgl: 'SGL', 'standard group': 'SGL',
  tpse: 'TPSE', 'tps eastern africa': 'TPSE', scan: 'SCAN', scangroup: 'SCAN',
  kq: 'KQ', xprs: 'XPRS', 'express kenya': 'XPRS', smer: 'SMER', 'sameer africa': 'SMER',
  port: 'PORT', 'portland cement': 'PORT', crwn: 'CRWN', 'crown paints': 'CRWN',
  arm: 'ARM', 'arm cement': 'ARM', kegn: 'KEGN', kengen: 'KEGN',
  umme: 'UMME', umeme: 'UMME', knre: 'KNRE', 'kenya re': 'KNRE', cic: 'CIC',
  brit: 'BRIT', britam: 'BRIT', lbty: 'LBTY', 'liberty kenya': 'LBTY',
  slam: 'SLAM', sanlam: 'SLAM', ctum: 'CTUM', centum: 'CTUM',
  och: 'OCH', 'olympia capital': 'OCH', hafr: 'HAFR', 'home afrika': 'HAFR',
  nse: 'NSE', 'nairobi securities exchange': 'NSE', amac: 'AMAC', 'africa mega agricorp': 'AMAC',
  boc: 'BOC', 'b.o.c kenya': 'BOC', carb: 'CARB', carbacid: 'CARB',
  unga: 'UNGA', msc: 'MSC', 'mumias sugar': 'MSC', ftgh: 'FTGH', 'flame tree': 'FTGH',
  evrd: 'EVRD', eveready: 'EVRD', lkl: 'LKL', longhorn: 'LKL',
  nbv: 'NBV', 'nairobi business ventures': 'NBV', uchim: 'UCHM', uchumi: 'UCHM',
  alp: 'ALP', 'alp real estate': 'ALP', cabl: 'CABL', 'east african cables': 'CABL',
  dcon: 'DCON', 'deacons east africa': 'DCON', gld: 'GLD', 'newgold etf': 'GLD',
  hbe: 'HBE', homeboyz: 'HBE', kpc: 'KPC', 'kenya pipeline': 'KPC',
  kurv: 'KURV', kurwitu: 'KURV', lapr: 'LAPR', 'laptrust imara': 'LAPR',
  skl: 'SKL', 'shri krishana': 'SKL', smwf: 'SMWF', 'satrix msci world': 'SMWF',
  tcl: 'TCL', transcentury: 'TCL',
};
// Auto-map all known tickers so any symbol in the universe works directly
ALL_SYMBOLS.forEach(t => { const l = t.toLowerCase().replace('.', ''); if (!STOCK_NAMES[l]) STOCK_NAMES[l] = t; });

// Per-user follow-up context for the AI analyst: the most recent symbols a user
// asked about, so pronoun/intent follow-ups ("should i buy") resolve against the
// last stock discussed instead of falling through to a market overview.
const aiContextStore = new Map();
const AI_CONTEXT_TTL = 15 * 60 * 1000; // 15 minutes

app.post('/api/ai/insights', async (req, res) => {
  try {
    const { question } = req.body;
    if (!question || !question.trim()) {
      return res.status(400).json({ error: 'Question is required' });
    }
    const q = question.toLowerCase().trim();
    let answer = '';

    // ── Helpers ──
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const word = w => new RegExp('\\b' + esc(w.toLowerCase()) + '\\b');
    const anyWord = (...words) => words.some(w => word(w).test(q));

    // ── Comprehensive stock detection ──
    const foundSymbols = [];
    const seen = new Set();
    // Stopwords that collide with real tickers (IT, US, GO, etc.) — a question
    // like "should I buy it?" must never resolve to the IT ticker (Gartner).
    // We still allow explicit phrasing like "IT stock" by only blocking the bare
    // word; a token followed by "stock/share" is treated as intentional.
    const STOPWORD_TICKERS = new Set(['it', 'us', 'go', 'am', 'be', 'at', 'in', 'on', 'is', 'as', 'so', 'or', 'no', 'up', 'by', 'we', 'do', 'if', 'an', 'of', 'to', 'me', 'my', 'his', 'her', 'and', 'not', 'are', 'was', 'for', 'the', 'you', 'all', 'can', 'its', 'into']);
    for (const [key, sym] of Object.entries(STOCK_NAMES)) {
      const keyHit = word(key).test(q) && !(STOPWORD_TICKERS.has(key.toLowerCase()) && !/\b(?:stock|shares?)\b/i.test(q));
      const symHit = word(sym.toLowerCase()).test(q) && !(STOPWORD_TICKERS.has(sym.toLowerCase()) && !/\b(?:stock|shares?)\b/i.test(q));
      if ((keyHit || symHit) && !seen.has(sym)) {
        seen.add(sym);
        foundSymbols.push(sym);
      }
    }
    // Fuzzy fallback for typos ("nvdia" → NVDA): only when no exact symbol matched,
    // so it never shadows a clean lookup. Levenshtein distance ≤ 2 against ticker
    // and company names, and must actually appear as a token in the question.
    if (foundSymbols.length === 0) {
      const levenshtein = (a, b) => {
        const m = a.length, n = b.length;
        if (!m) return n; if (!n) return m;
        const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
        for (let j = 0; j <= n; j++) dp[0][j] = j;
        for (let i = 1; i <= m; i++) {
          for (let j = 1; j <= n; j++) {
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
          }
        }
        return dp[m][n];
      };
      const qTokens = q.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length >= 4);
      const qPlain = q.replace(/[^a-z]/g, '');
      let best = null;
      for (const [key, sym] of Object.entries(STOCK_NAMES)) {
        const candidates = new Set([key.replace(/[^a-z]/g, ''), sym.toLowerCase().replace(/[^a-z]/g, ''), sym.toLowerCase()]);
        for (const cand of candidates) {
          if (!cand || cand.length < 4) continue;
          const tokenHit = qTokens.some(t => levenshtein(t, cand) <= 2);
          const plainHit = qPlain.length >= 4 && levenshtein(qPlain, cand) <= 2;
          if (tokenHit || plainHit) {
            const dist = Math.min(...qTokens.filter(t => levenshtein(t, cand) <= 2).map(t => levenshtein(t, cand)));
            if (!best || dist < best.dist) best = { sym, dist };
          }
        }
      }
      if (best && best.dist <= 2 && !seen.has(best.sym)) {
        seen.add(best.sym);
        foundSymbols.push(best.sym);
      }
    }
    // ── Follow-up context ──
    // "analyze nvidia" then "should i buy" — the second question carries no
    // ticker but clearly refers to the last stock discussed. Remember each
    // user's most recent symbols and resolve pronoun/intent follow-ups against
    // them, while still letting explicit market/top-picks/sector/news queries
    // reach their dedicated handlers.
    const ctxUser = req.user?.id != null ? String(req.user.id) : null;
    const ctxNow = Date.now();
    if (foundSymbols.length === 0 && ctxUser) {
      const ctx = aiContextStore.get(ctxUser);
      if (ctx && ctx.symbols.length && ctxNow - ctx.time < AI_CONTEXT_TTL) {
        const ctxIntent = /\b(?:it|this|that|them|its|these|those)\b/.test(q)
          || /\b(?:should i|can i|is it|what about|how about|tell me more|again|keep|sell|buy|hold|target|entry|exit|stop\s*loss|risk|worth|position|movement|trend|outlook)\b/.test(q);
        const ctxMarket = /\b(?:market overview|top picks|sectors?|indices?|headlines?|news|turnover|volume|gainers|losers|momentum|stocks today|overview|sentiment|bonds?|etfs?)\b/.test(q);
        if (ctxIntent && !ctxMarket) {
          for (const sym of ctx.symbols) {
            if (!seen.has(sym)) { seen.add(sym); foundSymbols.push(sym); }
          }
        }
      }
    }
    if (foundSymbols.length > 0 && ctxUser) {
      aiContextStore.set(ctxUser, { symbols: foundSymbols.slice(0, 3), time: ctxNow });
    }

    foundSymbols.sort((a, b) => {
      const ka = Object.keys(STOCK_NAMES).find(k => STOCK_NAMES[k] === a) || '';
      const kb = Object.keys(STOCK_NAMES).find(k => STOCK_NAMES[k] === b) || '';
      return kb.length - ka.length;
    });

    // ── Intent detection ──
    const isMomentum  = anyWord('momentum', 'hot', 'top', 'gainers', 'best', 'trending', 'rising', 'breakout', 'surge', 'movers');
    const isSector    = anyWord('sector', 'banking', 'telecom', 'technology', 'energy', 'insurance', 'industrial', 'healthcare', 'transportation', 'agricultural', 'construction', 'manufacturing');
    const isMarket    = anyWord('market', 'overview', 'summary', 'general', 'sentiment', 'outlook', 'broad');
    const isNse       = anyWord('nse', 'kenya', 'nairobi');
    const isCompare   = anyWord('compare', 'versus', 'vs', 'difference', 'better', 'which');
    const isNews      = anyWord('news', 'headlines', 'latest', 'happening', 'trending');
    const isBonds     = anyWord('bond', 'treasury', 'yield', 'fixed income');
    const isETFs      = anyWord('etf', 'exchange traded fund');
    const isFinancials = anyWord('fundamental', 'financial', 'earnings', 'revenue', 'profit', 'pe', 'ratio', 'balance sheet', 'cash flow', 'income');

    // ── Format helpers ──
    const fmt = (v, d = 'N/A') => (v !== null && v !== undefined && v !== 'N/A') ? v : d;
    const fmtPrice = (v, c) => typeof v === 'number' ? v.toFixed(2) : fmt(v);
    const fmtChange = (v) => {
      if (typeof v !== 'number') return fmt(v);
      return (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
    };
    const fmtCurrency = (nse) => nse ? 'KES' : 'USD';

    // ── Handler: stock analysis (1-3 stocks) ──
    if (foundSymbols.length > 0 && foundSymbols.length <= 3) {
      const [allSignals, newsSummary, analystData, allIndices, sectorPerf] = await Promise.all([
        generateSignals().catch(() => null),
        getNewsSummary().catch(() => null),
        fetchAnalystData().catch(() => null),
        indicesService.getAllIndices().catch(() => null),
        indicesService.getSectorPerformance().catch(() => null),
      ]);
      const newsItems = newsSummary?.trending || [];
      const analystFirms = analystData?.firms || [];

      const results = await Promise.all(foundSymbols.map(async (symbol) => {
        const nse = !!KENYAN_STOCKS[symbol];
        const [signal, liveQuote, financialReport] = await Promise.all([
          getSignalForStock(symbol).catch(() => null),
          getStockQuote(nse ? `NSE:${symbol}` : symbol).catch(() => null),
          getFinancialReport(symbol).catch(() => null),
        ]);
        const fr = financialReport?.data;
        const stockNews = newsItems.filter(n => n.relatedStocks?.includes(symbol)).slice(0, 3);
        const firmPicks = analystFirms.filter(f => f.picks?.some(p => p.symbol === symbol)).slice(0, 3);
        return { symbol, nse, signal, liveQuote, fr, stockNews, firmPicks };
      }));

      if (results.length === 1) {
        const { symbol, nse, signal, liveQuote, fr, stockNews, firmPicks } = results[0];
        const profile = fr?.profile;
        const quote = fr?.quote;
        const price = liveQuote?.price || signal?.price || quote?.price || 'N/A';
        const change = liveQuote?.changePercent ?? signal?.change ?? quote?.changesPercentage ?? 0;
        const vol = liveQuote?.volume || signal?.volume || 'N/A';
        const curr = fmtCurrency(nse);
        const income = fr?.incomeStatement;
        const balance = fr?.balanceSheet;
        const cashflow = fr?.cashFlowStatement;
        const metrics = fr?.keyMetrics;
        const dividends = fr?.dividendHistory;

        answer = `**${signal?.name || profile?.companyName || symbol} (${symbol})**`;
        if (profile?.sector) answer += ` — ${profile.sector}`;
        if (profile?.industry) answer += ` | ${profile.industry}`;
        answer += '\n\n';

        answer += `**Current Price:** ${curr} ${fmtPrice(price)} (${fmtChange(change)})\n`;
        answer += `**Volume:** ${vol}\n`;

        if (profile) {
          answer += `**Market Cap:** ${profile.marketCap ? (curr === 'KES' ? 'KES ' : '$') + (profile.marketCap / 1e9).toFixed(1) + 'B' : 'N/A'}`;
          if (profile.ceo) answer += ` | **CEO:** ${profile.ceo}`;
          if (profile.employees) answer += ` | **Employees:** ${(profile.employees / 1000).toFixed(0)}K`;
          if (profile.website) answer += ` | [${profile.website}]`;
          answer += '\n';
        }

        if (signal) {
          answer += `\n**Signal:** ${signal.signal} (${signal.confidence}% confidence)\n`;
          answer += `**Entry Zone:** ${curr} ${fmtPrice(signal.entry)} | **Targets:** ${curr} ${fmtPrice(signal.target1)} / ${curr} ${fmtPrice(signal.target2)} / ${curr} ${fmtPrice(signal.target3)}\n`;
          answer += `**Stop Loss:** ${curr} ${fmtPrice(signal.stopLoss)}\n`;
          answer += `**Trade Type:** ${signal.type || 'N/A'} | **Risk/Reward:** ${fmt(signal.riskReward)}\n`;
          if (signal.weeklyTrend) answer += `**Weekly Trend:** ${signal.weeklyTrend}`;
          if (signal.mlWinProb) answer += ` | **ML Win Prob:** ${signal.mlWinProb}`;
          answer += '\n';
        }

        // Key Financials from financial report (income statement + metrics)
        if (income || metrics || balance) {
          answer += `\n**📊 Financial Statements**\n`;

          // Income statement highlights
          if (income) {
            answer += `\n**Income Statement (${income.date || 'Latest'})**\n`;
            if (income.revenue != null) answer += `Revenue: $${(income.revenue / 1e9).toFixed(2)}B`;
            if (income.grossProfit != null) answer += ` | Gross Profit: $${(income.grossProfit / 1e9).toFixed(2)}B`;
            if (income.operatingIncome != null) answer += ` | Op Income: $${(income.operatingIncome / 1e9).toFixed(2)}B`;
            if (income.netIncome != null) answer += `\nNet Income: $${(income.netIncome / 1e9).toFixed(2)}B`;
            if (income.ebitda != null) answer += ` | EBITDA: $${(income.ebitda / 1e9).toFixed(2)}B`;
            if (income.eps != null) answer += ` | EPS: $${income.eps.toFixed(2)}`;
            if (income.revenue != null && income.netIncome != null) {
              answer += `\nMargin: ${(income.netIncome / income.revenue * 100).toFixed(1)}% net`;
            }
            answer += '\n';
          }

          // Balance sheet highlights
          if (balance) {
            answer += `\n**Balance Sheet (${balance.date || 'Latest'})**\n`;
            if (balance.cashAndCashEquivalents != null) answer += `Cash: $${(balance.cashAndCashEquivalents / 1e9).toFixed(2)}B`;
            if (balance.totalCurrentAssets != null) answer += ` | Current Assets: $${(balance.totalCurrentAssets / 1e9).toFixed(2)}B`;
            if (balance.totalAssets != null) answer += `\nTotal Assets: $${(balance.totalAssets / 1e9).toFixed(2)}B`;
            if (balance.totalLiabilities != null) answer += ` | Liabilities: $${(balance.totalLiabilities / 1e9).toFixed(2)}B`;
            if (balance.totalStockholdersEquity != null) answer += ` | Equity: $${(balance.totalStockholdersEquity / 1e9).toFixed(2)}B`;
            if (balance.totalDebt != null && balance.totalStockholdersEquity != null) {
              answer += `\nD/E: ${(balance.totalDebt / balance.totalStockholdersEquity).toFixed(2)}`;
            }
            answer += '\n';
          }

          // Cash flow highlights
          if (cashflow) {
            answer += `\n**Cash Flow (${cashflow.date || 'Latest'})**\n`;
            if (cashflow.operatingCashFlow != null) answer += `Op Cash Flow: $${(cashflow.operatingCashFlow / 1e9).toFixed(2)}B`;
            if (cashflow.freeCashFlow != null) answer += ` | Free Cash Flow: $${(cashflow.freeCashFlow / 1e9).toFixed(2)}B`;
            if (cashflow.capitalExpenditure != null) answer += `\nCapEx: $${(Math.abs(cashflow.capitalExpenditure) / 1e9).toFixed(2)}B`;
            if (cashflow.dividendsPaid != null) answer += ` | Dividends Paid: $${(Math.abs(cashflow.dividendsPaid) / 1e9).toFixed(2)}B`;
            answer += '\n';
          }

          // Key metrics
          if (metrics) {
            answer += `\n**Key Ratios**\n`;
            const parts = [];
            if (metrics.peRatio != null) parts.push(`P/E: ${metrics.peRatio.toFixed(1)}`);
            if (metrics.pbRatio != null) parts.push(`P/B: ${metrics.pbRatio.toFixed(1)}`);
            if (metrics.debtToEquity != null) parts.push(`D/E: ${metrics.debtToEquity.toFixed(1)}`);
            if (metrics.currentRatio != null) parts.push(`Current: ${metrics.currentRatio.toFixed(1)}`);
            if (metrics.dividendYieldPercentage != null) parts.push(`Div Yield: ${metrics.dividendYieldPercentage.toFixed(1)}%`);
            if (metrics.payoutRatio != null) parts.push(`Payout: ${(metrics.payoutRatio * 100).toFixed(0)}%`);
            if (metrics.freeCashFlowYield != null) parts.push(`FCF Yield: ${(metrics.freeCashFlowYield * 100).toFixed(1)}%`);
            if (metrics.revenuePerShare != null) parts.push(`Rev/Sh: $${metrics.revenuePerShare.toFixed(2)}`);
            if (metrics.netIncomePerShare != null) parts.push(`EPS: $${metrics.netIncomePerShare.toFixed(2)}`);
            answer += parts.join(' | ') + '\n';
          }

          // Dividend history
          if (dividends && dividends.length > 0) {
            const lastDiv = dividends[0];
            answer += `\n**Dividends** — Latest: $${lastDiv.dividend?.toFixed(2) || 'N/A'} per share`;
            if (lastDiv.paymentDate) answer += ` | Pay Date: ${lastDiv.paymentDate}`;
            if (dividends.length > 1) {
              const trailing = dividends.slice(0, 4);
              answer += `\nTrailing: ${trailing.map(d => '$' + (d.dividend?.toFixed(2) || '?')).join(' → ')}`;
            }
            answer += '\n';
          }

          if (!income && !balance && !cashflow) {
            answer += `\n_Detailed financial statements not available for this symbol._\n`;
          }
        }

        if (signal?.reason) {
          answer += `\n**Analysis:** ${signal.reason}\n`;
        }

        if (stockNews.length > 0) {
          answer += `\n**📰 Recent News**\n`;
          stockNews.forEach(n => {
            answer += `• ${n.headline} (_${n.source}_, ${n.timestamp})\n`;
          });
        }

        if (firmPicks.length > 0) {
          answer += `\n**🏦 Analyst Ratings**\n`;
          firmPicks.forEach(f => {
            const pick = f.picks.find(p => p.symbol === symbol);
            if (pick) answer += `• **${f.name}**: ${pick.rating}${pick.targetPrice ? `, PT $${pick.targetPrice}` : ''}\n`;
          });
        }

        if (!signal && !profile && !fr) {
          answer += `\nReal-time market data is available. Use the stock detail page for in-depth analysis.`;
        }

      } else {
        // Multi-stock comparison
        answer += `**📊 Multi-Stock Comparison**\n\n`;
        results.forEach(({ symbol, nse, signal, liveQuote, fr, stockNews, firmPicks }) => {
          const price = liveQuote?.price || signal?.price || fr?.quote?.price || 'N/A';
          const change = liveQuote?.changePercent ?? signal?.change ?? fr?.quote?.changesPercentage ?? 0;
          const curr = fmtCurrency(nse);
          const profile = fr?.profile;
          const metrics = fr?.keyMetrics;
          answer += `**${profile?.companyName || signal?.name || symbol} (${symbol})** — `;
          answer += `${curr} ${fmtPrice(price)} (${fmtChange(change)})`;
          if (signal) answer += ` → **${signal.signal}** (${signal.confidence}%)`;
          answer += '\n';
          if (profile?.sector) answer += `   Sector: ${profile.sector}`;
          if (signal?.type) answer += ` | Type: ${signal.type}`;
          if (liveQuote?.volume) answer += ` | Vol: ${(liveQuote.volume / 1e6).toFixed(1)}M`;
          if (metrics?.peRatio != null) answer += ` | P/E: ${metrics.peRatio.toFixed(1)}`;
          if (metrics?.dividendYieldPercentage != null) answer += ` | Div Yield: ${metrics.dividendYieldPercentage.toFixed(1)}%`;
          answer += '\n';
          if (stockNews.length > 0) {
            answer += `   📰 ${stockNews[0].headline}\n`;
          }
        });
        if (isCompare) {
          const best = results.reduce((a, b) =>
            ((a.signal?.confidence || 0) >= (b.signal?.confidence || 0)) ? a : b
          );
          answer += `\n_Recommendation: **${best.symbol}** has the strongest signal._`;
        }
      }

    // ── Handler: too many stocks matched ──
    } else if (foundSymbols.length > 3) {
      answer = `I found **${foundSymbols.length}** stocks: ${foundSymbols.join(', ')}.\nPlease ask about one or two at a time for detailed analysis.`;

    // ── Handler: market overview ──
    } else if (isMarket || (foundSymbols.length === 0 && !isMomentum && !isSector && !isNse && !isNews && !isBonds && !isETFs && !isFinancials)) {
      const [signals, indices, sectorPerf, turnoverRes, newsSum, analystData, bondSum, etfSum] = await Promise.all([
        buildSignalsForSummary(true).catch(() => null),
        indicesService.getAllIndices().catch(() => null),
        indicesService.getSectorPerformance().catch(() => null),
        axios.get('http://localhost:' + port + '/api/market/turnover').then(r => r.data).catch(() => null),
        getNewsSummary().catch(() => null),
        fetchAnalystData().catch(() => null),
        getBondSummary().catch(() => null),
        getETFSummary().catch(() => null),
      ]);
      const total = signals?.length || 0;
      const buys = signals ? signals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').length : 0;
      const sectors = signals ? [...new Set(signals.map(s => s.sector).filter(Boolean))] : [];

      answer = `**📈 Market Overview**\n\n`;

      // Indices
      if (indices) {
        const nseIdx = Object.values(indices).filter(i => i.market === 'NSE').slice(0, 3);
        const globalIdx = Object.values(indices).filter(i => i.market === 'Global').slice(0, 4);
        answer += `**Global Indices**\n`;
        globalIdx.forEach(i => answer += `• ${i.name}: ${i.value} (${i.change})\n`);
        if (nseIdx.length > 0) {
          answer += `\n**NSE Indices**\n`;
          nseIdx.forEach(i => answer += `• ${i.name}: ${i.value} (${i.change})\n`);
        }
        answer += '\n';
      }

      // Signal overview
      if (signals) {
        answer += `**Signal Overview** — Tracking **${total}** stocks across **${sectors.length}** sectors\n`;
        answer += `**${buys}** (${Math.round(buys/total*100)}%) have buy ratings`;
        if (signals.filter(s => s.signal === 'Strong Sell' || s.signal === 'Sell').length > 0) {
          answer += ` | **${signals.filter(s => s.signal === 'Strong Sell' || s.signal === 'Sell').length}** sell ratings`;
        }
        answer += '\n\n';
      }

      // Turnover
      if (turnoverRes?.nse) {
        answer += `**NSE Turnover:** KES ${(turnoverRes.nse.turnover / 1e9).toFixed(1)}B | Volume: ${(turnoverRes.nse.volume / 1e6).toFixed(1)}M\n`;
      }
      if (turnoverRes?.global) {
        answer += `**Global Turnover:** $${(turnoverRes.global.turnover / 1e9).toFixed(1)}B | Volume: ${(turnoverRes.global.volume / 1e6).toFixed(1)}M\n`;
      }
      if (turnoverRes?.nse || turnoverRes?.global) answer += '\n';

      // Sector performance
      if (sectorPerf && sectorPerf.length > 0) {
        answer += `**🏭 Sector Performance**\n`;
        sectorPerf.slice(0, 6).forEach(s => {
          const ch = typeof s.avgChange === 'number' ? s.avgChange : (typeof s.change === 'number' ? s.change : parseFloat(s.change) || 0);
          answer += `• ${s.sector}: ${ch >= 0 ? '+' : ''}${ch.toFixed(1)}% (${s.upCount || 0}/${s.count || 0} up)\n`;
        });
        answer += '\n';
      }

      // Top momentum
      if (signals) {
        const top = signals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').sort((a, b) => b.confidence - a.confidence).slice(0, 3);
        if (top.length > 0) {
          answer += `**🔥 Top Picks**\n`;
          top.forEach((s, i) => {
            answer += `${i + 1}. **${s.ticker}** (${s.name}) — ${s.signal}, ${s.confidence}% confidence`;
            if (s.price) answer += ` at ${s.currency || 'USD'} ${s.price}`;
            answer += '\n';
          });
          answer += '\n';
        }
      }

      // Analyst consensus
      if (analystData?.firms) {
        const buyFirms = analystData.firms.filter(f => f.rating === 'Strong Buy' || f.rating === 'Buy');
        const totalFirms = analystData.firms.length;
        if (buyFirms.length > 0) {
          answer += `**🏦 Analyst Consensus:** ${buyFirms.length}/${totalFirms} firms bullish\n`;
        }
      }

      // Top news
      if (newsSum?.trending && newsSum.trending.length > 0) {
        answer += `\n**📰 Top Headlines**\n`;
        newsSum.trending.slice(0, 4).forEach(n => {
          answer += `• ${n.headline} (_${n.source}_, ${n.timestamp})\n`;
        });
      }

      if (bondSum) {
        answer += `\n**Bond Yields:** Kenya 10Y: ${bondSum.kenya10Y || 'N/A'}% | US 10Y: ${bondSum.us10Y || 'N/A'}%\n`;
      }

      answer += `\nOverall sentiment is **${buys/total > 0.5 ? 'Bullish 📈' : 'Cautious ⚖️'}** with ${buys/total > 0.5 ? 'broad-based buying interest' : 'selective opportunities in fundamentally strong stocks'}.`;

    // ── Handler: momentum stocks ──
    } else if (isMomentum) {
      const [signals, sectorPerf] = await Promise.all([
        buildSignalsForSummary(true).catch(() => null),
        indicesService.getSectorPerformance().catch(() => null),
      ]);
      if (signals) {
        const top = signals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').sort((a, b) => b.confidence - a.confidence).slice(0, 5);
        if (top.length > 0) {
          answer = '**🔥 Top Momentum Stocks**\n\n';
          top.forEach((s, i) => {
            answer += `${i + 1}. **${s.ticker}** (${s.name})\n`;
            answer += `   ${s.signal} — ${s.confidence}% confidence`;
            if (s.price) answer += ` | Price: ${s.currency || 'KES'} ${typeof s.price === 'number' ? s.price.toFixed(2) : s.price}`;
            if (s.target1) answer += ` | Target: ${s.currency || 'KES'} ${typeof s.target1 === 'number' ? s.target1.toFixed(2) : s.target1}`;
            if (s.sector) answer += ` | Sector: ${s.sector}`;
            answer += '\n';
          });
          if (sectorPerf && sectorPerf.length > 0) {
            const topSector = sectorPerf.sort((a, b) => b.avgChange - a.avgChange)[0];
            answer += `\n_Leading sector: **${topSector.sector}** (${topSector.avgChange >= 0 ? '+' : ''}${topSector.avgChange.toFixed(1)}%)_`;
          }
        } else {
          answer = 'No strong momentum stocks detected. The market is showing cautious movement.';
        }
      } else {
        answer = 'Market data is being refreshed. Please try again shortly.';
      }

    // ── Handler: sector analysis ──
    } else if (isSector) {
      const [signals, sectorPerf] = await Promise.all([
        buildSignalsForSummary(true).catch(() => null),
        indicesService.getSectorPerformance().catch(() => null),
      ]);
      if (signals) {
        const sectors = [...new Set(signals.map(s => s.sector).filter(Boolean))];
        answer = '**📊 Sector Analysis**\n\n';

        if (sectorPerf && sectorPerf.length > 0) {
          answer += `**Performance**\n`;
          sectorPerf.slice(0, 8).forEach(s => {
            const ch = typeof s.avgChange === 'number' ? s.avgChange : parseFloat(s.change) || 0;
            answer += `• **${s.sector}:** ${ch >= 0 ? '+' : ''}${ch.toFixed(1)}%`;
            if (s.upCount != null) answer += ` (${s.upCount}/${s.count} up)`;
            answer += '\n';
          });
          answer += '\n';
        }

        answer += `**Signal Breakdown**\n`;
        sectors.forEach(sec => {
          const secSignals = signals.filter(s => s.sector === sec);
          const avgConf = Math.round(secSignals.reduce((a, s) => a + (parseInt(s.confidence) || 0), 0) / secSignals.length);
          const buys = secSignals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').length;
          const sells = secSignals.filter(s => s.signal === 'Strong Sell' || s.signal === 'Sell').length;
          answer += `• **${sec}:** ${buys}/${secSignals.length} buy, ${sells} sell — avg ${avgConf}% confidence\n`;
        });
      } else {
        answer = 'Sector data is being refreshed. Please try again shortly.';
      }

    // ── Handler: NSE focus ──
    } else if (isNse) {
      const [signals, indices, bondSum] = await Promise.all([
        buildSignalsForSummary(true).catch(() => null),
        indicesService.getAllIndices().catch(() => null),
        getBondSummary().catch(() => null),
      ]);
      if (signals) {
        const nseSignals = signals.filter(s => s.market === 'NSE' || s.currency === 'KES');
        if (nseSignals.length > 0) {
          const buys = nseSignals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').length;
          const sectors = [...new Set(nseSignals.map(s => s.sector).filter(Boolean))];
          answer = `**🇰🇪 NSE Market Analysis**\n\n`;

          if (indices) {
            const nseIdx = Object.values(indices).filter(i => i.market === 'NSE');
            nseIdx.forEach(i => answer += `• **${i.name}:** ${i.value} (${i.change})\n`);
            answer += '\n';
          }

          answer += `Tracking **${nseSignals.length}** NSE stocks across **${sectors.length}** sectors.\n`;
          answer += `**${buys}** buy signals (${Math.round(buys/nseSignals.length*100)}% bullish).\n\n`;

          if (bondSum?.kenya10Y) {
            answer += `**Kenya 10Y Bond Yield:** ${bondSum.kenya10Y}%\n\n`;
          }

          answer += `**Sectors:** ${sectors.join(', ')}\n\n`;

          const topNse = nseSignals.filter(s => s.signal === 'Strong Buy' || s.signal === 'Buy').slice(0, 4);
          if (topNse.length > 0) {
            answer += '**Top Picks:**\n';
            topNse.forEach(s => {
              answer += `• **${s.ticker}** (${s.name}) — ${s.signal} at KES ${typeof s.price === 'number' ? s.price.toFixed(2) : s.price}`;
              if (s.target1) answer += ` → target KES ${typeof s.target1 === 'number' ? s.target1.toFixed(2) : s.target1}`;
              answer += '\n';
            });
          }
        } else {
          answer = 'NSE data is being refreshed. Please try again shortly.';
        }
      } else {
        answer = 'NSE data is being refreshed. Please try again shortly.';
      }

    // ── Handler: news / headlines ──
    } else if (isNews) {
      const newsSum = await getNewsSummary().catch(() => null);
      if (newsSum && newsSum.trending && newsSum.trending.length > 0) {
        answer = `**📰 Latest Market News**\n\n`;
        answer += `Found **${newsSum.total}** articles (${newsSum.nseCount} NSE, ${newsSum.globalCount} global)\n`;
        if (newsSum.hotCount > 0) answer += `**${newsSum.hotCount}** hot stories\n`;
        answer += '\n';
        newsSum.trending.slice(0, 8).forEach(n => {
          answer += `• **${n.headline}**\n`;
          answer += `  ${n.source} — ${n.timestamp}`;
          if (n.relatedStocks?.length > 0) answer += ` | Stocks: ${n.relatedStocks.join(', ')}`;
          if (n.sentiment) answer += ` | Sentiment: ${n.sentiment}`;
          answer += '\n';
        });
      } else {
        answer = 'News data is being refreshed. Please try again shortly.';
      }

    // ── Handler: bonds ──
    } else if (isBonds) {
      const [bondSum, bonds] = await Promise.all([
        getBondSummary().catch(() => null),
        getBonds('kenya').catch(() => null),
      ]);
      if (bondSum) {
        answer = `**📊 Bond Market**\n\n`;
        answer += `**Kenya 10-Year:** ${bondSum.kenya10Y || 'N/A'}% (${bondSum.kenya10YChange >= 0 ? '+' : ''}${bondSum.kenya10YChange?.toFixed(2) || '0'}%)\n`;
        answer += `**US 10-Year:** ${bondSum.us10Y || 'N/A'}% (${bondSum.us10YChange >= 0 ? '+' : ''}${bondSum.us10YChange?.toFixed(2) || '0'}%)\n`;
        answer += `**Kenya 91-Day T-Bill:** ${bondSum.kenyaTbill91D || 'N/A'}%\n\n`;
        if (bondSum.yieldCurve?.length > 0) {
          answer += `**Yield Curve**\n`;
          bondSum.yieldCurve.forEach(y => {
            answer += `• ${y.term}: Kenya ${y.kenya}% | US ${y.us}%\n`;
          });
        }
        if (bonds && bonds.length > 0) {
          answer += `\n**Available Bonds**\n`;
          bonds.slice(0, 6).forEach(b => {
            answer += `• **${b.name}** — Yield: ${b.ytm || b.coupon}% | Maturity: ${b.maturity || 'N/A'}\n`;
          });
        }
      } else {
        answer = 'Bond data is being refreshed. Please try again shortly.';
      }

    // ── Handler: ETFs (only if explicitly asked) ──
    } else if (isETFs) {
      const etfSum = await getETFSummary().catch(() => null);
      if (etfSum) {
        answer = `**📊 ETF Market**\n\n`;
        answer += `Tracking **${etfSum.totalETFs}** ETFs\n`;
        answer += `**${etfSum.advancing}** advancing, **${etfSum.declining}** declining\n`;
        if (etfSum.totalVolume) answer += `**Total Volume:** ${(etfSum.totalVolume / 1e6).toFixed(0)}M\n`;
        answer += '\n';
        if (etfSum.topGainers?.length > 0) {
          answer += `**Top Gainers**\n`;
          etfSum.topGainers.forEach(e => {
            answer += `• **${e.ticker}** — ${e.changePercent >= 0 ? '+' : ''}${e.changePercent?.toFixed(2)}% at $${e.price?.toFixed(2)}\n`;
          });
          answer += '\n';
        }
        if (etfSum.categories?.length > 0) {
          answer += `**Categories**\n`;
          etfSum.categories.forEach(c => answer += `• ${c.name}: ${c.count} ETFs\n`);
        }
      } else {
        answer = 'ETF data is being refreshed. Please try again shortly.';
      }

    // ── Fallback: help message ──
    } else {
      answer = '**🤖 AI Analyst**\n\nI can help you with:\n\n' +
        '• **Stock analysis** — "Analyze Safaricom" or "What about AAPL?"\n' +
        '• **Momentum stocks** — "Top momentum stocks right now"\n' +
        '• **Sector outlook** — "Banking sector performance"\n' +
        '• **Market overview** — "Give me a market summary"\n' +
        '• **NSE focus** — "NSE market analysis"\n' +
        '• **News** — "Latest market news"\n' +
        '• **Bonds** — "Bond market yields"\n' +
        '• **ETFs** — "ETF market overview"\n\n' +
        'What would you like to explore?';
    }
    res.json({ answer, timestamp: new Date().toISOString() });
  } catch (err) {
    console.error('Error generating AI insight:', err.message);
    res.json({ answer: 'I encountered an error processing your request. Please try again.', timestamp: new Date().toISOString() });
  }
});

// ── AI Portfolio Advice ──
app.post('/api/ai/portfolio-advice', async (req, res) => {
  try {
    const { holdings } = req.body;
    if (!holdings || !Array.isArray(holdings) || holdings.length === 0) {
      return res.status(400).json({ error: 'holdings array is required' });
    }

    // ── Fetch real-time market context ──
    const [indices, sectorPerf, news, fxRate] = await Promise.all([
      indicesService.getAllIndices().catch(() => ({})),
      indicesService.getSectorPerformance().catch(() => []),
      getAllNews().catch(() => []),
      fxService.getRate().catch(() => 130),
    ]);

    const indicesArr = Object.values(indices).filter(Boolean);
    const nseIndices = indicesArr.filter((i) => i.market === 'NSE');
    const globalIndices = indicesArr.filter((i) => i.market === 'Global');

    // Market direction: count advancing vs declining indices
    const nseAdvancers = nseIndices.filter((i) => i.isPositive).length;
    const globalAdvancers = globalIndices.filter((i) => i.isPositive).length;
    const nseDirection = nseIndices.length > 0 ? (nseAdvancers / nseIndices.length >= 0.5 ? 'bullish' : 'bearish') : 'neutral';
    const globalDirection = globalIndices.length > 0 ? (globalAdvancers / globalIndices.length >= 0.5 ? 'bullish' : 'bearish') : 'neutral';

    // Top/bottom sectors
    const topSectors = [...sectorPerf].sort((a, b) => b.avgChange - a.avgChange).slice(0, 3);
    const bottomSectors = [...sectorPerf].sort((a, b) => a.avgChange - b.avgChange).slice(0, 3);

    // News relevant to user's holdings
    const holdingTickers = new Set(holdings.map((h) => h.ticker.toUpperCase()));
    const relevantNews = news
      .filter((a) => holdingTickers.has((a.ticker || a.symbol || '').toUpperCase()))
      .slice(0, 5);

    // ── Compute portfolio metrics ──
    const signals = await generateSignals().catch(() => []);
    const signalMap = {};
    signals.forEach((s) => { signalMap[s.ticker] = s; });
    const sectors = {};
    let totalValue = 0;
    holdings.forEach((h) => {
      const val = (parseFloat(h.shares) || 0) * (parseFloat(h.currentPrice) || parseFloat(h.avgCost) || 0);
      totalValue += val;
      const sec = h.sector || 'Other';
      sectors[sec] = (sectors[sec] || 0) + val;
    });
    const sectorCount = Object.keys(sectors).length;
    let maxSectorPct = 0, maxSectorName = '';
    Object.entries(sectors).forEach(([name, v]) => {
      const pct = (v / totalValue) * 100;
      if (pct > maxSectorPct) { maxSectorPct = pct; maxSectorName = name; }
    });
    let maxHoldingPct = 0, maxHoldingName = '';
    holdings.forEach((h) => {
      const val = (parseFloat(h.shares) || 0) * (parseFloat(h.currentPrice) || parseFloat(h.avgCost) || 0);
      const pct = totalValue > 0 ? (val / totalValue) * 100 : 0;
      if (pct > maxHoldingPct) { maxHoldingPct = pct; maxHoldingName = h.ticker; }
    });

    // ── Mean-variance optimization (if 2+ holdings) ──
    let optWeights = null;
    const tradableHoldings = holdings.filter(h => h.sector !== 'Broker');
    if (tradableHoldings.length >= 2) {
      const covMatrix = await computeCovarianceMatrix(tradableHoldings.map(h => h.ticker)).catch(() => null);
      if (covMatrix && covMatrix.covariance) {
        const expectedReturns = tradableHoldings.map(h => {
          const sig = signalMap[h.ticker];
          return sig ? (sig.confidence / 100) * 0.2 - 0.02 : 0.06;
        });
        const opt = meanVarianceOptimize(expectedReturns, covMatrix.covariance, 0.05);
        if (opt) optWeights = new Map(tradableHoldings.map((h, i) => [h.ticker, opt.weights[i]]));
      }
    }

    // ── Portfolio VaR ──
    let portfolioVar = null;
    const returnSeries = tradableHoldings.map(h => {
      const sig = signalMap[h.ticker];
      return sig ? (sig.confidence / 100) * 0.2 - 0.02 : 0.06;
    });
    if (returnSeries.length >= 5) {
      portfolioVar = monteCarloVaR(returnSeries, totalValue, 5000, 0.95, 0.99);
    }

    // ── Diversification score ──
    let divScore = 100, divMessage = 'Well diversified across sectors';
    if (sectorCount < 2) { divScore = 30; divMessage = 'Heavily concentrated — consider adding positions in other sectors to reduce risk'; }
    else if (maxSectorPct > 60) { divScore = 45; divMessage = `Overconcentrated in ${maxSectorName} (${Math.round(maxSectorPct)}%) — consider rebalancing`; }
    else if (sectorCount < 3) { divScore = 60; divMessage = 'Moderate diversification — adding 1-2 more sectors would reduce risk'; }

    const nseVolatility = nseIndices.reduce((max, i) => Math.max(max, Math.abs(parseFloat(i.changeRaw) || 0)), 0);
    if (nseVolatility > 2 && divScore > 50) {
      divScore -= 10;
      divMessage += '. High market volatility increases concentration risk.';
    }
    if (maxHoldingPct > 40 && divScore > 55) {
      divScore = 55;
      divMessage += ` Note: ${maxHoldingName} alone is ${Math.round(maxHoldingPct)}% of the portfolio — consider trimming to reduce single-stock risk.`;
    }

    // ── Per-holding recommendations ──
    const recommendations = holdings.map((h) => {
      const isBroker = h.sector === 'Broker';
      const sig = isBroker ? null : signalMap[h.ticker];
      const currentPrice = parseFloat(h.currentPrice) || parseFloat(h.avgCost) || 0;
      const cost = parseFloat(h.avgCost) || 0;
      const shares = parseFloat(h.shares) || 0;
      const value = currentPrice * shares;
      const pnlPct = cost > 0 ? ((currentPrice - cost) / cost * 100) : 0;
      const valuePct = totalValue > 0 ? (value / totalValue * 100) : 0;
      let action = 'Hold', reason = 'In-line with portfolio targets';
      const sectorInfo = sectorPerf.find((s) => s.sector === h.sector);

      // Optimal target allocation from optimizer (or estimate)
      const optTarget = optWeights ? optWeights.get(h.ticker) : null;
      const targetPct = optTarget != null ? optTarget : (sig && sig.confidence > 60 ? 15 : 10);
      const allocDelta = targetPct - valuePct;

      if (isBroker) {
        reason = `Broker account — overall ${pnlPct >= 0 ? 'profit' : 'loss'} of ${Math.abs(pnlPct).toFixed(1)}%. ${nseDirection === 'bearish' ? 'Elevated market volatility may affect forex/CFD positions.' : 'Manage positions within the broker platform.'}`;
      } else {
        // Market-aware signals
        if (sig && (sig.signal === 'Strong Buy' || sig.signal === 'Buy')) {
          if (nseDirection === 'bearish' && h.market === 'NSE') {
            action = 'Hold';
            reason = `Despite ${sig.signal} rating (${sig.confidence}% confidence), NSE is in a bearish trend. Wait for market stabilization before accumulating.`;
          } else {
            action = 'Accumulate';
            const kelly = sig.mlWinProb ? kellyFraction(parseInt(sig.mlWinProb) / 100, 1.5) : 0.1;
            const suggestedShares = Math.max(1, Math.floor((kelly * totalValue) / currentPrice));
            reason = `${sig.signal} rating with ${sig.confidence}% confidence. Kelly-optimal position: ~${Math.round(kelly * 100)}% of portfolio (${suggestedShares} shares). ${sig.reason || ''}`;
          }
        } else if (sig && (sig.signal === 'Sell' || sig.signal === 'Strong Sell')) {
          if (nseDirection === 'bullish' && h.market === 'NSE') {
            action = 'Monitor';
            reason = `${sig.signal} rating, but NSE is trending up. Monitor closely and consider reducing only if the stock underperforms the market.`;
          } else {
            action = 'Reduce';
            reason = `${sig.signal} rating. ${sig.reason || 'Consider taking profits or cutting losses'}`;
          }
        }

        // Mean-variance rebalancing: underweight vs overweight
        if (action === 'Hold' && allocDelta > 10) {
          action = 'Accumulate';
          reason = `Underweight vs optimal allocation (${Math.round(valuePct)}% vs ${Math.round(targetPct)}% target). Consider adding ${Math.round(allocDelta)}% to align with efficient frontier.`;
        } else if (action === 'Hold' && allocDelta < -10) {
          action = 'Trim';
          reason = `Overweight vs optimal allocation (${Math.round(valuePct)}% vs ${Math.round(targetPct)}% target). Trim ${Math.round(Math.abs(allocDelta))}% to reduce concentration risk.`;
        }

        // Sector momentum override
        if (action === 'Hold' && sectorInfo) {
          const isTop = topSectors.some((s) => s.sector === sectorInfo.sector);
          const isBottom = bottomSectors.some((s) => s.sector === sectorInfo.sector);
          if (isTop && pnlPct < 0) {
            action = 'Accumulate';
            reason = `${sectorInfo.sector} sector is up ${sectorInfo.avgChange}% today. Your position is underwater — consider averaging down with sector momentum.`;
          } else if (isBottom && pnlPct > 15) {
            action = 'Take Partial Profits';
            reason = `${sectorInfo.sector} sector is down ${Math.abs(sectorInfo.avgChange)}% today. Lock in gains before sector weakness spreads.`;
          }
        }

        // Kelly-based position sizing
        if (action === 'Hold' && sig) {
          const kellyFull = sig.mlWinProb ? kellyFraction(parseInt(sig.mlWinProb) / 100, 1.5) : 0;
          if (kellyFull > 0.15 && valuePct < kellyFull * 100 * 0.5) {
            action = 'Accumulate';
            const suggestedShares = Math.max(1, Math.floor((kellyFull * totalValue) / currentPrice));
            reason = `Kelly criterion suggests ${Math.round(kellyFull * 100)}% allocation but you hold ${Math.round(valuePct)}%. Consider adding ~${suggestedShares} shares.`;
          } else if (kellyFull < 0.05 && valuePct > 10) {
            action = 'Reduce';
            reason = `Kelly criterion suggests <5% allocation but you hold ${Math.round(valuePct)}%. Consider reducing to limit downside.`;
          }
        }

        // Profit taking
        if (action === 'Hold' && pnlPct > 30) {
          action = 'Take Partial Profits';
          reason = `Position is up ${pnlPct.toFixed(1)}% — strong gains. Lock in some profits while letting the rest ride.`;
        }

        // Relevant news impact
        const tickerNews = relevantNews.filter((a) => (a.ticker || a.symbol || '').toUpperCase() === h.ticker.toUpperCase());
        if (tickerNews.length > 0 && action === 'Hold') {
          action = 'Monitor';
          reason = `${tickerNews[0].headline || tickerNews[0].title || ''} — keep an eye on this position.`;
        }

        // Bear market defense
        if (nseDirection === 'bearish' && h.market === 'NSE' && action === 'Hold' && pnlPct < -15) {
          action = 'Reduce';
          reason = `NSE is bearish and this position is down ${pnlPct.toFixed(1)}%. Consider reducing exposure to preserve capital until market recovers.`;
        }
      }
      return {
        ticker: h.ticker, name: h.name || h.ticker, action, reason,
        pnlPct: `${pnlPct.toFixed(1)}%`, allocation: `${Math.round(valuePct)}%`,
        targetAllocation: optTarget != null ? `${Math.round(optTarget)}%` : (valuePct > 25 ? '15-20%' : valuePct < 5 ? '5-15%' : 'Adequate'),
      };
    });

    // ── Risk assessment ──
    const sellRecs = recommendations.filter((r) => r.action === 'Reduce' || r.action === 'Trim' || r.action === 'Take Partial Profits').length;
    const buyRecs = recommendations.filter((r) => r.action === 'Accumulate').length;
    let riskAssessment = 'Low — portfolio is well-positioned for current market conditions';
    if (portfolioVar) {
      riskAssessment = `VaR 95%: ${portfolioVar.var95}% | VaR 99%: ${portfolioVar.var99}% | CVaR: ${portfolioVar.cvar95}%. `;
      riskAssessment += portfolioVar.var95 > 8 ? 'High downside risk — consider defensive positioning.' : portfolioVar.var95 > 4 ? 'Moderate downside risk — maintain diversified holdings.' : 'Low downside risk — portfolio is resilient.';
    }
    if (nseDirection === 'bearish' || globalDirection === 'bearish') {
      riskAssessment += ` Bearish market conditions — ${sellRecs} positions flagged for review.`;
    }
    if (sellRecs > holdings.length / 2) {
      riskAssessment += ` High — ${sellRecs} of ${holdings.length} positions need action.`;
    }

    // ── Build market context summary ──
    const marketContext = {
      indices: { nse: nseIndices.slice(0, 4), global: globalIndices.slice(0, 4) },
      direction: { nse: nseDirection, global: globalDirection },
      nseVolatility: nseVolatility > 1.5 ? 'High' : nseVolatility > 0.5 ? 'Moderate' : 'Low',
      topSectors: topSectors.map((s) => ({ name: s.sector, change: s.change, avgChange: s.avgChange })),
      bottomSectors: bottomSectors.map((s) => ({ name: s.sector, change: s.change, avgChange: s.avgChange })),
      relevantNews: relevantNews.map((a) => ({ headline: a.headline || a.title || '', source: a.source || '', date: a.date || a.publishedAt || '' })),
      fxRate,
    };

    res.json({
      success: true,
      advice: {
        summary: `Analyzed ${holdings.length} holdings across ${sectorCount} sectors. NSE: ${nseDirection.toUpperCase()} (${nseAdvancers}/${nseIndices.length} indices up). Global: ${globalDirection.toUpperCase()}. ${divMessage}. ${buyRecs} buy opportunities, ${sellRecs} positions needing review.`,
        recommendations,
        diversification: { score: divScore, message: divMessage },
        riskAssessment,
        marketContext,
        portfolioVar,
        efficientFrontier: optWeights ? Object.fromEntries(optWeights) : null,
      },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Error generating portfolio advice:', err.message);
    res.status(500).json({ error: 'Failed to generate portfolio advice' });
  }
});

// ── AI Portfolio Rebalance (by userId) ──
app.post('/api/ai/portfolio-rebalance', async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const [holdingsRes, connections] = await Promise.all([
      pool.query(`SELECT ticker, name, shares, avg_cost, current_price, sector, market FROM portfolio_holdings WHERE user_id = $1`, [userId]),
      brokerService.getConnections(userId).catch(() => []),
    ]);
    const stockHoldings = holdingsRes.rows.map(r => ({ ticker: r.ticker, name: r.name, shares: r.shares, avgCost: r.avg_cost, currentPrice: r.current_price, sector: r.sector, market: r.market }));
    const brokerVirtualHoldings = [];
    const seen = new Set();
    for (const c of connections) {
      const cfg = c.config || {};
      const seenKey = `${cfg.accountId || ''}|${cfg.server || ''}`;
      if (seenKey !== '|') {
        if (seen.has(seenKey)) continue;
        seen.add(seenKey);
      }
      const snap = c.latest_snapshot;
      const equity = parseFloat(snap?.equity ?? c.account_info?.equity);
      const balance = parseFloat(snap?.balance ?? c.account_info?.balance);
      if (!isNaN(equity) && equity > 0) {
        brokerVirtualHoldings.push({
          ticker: c.account_name || 'Broker Account',
          name: c.account_name || 'Broker Account',
          shares: 1,
          avgCost: balance || equity,
          currentPrice: equity,
          sector: 'Broker',
          market: 'Global',
        });
      }
    }
    const holdings = [...stockHoldings, ...brokerVirtualHoldings];
    if (holdings.length === 0) {
      return res.json({ success: true, advice: { summary: 'No holdings found. Start building your portfolio by adding positions.', recommendations: [], diversification: { score: 0, message: 'No positions yet' }, riskAssessment: 'None' }, timestamp: new Date().toISOString() });
    }
    const signals = await generateSignals().catch(() => []);
    const signalMap = {};
    signals.forEach(s => { signalMap[s.ticker] = s; });
    const sectors = {};
    let totalValue = 0;
    holdings.forEach(h => {
      const val = (parseFloat(h.shares) || 0) * (parseFloat(h.currentPrice) || parseFloat(h.avgCost) || 0);
      totalValue += val;
      sectors[h.sector || 'Other'] = (sectors[h.sector || 'Other'] || 0) + val;
    });
    const sectorCount = Object.keys(sectors).length;
    let maxSectorPct = 0;
    Object.values(sectors).forEach(v => { const pct = (v / totalValue) * 100; if (pct > maxSectorPct) maxSectorPct = pct; });
    let divScore = 100, divMessage = 'Well diversified';
    if (sectorCount < 2) { divScore = 30; divMessage = 'Heavily concentrated — consider adding positions in other sectors'; }
    else if (maxSectorPct > 60) { divScore = 50; divMessage = `Overconcentrated in one sector (${Math.round(maxSectorPct)}%) — consider rebalancing`; }
    else if (sectorCount < 3) { divScore = 65; divMessage = 'Moderate diversification — adding 1-2 more sectors would reduce risk'; }
    const recommendations = holdings.map(h => {
      const isBroker = h.sector === 'Broker';
      const sig = isBroker ? null : signalMap[h.ticker];
      const currentPrice = parseFloat(h.currentPrice) || parseFloat(h.avgCost) || 0;
      const cost = parseFloat(h.avgCost) || 0;
      const shares = parseFloat(h.shares) || 0;
      const value = currentPrice * shares;
      const pnlPct = cost > 0 ? ((currentPrice - cost) / cost * 100).toFixed(1) : '0.0';
      let action = 'Hold', reason = 'In-line with portfolio targets';
      if (isBroker) {
        reason = `Broker account — overall ${parseFloat(pnlPct) >= 0 ? 'profit' : 'loss'} of ${Math.abs(parseFloat(pnlPct)).toFixed(1)}%. Manage positions within the broker platform.`;
      } else if (sig) {
        if (sig.signal === 'Strong Buy' || sig.signal === 'Buy') { action = 'Accumulate'; reason = `${sig.signal} rating. ${sig.reason || ''}`; }
        else if (sig.signal === 'Sell' || sig.signal === 'Strong Sell') { action = 'Reduce'; reason = `${sig.signal} rating. ${sig.reason || 'Consider cutting losses'}`; }
      }
      const valuePct = totalValue > 0 ? (value / totalValue * 100) : 0;
      if (!isBroker && valuePct > 30) { action = 'Trim'; reason = `Position is ${Math.round(valuePct)}% of portfolio — consider trimming`; }
      if (!isBroker && parseFloat(pnlPct) > 25 && action === 'Hold') { action = 'Take Partial Profits'; reason = `Position is up ${pnlPct}% — consider taking some profits`; }
      return { ticker: h.ticker, name: h.name || h.ticker, action, reason, pnlPct: `${pnlPct}%`, allocation: `${Math.round(valuePct)}%`, targetAllocation: valuePct > 25 ? '15-25%' : valuePct < 5 ? '5-15%' : 'Adequate' };
    });
    const sellRecs = recommendations.filter(r => r.action === 'Reduce' || r.action === 'Trim' || r.action === 'Take Partial Profits').length;
    res.json({
      success: true,
      advice: {
        summary: `Analyzed ${holdings.length} holdings across ${sectorCount} sectors. ${divMessage}. ${sellRecs > 0 ? `${sellRecs} positions may need attention.` : 'Portfolio is well-positioned.'}`,
        recommendations,
        diversification: { score: divScore, message: divMessage },
        riskAssessment: sellRecs > holdings.length / 2 ? 'High' : sellRecs > 0 ? 'Moderate' : 'Low',
      },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Error generating portfolio rebalance:', err.message);
    res.status(500).json({ error: 'Failed to generate rebalancing advice' });
  }
});

app.get('/api/market/pulse', async (req, res) => {
  try {
    const [nseIndices, globalIndices, sectors] = await Promise.all([
      indicesService.getNseIndices().catch(() => []),
      indicesService.getGlobalIndices().catch(() => []),
      indicesService.getSectorPerformance().catch(() => indicesService.getSyntheticSectors()),
    ]);

    // Derive sentiment from index and sector movements (fast, no signal generation)
    function calcSentimentFromIndices(idxList, sectorList) {
      const idxPositive = idxList.filter(i => i.isPositive).length;
      const idxTotal = idxList.length || 1;
      const idxRatio = idxTotal > 0 ? (idxPositive / idxTotal) : 0.5;
      const secPositive = sectorList.filter(s => s.avgChange >= 0).length;
      const secTotal = sectorList.length || 1;
      const secRatio = secTotal > 0 ? (secPositive / secTotal) : 0.5;
      const combined = (idxRatio * 0.4 + secRatio * 0.6);
      const score = Math.round(combined * 100);
      let label = 'Neutral';
      if (score >= 65) label = 'Bullish';
      else if (score <= 40) label = 'Bearish';
      else if (score >= 55) label = 'Slightly Bullish';
      else label = 'Slightly Bearish';
      return { label, score, idxPositive, idxTotal };
    }

    const nseSentiment = calcSentimentFromIndices(nseIndices, sectors);
    const globalSentiment = calcSentimentFromIndices(globalIndices, sectors);

    const topSector = sectors.length > 0 ? sectors[0] : null;
    const nseIdx = nseIndices.find(i => i.name?.includes('20')) || nseIndices[0];
    const spIdx = globalIndices.find(i => i.name?.includes('S&P')) || globalIndices[0];

    const parts = [];
    if (nseIdx) parts.push(`NSE 20 at ${nseIdx.value} (${nseIdx.change})`);
    if (spIdx) parts.push(`S&P 500 at ${spIdx.value} (${spIdx.change})`);
    if (topSector) parts.push(`${topSector.sector} leading with ${topSector.change}%`);
    parts.push('Total tracked across NSE & Global markets');
    const summary = parts.join('. ') + '.';

    res.json({
      nse: nseSentiment,
      global: globalSentiment,
      summary,
      indices: { nse: nseIdx, sp500: spIdx },
      topSector: topSector ? { name: topSector.sector, change: topSector.change } : null,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Error fetching market pulse:', err.message);
    res.json({
      nse: { label: 'Neutral', score: 50, buys: 0, sells: 0, total: 0 },
      global: { label: 'Neutral', score: 50, buys: 0, sells: 0, total: 0 },
      summary: 'Mixed activity across markets.',
      timestamp: new Date().toISOString(),
    });
  }
});



app.get('/api/holdings', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const { rows } = await pool.query(
      `SELECT id, user_id, ticker, name, shares, avg_cost, current_price, sector, market, broker_connection_id, broker_profit, created_at, updated_at
       FROM portfolio_holdings WHERE user_id = $1 ORDER BY ticker`,
      [userId]
    );
    const fxRates = await fxService.getRates().catch(() => ({ USDKES: 130 }));
    const fxRate = fxRates.USDKES || 130;
    // African book = every African exchange we cover; everything else is Global.
    const AFRICAN_MARKETS = new Set(['NSE', 'NGX', 'JSE', 'GSE', 'BRVM']);
    const MARKET_CURRENCY = { NSE: 'KES', NGX: 'NGN', JSE: 'ZAR', GSE: 'GHS', Global: 'USD' };
    const toKes = (v, market) => {
      if (!v) return 0;
      const cur = MARKET_CURRENCY[market] || 'USD';
      if (cur === 'KES') return v;
      if (cur === 'NGN') return fxRates.USDNGN ? v * (fxRate / fxRates.USDNGN) : v;
      if (cur === 'ZAR') return fxRates.USDZAR ? v * (fxRate / fxRates.USDZAR) : v;
      if (cur === 'GHS') return fxRates.USDGHS ? v * (fxRate / fxRates.USDGHS) : v;
      return v * fxRate;
    };
    let africanValueKes = 0, globalValue = 0;
    const enrichedRows = [];
    // Deduplicate: if broker-synced holding exists for a ticker, exclude manual one
    const brokerTickers = new Set(rows.filter(r => r.broker_connection_id > 0).map(r => r.ticker));
    let deduplicatedRows = rows.filter(r => r.broker_connection_id > 0 || !brokerTickers.has(r.ticker));

    // Broker-synced holdings are shown in the portfolio. The MT5 WebTrader scrape fix
    // (visibility check in mt5Service.js) ensures only real open positions are returned,
    // so stale entries like HEINEKEN/HSBC won't appear after the next sync.

    // Fetch live prices in parallel for non-broker holdings
    const livePrices = await Promise.allSettled(deduplicatedRows.map(r =>
      r.broker_connection_id > 0
        ? Promise.resolve(parseFloat(r.current_price) || parseFloat(r.avg_cost) || 0)
        : getLivePrice(r.market, r.ticker)
    ));

    deduplicatedRows.forEach((r, i) => {
      const isBroker = r.broker_connection_id > 0;
      const lp = livePrices[i].status === 'fulfilled' ? livePrices[i].value : null;
      const livePrice = lp || parseFloat(r.current_price) || parseFloat(r.avg_cost) || 0;
      const avgC = parseFloat(r.avg_cost) || 0;
      const shares = parseFloat(r.shares) || 0;
      const val = livePrice * shares;
      const brokerPnl = parseFloat(r.broker_profit);
      const pnl = isBroker && !isNaN(brokerPnl) ? brokerPnl : (val - (avgC * shares));
      const pnlCost = isBroker && !isNaN(brokerPnl) && avgC > 0 && shares > 0
        ? (avgC * shares)
        : (avgC * shares);
      const pnlPct = (isBroker && !isNaN(brokerPnl) && pnlCost > 0)
        ? (brokerPnl / pnlCost * 100)
        : (avgC > 0 ? ((livePrice - avgC) / avgC * 100) : 0);
      if (AFRICAN_MARKETS.has(r.market)) africanValueKes += toKes(val, r.market);
      else globalValue += val;
      enrichedRows.push({
        ...r,
        currency: MARKET_CURRENCY[r.market] || 'USD',
        current_price: String(livePrice.toFixed(2)),
        live_price: String(livePrice.toFixed(2)),
        value: String(val.toFixed(2)),
        value_kes: String(toKes(val, r.market).toFixed(2)),
        pnl: String(pnl.toFixed(2)),
        pnl_percent: String(pnlPct.toFixed(1)),
        is_positive: pnl >= 0,
      });
    });
    const combinedValueKes = africanValueKes + globalValue * fxRate;
    res.json({ holdings: enrichedRows, fxRate, fxRates, combinedValueKes: Math.round(combinedValueKes * 100) / 100 });
  } catch (err) {
    console.error('Error fetching holdings:', err.message);
    res.status(500).json({ error: 'Failed to fetch holdings' });
  }
});

app.post('/api/holdings', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const { userId, ticker, name, shares, avgCost, sector, market } = req.body;
    if (!userId || !ticker || !shares || !avgCost) {
      return res.status(400).json({ error: 'userId, ticker, shares, and avgCost are required' });
    }
    const result = await pool.query(
      `INSERT INTO portfolio_holdings (user_id, ticker, name, shares, avg_cost, sector, market, broker_connection_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
       ON CONFLICT (user_id, ticker, broker_connection_id) DO UPDATE SET shares = $4, avg_cost = $5, name = $3, sector = $6, market = $7
       RETURNING *`,
      [userId, ticker.toUpperCase(), name || ticker.toUpperCase(), parseFloat(shares), parseFloat(avgCost), sector || 'Other', market || 'NSE']
    );
    snapshotPortfolioValue(userId).catch(() => {});
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error adding holding:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.put('/api/holdings/:id', authenticateToken, requireResourceOwner('portfolio_holdings'), async (req, res) => {
  try {
    const { ticker, name, shares, avgCost, sector, market } = req.body;
    const result = await pool.query(
      `UPDATE portfolio_holdings SET ticker = $1, name = $2, shares = $3, avg_cost = $4, sector = $5, market = $6, updated_at = NOW()
       WHERE id = $7 AND broker_connection_id = 0 RETURNING *`,
      [ticker.toUpperCase(), name || ticker.toUpperCase(), parseFloat(shares), parseFloat(avgCost), sector || 'Other', market || 'NSE', req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Holding not found or is broker-synced' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating holding:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.delete('/api/holdings/:id', authenticateToken, requireResourceOwner('portfolio_holdings'), async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM portfolio_holdings WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Holding not found' });
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting holding:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/holdings/bulk', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const { userId, holdings } = req.body;
    if (!userId || !holdings || !Array.isArray(holdings) || holdings.length === 0) {
      return res.status(400).json({ error: 'userId and holdings array are required' });
    }
    const results = [];
    for (const h of holdings) {
      if (!h.ticker || !h.shares || !h.avgCost) continue;
      const result = await pool.query(
        `INSERT INTO portfolio_holdings (user_id, ticker, name, shares, avg_cost, sector, market, broker_connection_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
         ON CONFLICT (user_id, ticker, broker_connection_id) DO UPDATE SET shares = $4, avg_cost = $5, name = $3, sector = $6, market = $7
         RETURNING *`,
        [userId, h.ticker.toUpperCase(), h.name || h.ticker.toUpperCase(), parseFloat(h.shares), parseFloat(h.avgCost), h.sector || 'Other', h.market || 'NSE']
      );
      results.push(result.rows[0]);
    }
    snapshotPortfolioValue(userId).catch(() => {});
    res.status(201).json({ imported: results.length });
  } catch (error) {
    console.error('Error bulk importing holdings:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/notifications', authenticateToken, requireOwnership, async (req, res) => {
  try {
    // Ownership: resolve to the authenticated user (admins may query any id).
    const requestedUserId = req.query.userId;
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'super_admin';
    const userId = requestedUserId || req.user?.id;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    // 'nse_report' notifications are detector output for admin operations
    // (approve/reject auto-parsed filings, manual upload of unparseable PDFs).
    // They are admin-use-only, so they are excluded from the user-facing bell.
    const result = await pool.query(
      `SELECT id, title, body, type, read, link, created_at
       FROM notifications WHERE user_id = $1 AND type <> 'nse_report'
       ORDER BY created_at DESC LIMIT 50`,
      [userId]
    );
    // Unread must be a real COUNT over all rows, not just the first 50 —
    // otherwise users with more than 50 notifications see an undercount.
    const unreadRes = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM notifications WHERE user_id = $1 AND read = false AND type <> \'nse_report\'',
      [userId]
    );
    res.json({ notifications: result.rows, unread: unreadRes.rows[0].cnt });
  } catch (err) {
    console.error('Error fetching notifications:', err.message);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

// ── Web Push subscriptions ─────────────────────────────────────────────
app.get('/api/push/vapid-key', (req, res) => {
  const publicKey = process.env.VAPID_PUBLIC_KEY || '';
  res.json({ publicKey });
});

app.post('/api/push/subscribe', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const { userId, subscription, prefs } = req.body;
    if (!userId || !subscription) {
      return res.status(400).json({ error: 'userId and subscription are required' });
    }
    const { subscribe } = require('./pushService');
    const saved = await subscribe({ userId, subscription, prefs });
    if (saved.error) return res.status(400).json({ error: saved.error });
    res.json({ ok: true, subscriptionId: saved.id });
  } catch (err) {
    console.error('Error subscribing to push:', err.message);
    res.status(500).json({ error: 'Failed to subscribe to push' });
  }
});

app.post('/api/push/unsubscribe', authenticateToken, requireOwnership, async (req, res) => {
  try {
    const { userId, endpoint } = req.body;
    if (!userId || !endpoint) {
      return res.status(400).json({ error: 'userId and endpoint are required' });
    }
    const { unsubscribe } = require('./pushService');
    const result = await unsubscribe({ userId, endpoint });
    res.json({ ok: true, removed: result.removed });
  } catch (err) {
    console.error('Error unsubscribing from push:', err.message);
    res.status(500).json({ error: 'Failed to unsubscribe from push' });
  }
});

app.post('/api/market/quotes', marketDataLimiter, optionalTokenOrApiKey, async (req, res) => {
  try {
    const { symbols } = req.body;
    if (!symbols || !Array.isArray(symbols) || symbols.length === 0) {
      return res.status(400).json({ error: 'symbols array is required' });
    }
    const quotes = await getQuotesBatch(symbols);
    // Provider meta.marketState is unreliable for NSE; derive from exchange hours.
    const enriched = {};
    for (const sym of symbols) {
      const q = quotes[sym];
      if (!q) continue;
      const market = sym.startsWith('NSE:') ? 'NSE' : 'Global';
      // NSE: derive from exchange hours (provider marketState is unreliable for NSE).
      // Global: trust the provider (Yahoo) marketState which handles holidays & extended sessions.
      const marketState = market === 'NSE'
        ? (isMarketOpen('NSE').open ? 'REGULAR' : 'CLOSED')
        : (q.marketState || 'CLOSED');
      enriched[sym] = { ...q, marketState };
    }
    res.json({ quotes: enriched });
  } catch (error) {
    console.error('Error fetching batch quotes:', error);
    res.status(500).json({ error: 'Failed to fetch quotes' });
  }
});



app.get('/api/paper/account', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    let { rows } = await pool.query('SELECT * FROM paper_accounts WHERE user_id = $1', [userId]);
    if (rows.length === 0 || rows[0].initial_capital === null) {
      if (rows.length > 0) {
        await pool.query('DELETE FROM paper_accounts WHERE user_id = $1', [userId]);
      }
      return res.json({ account: null, positions: [], marketStatus: { nse: isMarketOpen('NSE'), global: isMarketOpen('Global') } });
    }
    const account = rows[0];
    const pos = await pool.query(
      'SELECT id, ticker, name, shares, avg_cost, market, sector FROM paper_positions WHERE user_id = $1 ORDER BY ticker',
      [userId]
    );
    const positions = pos.rows;
    const fxRate = await getFxRate();

    // Fetch live prices in parallel
    const livePrices = await Promise.all(positions.map(p =>
      getLivePrice(p.market, p.ticker).then(price => price || parseFloat(p.avg_cost))
    ));

    let nsePortfolioValue = parseFloat(account.cash_balance);
    let usdPortfolioValue = parseFloat(account.cash_balance_usd);
    const enrichedPositions = [];
    for (let i = 0; i < positions.length; i++) {
      const p = positions[i];
      const livePrice = livePrices[i];
      const val = livePrice * parseFloat(p.shares);
      const cost = parseFloat(p.avg_cost) * parseFloat(p.shares);
      const pnl = val - cost;
      const pnlPct = cost > 0 ? ((val - cost) / cost * 100) : 0;
      if (p.market === 'NSE') nsePortfolioValue += val;
      else usdPortfolioValue += val;
      enrichedPositions.push({
        id: p.id, ticker: p.ticker, name: p.name,
        shares: parseFloat(p.shares),
        avgCost: String(parseFloat(p.avg_cost).toFixed(4)),
        currentPrice: String(livePrice.toFixed(2)),
        value: String(val.toFixed(2)),
        pnl: String(pnl.toFixed(2)),
        pnlPercent: String(pnlPct.toFixed(1)),
        market: p.market, sector: p.sector,
      });
    }
    const combinedValue = nsePortfolioValue + usdPortfolioValue * fxRate;
    const initialCombined = parseFloat(account.initial_capital) + parseFloat(account.initial_capital_usd) * fxRate;
    const totalReturn = combinedValue - initialCombined;
    const totalReturnPct = initialCombined > 0 ? (totalReturn / initialCombined * 100) : 0;
    res.json({
      account: {
        cashBalance: parseFloat(account.cash_balance),
        cashBalanceUsd: parseFloat(account.cash_balance_usd),
        initialCapital: parseFloat(account.initial_capital),
        initialCapitalUsd: parseFloat(account.initial_capital_usd),
        totalFeesPaid: parseFloat(account.total_fees_paid || 0),
        totalFeesPaidUsd: parseFloat(account.total_fees_paid_usd || 0),
        cashBalanceKes: parseFloat(account.cash_balance),
        initialCapitalKes: parseFloat(account.initial_capital),
        totalFeesPaidKes: parseFloat(account.total_fees_paid || 0),
        nsePortfolioValue: Math.round(nsePortfolioValue * 100) / 100,
        usdPortfolioValue: Math.round(usdPortfolioValue * 100) / 100,
        combinedValue: Math.round(combinedValue * 100) / 100,
        portfolioValue: Math.round(combinedValue * 100) / 100,
        totalReturn: Math.round(totalReturn * 100) / 100,
        totalReturnPercent: Math.round(totalReturnPct * 100) / 100,
        fxRate,
      },
      positions: enrichedPositions,
      marketStatus: {
        nse: isMarketOpen('NSE'),
        global: isMarketOpen('Global'),
      },
    });
  } catch (err) {
    console.error('Error fetching paper account:', err.message);
    res.status(500).json({ error: 'Failed to fetch paper account' });
  }
});

app.post('/api/paper/account/init', async (req, res) => {
  try {
    const { userId, initialCapitalUsd } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const existing = await pool.query('SELECT id FROM paper_accounts WHERE user_id = $1', [userId]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: 'Account already exists. Use reset to reinitialize.' });
    }
    const usdAmount = Math.min(100000, Math.max(10000, parseFloat(initialCapitalUsd) || 10000));
    const kesAmount = usdAmount * USD_TO_KES_RATE;
    const { rows } = await pool.query(
      `INSERT INTO paper_accounts (user_id, cash_balance, initial_capital, cash_balance_usd, initial_capital_usd)
       VALUES ($1, $2, $2, $3, $3) RETURNING *`,
      [userId, kesAmount, usdAmount]
    );
    res.json({ account: rows[0] });
  } catch (err) {
    console.error('Error initializing paper account:', err.message);
    res.status(500).json({ error: 'Failed to initialize paper account' });
  }
});

function interpolateValue(snapshots, targetDate) {
  if (snapshots.length === 0) return null;
  const target = targetDate.getTime();
  let before = null, after = null;
  for (const s of snapshots) {
    const t = new Date(s.snapshot_date).getTime();
    if (t <= target) before = { val: parseFloat(s.total_value), time: t };
    if (t >= target && !after) after = { val: parseFloat(s.total_value), time: t };
  }
  if (!before && !after) return null;
  if (!before) return after.val;
  if (!after) return before.val;
  if (before.time === after.time) return before.val;
  const ratio = (target - before.time) / (after.time - before.time);
  return before.val + (after.val - before.val) * ratio;
}

function formatDateLabel(date, days) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (days <= 30) return months[date.getMonth()] + ' ' + date.getDate();
  return months[date.getMonth()];
}

function normalizeTrade(t) {
  const price = parseFloat(t.price) || 0;
  const shares = parseFloat(t.shares) || 0;
  const commission = parseFloat(t.commission) || 0;
  const fees = parseFloat(t.fees) || 0;
  const totalValue = parseFloat(t.total_value) || (price * shares);
  return {
    id: t.id, ticker: t.ticker, name: t.name,
    shares, price,
    type: t.type, market: t.market, currency: t.currency || 'KES',
    total_value: totalValue, totalValue,
    commission, fees,
    date: t.created_at ? new Date(t.created_at).toISOString().split('T')[0] : '',
    created_at: t.created_at,
  };
}

app.get('/api/paper/trades', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const { rows } = await pool.query('SELECT * FROM paper_trades WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [userId]);
    res.json(rows.map(normalizeTrade));
  } catch (err) {
    console.error('Error fetching paper trades:', err.message);
    res.status(500).json({ error: 'Failed to fetch trades' });
  }
});

// ── Paper Trading Orders ──
app.post('/api/paper/orders', async (req, res) => {
  try {
    const { userId, ticker, name, shares, type, market, sector } = req.body;
    if (!userId || !ticker || !shares || !type) {
      return res.status(400).json({ error: 'userId, ticker, shares, and type are required' });
    }

    const marketKey = (market || 'NSE') === 'NSE' ? 'NSE' : 'Global';
    const status = isMarketOpen(marketKey === 'NSE' ? 'NSE' : 'Global');
    if (!status.open) {
      return res.status(400).json({ error: `${marketKey} market is currently ${status.label}. Trading is only allowed during market hours (${status.openTime} - ${status.closeTime}).` });
    }

    // Look up live price (fast timeout — synthetic fallback is fine for paper trading)
    const livePrice = await Promise.race([
      getLivePrice(market || 'NSE', ticker),
      new Promise(resolve => setTimeout(() => resolve(null), 1000)),
    ]);
    if (!livePrice || livePrice <= 0) {
      return res.status(400).json({ error: 'Could not fetch current price for ' + ticker });
    }

    const shareQty = parseFloat(shares);
    const totalValue = livePrice * shareQty;
    const isNse = (market || 'NSE') === 'NSE';
    const currency = isNse ? 'KES' : 'USD';

    // Get account
    const acctRows = await pool.query('SELECT * FROM paper_accounts WHERE user_id = $1', [userId]);
    if (acctRows.rows.length === 0) {
      return res.status(400).json({ error: 'No paper account. Start trading first.' });
    }
    const account = acctRows.rows[0];

    if (type === 'buy') {
      const available = isNse ? parseFloat(account.cash_balance) : parseFloat(account.cash_balance_usd);
      if (totalValue > available) {
        return res.status(400).json({ error: `Insufficient ${currency} balance. Need ${currency} ${totalValue.toFixed(2)} but have ${currency} ${available.toFixed(2)}` });
      }
    } else if (type === 'sell') {
      // Check position
      const posRows = await pool.query(
        'SELECT shares FROM paper_positions WHERE user_id = $1 AND ticker = $2 AND market = $3',
        [userId, ticker, market || 'NSE']
      );
      const heldShares = posRows.rows.length > 0 ? parseFloat(posRows.rows[0].shares) : 0;
      if (shareQty > heldShares) {
        return res.status(400).json({ error: `Not enough shares. You hold ${heldShares} shares of ${ticker}.` });
      }
    }

    const commission = totalValue * 0.01;
    const fees = totalValue * 0.001;
    const netAmount = totalValue + commission + fees;

    // Create trade record
    const tradeResult = await pool.query(
      `INSERT INTO paper_trades (user_id, ticker, name, shares, price, type, market, sector, currency, total_value, commission, fees)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [userId, ticker, name || ticker, shareQty, livePrice, type, market || 'NSE', sector || 'Other', currency, totalValue, commission, fees]
    );

    if (type === 'buy') {
      // Deduct from cash
      if (isNse) {
        await pool.query('UPDATE paper_accounts SET cash_balance = cash_balance - $1, total_fees_paid = total_fees_paid + $2 + $3 WHERE user_id = $4',
          [netAmount, commission, fees, userId]);
      } else {
        await pool.query('UPDATE paper_accounts SET cash_balance_usd = cash_balance_usd - $1, total_fees_paid_usd = total_fees_paid_usd + $2 + $3 WHERE user_id = $4',
          [netAmount, commission, fees, userId]);
      }
      // Upsert position (check first, then insert or update)
      const existingPos = await pool.query(
        'SELECT id, shares, avg_cost FROM paper_positions WHERE user_id = $1 AND ticker = $2 AND market = $3',
        [userId, ticker, market || 'NSE']
      );
      if (existingPos.rows.length > 0) {
        const oldShares = parseFloat(existingPos.rows[0].shares);
        const oldAvgCost = parseFloat(existingPos.rows[0].avg_cost);
        const newAvgCost = (oldAvgCost * oldShares + livePrice * shareQty) / (oldShares + shareQty);
        await pool.query(
          'UPDATE paper_positions SET shares = shares + $1, avg_cost = $2, name = $3, sector = $4 WHERE id = $5',
          [shareQty, newAvgCost, name || ticker, sector || 'Other', existingPos.rows[0].id]
        );
      } else {
        await pool.query(
          'INSERT INTO paper_positions (user_id, ticker, name, shares, avg_cost, market, sector) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [userId, ticker, name || ticker, shareQty, livePrice, market || 'NSE', sector || 'Other']
        );
      }
    } else {
      // Add proceeds to cash
      const proceeds = totalValue - commission - fees;
      if (isNse) {
        await pool.query('UPDATE paper_accounts SET cash_balance = cash_balance + $1, total_fees_paid = total_fees_paid + $2 + $3 WHERE user_id = $4',
          [proceeds, commission, fees, userId]);
      } else {
        await pool.query('UPDATE paper_accounts SET cash_balance_usd = cash_balance_usd + $1, total_fees_paid_usd = total_fees_paid_usd + $2 + $3 WHERE user_id = $4',
          [proceeds, commission, fees, userId]);
      }
      // Reduce position
      const existingPos = await pool.query(
        'SELECT shares FROM paper_positions WHERE user_id = $1 AND ticker = $2 AND market = $3',
        [userId, ticker, market || 'NSE']
      );
      const remainingShares = existingPos.rows.length > 0 ? parseFloat(existingPos.rows[0].shares) - shareQty : 0;
      if (remainingShares <= 0) {
        await pool.query('DELETE FROM paper_positions WHERE user_id = $1 AND ticker = $2 AND market = $3', [userId, ticker, market || 'NSE']);
      } else {
        await pool.query('UPDATE paper_positions SET shares = $1 WHERE user_id = $2 AND ticker = $3 AND market = $4',
          [remainingShares, userId, ticker, market || 'NSE']);
      }
    }

    // Get updated account
    const updatedAcct = await pool.query('SELECT * FROM paper_accounts WHERE user_id = $1', [userId]);
    const ua = updatedAcct.rows[0];
    snapshotPortfolioValue(userId).catch(() => {});

    res.status(201).json({
      trade: {
        ticker, shares: shareQty, price: livePrice,
        type, totalValue, commission, fees, currency,
      },
      cashBalance: parseFloat(ua.cash_balance),
      cashBalanceUsd: parseFloat(ua.cash_balance_usd),
    });
  } catch (error) {
    console.error('Error placing paper order:', error.message);
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.get('/api/paper/statement', requireOwnership, async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const acctRows = await pool.query('SELECT * FROM paper_accounts WHERE user_id = $1', [userId]);
    if (acctRows.rows.length === 0) {
      return res.status(404).json({ error: 'No paper account found. Start trading first.' });
    }
    const account = acctRows.rows[0];
    const trades = await pool.query('SELECT * FROM paper_trades WHERE user_id = $1 ORDER BY created_at ASC', [userId]);
    const positions = await pool.query('SELECT * FROM paper_positions WHERE user_id = $1', [userId]);
    const totalTrades = trades.rows.length;
    const buyTrades = trades.rows.filter(t => t.type === 'buy').length;
    const sellTrades = trades.rows.filter(t => t.type === 'sell').length;
    const kesTrades = trades.rows.filter(t => t.currency === 'KES' || t.market === 'NSE');
    const usdTrades = trades.rows.filter(t => t.currency === 'USD' || t.market !== 'NSE');
    const totalCommissionKes = kesTrades.reduce((s, t) => s + parseFloat(t.commission || 0), 0);
    const totalFeesKes = kesTrades.reduce((s, t) => s + parseFloat(t.fees || 0), 0);
    const totalCommissionUsd = usdTrades.reduce((s, t) => s + parseFloat(t.commission || 0), 0);
    const totalFeesUsd = usdTrades.reduce((s, t) => s + parseFloat(t.fees || 0), 0);
    // FIFO realized P&L: match sold shares against earliest open lots
    const lots = {};
    let realizedPnlKes = 0, realizedPnlUsd = 0;
    for (const t of trades.rows) {
      const market = t.market || (t.currency === 'KES' ? 'NSE' : 'Global');
      const key = `${t.ticker}:${market}`;
      if (t.type === 'buy') {
        lots[key] = lots[key] || [];
        lots[key].push({ shares: parseFloat(t.shares), price: parseFloat(t.price) });
      } else if (t.type === 'sell') {
        let remaining = parseFloat(t.shares);
        const queue = lots[key] || [];
        while (remaining > 1e-9 && queue.length > 0) {
          const lot = queue[0];
          const use = Math.min(remaining, lot.shares);
          const pnl = (parseFloat(t.price) - lot.price) * use;
          if (t.currency === 'USD') realizedPnlUsd += pnl; else realizedPnlKes += pnl;
          lot.shares -= use;
          remaining -= use;
          if (lot.shares <= 1e-9) queue.shift();
        }
      }
    }
    const openPositions = [];
    for (const p of positions.rows) {
      const livePrice = await getLivePrice(p.market, p.ticker) || parseFloat(p.avg_cost);
      const value = livePrice * parseFloat(p.shares);
      const cost = parseFloat(p.avg_cost) * parseFloat(p.shares);
      const pnlValue = value - cost;
      const pnlPctVal = cost > 0 ? ((value - cost) / cost * 100) : 0;
      openPositions.push({
        ticker: p.ticker, name: p.name, shares: parseFloat(p.shares),
        avgCost: parseFloat(p.avg_cost),
        currentPrice: livePrice,
        value: value,
        pnl: pnlValue,
        pnlPercent: pnlPctVal,
        market: p.market, sector: p.sector,
      });
    }
    const fxRate = await getFxRate();
    const nsePositionValue = openPositions.filter(p => p.market === 'NSE').reduce((s, p) => s + p.value, 0);
    const usdPositionValue = openPositions.filter(p => p.market !== 'NSE').reduce((s, p) => s + p.value, 0);
    res.json({
      generatedAt: new Date().toISOString(),
      account: {
        cashBalance: parseFloat(account.cash_balance),
        cashBalanceUsd: parseFloat(account.cash_balance_usd),
        initialCapital: parseFloat(account.initial_capital),
        initialCapitalUsd: parseFloat(account.initial_capital_usd),
        totalFeesPaid: parseFloat(account.total_fees_paid || 0),
        totalFeesPaidUsd: parseFloat(account.total_fees_paid_usd || 0),
        cashBalanceKes: parseFloat(account.cash_balance),
        initialCapitalKes: parseFloat(account.initial_capital),
        totalFeesPaidKes: parseFloat(account.total_fees_paid || 0),
      },
      summary: {
        totalTrades, buyTrades, sellTrades, openPositions: openPositions.length,
        totalCommissionKes: Math.round(totalCommissionKes * 100) / 100,
        totalFeesKes: Math.round(totalFeesKes * 100) / 100,
        totalCommissionUsd: Math.round(totalCommissionUsd * 100) / 100,
        totalFeesUsd: Math.round(totalFeesUsd * 100) / 100,
        realizedPnlKes: Math.round(realizedPnlKes * 100) / 100,
        realizedPnlUsd: Math.round(realizedPnlUsd * 100) / 100,
        nsePositionValue: Math.round(nsePositionValue * 100) / 100,
        usdPositionValue: Math.round(usdPositionValue * 100) / 100,
        fxRate,
      },
      trades: trades.rows.slice().reverse().map(normalizeTrade),
      tradeHistory: trades.rows.slice().reverse().map(normalizeTrade),
      openPositions,
    });
  } catch (err) {
    console.error('Error fetching paper statement:', err.message);
    res.status(500).json({ error: 'Failed to fetch statement' });
  }
});

app.post('/api/paper/reset', async (req, res) => {
  try {
    const { userId, initialCapitalUsd } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const capUsd = Math.min(100000, Math.max(10000, parseFloat(initialCapitalUsd) || 10000));
    const capKes = capUsd * USD_TO_KES_RATE;
    await pool.query('DELETE FROM paper_trades WHERE user_id = $1', [userId]);
    await pool.query('DELETE FROM paper_positions WHERE user_id = $1', [userId]);
    await pool.query('DELETE FROM paper_accounts WHERE user_id = $1', [userId]);
    const { rows } = await pool.query(
      `INSERT INTO paper_accounts (user_id, cash_balance, initial_capital, cash_balance_usd, initial_capital_usd)
       VALUES ($1, $2, $2, $3, $3) RETURNING *`,
      [userId, capKes, capUsd]
    );
    res.json({ account: rows[0], message: 'Paper account has been reset' });
  } catch (err) {
    console.error('Error resetting paper account:', err.message);
    res.status(500).json({ error: 'Failed to reset paper account' });
  }
});

app.get('/api/paper/positions', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    const { rows } = await pool.query('SELECT * FROM paper_positions WHERE user_id = $1 ORDER BY ticker', [userId]);
    res.json(rows);
  } catch (err) {
    console.error('Error fetching paper positions:', err.message);
    res.status(500).json({ error: 'Failed to fetch positions' });
  }
});

app.get('/api/financials/:symbol/filings', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase().replace('NSE:', '');
    const limit = parseInt(req.query.limit, 10) || 20;
    const edgarService = require('./edgarService');
    const filings = await edgarService.getFilings(symbol, ['10-K', '10-Q'], limit);
    res.json({ success: true, symbol, filings, count: filings.length });
  } catch (error) {
    console.error('Error fetching SEC filings:', error.message);
    res.status(500).json({ success: false, error: 'Failed to fetch SEC filings' });
  }
});

app.get('/api/financials/:symbol/edgar', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase().replace('NSE:', '');
    const period = req.query.period || 'annual';
    const limit = parseInt(req.query.limit, 10) || 4;
    const report = await getFinancialReport(symbol, period, limit, 'sec-edgar');
    res.json(report);
  } catch (error) {
    console.error('Error fetching EDGAR report:', error.message);
    res.status(500).json({ success: false, error: 'Failed to fetch EDGAR report' });
  }
});

// --- Payment Routes ---
app.post('/api/payments/mpesa-push', async (req, res) => {
  try {
    const { phoneNumber, amount, plan, customerName, userId, durationMonths } = req.body;
    if (!phoneNumber || !amount) {
      return res.status(400).json({ error: 'Phone number and amount required' });
    }
    const cleanedPhone = phoneNumber.replace(/\D/g, '');
    const formattedPhone = cleanedPhone.startsWith('0')
      ? '254' + cleanedPhone.slice(1)
      : cleanedPhone.startsWith('254')
        ? cleanedPhone
        : '254' + cleanedPhone;
    if (!formattedPhone.match(/^254(7\d{8}|1\d{8,9})$/)) {
      return res.status(400).json({ error: 'Invalid Kenyan phone number. Use 07XX XXX XXX, 01XX XXX XXX, or 254XXX XXX XXX.' });
    }
    const result = await payheroService.sendStkPush({
      amount: Math.round(amount),
      phoneNumber: formattedPhone,
      customerName: customerName || 'StocksIntels User',
    });
    await pool.query(
      `INSERT INTO payment_transactions (user_id, amount, currency, provider, phone_number, external_reference, payhero_reference, status, plan_name, duration_months)
       VALUES ($1, $2, 'KES', 'm-pesa', $3, $4, $5, $6, $7, $8)`,
      [userId || null, amount, formattedPhone, result.externalReference, result.reference, result.status.toLowerCase(), plan || null, durationMonths || 1]
    );
    res.json({
      success: true,
      message: 'STK Push sent. Check your phone and enter PIN.',
      reference: result.reference,
      externalReference: result.externalReference,
      checkoutRequestId: result.checkoutRequestId,
    });
  } catch (error) {
    console.error('M-Pesa STK push error:', error.response?.status, JSON.stringify(error.response?.data), error.message, error.stack);
    console.error('[M-Pesa] STK push error:', error.response?.status, JSON.stringify(error.response?.data));
    res.status(500).json({ error: 'Failed to initiate payment. Please try again.' });
  }
});

app.post('/api/payments/callback', async (req, res) => {
  try {
    const callbackData = req.body;
    console.log('PayHero callback received:', JSON.stringify(callbackData));
    const response = callbackData.response || {};
    const reference = response.ExternalReference || response.MerchantRequestID || callbackData.reference || callbackData.external_reference;
    const rawStatus = String(response.Status || callbackData.status || '').toLowerCase();
    const status = rawStatus === 'success' ? 'success'
      : rawStatus === 'failed' ? 'failed'
      : rawStatus === 'cancelled' ? 'failed'
      : 'pending';
    if (reference) {
      await pool.query(
        `UPDATE payment_transactions SET status = $1, callback_data = $2, updated_at = NOW()
         WHERE payhero_reference = $3 OR external_reference = $3`,
        [status, JSON.stringify(callbackData), reference]
      );
      if (status === 'success') {
        const tx = await pool.query(
          'SELECT id, user_id, phone_number, plan_name, duration_months, amount FROM payment_transactions WHERE payhero_reference = $1 OR external_reference = $1',
          [reference]
        );
        if (tx.rows.length > 0) {
          const { id, user_id, phone_number, plan_name, duration_months } = tx.rows[0];
          let targetUserId = user_id;
          if (!targetUserId && phone_number) {
            try {
              const userMatch = await pool.query(
                "SELECT id FROM users WHERE phone_number = $1 OR phone = $1 OR email LIKE $2 LIMIT 1",
                [phone_number, `%${phone_number.slice(-9)}%`]
              );
              if (userMatch.rows.length > 0) targetUserId = userMatch.rows[0].id;
            } catch { }
          }
          if (targetUserId) {
            const tier = (plan_name || 'pro').toLowerCase();
            const months = parseInt(duration_months) || 1;
            // Find plan_id
            const planRes = await pool.query(
              'SELECT id FROM subscription_plans WHERE LOWER(name) = $1 LIMIT 1',
              [tier]
            );
            const planId = planRes.rows[0]?.id || null;
            const startDate = new Date();
            const endDate = new Date(startDate);
            endDate.setMonth(endDate.getMonth() + months);
            // Create subscription record
            const subRes = await pool.query(
              `INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
               VALUES ($1, $2, 'active', $3, $4)
               RETURNING id`,
              [targetUserId, planId, startDate, endDate]
            );
            const subscriptionId = subRes.rows[0]?.id || null;
            // Update user
            await pool.query(
              `UPDATE users SET subscription_tier = $1, subscription_status = 'active', subscription_start_date = $2, subscription_end_date = $3 WHERE id = $4`,
              [tier, startDate, endDate, targetUserId]
            );

            // Auto-generate production API key for the newly subscribed user
            try {
              const newKey = await generateProductionApiKeyForUser(targetUserId);
              console.log(`[CALLBACK] Auto-generated production API key: user=${targetUserId} key_prefix=${newKey.key_prefix}`);
            } catch (keyErr) {
              console.error('[CALLBACK] Failed to auto-generate production API key:', keyErr.message);
            }

            // Link transaction to subscription
            if (subscriptionId) {
              await pool.query(
                'UPDATE payment_transactions SET subscription_id = $1 WHERE id = $2',
                [subscriptionId, id]
              );
            }
            console.log(`Subscription activated: user=${targetUserId} tier=${tier} months=${months} end=${endDate.toISOString()}`);
            await awardCommission(targetUserId, tier);
            // Send receipt email
            try {
              const userRes = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [targetUserId]);
              const { full_name: uName, email: uEmail } = userRes.rows[0] || {};
              if (uEmail) {
                await sendPaymentReceiptEmail(uEmail, {
                  userName: uName,
                  planName: plan_name || 'Pro',
                  amount: parseFloat((tx.rows[0].amount / USD_TO_KES_RATE).toFixed(2)),
                  currency: 'USD',
                  period: months === 12 ? 'yearly' : 'monthly',
                  durationMonths: months,
                  paymentMethod: 'M-Pesa',
                  transactionRef: reference,
                  paidAt: new Date(),
                  startDate,
                  endDate,
                });
              }
            } catch (mailErr) {
              console.error('[RECEIPT] Failed to send receipt email:', mailErr.message);
            }
          }
        }
      }
    }
    res.json({ received: true });
  } catch (error) {
    console.error('Payment callback error:', error.message);
    res.json({ received: true });
  }
});

app.get('/api/payments/status', async (req, res) => {
  try {
    const { reference } = req.query;
    if (!reference) return res.status(400).json({ error: 'Reference required' });
    const tx = await pool.query(
      `SELECT * FROM payment_transactions WHERE payhero_reference = $1 OR external_reference = $1`,
      [reference]
    );
    if (tx.rows.length === 0) {
      const payheroStatus = await payheroService.checkTransactionStatus(reference);
      const ps = (payheroStatus.status || '').toLowerCase();
      return res.json({
        found: false,
        status: ps === 'success' ? 'success' : ps === 'failed' ? 'failed' : 'pending',
        providerStatus: payheroStatus.status,
        providerSuccess: payheroStatus.success,
      });
    }
    const dbStatus = tx.rows[0].status;
    if (dbStatus === 'queued' || dbStatus === 'pending') {
      for (const ref of [reference, tx.rows[0].payhero_reference].filter(Boolean)) {
        try {
          const payheroStatus = await payheroService.checkTransactionStatus(ref);
          const ps = (payheroStatus.status || '').toLowerCase();
          if (ps === 'success') {
            await pool.query(
              `UPDATE payment_transactions SET status = 'success', updated_at = NOW()
               WHERE id = $1 AND status IN ('queued', 'pending')`,
              [tx.rows[0].id]
            );
            if (tx.rows[0].user_id) {
              const tier = (tx.rows[0].plan_name || 'pro').toLowerCase();
              const months = parseInt(tx.rows[0].duration_months) || 1;
              const startDate = new Date();
              const endDate = new Date(startDate);
              endDate.setMonth(endDate.getMonth() + months);
              const planRes = await pool.query(
                'SELECT id FROM subscription_plans WHERE LOWER(name) = $1 LIMIT 1',
                [tier]
              );
              const planId = planRes.rows[0]?.id || null;
              const subRes = await pool.query(
                `INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
                 VALUES ($1, $2, 'active', $3, $4)
                 RETURNING id`,
                [tx.rows[0].user_id, planId, startDate, endDate]
              );
              await pool.query(
                `UPDATE users SET subscription_tier = $1, subscription_status = 'active', subscription_start_date = $2, subscription_end_date = $3 WHERE id = $4`,
                [tier, startDate, endDate, tx.rows[0].user_id]
              );

              // Auto-generate production API key for the newly subscribed user
              try {
                const newKey = await generateProductionApiKeyForUser(tx.rows[0].user_id);
                console.log(`[PAYMENTS-STATUS] Auto-generated production API key: user=${tx.rows[0].user_id} key_prefix=${newKey.key_prefix}`);
              } catch (keyErr) {
                console.error('[PAYMENTS-STATUS] Failed to auto-generate production API key:', keyErr.message);
              }

              await pool.query(
                'UPDATE payment_transactions SET subscription_id = $1 WHERE id = $2',
                [subRes.rows[0]?.id || null, tx.rows[0].id]
              );
              try {
                const userRes = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [tx.rows[0].user_id]);
                const { full_name: uName, email: uEmail } = userRes.rows[0] || {};
                if (uEmail) {
                  const rawCurrency = tx.rows[0].currency || 'KES';
                  const usdAmount = rawCurrency === 'KES'
                    ? parseFloat((tx.rows[0].amount / USD_TO_KES_RATE).toFixed(2))
                    : tx.rows[0].amount;
                  await sendPaymentReceiptEmail(uEmail, {
                    userName: uName,
                    planName: tx.rows[0].plan_name || 'Pro',
                    amount: usdAmount,
                    currency: 'USD',
                    period: months === 12 ? 'yearly' : 'monthly',
                    durationMonths: months,
                    paymentMethod: 'M-Pesa',
                    transactionRef: tx.rows[0].payhero_reference || reference,
                    paidAt: new Date(),
                    startDate,
                    endDate,
                  });
                }
              } catch (emailErr) {
                console.error('Payment receipt email error:', emailErr.message);
              }
              await awardCommission(tx.rows[0].user_id, tier);
            }
            return res.json({ found: true, status: 'success', amount: tx.rows[0].amount, currency: tx.rows[0].currency, phoneNumber: tx.rows[0].phone_number, createdAt: tx.rows[0].created_at });
          }
          if (ps === 'failed') {
            await pool.query(
              `UPDATE payment_transactions SET status = 'failed', updated_at = NOW()
               WHERE id = $1 AND status IN ('queued', 'pending')`,
              [tx.rows[0].id]
            );
            return res.json({ found: true, status: 'failed', amount: tx.rows[0].amount, currency: tx.rows[0].currency, phoneNumber: tx.rows[0].phone_number, createdAt: tx.rows[0].created_at });
          }
        } catch (e) {
          console.error('PayHero status check failed for ref', ref, e.message);
        }
      }
    }
    res.json({
      found: true,
      amount: tx.rows[0].amount,
      currency: tx.rows[0].currency,
      status: dbStatus,
      phoneNumber: tx.rows[0].phone_number,
      createdAt: tx.rows[0].created_at,
    });
  } catch (error) {
    console.error('Payment status error:', error.message);
    res.status(500).json({ error: 'Failed to check payment status' });
  }
});

// Resend payment receipt (useful when email provider fails on first attempt)
app.post('/api/payments/resend-receipt', authenticateToken, async (req, res) => {
  try {
    const { reference } = req.body;
    if (!reference) return res.status(400).json({ error: 'Reference required' });

    const tx = await pool.query(
      `SELECT * FROM payment_transactions
       WHERE (payhero_reference = $1 OR external_reference = $1) AND user_id = $2`,
      [reference, req.user.id]
    );
    if (tx.rows.length === 0) {
      return res.status(404).json({ error: 'Transaction not found' });
    }
    const transaction = tx.rows[0];
    if (transaction.status !== 'success') {
      return res.status(400).json({ error: 'Transaction is not successful yet' });
    }

    const months = parseInt(transaction.duration_months) || 1;
    const startDate = transaction.created_at ? new Date(transaction.created_at) : new Date();
    const endDate = new Date(startDate);
    endDate.setMonth(endDate.getMonth() + months);

    const rawCur = transaction.currency || 'KES';
    const receiptAmount = rawCur === 'KES'
      ? parseFloat((transaction.amount / USD_TO_KES_RATE).toFixed(2))
      : transaction.amount;
    await sendPaymentReceiptEmail(req.user.email, {
      userName: req.user.full_name,
      planName: transaction.plan_name || 'Pro',
      amount: receiptAmount,
      currency: 'USD',
      period: months === 12 ? 'yearly' : 'monthly',
      durationMonths: months,
      paymentMethod: transaction.provider || 'M-Pesa',
      transactionRef: transaction.payhero_reference || reference,
      paidAt: transaction.updated_at || new Date(),
      startDate,
      endDate,
    });

    res.json({ success: true, message: 'Receipt resent' });
  } catch (error) {
    console.error('Resend receipt error:', error.message);
    res.status(500).json({ error: 'Failed to resend receipt' });
  }
});

app.get('/api/payments/plans', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, description, price_kes, price_usd, features FROM subscription_plans WHERE is_active = true ORDER BY price_kes'
    );
    res.json({ plans: result.rows });
  } catch (error) {
    console.error('Fetch plans error:', error.message);
    res.status(500).json({ error: 'Failed to fetch plans' });
  }
});

// --- PayPal Payment Routes ---
// DISABLED: PayPal removed from the subscription flow.
// The routes below are wrapped in a block comment; re-enable by removing the
// closing `*/` marker placed after the paypal-webhook route.
/*
app.post('/api/payments/paypal', async (req, res) => {
  try {
    const { amount, plan, userId, durationMonths } = req.body;
    if (!amount) {
      return res.status(400).json({ error: 'Amount is required' });
    }
    const usdAmount = parseFloat((amount / USD_TO_KES_RATE).toFixed(2));
    if (usdAmount < 1) {
      return res.status(400).json({ error: 'Minimum amount is 1 USD' });
    }
    const planName = plan || 'Subscription';
    const period = durationMonths === 12 ? 'Yearly' : 'Monthly';
    const externalRef = `STK-${Date.now()}-${String(Math.random()).slice(2, 8)}`;
    const result = await paypalService.createOrder({
      amount: usdAmount,
      currency: 'USD',
      description: `StocksIntels ${planName} ${period}`,
      externalReference: externalRef,
      plan: planName,
    });
    await pool.query(
      `INSERT INTO payment_transactions (user_id, amount, currency, provider, phone_number, external_reference, status, plan_name, duration_months)
       VALUES ($1, $2, 'USD', 'paypal', $3, $4, 'pending', $5, $6)
       ON CONFLICT (external_reference) DO NOTHING`,
      [userId || null, usdAmount, '', externalRef, planName, durationMonths || 1]
    );
    res.json({
      success: true,
      checkoutUrl: result.checkoutUrl,
      orderId: result.orderId,
    });
  } catch (error) {
    console.error('PayPal order creation error:', error.message);
    res.status(500).json({ error: 'Failed to create PayPal checkout session' });
  }
});

app.get('/api/payments/paypal-capture', async (req, res) => {
  try {
    const { token, PayerID } = req.query;
    if (!token) {
      return res.redirect(`${process.env.FRONTEND_URL || 'http://localhost:5173'}/subscribe?paypal=failed`);
    }
    const capture = await paypalService.captureOrder(token);
    const status = capture.captureStatus === 'COMPLETED' ? 'success' : 'failed';
    const reference = capture.referenceId || token;
    const amount = parseFloat(capture.amount || 0);
    const currency = capture.currency || 'USD';
    let tier = 'pro';
    await pool.query(
      `UPDATE payment_transactions SET status = $1, callback_data = $2, external_reference = $3, updated_at = NOW()
       WHERE external_reference = $4 OR external_reference = $5`,
      [
        status,
        JSON.stringify(capture),
        token,
        reference,
        token,
      ]
    );
    if (status === 'success') {
      const tx = await pool.query(
        'SELECT id, user_id, plan_name, duration_months FROM payment_transactions WHERE external_reference = $1 OR external_reference = $2',
        [reference, token]
      );
      if (tx.rows.length > 0 && tx.rows[0].user_id) {
        const { id: txId, user_id: targetUserId, plan_name, duration_months } = tx.rows[0];
        tier = (plan_name || 'pro').toLowerCase();
        const months = parseInt(duration_months) || 1;
        const planRes = await pool.query(
          'SELECT id FROM subscription_plans WHERE LOWER(name) = $1 LIMIT 1',
          [tier]
        );
        const planId = planRes.rows[0]?.id || null;
        const startDate = new Date();
        const endDate = new Date(startDate);
        endDate.setMonth(endDate.getMonth() + months);
        const subRes = await pool.query(
          `INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
           VALUES ($1, $2, 'active', $3, $4)
           RETURNING id`,
          [targetUserId, planId, startDate, endDate]
        );
        const subscriptionId = subRes.rows[0]?.id || null;
        await pool.query(
          `UPDATE users SET subscription_tier = $1, subscription_status = 'active', subscription_start_date = $2, subscription_end_date = $3 WHERE id = $4`,
          [tier, startDate, endDate, targetUserId]
        );
        if (subscriptionId) {
          await pool.query(
            'UPDATE payment_transactions SET subscription_id = $1 WHERE id = $2',
            [subscriptionId, txId]
          );
        }
        console.log(`PayPal subscription activated: user=${targetUserId} tier=${tier} months=${months} end=${endDate.toISOString()}`);
        await awardCommission(targetUserId, tier);
        try {
          const userRes = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [targetUserId]);
          const { full_name: uName, email: uEmail } = userRes.rows[0] || {};
          if (uEmail) {
            await sendPaymentReceiptEmail(uEmail, {
              userName: uName,
              planName: plan_name || 'Pro',
              amount: amount,
              currency: 'USD',
              period: months === 12 ? 'yearly' : 'monthly',
              durationMonths: months,
              paymentMethod: 'PayPal',
              transactionRef: capture.captureId || token,
              paidAt: new Date(),
              startDate,
              endDate,
            });
          }
        } catch (mailErr) {
          console.error('[RECEIPT] Failed to send receipt email:', mailErr.message);
        }
      }
    }
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    if (status === 'success') {
      res.redirect(`${frontendUrl}/subscribe/${tier}?paypal=success`);
    } else {
      res.redirect(`${frontendUrl}/pricing?paypal=failed`);
    }
  } catch (error) {
    console.error('PayPal capture error:', error.message);
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    res.redirect(`${frontendUrl}/pricing?paypal=failed`);
  }
});

app.get('/api/payments/paypal-cancel', async (req, res) => {
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  const plan = req.query.plan || '';
  const url = plan ? `${frontendUrl}/subscribe/${plan}?paypal=cancelled` : `${frontendUrl}/pricing?paypal=cancelled`;
  res.redirect(url);
});

app.post('/api/payments/paypal-webhook', async (req, res) => {
  try {
    const verified = await paypalService.verifyWebhookSignature(req.headers, req.body);
    if (!verified) {
      console.warn('PayPal webhook signature verification failed');
      return res.status(400).json({ error: 'Invalid signature' });
    }
    const event = req.body;
    const resource = event.resource || {};
    if (event.event_type === 'CHECKOUT.ORDER.APPROVED' || event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      const orderId = resource.id || resource.supplementary_data?.related_ids?.order_id;
      const amount = resource.amount?.value || resource.purchase_units?.[0]?.amount?.value;
      const reference = resource.custom_id || resource.invoice_id;
      if (orderId && reference) {
        await pool.query(
          `UPDATE payment_transactions SET status = 'success', callback_data = $1, updated_at = NOW()
           WHERE external_reference = $2 AND status = 'pending'`,
          [JSON.stringify(event), reference]
        );
      }
    }
      res.json({ received: true });
    } catch (error) {
      console.error('PayPal webhook error:', error.message);
      res.json({ received: true });
    }
  }
});
*/

// --- Crypto (NowPayments) Checkout ---
app.post('/api/payments/crypto', async (req, res) => {
  try {
    const { amount, currency, plan, userId, durationMonths, cryptoTicker, cryptoNetwork } = req.body;
    if (!amount) {
      return res.status(400).json({ error: 'Amount is required' });
    }
    const planName = plan || 'Subscription';
    const externalRef = `CRYPTO-${Date.now()}-${String(Math.random()).slice(2, 8)}`;

    const result = await nowPaymentsService.createInvoice({
      amount,
      currency: currency || 'USD',
      reference: externalRef,
      plan: planName,
      durationMonths: durationMonths || 1,
      cryptoTicker,
    });

    await pool.query(
      `INSERT INTO payment_transactions (user_id, amount, currency, provider, external_reference, status, plan_name, duration_months)
       VALUES ($1, $2, $3, 'crypto', $4, 'pending', $5, $6)
       ON CONFLICT (external_reference) DO NOTHING`,
      [userId || null, amount, currency || 'USD', externalRef, planName, durationMonths || 1]
    );

    res.json({ success: true, checkoutUrl: result.invoiceUrl, reference: externalRef });
  } catch (error) {
    console.error('Crypto checkout error:', error.message);
    res.status(500).json({ error: error.message || 'Failed to create crypto checkout' });
  }
});

// --- NowPayments Webhook (IPN) ---
app.post('/api/payments/crypto-webhook', async (req, res) => {
  try {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    const sig = req.headers['x-nowpayments-sig'] || req.headers['x-nowpayments-sig'.toLowerCase()];
    const valid = nowPaymentsService.verifyIpn(raw, sig);
    if (!valid) {
      console.warn('[CRYPTO] NowPayments IPN signature verification failed');
      return res.status(400).json({ error: 'Invalid signature' });
    }

    const event = req.body;
    const reference = event.order_id || event.orderId;
    const status = (event.payment_status || event.status || '').toLowerCase();

    console.log(`[CRYPTO WEBHOOK] status=${status} ref=${reference}`);

    if (status === 'finished' && reference) {
      const txResult = await pool.query(
        `UPDATE payment_transactions SET status = 'success', callback_data = $1, updated_at = NOW()
         WHERE external_reference = $2 AND status = 'pending'
         RETURNING id, user_id, plan_name, duration_months, provider`,
        [JSON.stringify(event), reference]
      );
      const tx = txResult.rows[0];
      if (tx && tx.user_id) {
        const tier = (tx.plan_name || 'pro').toLowerCase();
        const months = parseInt(tx.duration_months) || 1;
        const startDate = new Date();
        const endDate = new Date(startDate);
        endDate.setMonth(endDate.getMonth() + months);
        const planRes = await pool.query(
          'SELECT id FROM subscription_plans WHERE LOWER(name) = $1 LIMIT 1',
          [tier]
        );
        const planId = planRes.rows[0]?.id || null;
        const subRes = await pool.query(
          `INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
           VALUES ($1, $2, 'active', $3, $4)
           RETURNING id`,
          [tx.user_id, planId, startDate, endDate]
        );
        const subscriptionId = subRes.rows[0]?.id || null;
        await pool.query(
          `UPDATE users SET subscription_tier = $1, subscription_status = 'active', subscription_start_date = $2, subscription_end_date = $3 WHERE id = $4`,
          [tier, startDate, endDate, tx.user_id]
        );
        if (subscriptionId) {
          await pool.query(
            'UPDATE payment_transactions SET subscription_id = $1 WHERE id = $2',
            [subscriptionId, tx.id]
          );
        }
        console.log(`[CRYPTO] Subscription activated: user=${tx.user_id} tier=${tier} months=${months}`);
        await awardCommission(tx.user_id, tier);
        try {
          const userRes = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [tx.user_id]);
          const { full_name: uName, email: uEmail } = userRes.rows[0] || {};
          if (uEmail) {
            await sendPaymentReceiptEmail(uEmail, {
              userName: uName,
              planName: tx.plan_name || 'Pro',
              amount: 0,
              currency: 'USD',
              period: months === 12 ? 'yearly' : 'monthly',
              durationMonths: months,
              paymentMethod: 'Crypto (NowPayments)',
              transactionRef: reference,
              paidAt: new Date(),
              startDate,
              endDate,
            });
          }
        } catch (mailErr) {
          console.error('[RECEIPT] Failed to send receipt email:', mailErr.message);
        }
      } else {
        console.log(`[CRYPTO] Payment confirmed but no user_id on transaction: ref=${reference}`);
      }
    } else if (['failed', 'refunded', 'expired'].includes(status) && reference) {
      await pool.query(
        `UPDATE payment_transactions SET status = 'failed', callback_data = $1, updated_at = NOW()
         WHERE external_reference = $2 AND status = 'pending'`,
        [JSON.stringify(event), reference]
      );
      console.log(`[CRYPTO] Payment failed: ref=${reference}`);
    }

    res.json({ received: true });
  } catch (error) {
    console.error('Crypto webhook error:', error.message);
    res.json({ received: true });
  }
});





// --- Pesapal Checkout (cards + M-Pesa, Kenya, no business license) ---
app.post('/api/payments/pesapal', async (req, res) => {
  try {
    const { amount, currency = 'USD', plan, userId, durationMonths } = req.body;
    if (!amount) return res.status(400).json({ error: 'Amount is required' });
    const planName = plan || 'Subscription';
    const externalRef = `PESAPAL-${Date.now()}-${String(Math.random()).slice(2, 8)}`;
    const result = await pesapalService.createOrder({
      amount,
      currency,
      reference: externalRef,
      plan: planName,
      durationMonths: durationMonths || 1,
    });
    await pool.query(
      `INSERT INTO payment_transactions (user_id, amount, currency, provider, external_reference, status, plan_name, duration_months)
       VALUES ($1, $2, $3, 'pesapal', $4, 'pending', $5, $6)
       ON CONFLICT (external_reference) DO NOTHING`,
      [userId || null, amount, currency || 'USD', externalRef, planName, durationMonths || 1]
    );
    res.json({ success: true, checkoutUrl: result.redirectUrl, reference: externalRef });
  } catch (error) {
    console.error('[PESAPAL] Checkout error:', error.message);
    res.status(500).json({ error: error.message || 'Failed to create Pesapal checkout' });
  }
});

// --- Pesapal IPN (supports GET and POST notification types) ---
app.all('/api/payments/pesapal-ipn', express.urlencoded({ extended: true }), async (req, res) => {
  try {
    const trackingId = req.body.OrderTrackingId || req.query.OrderTrackingId;
    const merchantRef = req.body.OrderMerchantReference || req.query.OrderMerchantReference;
    if (!trackingId) return res.status(200).send('OK');
    const status = await pesapalService.getStatus(trackingId);
    const completed = status && (status.status_code === 1 || /completed/i.test(status.payment_status_description || ''));
    if (completed) {
      const txResult = await pool.query(
        `UPDATE payment_transactions SET status = 'success', callback_data = $1, updated_at = NOW()
         WHERE external_reference = $2 AND status = 'pending'
         RETURNING id, user_id, plan_name, duration_months, amount, currency`,
        [JSON.stringify(status), merchantRef || trackingId]
      );
      const tx = txResult.rows[0];
      if (tx && tx.user_id) {
        const tier = (tx.plan_name || 'pro').toLowerCase();
        const months = parseInt(tx.duration_months) || 1;
        const startDate = new Date();
        const endDate = new Date(startDate);
        endDate.setMonth(endDate.getMonth() + months);
        const planRes = await pool.query('SELECT id FROM subscription_plans WHERE LOWER(name) = $1 LIMIT 1', [tier]);
        const planId = planRes.rows[0]?.id || null;
        const subRes = await pool.query(
          `INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
           VALUES ($1, $2, 'active', $3, $4) RETURNING id`,
          [tx.user_id, planId, startDate, endDate]
        );
        const subscriptionId = subRes.rows[0]?.id || null;
        await pool.query(
          `UPDATE users SET subscription_tier = $1, subscription_status = 'active', subscription_start_date = $2, subscription_end_date = $3 WHERE id = $4`,
          [tier, startDate, endDate, tx.user_id]
        );
        if (subscriptionId) {
          await pool.query('UPDATE payment_transactions SET subscription_id = $1 WHERE id = $2', [subscriptionId, tx.id]);
        }
        console.log(`[PESAPAL] Subscription activated: user=${tx.user_id} tier=${tier} months=${months}`);
        await awardCommission(tx.user_id, tier);
        try {
          const userRes = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [tx.user_id]);
          const { full_name: uName, email: uEmail } = userRes.rows[0] || {};
          if (uEmail) {
            await sendPaymentReceiptEmail(uEmail, {
              userName: uName,
              planName: tx.plan_name || 'Pro',
              amount: tx.amount,
              currency: tx.currency || 'USD',
              period: months === 12 ? 'yearly' : 'monthly',
              durationMonths: months,
              paymentMethod: 'Card (Pesapal)',
              transactionRef: merchantRef || trackingId,
              paidAt: new Date(),
              startDate,
              endDate,
            });
          }
        } catch (mailErr) {
          console.error('[RECEIPT] Failed to send receipt email:', mailErr.message);
        }
      } else {
        console.log(`[PESAPAL] Payment confirmed but no user_id on transaction: ref=${merchantRef || trackingId}`);
      }
    } else {
      console.log(`[PESAPAL] Payment not completed: ref=${merchantRef || trackingId} status=${JSON.stringify(status && status.payment_status_description)}`);
    }
    res.status(200).send('OK');
  } catch (error) {
    console.error('[PESAPAL] IPN error:', error.message);
    res.status(200).send('OK');
  }
});

// --- Bachs Checkout (cards + mobile money + crypto, one hosted session) ---
// Activate a paid Bachs transaction: mark it success, create the subscription
// for the purchased duration, and send the receipt. Idempotent — the guarded
// UPDATE only fires while the row is still 'pending'.
async function activateBachsTransaction(reference, callbackData) {
  const txResult = await pool.query(
    `UPDATE payment_transactions SET status = 'success', callback_data = $1, updated_at = NOW()
     WHERE external_reference = $2 AND status = 'pending'
     RETURNING id, user_id, plan_name, duration_months, amount, currency`,
    [JSON.stringify(callbackData || {}), reference]
  );
  const tx = txResult.rows[0];
  if (!tx) return false;
  if (!tx.user_id) {
    console.log(`[BACHS] Payment confirmed but no user_id on transaction: ref=${reference}`);
    return true;
  }
  const tier = (tx.plan_name || 'pro').toLowerCase();
  const months = parseInt(tx.duration_months) || 1;
  const startDate = new Date();
  const endDate = new Date(startDate);
  endDate.setMonth(endDate.getMonth() + months);
  const planRes = await pool.query('SELECT id FROM subscription_plans WHERE LOWER(name) = $1 LIMIT 1', [tier]);
  const planId = planRes.rows[0]?.id || null;
  const subRes = await pool.query(
    `INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
     VALUES ($1, $2, 'active', $3, $4) RETURNING id`,
    [tx.user_id, planId, startDate, endDate]
  );
  const subscriptionId = subRes.rows[0]?.id || null;
  await pool.query(
    `UPDATE users SET subscription_tier = $1, subscription_status = 'active', subscription_start_date = $2, subscription_end_date = $3 WHERE id = $4`,
    [tier, startDate, endDate, tx.user_id]
  );
  if (subscriptionId) {
    await pool.query('UPDATE payment_transactions SET subscription_id = $1 WHERE id = $2', [subscriptionId, tx.id]);
  }
  // Auto-generate production API key for the newly subscribed user
  try {
    const newKey = await generateProductionApiKeyForUser(tx.user_id);
    console.log(`[BACHS] Auto-generated production API key: user=${tx.user_id} key_prefix=${newKey.key_prefix}`);
  } catch (keyErr) {
    console.error('[BACHS] Failed to auto-generate production API key:', keyErr.message);
  }
  console.log(`[BACHS] Subscription activated: user=${tx.user_id} tier=${tier} months=${months}`);
  try { await awardCommission(tx.user_id, tier); } catch (e) { console.error('[BACHS] commission error:', e.message); }
  try {
    const userRes = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [tx.user_id]);
    const { full_name: uName, email: uEmail } = userRes.rows[0] || {};
    if (uEmail) {
      await sendPaymentReceiptEmail(uEmail, {
        userName: uName,
        planName: tx.plan_name || 'Pro',
        amount: tx.amount,
        currency: tx.currency || 'USD',
        period: months === 12 ? 'yearly' : 'monthly',
        durationMonths: months,
        paymentMethod: 'Bachs',
        transactionRef: reference,
        paidAt: new Date(),
        startDate,
        endDate,
      });
    }
  } catch (mailErr) {
    console.error('[RECEIPT] Failed to send receipt email:', mailErr.message);
  }
  return true;
}

app.post('/api/payments/bachs', async (req, res) => {
  try {
    const { amount, currency = 'USD', plan, userId, durationMonths, email, name, customerEmail, customerName, returnPath, cancelPath } = req.body;
    if (!amount) return res.status(400).json({ error: 'Amount is required' });
    if (!bachsService.isConfigured()) return res.status(503).json({ error: 'Bachs is not configured' });

    const planName = plan || 'Subscription';
    const months = durationMonths || 1;
    const externalRef = `BACHS-${Date.now()}-${String(Math.random()).slice(2, 8)}`;

    const result = await bachsService.createCheckout({
      amount,
      currency,
      reference: externalRef,
      plan: planName,
      durationMonths: months,
      userId: userId || null,
      email: email || customerEmail,
      name: name || customerName,
      successPath: returnPath,
      cancelPath,
    });

    await pool.query(
      `INSERT INTO payment_transactions (user_id, amount, currency, provider, external_reference, status, plan_name, duration_months, callback_data)
       VALUES ($1, $2, $3, 'bachs', $4, 'pending', $5, $6, $7)
       ON CONFLICT (external_reference) DO NOTHING`,
      [userId || null, amount, currency || 'USD', externalRef, planName, months, JSON.stringify({ checkout_id: result.checkoutId })]
    );

    res.json({ success: true, checkoutUrl: result.checkoutUrl, reference: externalRef, checkoutId: result.checkoutId });
  } catch (error) {
    const detail = error.response?.data ? JSON.stringify(error.response.data) : error.message;
    console.error('[BACHS] Checkout error:', detail);
    res.status(500).json({ error: 'Failed to create Bachs checkout' });
  }
});

// Bachs webhook. We do not have a signing secret by default, so the payload is
// NOT trusted on its own: the checkout is re-queried from the Bachs API with
// our key and only a verified paid session activates a subscription.
app.post('/api/payments/bachs-webhook', async (req, res) => {
  try {
    const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
    if (!bachsService.verifyWebhook(raw, req.headers)) {
      console.warn('[BACHS] webhook signature verification failed');
      return res.status(400).json({ error: 'Invalid signature' });
    }

    const event = req.body || {};
    const data = event.data || {};
    if (event.type !== 'collection.succeeded') return res.json({ received: true, ignored: event.type });

    const checkoutId = data.checkout_id || null;
    const reference = data.reference || null;
    if (!checkoutId && !reference) return res.json({ received: true });

    // Trust-but-verify: confirm with the Bachs API before fulfilling.
    let session = null;
    if (checkoutId) {
      try { session = await bachsService.getCheckout(checkoutId); } catch (e) { console.warn('[BACHS] re-query failed:', e.message); }
    }
    if (!bachsService.isPaid(session)) {
      console.warn(`[BACHS] collection.succeeded not verified as paid (ref=${reference || '-'} checkout=${checkoutId || '-'})`);
      return res.json({ received: true, verified: false });
    }

    const ref = reference || session.reference;
    if (ref) await activateBachsTransaction(ref, { event: event.id || null, session_status: session.status, payment_status: session.payment_status, checkout_id: checkoutId, amount: data.amount, currency: data.currency });
    res.json({ received: true });
  } catch (error) {
    console.error('[BACHS] webhook error:', error.message);
    res.json({ received: true });
  }
});

// Return-page confirmation / sweep: re-query the session and activate if paid,
// so a lost webhook or a closed tab still ends in the right state.
app.get('/api/payments/bachs-status', async (req, res) => {
  try {
    const { reference } = req.query;
    if (!reference) return res.status(400).json({ error: 'reference required' });
    const txRes = await pool.query(
      `SELECT id, status, callback_data FROM payment_transactions WHERE external_reference = $1`,
      [reference]
    );
    const tx = txRes.rows[0];
    if (!tx) return res.json({ found: false });
    if (tx.status === 'success') return res.json({ found: true, status: 'success' });

    const checkoutId = tx.callback_data?.checkout_id;
    if (checkoutId && bachsService.isConfigured()) {
      try {
        const session = await bachsService.getCheckout(checkoutId);
        if (bachsService.isPaid(session)) {
          await activateBachsTransaction(reference, { sweep: true, checkout_id: checkoutId, payment_status: session.payment_status });
          return res.json({ found: true, status: 'success' });
        }
      } catch (e) {
        console.warn('[BACHS] status re-query failed:', e.message);
      }
    }
    return res.json({ found: true, status: tx.status });
  } catch (error) {
    console.error('[BACHS] status error:', error.message);
    res.status(500).json({ error: 'Failed to check Bachs status' });
  }
});

// --- Trial Routes ($1 commitment fee) ---
app.post('/api/payments/start-trial', authenticateToken, async (req, res) => {
  try {
    const { plan } = req.body;
    const userId = req.user.id;
    if (!plan) return res.status(400).json({ error: 'Plan name required' });
    // Core / Pro / Premium are the live plans. The legacy 'starter' slug maps
    // to Core so old links keep working; the stored tier is always canonical.
    const requested = plan.toLowerCase();
    const tier = requested === 'starter' ? 'core' : requested;
    const validPlans = ['core', 'pro', 'premium'];
    if (!validPlans.includes(tier)) {
      return res.status(400).json({ error: 'Invalid plan for trial' });
    }
    const userRes = await pool.query(
      `SELECT id, full_name, email, subscription_tier, subscription_status, trial_start_date, subscription_end_date, commitment_fee_paid FROM users WHERE id = $1`,
      [userId]
    );
    if (userRes.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    const userRow = userRes.rows[0];

    // Check if $1 commitment fee has been paid
    if (!userRow.commitment_fee_paid) {
      return res.status(402).json({
        error: 'Commitment fee required',
        code: 'COMMITMENT_FEE_REQUIRED',
        message: 'Please pay the $1 commitment fee to start your 7-day trial.'
      });
    }

    const alreadyPaid = userRow.subscription_status === 'active' &&
      userRow.subscription_tier !== 'free' &&
      userRow.subscription_end_date &&
      new Date(userRow.subscription_end_date) > new Date();
    if (alreadyPaid) {
      return res.status(400).json({ error: 'You already have an active subscription' });
    }

    // One trial per person: check if this account's trial already expired
    if (userRow.trial_start_date) {
      const expired = new Date() - new Date(userRow.trial_start_date) >= 7 * 24 * 60 * 60 * 1000;
      if (expired) {
        return res.status(400).json({ error: 'Your trial has already ended. Please subscribe to continue.' });
      }
    }

    // Cross-account check: prevent same name from getting multiple trials
    const nameMatch = await pool.query(
      `SELECT id FROM users WHERE LOWER(full_name) = LOWER($1) AND id != $2 AND trial_start_date IS NOT NULL AND subscription_tier != 'free'`,
      [userRow.full_name, userId]
    );
    if (nameMatch.rows.length > 0) {
      return res.status(400).json({ error: 'A trial has already been used under this name. Each person gets one trial only.' });
    }

    const trialStart = userRow.trial_start_date || new Date();
    const inTrial = new Date() - new Date(trialStart) < 7 * 24 * 60 * 60 * 1000;
    const startDate = inTrial ? trialStart : new Date();
    const updateRes = await pool.query(
      `UPDATE users SET subscription_tier = $1, subscription_status = 'active', trial_start_date = $2 WHERE id = $3 RETURNING id, full_name, email, role, trader_type, is_verified, subscription_tier, subscription_status, trial_start_date, subscription_end_date, commitment_fee_paid`,
      [tier, startDate, userId]
    );

    // Auto-generate production API key for the trial user
    try {
      const newKey = await generateProductionApiKeyForUser(userId);
      console.log(`[TRIAL] Auto-generated production API key: user=${userId} key_prefix=${newKey.key_prefix}`);
    } catch (keyErr) {
      console.error('[TRIAL] Failed to auto-generate production API key:', keyErr.message);
    }

    console.log(`[TRIAL] Started: user=${userId} plan=${tier}`);
    res.json({ success: true, message: `7-day trial started for ${plan}!`, user: updateRes.rows[0] });
  } catch (error) {
    console.error('Start trial error:', error.message);
    res.status(500).json({ error: 'Failed to start trial' });
  }
});

// Pay $1 commitment fee to unlock the 7-day trial
app.post('/api/payments/commitment-fee', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const userRes = await pool.query(`SELECT commitment_fee_paid FROM users WHERE id = $1`, [userId]);
    if (userRes.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    if (userRes.rows[0].commitment_fee_paid) {
      return res.json({ success: true, message: 'Commitment fee already paid.' });
    }
    // Record the $1 commitment fee transaction
    await pool.query(
      `INSERT INTO payment_transactions (user_id, amount, currency, provider, status, plan_name)
       VALUES ($1, 1, 'USD', 'commitment_fee', 'success', 'Trial Commitment Fee')`,
      [userId]
    );
    await pool.query(
      `UPDATE users SET commitment_fee_paid = true WHERE id = $1`,
      [userId]
    );
    console.log(`[COMMITMENT] Paid: user=${userId}`);
    res.json({ success: true, message: 'Commitment fee paid! Start your 7-day trial now.' });
  } catch (error) {
    console.error('Commitment fee error:', error.message);
    res.status(500).json({ error: 'Failed to process commitment fee' });
  }
});

// --- Activate Free Plan ---
app.post('/api/payments/activate-free', authenticateToken, async (_req, res) => {
  res.status(400).json({ error: 'Free plan is no longer available. Start a 7-day trial for $1.' });
});

// --- Affiliate Program Routes ---
function generateReferralCode(name) {
  const prefix = name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();
  const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}${suffix}`;
}

app.post('/api/affiliates/register', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const existing = await pool.query(`SELECT id FROM affiliates WHERE user_id = $1`, [userId]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: 'You are already registered as an affiliate' });
    }
    const userRes = await pool.query(`SELECT full_name FROM users WHERE id = $1`, [userId]);
    const name = userRes.rows[0]?.full_name || 'User';
    let referralCode = generateReferralCode(name);
    let retries = 0;
    while (retries < 5) {
      const dup = await pool.query(`SELECT id FROM affiliates WHERE referral_code = $1`, [referralCode]);
      if (dup.rows.length === 0) break;
      referralCode = generateReferralCode(name);
      retries++;
    }
    await pool.query(
      `INSERT INTO affiliates (user_id, referral_code) VALUES ($1, $2)`,
      [userId, referralCode]
    );
    const baseUrl = process.env.FRONTEND_URL || 'https://stocks-intels-frontend-7etg.vercel.app';
    console.log(`[AFFILIATE] Registered: user=${userId} code=${referralCode}`);
    res.json({
      success: true,
      referral_code: referralCode,
      referral_link: `${baseUrl}/login?ref=${referralCode}`,
    });
  } catch (error) {
    console.error('[AFFILIATE] Register error:', error.message);
    res.status(500).json({ error: 'Failed to register as affiliate' });
  }
});

app.get('/api/affiliates/stats', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const affRes = await pool.query(`SELECT * FROM affiliates WHERE user_id = $1`, [userId]);
    if (affRes.rows.length === 0) {
      return res.json({ registered: false });
    }
    const aff = affRes.rows[0];
    const refRes = await pool.query(
      `SELECT COUNT(*) as total, COALESCE(SUM(commission_amount), 0) as earned
       FROM referrals WHERE affiliate_id = $1 AND status = 'paid'`,
      [aff.id]
    );
    const pendingRes = await pool.query(
      `SELECT COUNT(*) as total FROM referrals WHERE affiliate_id = $1 AND status = 'pending'`,
      [aff.id]
    );
    const baseUrl = process.env.FRONTEND_URL || 'https://stocks-intels-frontend-7etg.vercel.app';
    res.json({
      registered: true,
      referral_code: aff.referral_code,
      referral_link: `${baseUrl}/login?ref=${aff.referral_code}`,
      total_earned: parseFloat(aff.total_earned) || 0,
      pending_balance: parseFloat(aff.pending_balance) || 0,
      paid_out: parseFloat(aff.paid_out) || 0,
      total_referrals: parseInt(refRes.rows[0].total) || 0,
      pending_referrals: parseInt(pendingRes.rows[0].total) || 0,
    });
  } catch (error) {
    console.error('[AFFILIATE] Stats error:', error.message);
    res.status(500).json({ error: 'Failed to fetch affiliate stats' });
  }
});

app.get('/api/affiliates/referrals', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const affRes = await pool.query(`SELECT id FROM affiliates WHERE user_id = $1`, [userId]);
    if (affRes.rows.length === 0) return res.json([]);
    const refs = await pool.query(
      `SELECT r.id, r.subscription_tier, r.commission_amount, r.status, r.created_at, r.paid_at,
              u.full_name, u.email, u.created_at as user_signed_up
       FROM referrals r JOIN users u ON u.id = r.referred_user_id
       WHERE r.affiliate_id = $1 ORDER BY r.created_at DESC`,
      [affRes.rows[0].id]
    );
    res.json(refs.rows);
  } catch (error) {
    console.error('[AFFILIATE] Referrals error:', error.message);
    res.status(500).json({ error: 'Failed to fetch referrals' });
  }
});

// --- Affiliate Withdrawal ---
app.post('/api/affiliates/withdraw', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { payment_method, payment_details } = req.body;
    if (!payment_method || !payment_details) {
      return res.status(400).json({ error: 'Payment method and details are required' });
    }
    const affRes = await pool.query(`SELECT id, pending_balance FROM affiliates WHERE user_id = $1`, [userId]);
    if (affRes.rows.length === 0) return res.status(400).json({ error: 'Not registered as an affiliate' });
    const aff = affRes.rows[0];
    const balance = parseFloat(aff.pending_balance) || 0;
    if (balance < 0) return res.status(400).json({ error: 'Minimum withdrawal is $1' });
    // Check for existing pending payout
    const pendingPayout = await pool.query(
      `SELECT id FROM affiliate_payouts WHERE affiliate_id = $1 AND status = 'pending'`,
      [aff.id]
    );
    if (pendingPayout.rows.length > 0) {
      return res.status(400).json({ error: 'You already have a pending withdrawal request' });
    }
    await pool.query(
      `INSERT INTO affiliate_payouts (affiliate_id, amount, payment_method, payment_details, status)
       VALUES ($1, $2, $3, $4, 'pending')`,
      [aff.id, balance, payment_method, payment_details]
    );
    await pool.query(
      `UPDATE affiliates SET pending_balance = 0 WHERE id = $1`,
      [aff.id]
    );
    console.log(`[AFFILIATE] Withdrawal requested: affiliate=${aff.id} amount=$${balance}`);
    res.json({ success: true, message: 'Withdrawal request submitted. We will process it shortly.' });
  } catch (error) {
    console.error('[AFFILIATE] Withdraw error:', error.message);
    res.status(500).json({ error: 'Failed to process withdrawal request' });
  }
});

app.get('/api/affiliates/payouts', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const affRes = await pool.query(`SELECT id FROM affiliates WHERE user_id = $1`, [userId]);
    if (affRes.rows.length === 0) return res.json([]);
    const payouts = await pool.query(
      `SELECT id, amount, payment_method, payment_details, status, notes, created_at, processed_at
       FROM affiliate_payouts WHERE affiliate_id = $1 ORDER BY created_at DESC`,
      [affRes.rows[0].id]
    );
    res.json(payouts.rows);
  } catch (error) {
    console.error('[AFFILIATE] Payouts error:', error.message);
    res.status(500).json({ error: 'Failed to fetch payouts' });
  }
});

// --- Award commission when a referred user subscribes ---
async function awardCommission(userId, tier) {
  try {
    const userRes = await pool.query(`SELECT referred_by FROM users WHERE id = $1`, [userId]);
    if (!userRes.rows[0]?.referred_by) return;
    const affiliateId = userRes.rows[0].referred_by;
    const rates = { starter: 1.00, premium: 2.00, pro: 5.00, institutional: 20.00 };
    const amount = rates[tier?.toLowerCase()] || 0;
    if (amount <= 0) return;
    await pool.query(
      `INSERT INTO referrals (affiliate_id, referred_user_id, subscription_tier, commission_amount, status)
       VALUES ($1, $2, $3, $4, 'paid')
       ON CONFLICT (referred_user_id) DO UPDATE
         SET status = 'paid', commission_amount = EXCLUDED.commission_amount, paid_at = NOW()`,
      [affiliateId, userId, tier, amount]
    );
    await pool.query(
      `UPDATE affiliates SET total_earned = total_earned + $1, pending_balance = pending_balance + $1 WHERE id = $2`,
      [amount, affiliateId]
    );
    console.log(`[AFFILIATE] Commission $${amount} awarded affiliate ${affiliateId} for user ${userId} (${tier})`);
  } catch (e) {
    console.error('[AFFILIATE] awardCommission error:', e.message);
  }
}

// --- ML Model Routes ---
app.get('/api/ml/info', async (req, res) => {
  res.json(await mlModel.getModelInfo());
});

app.get('/api/ml/circuit-breaker', async (req, res) => {
  res.json({ status: 'modal', details: await mlModel.modalBridge.health() });
});

app.post('/api/ml/train', async (req, res) => {
  try {
    const result = await mlModel.train();
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/ml/predict', (req, res) => {
  try {
    const { fundamental, technical, macro } = req.body;
    const prob = mlModel.predictWinProbability(fundamental, technical, macro);
    res.json({ winProbability: prob });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// --- Order Router / Position Routes ---
app.get('/api/orders/positions', (req, res) => {
  try {
    const positions = getAllPositions();
    const value = getOrderPortfolioValue();
    res.json({ positions, portfolio: value });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/orders/execute', async (req, res) => {
  try {
    const result = await executeOrder(req.body);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/positions/update', (req, res) => {
  try {
    const { prices } = req.body;
    const totalPnl = updatePositions(prices || {});
    const value = getOrderPortfolioValue();
    res.json({ totalPnl, portfolio: value });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Monitor / Health Routes ---
app.get('/api/monitor/quality', (req, res) => {
  try {
    const health = require('./signalService').getEngineHealth();
    const score = getQualityScore(health);
    res.json({ qualityScore: score, health });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/monitor/drift', async (req, res) => {
  try {
    const { detectSignalDrift } = require('./monitorService');
    const distribution = await detectSignalDrift();
    res.json({ distribution });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Portfolio Optimization Routes ---
app.post('/api/portfolio/optimize', (req, res) => {
  try {
    const { returns, expectedReturns, riskFreeRate } = req.body;
    const { meanVarianceOptimize, computeCovarianceMatrix } = require('./portfolioOptimizer');
    if (returns) {
      const cov = computeCovarianceMatrix(returns);
      const opt = meanVarianceOptimize(returns, expectedReturns, riskFreeRate || 0.02);
      res.json({ covariance: cov, optimization: opt });
    } else {
      res.status(400).json({ error: 'returns array required' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/portfolio/var', (req, res) => {
  try {
    const { returns, confidence } = req.body;
    if (!returns) return res.status(400).json({ error: 'returns array required' });
    const { monteCarloVaR } = require('./portfolioOptimizer');
    const varResult = monteCarloVaR(returns, 1, 5000);
    res.json(varResult);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Health Check ---
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), uptime: process.uptime() });
});

// ===================== DATABASE INIT =====================

async function initDatabase() {
  try {
    // Create users first (referenced by watchlist_items and other tables)
    await pool.query(`CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY, full_name VARCHAR(255) NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL, password_hash TEXT NOT NULL,
      role VARCHAR(50) DEFAULT 'trader', trader_type VARCHAR(50) DEFAULT 'retail',
      is_verified BOOLEAN DEFAULT false,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    // Sentiment email opt-in column
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS sentiment_opt_in BOOLEAN DEFAULT false`);
    // Weekly digest opt-out column (default true = opted in)
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS weekly_digest_opt_in BOOLEAN DEFAULT true`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_brief_opt_in BOOLEAN DEFAULT true`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS earnings_report_opt_in BOOLEAN DEFAULT true`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_top_movers_opt_in BOOLEAN DEFAULT true`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS quarterly_top_movers_opt_in BOOLEAN DEFAULT true`);

    // Stock Insights Newsletter opt-in column (default true = opted in)
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS stock_insights_opt_in BOOLEAN DEFAULT true`);

    // Newsletter drafts table for semi-automated stock insights workflow
    await pool.query(`CREATE TABLE IF NOT EXISTS newsletter_drafts (
      id SERIAL PRIMARY KEY,
      draft_date DATE NOT NULL DEFAULT CURRENT_DATE,
      subject TEXT NOT NULL,
      content JSONB NOT NULL,
      html_preview TEXT,
      status VARCHAR(20) DEFAULT 'draft',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      sent_at TIMESTAMP WITH TIME ZONE,
      sent_count INT DEFAULT 0
    )`);

    await pool.query(`CREATE TABLE IF NOT EXISTS watchlist_items (
      id SERIAL PRIMARY KEY, symbol VARCHAR(20) NOT NULL,
      company_name VARCHAR(255) NOT NULL, notes TEXT,
      target_price NUMERIC(15,2),
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(symbol, user_id)
    );`);
    await pool.query(`ALTER TABLE watchlist_items ADD COLUMN IF NOT EXISTS company_name VARCHAR(255) DEFAULT 'Unknown'`);
    await pool.query(`ALTER TABLE watchlist_items ADD COLUMN IF NOT EXISTS target_price NUMERIC(15,2)`);
    await pool.query(`ALTER TABLE watchlist_items ADD COLUMN IF NOT EXISTS notes TEXT`);
    await pool.query(`ALTER TABLE watchlist_items ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE`);
    await pool.query(`ALTER TABLE watchlist_items DROP CONSTRAINT IF EXISTS watchlist_items_symbol_key`);
    try {
      await pool.query(`ALTER TABLE watchlist_items ADD CONSTRAINT IF NOT EXISTS unique_symbol_user UNIQUE (symbol, user_id)`);
    } catch (e) {
      // PostgreSQL < 9.5 doesn't support IF NOT EXISTS for ADD CONSTRAINT;
      // the UNIQUE constraint is already defined in CREATE TABLE for new tables.
    }

    await pool.query(`CREATE TABLE IF NOT EXISTS trading_groups (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT,
      icon TEXT DEFAULT '📊', topic TEXT DEFAULT 'General', created_by INTEGER REFERENCES users(id)
    );`);
    await pool.query(`ALTER TABLE trading_groups ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id)`);

    await pool.query(`CREATE TABLE IF NOT EXISTS group_members (
      group_id TEXT REFERENCES trading_groups(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      joined_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (group_id, user_id)
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY, sender_id INTEGER REFERENCES users(id),
      sender_name TEXT NOT NULL DEFAULT 'Anonymous', content TEXT NOT NULL,
      message_type TEXT DEFAULT 'user', group_id TEXT REFERENCES trading_groups(id),
      recipient_id INTEGER REFERENCES users(id),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    await pool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS image_url TEXT`);
    await pool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_url TEXT`);
    await pool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_name TEXT`);
    await pool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMP WITH TIME ZONE`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(group_id, created_at)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_messages_private ON messages(sender_id, recipient_id, created_at)');

    await pool.query(`CREATE TABLE IF NOT EXISTS followers (
      follower_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      followee_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (follower_id, followee_id)
    );`);

    const groupCount = await pool.query('SELECT COUNT(*)::int as cnt FROM trading_groups');
    if (groupCount.rows[0].cnt === 0) {
      await pool.query(`INSERT INTO trading_groups (id, name, description, icon, topic) VALUES
        ('nse-traders', 'NSE Traders', 'Connect with NSE market traders', '📊', 'General'),
        ('safaricom', 'Safaricom Bulls', 'Focus on Safaricom stock analysis', '📱', 'Telecom'),
        ('banking', 'Banking Sector', 'Banking stocks analysis', '🏦', 'Finance'),
        ('tech-picks', 'Tech Stock Picks', 'Technology sector stocks', '💻', 'Technology'),
        ('dividend-hunters', 'Dividend Hunters', 'Find high-yield dividend stocks', '💰', 'Income'),
        ('day-traders', 'Day Traders Hub', 'Intraday trading and swing trades', '⚡', 'Trading')
      `);
      await pool.query(`INSERT INTO messages (sender_name, content, message_type, group_id, created_at) VALUES
        ('System', 'Welcome to NSE Traders!', 'system', 'nse-traders', NOW() - INTERVAL '2 hours')
      `);
    }

    await pool.query(`CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL, body TEXT NOT NULL, type VARCHAR(50) DEFAULT 'info',
      read BOOLEAN DEFAULT false, link TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    // The price-alert dedupe query filters user + type + created_at for every
    // user on each signal; without this index it scans/sorts and can saturate
    // the DB, slowing unrelated pages such as managed funds.
    await pool.query('CREATE INDEX IF NOT EXISTS idx_notifications_user_type_created ON notifications (user_id, type, created_at DESC)').catch(() => {});

    try {
      const { ensureTable: ensurePushTable } = require('./pushService');
      await ensurePushTable();
    } catch (pushErr) {
      console.warn('[Push] push_subscriptions table init failed:', pushErr.message);
    }

    try {
      await specialFunds.ensureTable();
      await specialFunds.seedFunds();
    } catch (sfErr) {
      console.warn('[SpecialFunds] table/seed init failed:', sfErr.message);
    }

    try {
      await cmaFundReports.ensureTable();
    } catch (cmaErr) {
      console.warn('[CMAFunds] table init failed:', cmaErr.message);
    }

    await pool.query(`CREATE TABLE IF NOT EXISTS portfolio_holdings (
      id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      ticker VARCHAR(20) NOT NULL, name VARCHAR(255) NOT NULL DEFAULT '',
      shares NUMERIC(15,4) NOT NULL DEFAULT 0, avg_cost NUMERIC(15,4) NOT NULL DEFAULT 0,
      current_price NUMERIC(15,4), sector VARCHAR(100) DEFAULT 'Other',
      market VARCHAR(10) DEFAULT 'NSE',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    await pool.query('ALTER TABLE portfolio_holdings DROP CONSTRAINT IF EXISTS unique_user_ticker');
    // Safe migrations for portfolio_holdings columns
    const holdingsCols = [
      'sector VARCHAR(100) DEFAULT \'Other\'',
      'market VARCHAR(10) DEFAULT \'NSE\'',
      'created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP',
      'updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP',
      'current_price NUMERIC(15,4)',
      'broker_connection_id INTEGER NOT NULL DEFAULT 0',
    ];
    for (const c of holdingsCols) {
      try { await pool.query(`ALTER TABLE portfolio_holdings ADD COLUMN IF NOT EXISTS ${c}`); } catch (e) { /* ignore */ }
    }
    try { await pool.query(`ALTER TABLE portfolio_holdings ADD COLUMN IF NOT EXISTS broker_profit NUMERIC(15,4) DEFAULT 0`); } catch (e) { /* ignore */ }
    try { await pool.query('ALTER TABLE portfolio_holdings ADD CONSTRAINT unique_user_ticker_broker UNIQUE (user_id, ticker, broker_connection_id)'); } catch (e) { /* constraint may already exist */ }

    await pool.query(`CREATE TABLE IF NOT EXISTS broker_connections (
      id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      broker_type VARCHAR(50) NOT NULL, account_name VARCHAR(255) NOT NULL,
      api_key TEXT, api_secret TEXT, config JSONB DEFAULT '{}',
      connected BOOLEAN DEFAULT true,
      sync_status VARCHAR(20) DEFAULT 'idle',
      last_sync_at TIMESTAMP WITH TIME ZONE,
      error_message TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    // Add missing columns if table already exists
    const columnsToAdd = [
      'api_secret TEXT',
      'config JSONB DEFAULT \'{}\'',
      'sync_status VARCHAR(20) DEFAULT \'idle\'',
      'last_sync_at TIMESTAMP WITH TIME ZONE',
      'error_message TEXT'
    ];
    for (const colDef of columnsToAdd) {
      const colName = colDef.split(' ')[0];
      try {
        await pool.query(`ALTER TABLE broker_connections ADD COLUMN IF NOT EXISTS ${colDef}`);
      } catch (e) {
        // column may already exist
      }
    }

    await pool.query(`CREATE TABLE IF NOT EXISTS broker_account_snapshots (
      id SERIAL PRIMARY KEY, broker_connection_id INTEGER REFERENCES broker_connections(id) ON DELETE CASCADE,
      balance NUMERIC(15,2), equity NUMERIC(15,2), margin NUMERIC(15,2),
      free_margin NUMERIC(15,2), level NUMERIC(15,2),
      positions JSONB DEFAULT '[]', trade_history JSONB DEFAULT '[]',
      snapshot_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    await pool.query(`ALTER TABLE broker_connections ADD COLUMN IF NOT EXISTS account_info JSONB DEFAULT '{}'`);

    await pool.query(`CREATE TABLE IF NOT EXISTS paper_accounts (
      id SERIAL PRIMARY KEY, user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      cash_balance NUMERIC(15,2) DEFAULT 1000000.00,
      initial_capital NUMERIC(15,2) DEFAULT 1000000.00,
      cash_balance_usd NUMERIC(15,2) DEFAULT 10000.00,
      initial_capital_usd NUMERIC(15,2) DEFAULT 10000.00,
      total_fees_paid NUMERIC(15,2) DEFAULT 0,
      total_fees_paid_usd NUMERIC(15,2) DEFAULT 0,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS paper_positions (
      id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      ticker VARCHAR(20) NOT NULL, name VARCHAR(255) NOT NULL DEFAULT '',
      shares NUMERIC(15,4) NOT NULL DEFAULT 0, avg_cost NUMERIC(15,4) NOT NULL DEFAULT 0,
      market VARCHAR(10) DEFAULT 'NSE', sector VARCHAR(100) DEFAULT 'Other',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS paper_trades (
      id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      ticker VARCHAR(20) NOT NULL, name VARCHAR(255) NOT NULL DEFAULT '',
      shares NUMERIC(15,4) NOT NULL DEFAULT 0, price NUMERIC(15,4) NOT NULL DEFAULT 0,
      type VARCHAR(10) NOT NULL CHECK (type IN ('buy', 'sell')),
      market VARCHAR(10) DEFAULT 'NSE', sector VARCHAR(100) DEFAULT 'Other',
      currency VARCHAR(3) DEFAULT 'KES', total_value NUMERIC(15,2) NOT NULL DEFAULT 0,
      commission NUMERIC(15,2) DEFAULT 0, fees NUMERIC(15,2) DEFAULT 0,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS otp_codes (
      id SERIAL PRIMARY KEY, email VARCHAR(255) NOT NULL,
      code VARCHAR(6) NOT NULL, type VARCHAR(20) NOT NULL DEFAULT 'login',
      expires_at TIMESTAMP NOT NULL, used BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS support_tickets (
      id SERIAL PRIMARY KEY, email VARCHAR(255) NOT NULL,
      subject VARCHAR(255) NOT NULL, category VARCHAR(50) NOT NULL DEFAULT 'general',
      priority VARCHAR(20) NOT NULL DEFAULT 'normal',
      status VARCHAR(20) NOT NULL DEFAULT 'open',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    await pool.query(`CREATE TABLE IF NOT EXISTS support_messages (
      id SERIAL PRIMARY KEY, ticket_id INT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      sender VARCHAR(255) NOT NULL, message TEXT NOT NULL,
      is_staff BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS support_chat_messages (
      id SERIAL PRIMARY KEY, user_id INT REFERENCES users(id) ON DELETE SET NULL,
      user_name VARCHAR(255) NOT NULL, email VARCHAR(255) NOT NULL,
      message TEXT NOT NULL, is_staff BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS portfolio_value_history (
      id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      total_value NUMERIC(15,2) NOT NULL, cash_balance NUMERIC(15,2) NOT NULL,
      invested_value NUMERIC(15,2) NOT NULL, market VARCHAR(10) DEFAULT 'combined',
      snapshot_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    // Safe migration: add snapshot_date if missing (pre-existing table)
    try { await pool.query(`ALTER TABLE portfolio_value_history ADD COLUMN IF NOT EXISTS snapshot_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP`); } catch(e) {}

    // Daily NSE index closes, accumulated from the live nse.co.ke index feed.
    // No free NSE index history source is reachable from this host: AFX
    // (afx.kwayisi.org) times out on TCP 443 from the VPS, nse.co.ke publishes
    // only current levels with no history API, deveintapps' nseticker is
    // live-quote only, and Yahoo has no NSE coverage. So we persist one close
    // per index per day as the live feed refreshes, and the NSE benchmark is
    // computed from whatever real history has accumulated so far.
    await pool.query(`CREATE TABLE IF NOT EXISTS nse_index_history (
      symbol VARCHAR(32) NOT NULL,
      trade_date DATE NOT NULL,
      close NUMERIC(18,4) NOT NULL,
      recorded_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (symbol, trade_date)
    );`);
    try { await pool.query(`CREATE INDEX IF NOT EXISTS idx_nse_index_history_date ON nse_index_history (trade_date)`); } catch(e) {}

    await pool.query(`CREATE TABLE IF NOT EXISTS stocks (
      id SERIAL PRIMARY KEY,
      ticker VARCHAR(20) NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL DEFAULT '',
      sector VARCHAR(100) DEFAULT 'Other',
      market VARCHAR(10) NOT NULL DEFAULT 'NSE',
      currency VARCHAR(3) DEFAULT 'KES',
      is_active BOOLEAN DEFAULT true,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    // Admin audit log for security tracking
    await pool.query(`CREATE TABLE IF NOT EXISTS admin_audit_log (
      id SERIAL PRIMARY KEY,
      admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      email VARCHAR(255),
      action VARCHAR(100) NOT NULL,
      ip_address VARCHAR(45),
      user_agent TEXT,
      details JSONB,
      success BOOLEAN DEFAULT true,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    try { await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_log_admin_id ON admin_audit_log(admin_id)`); } catch(e) {}
    try { await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_log_action ON admin_audit_log(action)`); } catch(e) {}
    try { await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created_at ON admin_audit_log(created_at)`); } catch(e) {}

    await pool.query(`CREATE TABLE IF NOT EXISTS user_activity_log (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      email VARCHAR(255),
      full_name VARCHAR(255),
      action VARCHAR(50) NOT NULL,
      details JSONB,
      ip_address VARCHAR(45),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    try { await pool.query(`CREATE INDEX IF NOT EXISTS idx_user_activity_created_at ON user_activity_log(created_at DESC)`); } catch(e) {}
    try { await pool.query(`CREATE INDEX IF NOT EXISTS idx_user_activity_user_id ON user_activity_log(user_id)`); } catch(e) {}
    try { await pool.query(`CREATE INDEX IF NOT EXISTS idx_user_activity_action ON user_activity_log(action)`); } catch(e) {}

    // Seed stocks (only if table is empty)
    const stockCount = await pool.query('SELECT COUNT(*) FROM stocks');
    if (parseInt(stockCount.rows[0].count) === 0) {
      const allSeeds = [
        // ===== NSE STOCKS =====
        { ticker: 'SCOM', name: 'Safaricom PLC', sector: 'Telecommunications', market: 'NSE', currency: 'KES' },
        { ticker: 'EQTY', name: 'Equity Group Holdings PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'KCB', name: 'KCB Group PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'COOP', name: 'Co-operative Bank of Kenya Ltd', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'ABSA', name: 'Absa Bank Kenya PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'SBIC', name: 'Stanbic Holdings PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'NCBA', name: 'NCBA Group PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'IMH', name: 'I&M Group PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'DTK', name: 'Diamond Trust Bank Kenya Ltd', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'SCBK', name: 'Standard Chartered Bank Kenya Ltd', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'BKG', name: 'BK Group PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'HFCK', name: 'HF Group PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        { ticker: 'EABL', name: 'East African Breweries PLC', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'BAT', name: 'British American Tobacco Kenya PLC', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'BOC', name: 'B.O.C Kenya Ltd', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'CARB', name: 'Carbacid Investments Ltd', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'UNGA', name: 'Unga Group PLC', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'MSC', name: 'Mumias Sugar Co. Ltd', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'FTGH', name: 'Flame Tree Group Holdings Ltd', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'EVRD', name: 'Eveready East Africa PLC', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'KUKZ', name: 'Kakuzi PLC', sector: 'Agricultural', market: 'NSE', currency: 'KES' },
        { ticker: 'KAPC', name: 'Kapchorua Tea Kenya PLC', sector: 'Agricultural', market: 'NSE', currency: 'KES' },
        { ticker: 'LIMT', name: 'Limuru Tea PLC', sector: 'Agricultural', market: 'NSE', currency: 'KES' },
        { ticker: 'WTK', name: 'Williamson Tea Kenya PLC', sector: 'Agricultural', market: 'NSE', currency: 'KES' },
        { ticker: 'SASN', name: 'Sasini PLC', sector: 'Agricultural', market: 'NSE', currency: 'KES' },
        { ticker: 'REA', name: 'Rea Vipingo Plantations Ltd', sector: 'Agricultural', market: 'NSE', currency: 'KES' },
        { ticker: 'EGAD', name: 'Eaagads Ltd', sector: 'Agricultural', market: 'NSE', currency: 'KES' },
        { ticker: 'KPLC', name: 'Kenya Power & Lighting Co PLC', sector: 'Energy', market: 'NSE', currency: 'KES' },
        { ticker: 'KEGN', name: 'KenGen Co. PLC', sector: 'Energy', market: 'NSE', currency: 'KES' },
        { ticker: 'TOTL', name: 'TotalEnergies Marketing Kenya PLC', sector: 'Energy', market: 'NSE', currency: 'KES' },
        { ticker: 'UMME', name: 'Umeme Ltd', sector: 'Energy', market: 'NSE', currency: 'KES' },
        { ticker: 'NMG', name: 'Nation Media Group PLC', sector: 'Media', market: 'NSE', currency: 'KES' },
        { ticker: 'SGL', name: 'Standard Group PLC', sector: 'Media', market: 'NSE', currency: 'KES' },
        { ticker: 'SCAN', name: 'WPP Scangroup Ltd', sector: 'Media', market: 'NSE', currency: 'KES' },
        { ticker: 'TPSE', name: 'TPS Eastern Africa Ltd', sector: 'Hospitality', market: 'NSE', currency: 'KES' },
        { ticker: 'KQ', name: 'Kenya Airways PLC', sector: 'Transportation', market: 'NSE', currency: 'KES' },
        { ticker: 'XPRS', name: 'Express Kenya Ltd', sector: 'Commercial Services', market: 'NSE', currency: 'KES' },
        { ticker: 'SMER', name: 'Sameer Africa PLC', sector: 'Commercial Services', market: 'NSE', currency: 'KES' },
        { ticker: 'NBV', name: 'Nairobi Business Ventures Ltd', sector: 'Commercial Services', market: 'NSE', currency: 'KES' },
        { ticker: 'BAMB', name: 'Bamburi Cement PLC', sector: 'Construction', market: 'NSE', currency: 'KES' },
        { ticker: 'PORT', name: 'E.A. Portland Cement Co. Ltd', sector: 'Construction', market: 'NSE', currency: 'KES' },
        { ticker: 'CRWN', name: 'Crown Paints Kenya PLC', sector: 'Construction', market: 'NSE', currency: 'KES' },
        { ticker: 'ARM', name: 'ARM Cement PLC', sector: 'Construction', market: 'NSE', currency: 'KES' },
        { ticker: 'CGEN', name: 'Car & General (Kenya) PLC', sector: 'Automobiles', market: 'NSE', currency: 'KES' },
        { ticker: 'JUB', name: 'Jubilee Holdings Ltd', sector: 'Insurance', market: 'NSE', currency: 'KES' },
        { ticker: 'KNRE', name: 'Kenya Re-Insurance Corp Ltd', sector: 'Insurance', market: 'NSE', currency: 'KES' },
        { ticker: 'CIC', name: 'CIC Insurance Group PLC', sector: 'Insurance', market: 'NSE', currency: 'KES' },
        { ticker: 'BRIT', name: 'Britam Holdings PLC', sector: 'Insurance', market: 'NSE', currency: 'KES' },
        { ticker: 'LBTY', name: 'Liberty Kenya Holdings Ltd', sector: 'Insurance', market: 'NSE', currency: 'KES' },
        { ticker: 'SLAM', name: 'Sanlam Kenya PLC', sector: 'Insurance', market: 'NSE', currency: 'KES' },
        { ticker: 'CTUM', name: 'Centum Investment Company PLC', sector: 'Investment', market: 'NSE', currency: 'KES' },
        { ticker: 'OCH', name: 'Olympia Capital Holdings Ltd', sector: 'Investment', market: 'NSE', currency: 'KES' },
        { ticker: 'HAFR', name: 'Home Afrika Ltd', sector: 'Investment', market: 'NSE', currency: 'KES' },
        { ticker: 'NSE', name: 'Nairobi Securities Exchange PLC', sector: 'Investment Services', market: 'NSE', currency: 'KES' },
        { ticker: 'LKL', name: 'Longhorn Publishers Ltd', sector: 'Media', market: 'NSE', currency: 'KES' },
        { ticker: 'UCHM', name: 'Uchumi Supermarkets PLC', sector: 'Commercial Services', market: 'NSE', currency: 'KES' },
        { ticker: 'AMAC', name: 'Africa Mega Agricorp PLC', sector: 'Manufacturing', market: 'NSE', currency: 'KES' },
        { ticker: 'FMLY', name: 'Family Bank PLC', sector: 'Banking', market: 'NSE', currency: 'KES' },
        // ===== S&P 500 + NASDAQ GLOBAL STOCKS =====
        // Technology
        { ticker: 'AAPL', name: 'Apple Inc.', sector: 'Technology Hardware', market: 'Global', currency: 'USD' },
        { ticker: 'MSFT', name: 'Microsoft Corp.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'NVDA', name: 'NVIDIA Corp.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'GOOGL', name: 'Alphabet Inc.', sector: 'Internet Services', market: 'Global', currency: 'USD' },
        { ticker: 'AMZN', name: 'Amazon.com Inc.', sector: 'Internet Retail', market: 'Global', currency: 'USD' },
        { ticker: 'META', name: 'Meta Platforms Inc.', sector: 'Internet Services', market: 'Global', currency: 'USD' },
        { ticker: 'TSLA', name: 'Tesla Inc.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'AVGO', name: 'Broadcom Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'ORCL', name: 'Oracle Corp.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'AMD', name: 'Advanced Micro Devices', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'CRM', name: 'Salesforce Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'ADBE', name: 'Adobe Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'INTC', name: 'Intel Corp.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'CSCO', name: 'Cisco Systems Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'IBM', name: 'International Business Machines', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'TXN', name: 'Texas Instruments Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'QCOM', name: 'Qualcomm Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'MU', name: 'Micron Technology Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'AMAT', name: 'Applied Materials Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'NOW', name: 'ServiceNow Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'NFLX', name: 'Netflix Inc.', sector: 'Streaming Media', market: 'Global', currency: 'USD' },
        { ticker: 'ADP', name: 'Automatic Data Processing', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'ACN', name: 'Accenture PLC', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'UBER', name: 'Uber Technologies Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'ABNB', name: 'Airbnb Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'SPOT', name: 'Spotify Technology SA', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'PLTR', name: 'Palantir Technologies Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'SNOW', name: 'Snowflake Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'DDOG', name: 'Datadog Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'CRWD', name: 'CrowdStrike Holdings Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'PANW', name: 'Palo Alto Networks Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'FTNT', name: 'Fortinet Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'NET', name: 'Cloudflare Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'MDB', name: 'MongoDB Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'WDAY', name: 'Workday Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'ZS', name: 'Zscaler Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'DASH', name: 'DoorDash Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'SNAP', name: 'Snap Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'PINS', name: 'Pinterest Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'RBLX', name: 'Roblox Corp.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'ZM', name: 'Zoom Video Communications', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'DOCU', name: 'DocuSign Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'TWLO', name: 'Twilio Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'EA', name: 'Electronic Arts Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'TTWO', name: 'Take-Two Interactive', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'ANSS', name: 'ANSYS Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'CDNS', name: 'Cadence Design Systems', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'SNPS', name: 'Synopsys Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        { ticker: 'ADI', name: 'Analog Devices Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'NXPI', name: 'NXP Semiconductors NV', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'KLAC', name: 'KLA Corp.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'LRCX', name: 'Lam Research Corp.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'MCHP', name: 'Microchip Technology Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'ON', name: 'ON Semiconductor Corp.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'MPWR', name: 'Monolithic Power Systems', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'APH', name: 'Amphenol Corp.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'GLW', name: 'Corning Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'TEL', name: 'TE Connectivity Ltd', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'STX', name: 'Seagate Technology', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'WDC', name: 'Western Digital Corp.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'ENTG', name: 'Entegris Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'TER', name: 'Teradyne Inc.', sector: 'Semiconductors', market: 'Global', currency: 'USD' },
        { ticker: 'PTC', name: 'PTC Inc.', sector: 'Software', market: 'Global', currency: 'USD' },
        // Healthcare
        { ticker: 'LLY', name: 'Eli Lilly & Co.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'UNH', name: 'UnitedHealth Group Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'JNJ', name: 'Johnson & Johnson', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'MRK', name: 'Merck & Co. Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'ABBV', name: 'AbbVie Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'TMO', name: 'Thermo Fisher Scientific', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'PFE', name: 'Pfizer Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'ABT', name: 'Abbott Laboratories', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'DHR', name: 'Danaher Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'AMGN', name: 'Amgen Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'MDT', name: 'Medtronic PLC', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'SYK', name: 'Stryker Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'BSX', name: 'Boston Scientific Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'ISRG', name: 'Intuitive Surgical Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'VRTX', name: 'Vertex Pharmaceuticals', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'REGN', name: 'Regeneron Pharmaceuticals', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'GILD', name: 'Gilead Sciences Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'ZTS', name: 'Zoetis Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'CI', name: 'Cigna Group', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'ELV', name: 'Elevance Health Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'HCA', name: 'HCA Healthcare Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'MCK', name: 'McKesson Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'BDX', name: 'Becton Dickinson & Co.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'EW', name: 'Edwards Lifesciences', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'DXCM', name: 'DexCom Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'IDXX', name: 'IDEXX Laboratories Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'ALGN', name: 'Align Technology Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'WST', name: 'West Pharmaceutical Services', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'BIIB', name: 'Biogen Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'MRNA', name: 'Moderna Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        // Financial
        { ticker: 'JPM', name: 'JPMorgan Chase & Co.', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'V', name: 'Visa Inc.', sector: 'Payments', market: 'Global', currency: 'USD' },
        { ticker: 'BAC', name: 'Bank of America Corp.', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'WFC', name: 'Wells Fargo & Co.', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'GS', name: 'Goldman Sachs Group Inc.', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'MS', name: 'Morgan Stanley', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'C', name: 'Citigroup Inc.', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'BLK', name: 'BlackRock Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'SCHW', name: 'Charles Schwab Corp.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'AXP', name: 'American Express Co.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'USB', name: 'U.S. Bancorp', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'PNC', name: 'PNC Financial Services', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'TFC', name: 'Truist Financial Corp.', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'BK', name: 'Bank of New York Mellon', sector: 'Banking', market: 'Global', currency: 'USD' },
        { ticker: 'MCO', name: "Moody's Corp.", sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'SPGI', name: 'S&P Global Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'MSCI', name: 'MSCI Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'ICE', name: 'Intercontinental Exchange', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'CME', name: 'CME Group Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'PYPL', name: 'PayPal Holdings Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'SQ', name: 'Block Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'COIN', name: 'Coinbase Global Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'HOOD', name: 'Robinhood Markets Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'SOFI', name: 'SoFi Technologies Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'AFRM', name: 'Affirm Holdings Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'PGR', name: 'Progressive Corp.', sector: 'Insurance', market: 'Global', currency: 'USD' },
        { ticker: 'ALL', name: 'Allstate Corp.', sector: 'Insurance', market: 'Global', currency: 'USD' },
        { ticker: 'MET', name: 'MetLife Inc.', sector: 'Insurance', market: 'Global', currency: 'USD' },
        { ticker: 'PRU', name: 'Prudential Financial Inc.', sector: 'Insurance', market: 'Global', currency: 'USD' },
        { ticker: 'AFL', name: 'Aflac Inc.', sector: 'Insurance', market: 'Global', currency: 'USD' },
        { ticker: 'TRV', name: 'Travelers Companies Inc.', sector: 'Insurance', market: 'Global', currency: 'USD' },
        { ticker: 'CB', name: 'Chubb Ltd', sector: 'Insurance', market: 'Global', currency: 'USD' },
        { ticker: 'AIG', name: 'American International Group', sector: 'Insurance', market: 'Global', currency: 'USD' },
        { ticker: 'FIS', name: 'Fidelity National Info Services', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'FI', name: 'Fiserv Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'GPN', name: 'Global Payments Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'NDAQ', name: 'Nasdaq Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        // Consumer
        { ticker: 'WMT', name: 'Walmart Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'PG', name: 'Procter & Gamble Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'KO', name: 'Coca-Cola Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'PEP', name: 'PepsiCo Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'COST', name: 'Costco Wholesale Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'HD', name: 'Home Depot Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'MCD', name: "McDonald's Corp.", sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'NKE', name: 'Nike Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'SBUX', name: 'Starbucks Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'LOW', name: "Lowe's Companies Inc.", sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'TGT', name: 'Target Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'TJX', name: 'TJX Companies Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'CVS', name: 'CVS Health Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'EL', name: 'Estee Lauder Companies Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'CL', name: 'Colgate-Palmolive Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'KMB', name: 'Kimberly-Clark Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'MDLZ', name: 'Mondelez International Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'CMG', name: 'Chipotle Mexican Grill Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'LULU', name: 'Lululemon Athletica Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'ROST', name: 'Ross Stores Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'DG', name: 'Dollar General Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'DLTR', name: 'Dollar Tree Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'BBY', name: 'Best Buy Co. Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'KR', name: 'Kroger Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'SYY', name: 'Sysco Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'GIS', name: 'General Mills Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'K', name: 'Kellanova', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'HSY', name: 'Hershey Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'STZ', name: 'Constellation Brands Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'MNST', name: 'Monster Beverage Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'KHC', name: 'Kraft Heinz Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'CHD', name: 'Church & Dwight Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'CLX', name: 'Clorox Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'MAR', name: 'Marriott International Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'HLT', name: 'Hilton Worldwide Holdings', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'MGM', name: 'MGM Resorts International', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'WYNN', name: 'Wynn Resorts Ltd', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'LVS', name: 'Las Vegas Sands Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'CZR', name: 'Caesars Entertainment Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'DKNG', name: 'DraftKings Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'TSCO', name: 'Tractor Supply Co.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'DHI', name: 'D.R. Horton Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'LEN', name: 'Lennar Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'NVR', name: 'NVR Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'PHM', name: 'PulteGroup Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'W', name: 'Wayfair Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'CHWY', name: 'Chewy Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'ORLY', name: "O'Reilly Automotive Inc.", sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'AZO', name: 'AutoZone Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'CTAS', name: 'Cintas Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        // Energy
        { ticker: 'XOM', name: 'Exxon Mobil Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'CVX', name: 'Chevron Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'COP', name: 'ConocoPhillips', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'EOG', name: 'EOG Resources Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'SLB', name: 'Schlumberger NV', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'OXY', name: 'Occidental Petroleum Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'PSX', name: 'Phillips 66', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'MPC', name: 'Marathon Petroleum Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'VLO', name: 'Valero Energy Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'HAL', name: 'Halliburton Co.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'BKR', name: 'Baker Hughes Co.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'DVN', name: 'Devon Energy Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'HES', name: 'Hess Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'WMB', name: 'Williams Companies Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'OKE', name: 'ONEOK Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'KMI', name: 'Kinder Morgan Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        // Manufacturing & Industrials
        { ticker: 'GE', name: 'General Electric Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'CAT', name: 'Caterpillar Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'BA', name: 'Boeing Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'HON', name: 'Honeywell International Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'RTX', name: 'RTX Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'UPS', name: 'United Parcel Service Inc.', sector: 'Transportation', market: 'Global', currency: 'USD' },
        { ticker: 'DE', name: 'Deere & Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'MMM', name: '3M Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'LMT', name: 'Lockheed Martin Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'NOC', name: 'Northrop Grumman Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'GD', name: 'General Dynamics Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'LHX', name: 'L3Harris Technologies Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'TDG', name: 'TransDigm Group Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'CMI', name: 'Cummins Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'PCAR', name: 'PACCAR Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'EMR', name: 'Emerson Electric Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'ETN', name: 'Eaton Corp. PLC', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'ITW', name: 'Illinois Tool Works Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'PWR', name: 'Quanta Services Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'VMC', name: 'Vulcan Materials Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'MLM', name: 'Martin Marietta Materials', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'FCX', name: 'Freeport-McMoRan Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'NEM', name: 'Newmont Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'DOW', name: 'Dow Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'DD', name: 'DuPont de Nemours Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'APD', name: 'Air Products & Chemicals Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'SHW', name: 'Sherwin-Williams Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'PPG', name: 'PPG Industries Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'ECL', name: 'Ecolab Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'IFF', name: 'International Flavors & Fragrances', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'WM', name: 'Waste Management Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'RSG', name: 'Republic Services Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'CPRT', name: 'Copart Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'GPC', name: 'Genuine Parts Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        // Telecom & Media
        { ticker: 'T', name: 'AT&T Inc.', sector: 'Telecommunications', market: 'Global', currency: 'USD' },
        { ticker: 'VZ', name: 'Verizon Communications Inc.', sector: 'Telecommunications', market: 'Global', currency: 'USD' },
        { ticker: 'CMCSA', name: 'Comcast Corp.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'CHTR', name: 'Charter Communications Inc.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'DIS', name: 'Walt Disney Co.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'WBD', name: 'Warner Bros. Discovery Inc.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'FOXA', name: 'Fox Corp.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'NWSA', name: 'News Corp.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'PARA', name: 'Paramount Global', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'LYV', name: 'Live Nation Entertainment Inc.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'OMC', name: 'Omnicom Group Inc.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'IPG', name: 'Interpublic Group of Cos.', sector: 'Media', market: 'Global', currency: 'USD' },
        // Transportation
        { ticker: 'F', name: 'Ford Motor Co.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'GM', name: 'General Motors Co.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'TM', name: 'Toyota Motor Corp.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'HMC', name: 'Honda Motor Co.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'AAL', name: 'American Airlines Group', sector: 'Transportation', market: 'Global', currency: 'USD' },
        { ticker: 'DAL', name: 'Delta Air Lines Inc.', sector: 'Transportation', market: 'Global', currency: 'USD' },
        { ticker: 'UAL', name: 'United Airlines Holdings Inc.', sector: 'Transportation', market: 'Global', currency: 'USD' },
        { ticker: 'LUV', name: 'Southwest Airlines Co.', sector: 'Transportation', market: 'Global', currency: 'USD' },
        { ticker: 'FDX', name: 'FedEx Corp.', sector: 'Transportation', market: 'Global', currency: 'USD' },
        // Real Estate
        { ticker: 'PLD', name: 'Prologis Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'AMT', name: 'American Tower Corp.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'EQIX', name: 'Equinix Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'SPG', name: 'Simon Property Group', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'PSA', name: 'Public Storage', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'O', name: 'Realty Income Corp.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'WELL', name: 'Welltower Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'AVB', name: 'AvalonBay Communities Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'DLR', name: 'Digital Realty Trust Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        // Additional S&P 500 stocks
        { ticker: 'BRK.B', name: 'Berkshire Hathaway Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'FANG', name: 'Diamondback Energy Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'TT', name: 'Trane Technologies PLC', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'PH', name: 'Parker-Hannifin Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'ROK', name: 'Rockwell Automation Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'AME', name: 'AMETEK Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'OTIS', name: 'Otis Worldwide Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'CARR', name: 'Carrier Global Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'JCI', name: 'Johnson Controls International', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'IR', name: 'Ingersoll Rand Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'XYL', name: 'Xylem Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'WAT', name: 'Waters Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'MHK', name: 'Mohawk Industries Inc.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'IP', name: 'International Paper Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'WRK', name: 'WestRock Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'EXC', name: 'Exelon Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'AEP', name: 'American Electric Power', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'DUK', name: 'Duke Energy Corp.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'SO', name: 'Southern Co.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'NEE', name: 'NextEra Energy Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'SRE', name: 'Sempra Energy', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'PEG', name: 'Public Service Enterprise Group', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'ED', name: 'Consolidated Edison Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'XEL', name: 'Xcel Energy Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'EIX', name: 'Edison International', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'SBAC', name: 'SBA Communications Corp.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'CCI', name: 'Crown Castle Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'EQR', name: 'Equity Residential', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'UDR', name: 'UDR Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'INVH', name: 'Invitation Homes Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'CPT', name: 'Camden Property Trust', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'ESS', name: 'Essex Property Trust Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'MAA', name: 'Mid-America Apartment Communities', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'RMD', name: 'ResMed Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'PODD', name: 'Insulet Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'HOLX', name: 'Hologic Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'DVA', name: 'DaVita Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'UHS', name: 'Universal Health Services', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'COO', name: 'Cooper Companies Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'STE', name: 'Steris PLC', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'RGEN', name: 'Repligen Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'EXAS', name: 'Exact Sciences Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'LH', name: 'Labcorp Holdings Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'DGX', name: 'Quest Diagnostics Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'BIO', name: 'Bio-Rad Laboratories Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'TECH', name: 'Bio-Techne Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'MTD', name: 'Mettler-Toledo International', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'KEYS', name: 'Keysight Technologies Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'TRMB', name: 'Trimble Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'JBL', name: 'Jabil Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'FLEX', name: 'Flex Ltd', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'VTR', name: 'Ventas Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'ARE', name: 'Alexandria Real Estate Equities', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'BXP', name: 'Boston Properties Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'REG', name: 'Regency Centers Corp.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'KRC', name: 'Kilroy Realty Corp.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'WPC', name: 'WP Carey Inc.', sector: 'Real Estate', market: 'Global', currency: 'USD' },
        { ticker: 'SNA', name: 'Snap-on Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'SWK', name: 'Stanley Black & Decker Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'MAS', name: 'Masco Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'AMCR', name: 'Amcor PLC', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'BERY', name: 'Berry Global Group Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'CE', name: 'Celanese Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'EMN', name: 'Eastman Chemical Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'ALB', name: 'Albemarle Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'MOS', name: 'Mosaic Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'CF', name: 'CF Industries Holdings Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'STLD', name: 'Steel Dynamics Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'NUE', name: 'Nucor Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'RS', name: 'Reliance Steel & Aluminum', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'ZBRA', name: 'Zebra Technologies Corp.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'IPGP', name: 'IPG Photonics Corp.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'GNRC', name: 'Generac Holdings Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'AYI', name: 'Acuity Brands Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'DOV', name: 'Dover Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'NDSN', name: 'Nordson Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'FLS', name: 'Flowserve Corp.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'XYL', name: 'Xylem Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'WAB', name: 'Westinghouse Air Brake Tech', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'GWW', name: 'W.W. Grainger Inc.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        { ticker: 'FAST', name: 'Fastenal Co.', sector: 'Manufacturing', market: 'Global', currency: 'USD' },
        // Meme / Speculative / Popular
        { ticker: 'GME', name: 'GameStop Corp.', sector: 'Consumer', market: 'Global', currency: 'USD' },
        { ticker: 'AMC', name: 'AMC Entertainment Holdings', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'SIRI', name: 'Sirius XM Holdings Inc.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'EBAY', name: 'eBay Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'ETSY', name: 'Etsy Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'MARA', name: 'Marathon Digital Holdings', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'RIOT', name: 'Riot Platforms Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'CLSK', name: 'CleanSpark Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'UPST', name: 'Upstart Holdings Inc.', sector: 'Financial', market: 'Global', currency: 'USD' },
        { ticker: 'SEDG', name: 'SolarEdge Technologies Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'ENPH', name: 'Enphase Energy Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'PLUG', name: 'Plug Power Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'FCEL', name: 'FuelCell Energy Inc.', sector: 'Energy', market: 'Global', currency: 'USD' },
        { ticker: 'NVTA', name: 'Invitae Corp.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'FUBO', name: 'fuboTV Inc.', sector: 'Media', market: 'Global', currency: 'USD' },
        { ticker: 'RIVN', name: 'Rivian Automotive Inc.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'LCID', name: 'Lucid Group Inc.', sector: 'Automobiles', market: 'Global', currency: 'USD' },
        { ticker: 'CHPT', name: 'ChargePoint Holdings Inc.', sector: 'Technology', market: 'Global', currency: 'USD' },
        { ticker: 'CRSP', name: 'CRISPR Therapeutics AG', sector: 'Healthcare', market: 'Global', currency: 'USD' },
        { ticker: 'EDIT', name: 'Editas Medicine Inc.', sector: 'Healthcare', market: 'Global', currency: 'USD' },
      ];

      for (const s of allSeeds) {
        await pool.query(
          `INSERT INTO stocks (ticker, name, sector, market, currency) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (ticker) DO NOTHING`,
          [s.ticker, s.name, s.sector, s.market, s.currency]
        );
      }
      console.log(`Seeded ${allSeeds.length} stocks into database`);
    } else {
      console.log('Stocks table already contains data, skipping seed');
    }

    // Ensure recently-listed NSE tickers are searchable even on an already-seeded
    // database (the seed block above only runs on a fresh, empty table). Family
    // Bank listed as FMLY (ISIN KE9930006987).
    await pool.query(
      `INSERT INTO stocks (ticker, name, sector, market, currency) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (ticker) DO UPDATE SET name = EXCLUDED.name, market = EXCLUDED.market, currency = EXCLUDED.currency`,
      ['FMLY', 'Family Bank PLC', 'Banking', 'NSE', 'KES']
    ).catch((err) => console.warn('ensure FMLY stock:', err.message));

    // Family Bank was previously mis-keyed as FABL (which is Faysal Bank,
    // Pakistan) in the stocks table. Deactivate that stale row so search returns
    // only the correct FMLY listing.
    await pool.query(
      `UPDATE stocks SET is_active = false WHERE ticker = $1 AND name ILIKE $2`,
      ['FABL', '%family bank%']
    ).catch(() => {});

    await pool.query(`CREATE TABLE IF NOT EXISTS subscription_plans (
      id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL UNIQUE,
      description TEXT, price_kes NUMERIC(15,2) NOT NULL DEFAULT 0,
      price_usd NUMERIC(15,2) NOT NULL DEFAULT 0,
      features JSONB DEFAULT '[]', is_active BOOLEAN DEFAULT true,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS subscriptions (
      id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      plan_id INTEGER REFERENCES subscription_plans(id),
      status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'cancelled', 'expired', 'pending')),
      start_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      end_date TIMESTAMP WITH TIME ZONE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS payment_transactions (
      id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
      amount NUMERIC(15,2) NOT NULL, currency VARCHAR(3) DEFAULT 'KES',
      provider VARCHAR(50) DEFAULT 'm-pesa',
      phone_number VARCHAR(20),
      external_reference VARCHAR(100) UNIQUE,
      payhero_reference VARCHAR(100),
      status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'queued', 'success', 'failed', 'cancelled')),
      callback_data JSONB,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS plan_name VARCHAR(50)`);
    await pool.query(`ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS duration_months INTEGER DEFAULT 1`);

    // --- Affiliate Program Tables ---
    await pool.query(`CREATE TABLE IF NOT EXISTS affiliates (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE UNIQUE,
      referral_code VARCHAR(20) NOT NULL UNIQUE,
      total_earned NUMERIC(10,2) DEFAULT 0,
      pending_balance NUMERIC(10,2) DEFAULT 0,
      paid_out NUMERIC(10,2) DEFAULT 0,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    await pool.query(`CREATE TABLE IF NOT EXISTS referrals (
      id SERIAL PRIMARY KEY,
      affiliate_id INTEGER REFERENCES affiliates(id) ON DELETE CASCADE,
      referred_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE UNIQUE,
      subscription_tier VARCHAR(50),
      commission_amount NUMERIC(10,2) DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'paid', 'cancelled')),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      paid_at TIMESTAMP WITH TIME ZONE
    );`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by INTEGER REFERENCES affiliates(id)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_referrals_affiliate_id ON referrals(affiliate_id)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_referrals_referred_user_id ON referrals(referred_user_id)`);

    await pool.query(`CREATE TABLE IF NOT EXISTS refresh_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      token_hash VARCHAR(64) NOT NULL,
      expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
      revoked BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hash ON refresh_tokens(token_hash)`);

    await pool.query(`CREATE TABLE IF NOT EXISTS affiliate_payouts (
      id SERIAL PRIMARY KEY,
      affiliate_id INTEGER REFERENCES affiliates(id) ON DELETE CASCADE,
      amount NUMERIC(10,2) NOT NULL,
      payment_method VARCHAR(50),
      payment_details VARCHAR(255),
      status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'paid', 'rejected')),
      notes TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      processed_at TIMESTAMP WITH TIME ZONE
    );`);

    // Backfill referral records for users who signed up with a referral code before affiliate tables existed
    await pool.query(`
      INSERT INTO referrals (affiliate_id, referred_user_id, status)
      SELECT u.referred_by, u.id, 'pending'
      FROM users u
      WHERE u.referred_by IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.referred_user_id = u.id)
    `);

    const planCount = await pool.query('SELECT COUNT(*) FROM subscription_plans');
    const CORE_FEATURES = JSON.stringify(['AI market intelligence', 'Essential fundamentals analysis', 'Basic technical intelligence', 'News & sentiment (Basic)', 'Portfolio tracking']);
    const PRO_FEATURES = JSON.stringify(['AI market intelligence', 'Advanced fundamentals analysis', 'Advanced technical intelligence', 'News & sentiment', 'Insider activity intelligence', 'AI stock comparison', 'Advanced stock screening', 'Investment thesis & analysis', 'Bull / Bear case analysis', 'Advanced portfolio risk analysis', 'Priority support']);
    const PREMIUM_FEATURES = JSON.stringify(['AI market intelligence', 'Advanced fundamentals analysis', 'Advanced technical intelligence', 'News & sentiment', 'Insider activity intelligence', 'AI stock comparison', 'AI multi-market stock screening', 'Investment thesis & analysis', 'Bull / Bear case analysis', 'Advanced portfolio risk analysis', 'Cross-market intelligence', 'Human analyst insights & research', 'Analyst market commentary', 'Analyst Q&A support', 'Dedicated support']);
    const INSTITUTIONAL_FEATURES = JSON.stringify(['API access', 'White-label analytics', 'Dedicated support', 'Team seats', 'Custom data feeds']);
    if (parseInt(planCount.rows[0].count) === 0) {
      await pool.query(`INSERT INTO subscription_plans (name, description, price_kes, price_usd, features) VALUES
        ('Core', 'Understand the market', 1278, 9.83, $1::jsonb),
        ('Pro', 'Research better', 2571, 19.78, $2::jsonb),
        ('Premium', 'Operate like a serious investor', 6452, 49.63, $3::jsonb),
        ('Institutional', 'For brokers, funds and advisors', 26000, 200, $4::jsonb)
      `, [CORE_FEATURES, PRO_FEATURES, PREMIUM_FEATURES, INSTITUTIONAL_FEATURES]);
    } else {
      // Live plans are Core / Pro / Premium. Legacy 'Starter' is renamed to Core
      // rather than left behind; Pro and Premium are normalised on every boot so
      // the stored pricing can never drift from the advertised pricing.
      await pool.query(`UPDATE subscription_plans SET name = 'Core', description = 'Understand the market', price_kes = 1278, price_usd = 9.83, features = $1::jsonb WHERE name = 'Starter'`, [CORE_FEATURES]);
      const coreExists = await pool.query(`SELECT id FROM subscription_plans WHERE name = 'Core'`);
      if (coreExists.rows.length === 0) {
        await pool.query(`INSERT INTO subscription_plans (name, description, price_kes, price_usd, features) VALUES ('Core', 'Understand the market', 1278, 9.83, $1::jsonb)`, [CORE_FEATURES]);
      } else {
        await pool.query(`UPDATE subscription_plans SET description = 'Understand the market', price_kes = 1278, price_usd = 9.83, features = $1::jsonb WHERE name = 'Core'`, [CORE_FEATURES]);
      }
      await pool.query(`UPDATE subscription_plans SET description = 'Research better', price_kes = 2571, price_usd = 19.78, features = $1::jsonb WHERE name = 'Pro'`, [PRO_FEATURES]);
      await pool.query(`UPDATE subscription_plans SET description = 'Operate like a serious investor', price_kes = 6452, price_usd = 49.63, features = $1::jsonb WHERE name = 'Premium'`, [PREMIUM_FEATURES]);
      await pool.query(`UPDATE subscription_plans SET name = 'Institutional', price_kes = 26000, price_usd = 200, description = 'For brokers, funds and advisors', features = $1::jsonb WHERE name = 'Enterprise'`, [INSTITUTIONAL_FEATURES]);
      // Retire the legacy NSE-specific 'NSE Pro' row if it is still around.
      await pool.query(`DELETE FROM subscription_plans WHERE name = 'NSE Pro'`);
      // Remove Free plan if it exists
      await pool.query(`DELETE FROM subscription_plans WHERE LOWER(name) = 'free'`);
    }

    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_tier VARCHAR(50) DEFAULT 'free'`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status VARCHAR(20) DEFAULT 'free'`);
    await pool.query(`ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS duration_months INTEGER DEFAULT 1`);
    await pool.query(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS expiry_email_1_sent_at TIMESTAMP WITH TIME ZONE`);
    await pool.query(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS expiry_email_2_sent_at TIMESTAMP WITH TIME ZONE`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_start_date TIMESTAMP WITH TIME ZONE`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_end_date TIMESTAMP WITH TIME ZONE`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_start_date TIMESTAMP WITH TIME ZONE DEFAULT NOW()`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS visible_in_directory BOOLEAN DEFAULT true`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS commitment_fee_paid BOOLEAN DEFAULT false`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45) DEFAULT NULL`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS country VARCHAR(100) DEFAULT NULL`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS city VARCHAR(100) DEFAULT NULL`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS region VARCHAR(100) DEFAULT NULL`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS latitude NUMERIC(10,7) DEFAULT NULL`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS longitude NUMERIC(10,7) DEFAULT NULL`);
    // Grant existing free users a trial from their signup date
    await pool.query(`UPDATE users SET trial_start_date = created_at WHERE trial_start_date IS NULL AND subscription_tier = 'free'`);
    // Set default duration_months for existing plans that don't have it
    await pool.query(`UPDATE subscription_plans SET duration_months = 1 WHERE duration_months IS NULL`);

    // NOTE: Free-tier users CAN have 'active' status for API access.
    // The middleware (requireActiveSubscription) allows free tier with active status.
    // Commented out the migration that was reverting free tier users to 'free' status:
    // await pool.query(`UPDATE users SET subscription_status = 'free' WHERE subscription_tier = 'free' AND subscription_status = 'active'`);
    // Seed subscription records for existing users with non-free tiers missing from subscriptions table
    await pool.query(`
      INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
      SELECT u.id, sp.id, u.subscription_status, COALESCE(u.subscription_start_date, u.created_at),
        COALESCE(u.subscription_end_date,
          CASE WHEN sp.duration_months = 12
            THEN COALESCE(u.subscription_start_date, u.created_at) + INTERVAL '12 months'
            ELSE COALESCE(u.subscription_start_date, u.created_at) + INTERVAL '1 month'
          END)
      FROM users u
      JOIN subscription_plans sp ON LOWER(sp.name) = LOWER(u.subscription_tier)
      WHERE u.subscription_tier != 'free'
        AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id)
    `);

    // Signal engine tables
    await pool.query(`CREATE TABLE IF NOT EXISTS signal_history (
      id SERIAL PRIMARY KEY,
      ticker VARCHAR(20) NOT NULL,
      signal VARCHAR(20) NOT NULL,
      confidence INTEGER,
      price NUMERIC(15,2),
      change_pct NUMERIC(10,4),
      entry_price NUMERIC(15,2),
      stop_loss NUMERIC(15,2),
      target1 NUMERIC(15,2),
      target2 NUMERIC(15,2),
      target3 NUMERIC(15,2),
      stage_idx INTEGER DEFAULT 0,
      risk_reward NUMERIC(5,2),
      sector VARCHAR(100),
      market VARCHAR(20),
      currency VARCHAR(10),
      trade_type VARCHAR(20),
      timeframe VARCHAR(20),
      reason TEXT,
      position_size INTEGER DEFAULT 25,
      generated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    // Migration: add position_size column if missing (safe for existing tables)
    await pool.query(`ALTER TABLE signal_history ADD COLUMN IF NOT EXISTS position_size INTEGER DEFAULT 25`).catch(() => {});
    await pool.query(`ALTER TABLE signal_history ADD COLUMN IF NOT EXISTS analysis_data JSONB`).catch(() => {});
    await pool.query(`ALTER TABLE signal_history ADD COLUMN IF NOT EXISTS target3 NUMERIC(15,2)`).catch(() => {});
    await pool.query(`ALTER TABLE signal_history ADD COLUMN IF NOT EXISTS stage_idx INTEGER DEFAULT 0`).catch(() => {});
    await pool.query('CREATE INDEX IF NOT EXISTS idx_signal_history_ticker ON signal_history(ticker)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_signal_history_generated_at ON signal_history(generated_at)');

    await pool.query(`CREATE TABLE IF NOT EXISTS signal_outcomes (
      id SERIAL PRIMARY KEY,
      ticker VARCHAR(20) NOT NULL,
      entry_price NUMERIC(15,2),
      signal VARCHAR(20),
      exit_price NUMERIC(15,2),
      result VARCHAR(10) CHECK (result IN ('win', 'loss')),
      recorded_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      signal_history_id INTEGER REFERENCES signal_history(id) ON DELETE SET NULL,
      position_size INTEGER DEFAULT 25
    );`);
    await pool.query(`ALTER TABLE signal_outcomes ADD COLUMN IF NOT EXISTS position_size INTEGER DEFAULT 25`).catch(() => {});
    await pool.query(`ALTER TABLE signal_outcomes ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP WITH TIME ZONE`).catch(() => {});
    await pool.query(`ALTER TABLE signal_outcomes ADD COLUMN IF NOT EXISTS close_reason TEXT`).catch(() => {});
    await pool.query('CREATE INDEX IF NOT EXISTS idx_signal_outcomes_ticker ON signal_outcomes(ticker)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_signal_outcomes_result ON signal_outcomes(result)');

    await pool.query(`CREATE TABLE IF NOT EXISTS forward_predictions (
      id SERIAL PRIMARY KEY,
      symbol VARCHAR(20) NOT NULL,
      signal VARCHAR(20) NOT NULL,
      confidence INTEGER,
      price NUMERIC(15,2),
      stop_loss NUMERIC(15,2),
      target1 NUMERIC(15,2),
      target2 NUMERIC(15,2),
      target3 NUMERIC(15,2),
      action VARCHAR(10),
      trade_type VARCHAR(30),
      sector VARCHAR(50),
      bench_price NUMERIC(15,2),
      generated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      resolved BOOLEAN DEFAULT false,
      actual_return NUMERIC(10,4),
      correct BOOLEAN,
      superseded_at TIMESTAMP WITH TIME ZONE
    );`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_fp_symbol ON forward_predictions(symbol)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_fp_resolved ON forward_predictions(resolved)');

    await pool.query(`CREATE TABLE IF NOT EXISTS prediction_log (
      id SERIAL PRIMARY KEY,
      signal_history_id INTEGER REFERENCES signal_history(id) ON DELETE SET NULL,
      ticker VARCHAR(20) NOT NULL,
      signal_type VARCHAR(20),
      ml_prob NUMERIC(5,4),
      confidence INTEGER,
      predicted_outcome VARCHAR(10),
      actual_outcome VARCHAR(10),
      resolved_at TIMESTAMP WITH TIME ZONE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS signal_audit_log (
      id SERIAL PRIMARY KEY,
      event_type VARCHAR(50) NOT NULL,
      message TEXT,
      details JSONB,
      recorded_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS app_cache (
      cache_key VARCHAR(100) PRIMARY KEY,
      cache_value JSONB,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS engine_health (
      id SERIAL PRIMARY KEY,
      status VARCHAR(20),
      win_rate NUMERIC(5,2),
      total_trades INTEGER,
      consecutive_losses INTEGER,
      regime VARCHAR(20),
      signal_count INTEGER,
      confidence NUMERIC(5,2),
      recorded_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_engine_health_recorded_at ON engine_health(recorded_at)');

    await pool.query(`CREATE TABLE IF NOT EXISTS portfolio_state (
      id INTEGER PRIMARY KEY DEFAULT 1,
      consecutive_losses INTEGER DEFAULT 0,
      total_trades INTEGER DEFAULT 0,
      peak_value NUMERIC(15,2) DEFAULT 1,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS nse_ipos (
      id SERIAL PRIMARY KEY,
      company_name VARCHAR(255) NOT NULL,
      ticker VARCHAR(20),
      status VARCHAR(50) NOT NULL DEFAULT 'upcoming',
      listing_date DATE,
      offer_price DOUBLE PRECISION,
      current_price DOUBLE PRECISION,
      oversubscription_pct DOUBLE PRECISION,
      description TEXT,
      sector VARCHAR(100),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    await pool.query(`CREATE TABLE IF NOT EXISTS nse_corporate_actions (
      id SERIAL PRIMARY KEY,
      ticker VARCHAR(20) NOT NULL,
      action_type VARCHAR(100) NOT NULL,
      title VARCHAR(500) NOT NULL,
      description TEXT,
      event_date DATE,
      record_date DATE,
      status VARCHAR(50) DEFAULT 'pending',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    // ── Global IPOs table ──
    await pool.query(`CREATE TABLE IF NOT EXISTS global_ipos (
      id SERIAL PRIMARY KEY,
      company_name VARCHAR(255) NOT NULL,
      ticker VARCHAR(20),
      exchange VARCHAR(50),
      status VARCHAR(50) NOT NULL DEFAULT 'upcoming',
      listing_date DATE,
      offer_price DOUBLE PRECISION,
      current_price DOUBLE PRECISION,
      oversubscription_pct DOUBLE PRECISION,
      description TEXT,
      sector VARCHAR(100),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    // ── Global corporate actions table ──
    await pool.query(`CREATE TABLE IF NOT EXISTS global_corporate_actions (
      id SERIAL PRIMARY KEY,
      ticker VARCHAR(20) NOT NULL,
      exchange VARCHAR(50),
      action_type VARCHAR(100) NOT NULL,
      title VARCHAR(500) NOT NULL,
      description TEXT,
      event_date DATE,
      record_date DATE,
      status VARCHAR(50) DEFAULT 'pending',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    // Seed nse_ipos with known IPOs if empty
    try {
      const existingCount = await pool.query('SELECT COUNT(*) FROM nse_ipos');
      if (parseInt(existingCount.rows[0].count, 10) === 0) {
        const seedIpos = [
          { company_name: 'Kenya Pipeline Company', ticker: 'KPC', status: 'listed', listing_date: '2026-03-10', offer_price: 9.50, current_price: 9.10, oversubscription_pct: 105.7, description: 'Kenya Pipeline Company (KPC) made its debut on the NSE on March 10, 2026, following an oversubscribed initial public offering that marks Kenya\'s largest IPO since Safaricom\'s landmark listing in 2008. The government privatisation program offering 30% of KPC shares.', sector: 'Energy' },
          { company_name: 'ALP Industrial REIT', ticker: 'ALP', status: 'listed', listing_date: '2026-03-11', offer_price: 1.00, current_price: 1.02, oversubscription_pct: 115, description: 'ALP Industrial Real Estate Investment Trust (ALP REIT) made its debut on the NSE on March 11, 2026, following an offer that was oversubscribed by 115%. It is the NSE\'s first US dollar-denominated listing.', sector: 'Real Estate' },
          { company_name: 'Family Bank', ticker: 'FMLY', status: 'upcoming', listing_date: '2026-06-23', offer_price: 24.50, current_price: null, oversubscription_pct: null, description: 'Family Bank received formal approval from the Capital Markets Authority (CMA) to list its shares on the NSE, with trading set to begin on June 23, 2026.', sector: 'Financials' },
          { company_name: 'NSE (Self-Listing)', ticker: 'NSE', status: 'listed', listing_date: '2014-09-09', offer_price: 9.50, current_price: 19.50, oversubscription_pct: null, description: 'The Nairobi Securities Exchange self-listed in September 2014, offering 66 million shares at KES 9.50 per share. The IPO was the only NSE main-board listing between 2008 and 2026.', sector: 'Financials' },
          { company_name: 'Safaricom', ticker: 'SCOM', status: 'listed', listing_date: '2008-06-09', offer_price: 5.00, current_price: 18.55, oversubscription_pct: 530, description: 'Safaricom IPO in 2008 remains Kenya\'s largest-ever IPO. The offer was oversubscribed by 530%. Safaricom is the most valuable company on the NSE.', sector: 'Telecommunications' },
        ];
        for (const ipo of seedIpos) {
          await pool.query(
            'INSERT INTO nse_ipos (company_name, ticker, status, listing_date, offer_price, current_price, oversubscription_pct, description, sector) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
            [ipo.company_name, ipo.ticker, ipo.status, ipo.listing_date, ipo.offer_price, ipo.current_price, ipo.oversubscription_pct, ipo.description, ipo.sector]
          );
        }
        console.log('[Seed] Inserted', seedIpos.length, 'historic NSE IPOs');
      }
    } catch (seedErr) {
      console.error('[Seed] IPO seeding error:', seedErr.message);
    }

    // ── Seed global_ipos with notable historic global IPOs ──
    try {
      const existingGlobal = await pool.query('SELECT COUNT(*) FROM global_ipos');
      if (parseInt(existingGlobal.rows[0].count, 10) === 0) {
        const seedGlobal = [
          { company_name: 'Arm Holdings', ticker: 'ARM', exchange: 'NASDAQ', status: 'listed', listing_date: '2023-09-14', offer_price: 51.00, oversubscription_pct: 1500, description: 'Arm Holdings staged the largest tech IPO of 2023, pricing at $51 per share. The SoftBank-backed chip designer\'s offering was oversubscribed over 15x, valuing the company at $54.5 billion.', sector: 'Semiconductors' },
          { company_name: 'Rivian Automotive', ticker: 'RIVN', exchange: 'NASDAQ', status: 'listed', listing_date: '2021-11-10', offer_price: 78.00, oversubscription_pct: 300, description: 'Rivian\'s IPO was the largest of 2021 and the 6th-largest US IPO of all time. The EV maker raised $13.7 billion, with shares priced at $78 each.', sector: 'Automotive' },
          { company_name: 'Reddit', ticker: 'RDDT', exchange: 'NYSE', status: 'listed', listing_date: '2024-03-21', offer_price: 34.00, oversubscription_pct: 500, description: 'Reddit\'s long-awaited IPO priced at $34 per share, with strong demand pushing the social media platform\'s valuation to $6.4 billion.', sector: 'Technology' },
          { company_name: 'Facebook (Meta)', ticker: 'META', exchange: 'NASDAQ', status: 'listed', listing_date: '2012-05-18', offer_price: 38.00, oversubscription_pct: 2500, description: 'Facebook\'s 2012 IPO was one of the most anticipated in history. Despite a rocky start, Meta Platforms became one of the world\'s most valuable companies.', sector: 'Technology' },
          { company_name: 'Alibaba Group', ticker: 'BABA', exchange: 'NYSE', status: 'listed', listing_date: '2014-09-19', offer_price: 68.00, oversubscription_pct: 2000, description: 'Alibaba\'s $25 billion IPO was the largest in history at the time. The Chinese e-commerce giant priced at $68 per share on the NYSE.', sector: 'E-Commerce' },
          { company_name: 'Uber Technologies', ticker: 'UBER', exchange: 'NYSE', status: 'listed', listing_date: '2019-05-10', offer_price: 45.00, oversubscription_pct: 300, description: 'Uber\'s IPO was one of the most anticipated of 2019, pricing at $45 per share. Despite a lukewarm debut, Uber has since become profitable.', sector: 'Technology' },
          { company_name: 'Snowflake', ticker: 'SNOW', exchange: 'NYSE', status: 'listed', listing_date: '2020-09-16', offer_price: 120.00, oversubscription_pct: 5000, description: 'Snowflake\'s IPO was the largest software IPO in history. The cloud data platform priced at $120 per share and more than doubled on its first day of trading.', sector: 'Software' },
          { company_name: 'Saudi Aramco', ticker: '2222.SR', exchange: 'Tadawul', status: 'listed', listing_date: '2019-12-11', offer_price: 32.00, oversubscription_pct: 465, description: 'Saudi Aramco\'s $29.4 billion IPO was the largest in history. The state-owned oil giant listed on the Saudi Stock Exchange (Tadawul).', sector: 'Energy' },
          { company_name: 'Google (Alphabet)', ticker: 'GOOGL', exchange: 'NASDAQ', status: 'listed', listing_date: '2004-08-19', offer_price: 85.00, oversubscription_pct: 2000, description: 'Google\'s 2004 IPO was one of the most anticipated tech IPOs. The search giant raised $1.67 billion in a Dutch auction IPO, pricing at $85 per share.', sector: 'Technology' },
          { company_name: 'Visa Inc.', ticker: 'V', exchange: 'NYSE', status: 'listed', listing_date: '2008-03-19', offer_price: 44.00, oversubscription_pct: 1500, description: 'Visa\'s $17.9 billion IPO was the largest US IPO in history at the time. The payments giant priced at $44 per share on the NYSE.', sector: 'Financial Services' },
          { company_name: 'Robinhood Markets', ticker: 'HOOD', exchange: 'NASDAQ', status: 'listed', listing_date: '2021-07-29', offer_price: 38.00, oversubscription_pct: 1200, description: 'Robinhood\'s IPO was one of the most anticipated of 2021, with the retail trading platform pricing at $38 per share.', sector: 'Financial Technology' },
          { company_name: 'Zoom Video Comm.', ticker: 'ZM', exchange: 'NASDAQ', status: 'listed', listing_date: '2019-04-18', offer_price: 36.00, oversubscription_pct: 3500, description: 'Zoom\'s 2019 IPO was a standout success. The video conferencing platform priced at $36 per share and more than doubled on its first day.', sector: 'Technology' },
          { company_name: 'Snap Inc.', ticker: 'SNAP', exchange: 'NYSE', status: 'listed', listing_date: '2017-03-02', offer_price: 17.00, oversubscription_pct: 1200, description: 'Snap\'s $3.4 billion IPO was the largest tech IPO since Alibaba. The social media company priced at $17 per share on the NYSE.', sector: 'Technology' },
          { company_name: 'Lyft Inc.', ticker: 'LYFT', exchange: 'NASDAQ', status: 'listed', listing_date: '2019-03-29', offer_price: 72.00, oversubscription_pct: 800, description: 'Lyft\'s 2019 IPO was the first ridesharing company to go public, pricing at $72 per share on the NASDAQ.', sector: 'Technology' },
          { company_name: 'Peloton Interactive', ticker: 'PTON', exchange: 'NASDAQ', status: 'listed', listing_date: '2019-09-26', offer_price: 29.00, oversubscription_pct: 600, description: 'Peloton\'s 2019 IPO priced at $29 per share, with the connected fitness company raising $1.16 billion.', sector: 'Consumer Goods' },
        ];
        for (const ipo of seedGlobal) {
          await pool.query(
            'INSERT INTO global_ipos (company_name, ticker, exchange, status, listing_date, offer_price, oversubscription_pct, description, sector) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
            [ipo.company_name, ipo.ticker, ipo.exchange, ipo.status, ipo.listing_date, ipo.offer_price, ipo.oversubscription_pct, ipo.description, ipo.sector]
          );
        }
        console.log('[Seed] Inserted', seedGlobal.length, 'historic global IPOs');
      }
    } catch (seedErr) {
      console.error('[Seed] Global IPO seeding error:', seedErr.message);
    }

    // ── Migration: insert additional global IPOs that may not have been seeded ──
    try {
      const extraGlobal = [
        { company_name: 'Google (Alphabet)', ticker: 'GOOGL', exchange: 'NASDAQ', status: 'listed', listing_date: '2004-08-19', offer_price: 85.00, oversubscription_pct: 2000, description: 'Google\'s 2004 IPO was one of the most anticipated tech IPOs. The search giant raised $1.67 billion in a Dutch auction IPO, pricing at $85 per share.', sector: 'Technology' },
        { company_name: 'Visa Inc.', ticker: 'V', exchange: 'NYSE', status: 'listed', listing_date: '2008-03-19', offer_price: 44.00, oversubscription_pct: 1500, description: 'Visa\'s $17.9 billion IPO was the largest US IPO in history at the time. The payments giant priced at $44 per share on the NYSE.', sector: 'Financial Services' },
        { company_name: 'Robinhood Markets', ticker: 'HOOD', exchange: 'NASDAQ', status: 'listed', listing_date: '2021-07-29', offer_price: 38.00, oversubscription_pct: 1200, description: 'Robinhood\'s IPO was one of the most anticipated of 2021, with the retail trading platform pricing at $38 per share.', sector: 'Financial Technology' },
        { company_name: 'Zoom Video Comm.', ticker: 'ZM', exchange: 'NASDAQ', status: 'listed', listing_date: '2019-04-18', offer_price: 36.00, oversubscription_pct: 3500, description: 'Zoom\'s 2019 IPO was a standout success. The video conferencing platform priced at $36 per share and more than doubled on its first day.', sector: 'Technology' },
        { company_name: 'Snap Inc.', ticker: 'SNAP', exchange: 'NYSE', status: 'listed', listing_date: '2017-03-02', offer_price: 17.00, oversubscription_pct: 1200, description: 'Snap\'s $3.4 billion IPO was the largest tech IPO since Alibaba. The social media company priced at $17 per share on the NYSE.', sector: 'Technology' },
        { company_name: 'Lyft Inc.', ticker: 'LYFT', exchange: 'NASDAQ', status: 'listed', listing_date: '2019-03-29', offer_price: 72.00, oversubscription_pct: 800, description: 'Lyft\'s 2019 IPO was the first ridesharing company to go public, pricing at $72 per share on the NASDAQ.', sector: 'Technology' },
        { company_name: 'Peloton Interactive', ticker: 'PTON', exchange: 'NASDAQ', status: 'listed', listing_date: '2019-09-26', offer_price: 29.00, oversubscription_pct: 600, description: 'Peloton\'s 2019 IPO priced at $29 per share, with the connected fitness company raising $1.16 billion.', sector: 'Consumer Goods' },
      ];
      for (const ipo of extraGlobal) {
        const exists = await pool.query('SELECT id FROM global_ipos WHERE ticker = $1', [ipo.ticker]);
        if (exists.rows.length === 0) {
          await pool.query(
            'INSERT INTO global_ipos (company_name, ticker, exchange, status, listing_date, offer_price, oversubscription_pct, description, sector) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
            [ipo.company_name, ipo.ticker, ipo.exchange, ipo.status, ipo.listing_date, ipo.offer_price, ipo.oversubscription_pct, ipo.description, ipo.sector]
          );
        }
      }
      console.log('[Seed] Inserted extra global IPOs');

    } catch (seedErr) {
      console.error('[Seed] Extra global IPO migration error:', seedErr.message);
    }

    // ── Seed African market IPOs (Egypt, Nigeria, South Africa, Morocco, Ghana, Tunisia, Mauritius, Botswana, Namibia) ──
    try {
      const seedAfrican = [
        // Egypt (EGX)
        { company_name: 'Egyptian Financial Group-Hermes', ticker: 'EFGH', exchange: 'EGX', status: 'listed', listing_date: '2019-05-15', offer_price: 14.50, oversubscription_pct: 1200, description: 'Egypt\'s largest investment bank EFG Hermes listed on the Egyptian Exchange, pricing at EGP 14.50. The IPO was oversubscribed 12x.', sector: 'Financial Services' },
        { company_name: 'Fawry for Banking Tech', ticker: 'FWRY', exchange: 'EGX', status: 'listed', listing_date: '2019-08-08', offer_price: 6.46, oversubscription_pct: 950, description: 'Egypt\'s leading electronic payments network Fawry went public at EGP 6.46 per share, oversubscribed 9.5x.', sector: 'FinTech' },
        { company_name: 'Abu Qir Fertilizers', ticker: 'ABUK', exchange: 'EGX', status: 'listed', listing_date: '2022-03-21', offer_price: 10.50, oversubscription_pct: 300, description: 'Abu Qir Fertilizers and Chemical Industries listed on EGX at EGP 10.50, raising capital for expansion.', sector: 'Materials' },
        // Nigeria (NGX)
        { company_name: 'MTN Nigeria', ticker: 'MTNN', exchange: 'NGX', status: 'listed', listing_date: '2019-05-16', offer_price: 90.00, oversubscription_pct: 130, description: 'MTN Nigeria, the country\'s largest telecom operator, listed on the Nigerian Exchange at NGN 90 per share, raising NGN 268 billion.', sector: 'Telecommunications' },
        { company_name: 'Airtel Africa', ticker: 'AIRTELAFRI', exchange: 'NGX', status: 'listed', listing_date: '2019-07-10', offer_price: 363.00, oversubscription_pct: 125, description: 'Airtel Africa dual-listed on NGX and LSE at NGN 363, raising USD 750m for the African telecom giant.', sector: 'Telecommunications' },
        { company_name: 'BUA Foods', ticker: 'BUAFOODS', exchange: 'NGX', status: 'listed', listing_date: '2021-12-01', offer_price: 40.00, oversubscription_pct: 250, description: 'BUA Foods, part of the BUA Group, listed on NGX at NGN 40, becoming one of Nigeria\'s largest food manufacturers.', sector: 'Consumer Staples' },
        // South Africa (JSE)
        { company_name: 'Discovery Ltd', ticker: 'DSY', exchange: 'JSE', status: 'listed', listing_date: '2009-10-29', offer_price: 12.50, oversubscription_pct: 800, description: 'South African financial services group Discovery listed on the JSE at ZAR 12.50.', sector: 'Financial Services' },
        { company_name: 'Capitec Bank', ticker: 'CPI', exchange: 'JSE', status: 'listed', listing_date: '2002-02-18', offer_price: 10.00, oversubscription_pct: 1500, description: 'Capitec Bank listed on the JSE at ZAR 10, becoming one of SA\'s fastest-growing retail banks.', sector: 'Banking' },
        { company_name: 'Naspers', ticker: 'NPN', exchange: 'JSE', status: 'listed', listing_date: '1994-05-09', offer_price: 15.00, oversubscription_pct: 2000, description: 'Naspers, Africa\'s largest media and internet group, listed on the JSE and became a continental champion.', sector: 'Technology' },
        { company_name: 'Thungela Resources', ticker: 'TGA', exchange: 'JSE', status: 'listed', listing_date: '2021-06-07', offer_price: 25.00, oversubscription_pct: 400, description: 'Anglo American spun off Thungela Resources, listing on JSE at ZAR 25.', sector: 'Mining' },
        // Morocco (CSE - Casablanca Stock Exchange)
        { company_name: 'Maroc Telecom', ticker: 'IAM', exchange: 'CSE', status: 'listed', listing_date: '2004-12-13', offer_price: 155.00, oversubscription_pct: 3000, description: 'Maroc Telecom, Morocco\'s leading telecom operator, listed on CSE at MAD 155.', sector: 'Telecommunications' },
        { company_name: 'Attijariwafa Bank', ticker: 'ATW', exchange: 'CSE', status: 'listed', listing_date: '2004-12-20', offer_price: 220.00, oversubscription_pct: 1800, description: 'Attijariwafa Bank, Morocco\'s largest bank, listed on the Casablanca Stock Exchange at MAD 220.', sector: 'Banking' },
        // Ghana (GSE)
        { company_name: 'MTN Ghana', ticker: 'MTNGH', exchange: 'GSE', status: 'listed', listing_date: '2018-09-05', offer_price: 0.67, oversubscription_pct: 140, description: 'MTN Ghana listed on the Ghana Stock Exchange at GHS 0.67, the country\'s largest IPO.', sector: 'Telecommunications' },
        { company_name: 'GCB Bank', ticker: 'GCB', exchange: 'GSE', status: 'listed', listing_date: '2011-03-15', offer_price: 2.50, oversubscription_pct: 200, description: 'GCB Bank (formerly Ghana Commercial Bank) listed on GSE at GHS 2.50.', sector: 'Banking' },
        // Tunisia (BVMT - Bourse de Tunis)
        { company_name: 'Societe Tunisienne de Banque', ticker: 'STB', exchange: 'BVMT', status: 'listed', listing_date: '2016-06-20', offer_price: 8.50, oversubscription_pct: 350, description: 'STB, one of Tunisia\'s largest banks, listed on the Bourse de Tunis at TND 8.50.', sector: 'Banking' },
        // Mauritius (SEM - Stock Exchange of Mauritius)
        { company_name: 'MCB Group', ticker: 'MCB', exchange: 'SEM', status: 'listed', listing_date: '2014-01-20', offer_price: 185.00, oversubscription_pct: 600, description: 'MCB Group, Mauritius\' largest banking group, listed on SEM at MUR 185.', sector: 'Banking' },
        // Botswana (BSE - Botswana Stock Exchange)
        { company_name: 'Letshego Holdings', ticker: 'LGL', exchange: 'BSE', status: 'listed', listing_date: '2002-04-15', offer_price: 1.50, oversubscription_pct: 250, description: 'Letshego Holdings, pan-African financial services, listed on BSE at BWP 1.50.', sector: 'Financial Services' },
        // Namibia (NSX - Namibian Stock Exchange)
        { company_name: 'Namibia Breweries', ticker: 'NBS', exchange: 'NSX', status: 'listed', listing_date: '2018-05-10', offer_price: 25.00, oversubscription_pct: 180, description: 'Namibia Breweries, part of Ohlthaver & List Group, listed on NSX at NAD 25.', sector: 'Consumer Staples' },
      ];
      for (const ipo of seedAfrican) {
        await pool.query(
          'INSERT INTO global_ipos (company_name, ticker, exchange, status, listing_date, offer_price, oversubscription_pct, description, sector) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
          [ipo.company_name, ipo.ticker, ipo.exchange, ipo.status, ipo.listing_date, ipo.offer_price, ipo.oversubscription_pct, ipo.description, ipo.sector]
        );
      }
      console.log('[Seed] Inserted', seedAfrican.length, 'African market IPOs (Egypt, Nigeria, South Africa, Morocco, Ghana, Tunisia, Mauritius, Botswana, Namibia)');
    } catch (seedErr) {
      console.error('[Seed] African IPO seeding error:', seedErr.message);
    }

    // ── Seed upcoming global IPOs (widely-reported expected listings) ──
    try {
      const upcomingGlobal = [
        { company_name: 'Stripe', ticker: 'STRIPE', exchange: 'NYSE', status: 'upcoming', listing_date: '2026-12-01', offer_price: null, description: 'Stripe is one of the most valuable private fintech companies, processing hundreds of billions in payments annually. A long-awaited IPO has been rumored for years.', sector: 'Financial Technology' },
        { company_name: 'Databricks', ticker: 'DBRX', exchange: 'NASDAQ', status: 'upcoming', listing_date: '2026-11-01', offer_price: null, description: 'Databricks is a leading data and AI company valued at over $43 billion. The company has been widely expected to IPO since 2024.', sector: 'Software' },
        { company_name: 'Klarna', ticker: 'KLAR', exchange: 'NYSE', status: 'upcoming', listing_date: '2026-10-01', offer_price: null, description: 'Klarna, the Swedish buy-now-pay-later giant, filed for a US IPO and is expected to list in late 2026 after recovering from a steep valuation cut.', sector: 'Financial Technology' },
        { company_name: 'Revolut', ticker: 'REV', exchange: 'NYSE', status: 'upcoming', listing_date: '2026-09-15', offer_price: null, description: 'Revolut is a UK-based super-app offering banking, crypto, and stock trading. Valued at $45 billion, the company has announced IPO plans.', sector: 'Financial Technology' },
        { company_name: 'CoreWeave', ticker: 'CRWV', exchange: 'NASDAQ', status: 'upcoming', listing_date: '2026-09-01', offer_price: null, description: 'CoreWeave is a GPU cloud infrastructure company critical to the AI boom. Filed for IPO in 2025 with a target valuation of $35B+.', sector: 'Technology' },
      ];
      for (const ipo of upcomingGlobal) {
        const exists = await pool.query('SELECT id FROM global_ipos WHERE ticker = $1', [ipo.ticker]);
        if (exists.rows.length === 0) {
          await pool.query(
            'INSERT INTO global_ipos (company_name, ticker, exchange, status, listing_date, offer_price, oversubscription_pct, description, sector) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
            [ipo.company_name, ipo.ticker, ipo.exchange, ipo.status, ipo.listing_date, ipo.offer_price, null, ipo.description, ipo.sector]
          );
        }
      }
      const uc = await pool.query("SELECT COUNT(*) FROM global_ipos WHERE status = 'upcoming'");
      console.log('[Seed] Upcoming global IPOs in DB:', uc.rows[0].count);
    } catch (seedErr) {
      console.error('[Seed] Upcoming global IPO migration error:', seedErr.message);
    }

    // ── Seed global_corporate_actions with notable upcoming/pending events ──
    try {
      const existingGlobalCA = await pool.query('SELECT COUNT(*) FROM global_corporate_actions');
      if (parseInt(existingGlobalCA.rows[0].count, 10) === 0) {
        const seedGlobalCA = [
          { ticker: 'AAPL', exchange: 'NASDAQ', action_type: 'dividend', title: 'Apple Inc. - Quarterly Dividend of $0.25 per share', description: 'Apple announced a quarterly cash dividend of $0.25 per share. Ex-Date: 10 Feb 2026, Record: 11 Feb 2026, Payment: 18 Feb 2026.', event_date: '2026-02-10', record_date: '2026-02-11', status: 'pending' },
          { ticker: 'MSFT', exchange: 'NASDAQ', action_type: 'dividend', title: 'Microsoft Corp. - Quarterly Dividend of $0.83 per share', description: 'Microsoft declared a quarterly dividend of $0.83 per share. Ex-Date: 17 Feb 2026, Record: 18 Feb 2026, Payment: 14 Mar 2026.', event_date: '2026-02-17', record_date: '2026-02-18', status: 'pending' },
          { ticker: 'NVDA', exchange: 'NASDAQ', action_type: 'dividend', title: 'NVIDIA Corp. - Quarterly Dividend of $0.01 per share', description: 'NVIDIA declared a quarterly cash dividend of $0.01 per share. Ex-Date: 12 Mar 2026, Record: 13 Mar 2026, Payment: 28 Mar 2026.', event_date: '2026-03-12', record_date: '2026-03-13', status: 'pending' },
          { ticker: 'JPM', exchange: 'NYSE', action_type: 'dividend', title: 'JPMorgan Chase - Quarterly Dividend of $1.40 per share', description: 'JPMorgan Chase declared a quarterly dividend of $1.40 per share. Ex-Date: 4 Apr 2026, Record: 5 Apr 2026, Payment: 20 Apr 2026.', event_date: '2026-04-04', record_date: '2026-04-05', status: 'pending' },
          { ticker: 'KO', exchange: 'NYSE', action_type: 'dividend', title: 'Coca-Cola Co. - Quarterly Dividend of $0.51 per share', description: 'Coca-Cola declared a quarterly dividend of $0.51 per share. Ex-Date: 15 Mar 2026, Record: 16 Mar 2026, Payment: 1 Apr 2026.', event_date: '2026-03-15', record_date: '2026-03-16', status: 'pending' },
        ];
        for (const ca of seedGlobalCA) {
          await pool.query(
            'INSERT INTO global_corporate_actions (ticker, exchange, action_type, title, description, event_date, record_date, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING',
            [ca.ticker, ca.exchange, ca.action_type, ca.title, ca.description, ca.event_date, ca.record_date, ca.status]
          );
        }
        console.log('[Seed] Inserted', seedGlobalCA.length, 'global corporate actions');
      }
    } catch (seedErr) {
      console.error('[Seed] Global corporate actions seeding error:', seedErr.message);
    }

    // ── Platform settings table ──
    await pool.query(`CREATE TABLE IF NOT EXISTS platform_settings (
      key VARCHAR(100) PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );`);

    // Seed default platform settings if empty
    try {
      const existingSettings = await pool.query('SELECT COUNT(*) FROM platform_settings');
      if (parseInt(existingSettings.rows[0].count, 10) === 0) {
        const defaults = [
          { key: 'platform_name', value: 'StocksIntels' },
          { key: 'default_currency', value: 'KES' },
          { key: 'maintenance_mode', value: 'false' },
          { key: 'new_user_registration', value: 'true' },
          { key: 'default_subscription_tier', value: 'free' },
          { key: 'affiliate_commission_pct', value: '10' },
          { key: 'signal_confidence_threshold', value: '70' },
          { key: 'admin_email', value: 'admin@stocksintels.com' },
          { key: 'max_portfolio_watchlist', value: '50' },
          { key: 'system_announcement', value: '' },
        ];
        for (const s of defaults) {
          await pool.query(
            'INSERT INTO platform_settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [s.key, s.value]
          );
        }
        console.log('[Seed] Inserted', defaults.length, 'default platform settings');
      }
    } catch (seedErr) {
      console.error('[Seed] Platform settings seeding error:', seedErr.message);
    }

    // ── Migration: Promote first admin user to super_admin ──
    try {
      const existingSuper = await pool.query("SELECT id FROM users WHERE role = 'super_admin' LIMIT 1");
      if (existingSuper.rows.length === 0) {
        const firstAdmin = await pool.query("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1");
        if (firstAdmin.rows.length > 0) {
          await pool.query("UPDATE users SET role = 'super_admin' WHERE id = $1", [firstAdmin.rows[0].id]);
          console.log('[Migration] Promoted user', firstAdmin.rows[0].id, 'to super_admin');
        }
      }
    } catch (migErr) {
      console.error('[Migration] Super admin promotion error:', migErr.message);
    }

    // ── Testimonials table ──
    await pool.query(`CREATE TABLE IF NOT EXISTS testimonials (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      role VARCHAR(255) NOT NULL,
      content TEXT NOT NULL,
      rating INTEGER NOT NULL DEFAULT 5 CHECK (rating >= 1 AND rating <= 5),
      initials VARCHAR(10) NOT NULL,
      email VARCHAR(255),
      approved BOOLEAN NOT NULL DEFAULT false,
      rejected BOOLEAN NOT NULL DEFAULT false,
      published_at TIMESTAMP WITH TIME ZONE,
      reviewed_at TIMESTAMP WITH TIME ZONE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    )`);
    await pool.query(`ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS email VARCHAR(255)`).catch(() => {});
    await pool.query(`ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS rejected BOOLEAN NOT NULL DEFAULT false`).catch(() => {});
    await pool.query(`ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS published_at TIMESTAMP WITH TIME ZONE`).catch(() => {});
    await pool.query(`ALTER TABLE testimonials ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE`).catch(() => {});

    await pool.query(`CREATE TABLE IF NOT EXISTS contact_messages (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) NOT NULL,
      subject VARCHAR(255) NOT NULL,
      message TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'new',
      handled_at TIMESTAMP WITH TIME ZONE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    )`);
    await pool.query(`ALTER TABLE contact_messages ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'new'`).catch(() => {});
    await pool.query(`ALTER TABLE contact_messages ADD COLUMN IF NOT EXISTS handled_at TIMESTAMP WITH TIME ZONE`).catch(() => {});

    // Restore signal-engine in-memory state now that tables are guaranteed to exist
    try {
      const { restoreStateFromDb } = require('./signalService');
      await restoreStateFromDb();
    } catch (e) {
      console.warn('[initDatabase] restoreStateFromDb failed:', e.message);
    }

    // ── NSE Financial Statements migration ──
    try {
      const fsp = require('fs');
      const pt = require('path');
      const migSql = fsp.readFileSync(pt.join(__dirname, 'db', 'migration_stock_statements.sql'), 'utf8');
      // Run SQL file statements individually for robustness
      const statements = migSql.split(';').map(s => s.trim()).filter(s => s.length > 0);
      for (const stmt of statements) {
        try { await pool.query(stmt); } catch (e) { console.warn('[Migration] Statement warning:', e.message); }
      }
      console.log('[Migration] NSE stock financial statements schema verified');
      await pool.query(`ALTER TABLE stock_fundamentals ALTER COLUMN dividend_yield TYPE numeric(12,4)`).catch(e => console.warn(e.message));
      await pool.query(`ALTER TABLE stock_fundamentals ALTER COLUMN roe TYPE numeric(12,4)`).catch(e => console.warn(e.message));
      await pool.query(`ALTER TABLE stock_fundamentals ALTER COLUMN revenue_growth TYPE numeric(12,4)`).catch(e => console.warn(e.message));
      await pool.query(`ALTER TABLE stock_fundamentals ALTER COLUMN eps_growth TYPE numeric(12,4)`).catch(e => console.warn(e.message));
    } catch (migErr) {
      console.error('[Migration] NSE financial statements migration error:', migErr.message);
    }

    // ── Signal engine column migration (signal_outcomes / forward_predictions) ──
    // Ensures resolved_at, position_size, signal_generated_at etc. exist so
    // live test / health metrics populate on every deploy, not just fresh DBs.
    try {
      const fsp = require('fs');
      const pt = require('path');
      const sigMigSql = fsp.readFileSync(pt.join(__dirname, 'db', 'migration_signal_columns.sql'), 'utf8');
      const statements = sigMigSql.split(';').map(s => s.trim()).filter(s => s.length > 0);
      for (const stmt of statements) {
        try { await pool.query(stmt); } catch (e) { console.warn('[Migration] Signal statement warning:', e.message); }
      }
      console.log('[Migration] Signal engine columns verified');
    } catch (sigMigErr) {
      console.error('[Migration] Signal engine migration error:', sigMigErr.message);
    }

    // ── Ensure financial_statements has correct schema (run unconditionally) ──
    try {
      const colInfo = await pool.query(
        `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'financial_statements'`
      );
      const colMap = {};
      for (const r of colInfo.rows) colMap[r.column_name] = r.data_type;
      // If stock_id is not integer, drop and recreate table
      if (colMap['stock_id'] && colMap['stock_id'] !== 'integer') {
        console.log('[Migration] financial_statements.stock_id is ' + colMap['stock_id'] + ', recreating table...');
        await pool.query('DROP TABLE IF EXISTS financial_statements CASCADE');
        await pool.query(`
          CREATE TABLE financial_statements (
            id SERIAL PRIMARY KEY,
            stock_id INTEGER NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
            period_type VARCHAR(10) NOT NULL DEFAULT 'annual',
            period_end_date DATE,
            file_name VARCHAR(255) NOT NULL,
            file_data BYTEA,
            file_size INTEGER,
            mime_type VARCHAR(100) DEFAULT 'application/pdf',
            status VARCHAR(20) NOT NULL DEFAULT 'pending',
            raw_text TEXT,
            parsed_data JSONB,
            error_message TEXT,
            uploaded_by INTEGER REFERENCES users(id),
            uploaded_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
            parsed_at TIMESTAMPTZ,
            processed_by VARCHAR(50)
          )
        `);
        await pool.query('CREATE INDEX IF NOT EXISTS idx_financial_statements_stock_id ON financial_statements(stock_id)');
        await pool.query('CREATE INDEX IF NOT EXISTS idx_financial_statements_status ON financial_statements(status)');
        await pool.query('CREATE INDEX IF NOT EXISTS idx_financial_statements_uploaded_at ON financial_statements(uploaded_at DESC)');
        await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS uq_fs_one_live_per_period ON financial_statements (stock_id, period_end_date) WHERE status IN (\'completed\',\'pending_review\') AND parsed_data IS NOT NULL');
        console.log('[Migration] financial_statements table recreated with correct schema');
      }
    } catch (schemaErr) {
      console.warn('[Migration] Schema check warning:', schemaErr.message);
    }

    // Reset any stuck 'processing' or 'pending' statements
    try {
      await pool.query(`UPDATE financial_statements SET status = 'failed', error_message = 'Server restarted while processing' WHERE status IN ('processing','pending')`);
    } catch {}

    // ── Seed NSE financial statements from committed JSON (idempotent) ──
    // Replays data/seed/nse_statements.json into this DB so every environment
    // (incl. the deployed instance) has NSE reports without re-scraping.
    try {
      const { seedNseData } = require('./seedNseData');
      await seedNseData();
    } catch (seedErr) {
      console.warn('[Migration] NSE seed warning:', seedErr.message);
    }

    console.log('Database schema verified');
  } catch (err) {
    console.error('Database initialization failed:', err.message);
  }
}

// ── Daily Portfolio Report Scheduler ──
// Real-portfolio (broker) report emails are PAUSED for now while the report is
// reworked (the placeholder "ACCOUNT" row, empty sector/worst-performer sections,
// etc.). Set REAL_PORTFOLIO_REPORT_ENABLED=true in the env to re-enable. The
// paper-trading report is unaffected.
const REAL_PORTFOLIO_REPORT_ENABLED = process.env.REAL_PORTFOLIO_REPORT_ENABLED === 'true';
async function sendDailyPortfolioReports() {
  if (!REAL_PORTFOLIO_REPORT_ENABLED) { console.log('[DAILY REPORT] Real portfolio report is DISABLED for now'); return; }
  try {
    const { rows: users } = await pool.query(
      `SELECT DISTINCT u.id, u.full_name, u.email FROM users u
       LEFT JOIN broker_connections bc ON bc.user_id = u.id
       LEFT JOIN portfolio_holdings ph ON ph.user_id = u.id
       WHERE bc.id IS NOT NULL OR ph.id IS NOT NULL`
    );
    if (users.length === 0) { console.log('[DAILY REPORT] No users with holdings or broker connections'); return; }
    console.log(`[DAILY REPORT] Generating reports for ${users.length} users...`);
    for (const user of users) {
      try {
        const { rows: brokers } = await pool.query(
          `SELECT bc.id,
                  bas.balance, bas.equity, bas.margin, bas.free_margin, bas.level,
                  bas.positions, bas.trade_history
           FROM broker_connections bc
           LEFT JOIN LATERAL (
             SELECT balance, equity, margin, free_margin, level, positions, trade_history
             FROM broker_account_snapshots
             WHERE broker_connection_id = bc.id
             ORDER BY snapshot_at DESC
             LIMIT 1
           ) bas ON true
           WHERE bc.user_id = $1`,
          [user.id]
        );
        if (brokers.length > 0) {
          const fxRate = await getFxRate();
          let totalEquity = 0, totalBalance = 0;
          const holdings = [];
          let hasValidSnapshot = false;
          for (const broker of brokers) {
            if (broker.balance !== null || broker.equity !== null) hasValidSnapshot = true;
            const equity = parseFloat(broker.equity) || 0;
            const balance = parseFloat(broker.balance) || 0;
            totalEquity += equity;
            totalBalance += balance;
            const positions = broker.positions || [];
            for (const pos of positions) {
              const ticker = (pos.symbol || '').toString().toUpperCase();
              if (!ticker) continue;
              const volume = parseFloat(pos.volume || '0');
              const price = parseFloat(pos.current_price || pos.price_2 || pos.price || '0');
              const profit = parseFloat(pos.profit || '0');
              const value = price * volume;
              const cost = value - profit;
              holdings.push({
                ticker,
                name: `${ticker} ${pos.type || ''}`.trim(),
                shares: volume,
                currentPrice: price,
                value: value,
                pnl: profit,
                pnlPercent: cost > 0 ? Math.round((profit / cost * 100) * 10) / 10 : 0,
                sector: 'Trading', market: 'Global', currency: 'USD',
              });
            }
          }
          // Always show account summary holding (equity/balance is reliable)
          holdings.length = 0;
          if (totalEquity > 0 || totalBalance > 0) {
            holdings.push({
              ticker: 'ACCOUNT', name: 'Trading Account', shares: 1,
              currentPrice: totalEquity, value: totalEquity, pnl: totalEquity - totalBalance,
              pnlPercent: totalBalance > 0 ? Math.round(((totalEquity - totalBalance) / totalBalance * 100) * 10) / 10 : 0,
              sector: 'Trading', market: 'Global', currency: 'USD',
            });
          }
          // Only include open positions if sync also returned valid trade history (scrape worked correctly)
          if (hasValidSnapshot && brokers.some(b => (b.trade_history || []).length > 0)) {
            const validPositions = [];
            for (const broker of brokers) {
              for (const pos of (broker.positions || [])) {
                const profit = parseFloat(pos.profit || '0');
                const volume = parseFloat(pos.volume || '0');
                const price = parseFloat(pos.current_price || pos.price_2 || pos.price || '0');
                const value = price * volume;
                if (profit !== 0 && value > 0 && volume > 0 && price > 1) {
                  validPositions.push({
                    ticker: (pos.symbol || '').toString().toUpperCase(),
                    name: `${(pos.symbol || '').toString().toUpperCase()} ${pos.type || ''}`.trim(),
                    shares: volume, currentPrice: price, value: value, pnl: profit,
                    pnlPercent: (value - profit) > 0 ? Math.round((profit / (value - profit) * 100) * 10) / 10 : 0,
                    sector: 'Trading', market: 'Global', currency: 'USD',
                  });
                }
              }
            }
            if (validPositions.length > 0) {
              const merged = deduplicateHoldings(validPositions);
              holdings.push(...merged);
            }
          }
          if (hasValidSnapshot) {
            const tv = totalEquity * fxRate, tc = totalBalance * fxRate;
            const sp = [...holdings].sort((a, b) => b.pnlPercent - a.pnlPercent);
            await sendPortfolioReportEmail(user.email, {
              userName: user.full_name, generatedAt: new Date().toISOString(),
              summary: { totalValue: Math.round(tv * 100) / 100, totalCost: Math.round(tc * 100) / 100, totalPnL: Math.round((tv - tc) * 100) / 100, pnlPercent: tc > 0 ? Math.round(((tv - tc) / tc) * 1000) / 10 : 0 },
              holdings, sectorAllocation: [], bestPerformers: sp.filter(h => h.pnlPercent > 0).slice(0, 5), worstPerformers: sp.filter(h => h.pnlPercent < 0).slice(-5).reverse(), fxRate,
            });
            console.log(`[DAILY REPORT] Broker report sent to ${user.email}`);
          } else {
            console.log(`[DAILY REPORT] User ${user.id} has broker but no valid snapshots yet`);
          }
        } else {
          const { rows } = await pool.query(
            `SELECT id, ticker, name, shares, avg_cost, current_price, sector, market, broker_connection_id FROM portfolio_holdings WHERE user_id = $1 ORDER BY ticker`,
            [user.id]
          );
          if (rows.length === 0) continue;
          const fxRate = await getFxRate();
          const holdings = [];
          let nseValue = 0, globalValue = 0, nseCost = 0, globalCost = 0;
          const brokerTickers = new Set(rows.filter(r => r.broker_connection_id > 0).map(r => r.ticker));
          const deduplicatedRows = rows.filter(r => r.broker_connection_id > 0 || !brokerTickers.has(r.ticker));
          for (const r of deduplicatedRows) {
            const lp = parseFloat(r.current_price) || await getLivePrice(r.market, r.ticker) || parseFloat(r.avg_cost) || 0;
            const ac = parseFloat(r.avg_cost) || 0;
            const sh = parseFloat(r.shares) || 0;
            const val = lp * sh, cost = ac * sh;
            if (r.market === 'NSE') { nseValue += val; nseCost += cost; } else { globalValue += val; globalCost += cost; }
            const currency = r.market === 'NSE' ? 'KES' : 'USD';
            holdings.push({
              ticker: r.ticker, name: r.name || r.ticker, shares: sh, currentPrice: lp,
              value: val, pnl: val - cost, pnlPercent: cost > 0 ? Math.round(((val - cost) / cost * 100) * 10) / 10 : 0,
              sector: r.sector || 'Other', market: r.market || 'NSE', currency,
            });
          }
          const deduped = deduplicateHoldings(holdings);
          holdings.length = 0;
          holdings.push(...deduped);
          let nseValue2 = 0, globalValue2 = 0, nseCost2 = 0, globalCost2 = 0;
          for (const h of holdings) {
            if (h.market === 'NSE') { nseValue2 += h.value; nseCost2 += h.value - h.pnl; } else { globalValue2 += h.value; globalCost2 += h.value - h.pnl; }
          }
          const tv = nseValue2 + globalValue2 * fxRate, tc = nseCost2 + globalCost2 * fxRate;
          const sectorMap = {};
          for (const h of holdings) { const vk = h.market === 'NSE' ? h.value : h.value * fxRate; sectorMap[h.sector] = (sectorMap[h.sector] || 0) + vk; }
          const sa = Object.entries(sectorMap).map(([s, v]) => ({ sector: s, value: v, pct: tv > 0 ? Math.round((v / tv) * 100) : 0 })).sort((a, b) => b.value - a.value);
          const sp = [...holdings].sort((a, b) => b.pnlPercent - a.pnlPercent);
          await sendPortfolioReportEmail(user.email, {
            userName: user.full_name, generatedAt: new Date().toISOString(),
            summary: { totalValue: Math.round(tv * 100) / 100, totalCost: Math.round(tc * 100) / 100, totalPnL: Math.round((tv - tc) * 100) / 100, pnlPercent: tc > 0 ? Math.round(((tv - tc) / tc) * 1000) / 10 : 0 },
            holdings, sectorAllocation: sa, bestPerformers: sp.filter(h => h.pnlPercent > 0).slice(0, 5), worstPerformers: sp.filter(h => h.pnlPercent < 0).slice(-5).reverse(), fxRate,
          });
          console.log(`[DAILY REPORT] Report sent to ${user.email}`);
        }
      } catch (e) { console.error(`[DAILY REPORT] Error for user ${user.id}:`, e.message); }
    }
    console.log('[DAILY REPORT] Finished');
  } catch (e) { console.error('[DAILY REPORT] Error:', e.message); }
}

// ── Deduplicate holdings by ticker (merge shares/value/cost, keep first name) ──
function deduplicateHoldings(holdings) {
  const map = {};
  for (const h of holdings) {
    const key = h.ticker.toUpperCase();
    if (map[key]) {
      const e = map[key];
      const newShares = e.shares + h.shares;
      const newValue = e.value + h.value;
      e.shares = newShares;
      e.value = newValue;
      e.pnl = e.pnl + h.pnl;
      e.currentPrice = newShares > 0 ? Math.round((newValue / newShares) * 100) / 100 : 0;
    } else {
      map[key] = { ...h };
    }
  }
  const result = Object.values(map);
  for (const h of result) {
    const cost = h.value - h.pnl;
    h.pnlPercent = cost > 0 ? Math.round((h.pnl / cost * 100) * 10) / 10 : 0;
  }
  return result;
}

// ── Daily Paper Trading Portfolio Report Scheduler ──
async function sendDailyPaperTradingReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT DISTINCT u.id, u.full_name, u.email FROM users u INNER JOIN paper_positions pp ON pp.user_id = u.id`
    );
    if (users.length === 0) { console.log('[PAPER DAILY REPORT] No users with paper trading holdings'); return; }
    console.log(`[PAPER DAILY REPORT] Generating reports for ${users.length} users...`);
    for (const user of users) {
      try {
        const { rows } = await pool.query(
          `SELECT id, ticker, name, shares, avg_cost, market, sector FROM paper_positions WHERE user_id = $1 ORDER BY ticker`,
          [user.id]
        );
        if (rows.length === 0) continue;
        const fxRate = await getFxRate();
        const holdings = [];
        let nseValue = 0, globalValue = 0, nseCost = 0, globalCost = 0;
        for (const r of rows) {
          const lp = await getLivePrice(r.market, r.ticker) || parseFloat(r.avg_cost) || 0;
          const ac = parseFloat(r.avg_cost) || 0;
          const sh = parseFloat(r.shares) || 0;
          const val = lp * sh, cost = ac * sh;
          if (r.market === 'NSE') { nseValue += val; nseCost += cost; } else { globalValue += val; globalCost += cost; }
          const currency = r.market === 'NSE' ? 'KES' : 'USD';
          holdings.push({
            ticker: r.ticker, name: r.name || r.ticker, shares: sh, currentPrice: lp,
            value: val, pnl: val - cost, pnlPercent: cost > 0 ? Math.round(((val - cost) / cost * 100) * 10) / 10 : 0,
            sector: r.sector || 'Other', market: r.market || 'NSE', currency,
          });
        }
        const tv = nseValue + globalValue * fxRate, tc = nseCost + globalCost * fxRate;
        const sectorMap = {};
        for (const h of holdings) { const vk = h.market === 'NSE' ? h.value : h.value * fxRate; sectorMap[h.sector] = (sectorMap[h.sector] || 0) + vk; }
        const sa = Object.entries(sectorMap).map(([s, v]) => ({ sector: s, value: v, pct: tv > 0 ? Math.round((v / tv) * 100) : 0 })).sort((a, b) => b.value - a.value);
        const sp = [...holdings].sort((a, b) => b.pnlPercent - a.pnlPercent).filter(h => h.pnlPercent !== 0);

        // Fetch account summary for cash
        const { rows: acctRows } = await pool.query('SELECT cash_balance, cash_balance_usd FROM paper_accounts WHERE user_id = $1', [user.id]);
        const cashKes = acctRows.length > 0 ? parseFloat(acctRows[0].cash_balance) || 0 : 0;
        const cashUsd = acctRows.length > 0 ? parseFloat(acctRows[0].cash_balance_usd) || 0 : 0;
        const cashTotal = cashKes + cashUsd * fxRate;

        await sendPortfolioReportEmail(user.email, {
          userName: user.full_name + ' (Paper Trading)',
          generatedAt: new Date().toISOString(),
          summary: {
            totalValue: Math.round((tv + cashTotal) * 100) / 100,
            totalCost: Math.round((tc + cashTotal) * 100) / 100,
            totalPnL: Math.round((tv - tc) * 100) / 100,
            pnlPercent: tc > 0 ? Math.round(((tv - tc) / tc) * 1000) / 10 : 0,
          },
          holdings, sectorAllocation: sa, bestPerformers: sp.filter(h => h.pnlPercent > 0).slice(0, 5), worstPerformers: sp.filter(h => h.pnlPercent < 0).slice(-5).reverse(), fxRate,
        });
        console.log(`[PAPER DAILY REPORT] Report sent to ${user.email}`);
      } catch (e) { console.error(`[PAPER DAILY REPORT] Error for user ${user.id}:`, e.message); }
    }
    console.log('[PAPER DAILY REPORT] Finished');
  } catch (e) { console.error('[PAPER DAILY REPORT] Error:', e.message); }
}

// ── Send single portfolio report to a specific user ──
async function sendPortfolioReportToUser(userId, email, fullName) {
  if (!REAL_PORTFOLIO_REPORT_ENABLED) { console.log('[SINGLE REPORT] Real portfolio report is DISABLED for now'); return false; }
  try {
    const { rows: brokers } = await pool.query(
      `SELECT bc.id,
              bas.balance, bas.equity, bas.margin, bas.free_margin, bas.level,
              bas.positions, bas.trade_history
       FROM broker_connections bc
       LEFT JOIN LATERAL (
         SELECT balance, equity, margin, free_margin, level, positions, trade_history
         FROM broker_account_snapshots
         WHERE broker_connection_id = bc.id
         ORDER BY snapshot_at DESC
         LIMIT 1
       ) bas ON true
       WHERE bc.user_id = $1`,
      [userId]
    );
    if (brokers.length > 0) {
      const fxRate = await getFxRate();
      let totalEquity = 0, totalBalance = 0;
      const holdings = [];
      let hasValidSnapshot = false;
      for (const broker of brokers) {
        if (broker.balance !== null || broker.equity !== null) hasValidSnapshot = true;
        const equity = parseFloat(broker.equity) || 0;
        const balance = parseFloat(broker.balance) || 0;
        totalEquity += equity;
        totalBalance += balance;
        const positions = broker.positions || [];
        for (const pos of positions) {
          const ticker = (pos.symbol || '').toString().toUpperCase();
          if (!ticker) continue;
          const volume = parseFloat(pos.volume || '0');
          const price = parseFloat(pos.current_price || pos.price_2 || pos.price || '0');
          const profit = parseFloat(pos.profit || '0');
          const value = price * volume;
          const cost = value - profit;
          holdings.push({
            ticker,
            name: `${ticker} ${pos.type || ''}`.trim(),
            shares: volume, currentPrice: price, value: value, pnl: profit,
            pnlPercent: cost > 0 ? Math.round((profit / cost * 100) * 10) / 10 : 0,
            sector: 'Trading', market: 'Global', currency: 'USD',
          });
        }
      }
      // Always show account summary holding (equity/balance is reliable)
      holdings.length = 0;
      if (totalEquity > 0 || totalBalance > 0) {
        holdings.push({
          ticker: 'ACCOUNT', name: 'Trading Account', shares: 1,
          currentPrice: totalEquity, value: totalEquity, pnl: totalEquity - totalBalance,
          pnlPercent: totalBalance > 0 ? Math.round(((totalEquity - totalBalance) / totalBalance * 100) * 10) / 10 : 0,
          sector: 'Trading', market: 'Global', currency: 'USD',
        });
      }
      // Only include open positions if sync also returned valid trade history (scrape worked correctly)
      if (hasValidSnapshot && brokers.some(b => (b.trade_history || []).length > 0)) {
        const validPositions = [];
        for (const broker of brokers) {
          for (const pos of (broker.positions || [])) {
            const profit = parseFloat(pos.profit || '0');
            const volume = parseFloat(pos.volume || '0');
            const price = parseFloat(pos.current_price || pos.price_2 || pos.price || '0');
            const value = price * volume;
            if (profit !== 0 && value > 0 && volume > 0 && price > 1) {
              validPositions.push({
                ticker: (pos.symbol || '').toString().toUpperCase(),
                name: `${(pos.symbol || '').toString().toUpperCase()} ${pos.type || ''}`.trim(),
                shares: volume, currentPrice: price, value: value, pnl: profit,
                pnlPercent: (value - profit) > 0 ? Math.round((profit / (value - profit) * 100) * 10) / 10 : 0,
                sector: 'Trading', market: 'Global', currency: 'USD',
              });
            }
          }
        }
        if (validPositions.length > 0) {
          const merged = deduplicateHoldings(validPositions);
          holdings.push(...merged);
        }
      }
      if (hasValidSnapshot) {
        const tv = totalEquity * fxRate, tc = totalBalance * fxRate;
        const sp = [...holdings].sort((a, b) => b.pnlPercent - a.pnlPercent);
        const sectorMap = {};
        for (const h of holdings) { const vk = h.market === 'NSE' ? h.value : h.value * fxRate; sectorMap[h.sector] = (sectorMap[h.sector] || 0) + vk; }
        const sa = Object.entries(sectorMap).map(([s, v]) => ({ sector: s, value: v, pct: tv > 0 ? Math.round((v / tv) * 100) : 0 })).sort((a, b) => b.value - a.value);
        await sendPortfolioReportEmail(email, {
          userName: fullName, generatedAt: new Date().toISOString(),
          summary: { totalValue: Math.round(tv * 100) / 100, totalCost: Math.round(tc * 100) / 100, totalPnL: Math.round((tv - tc) * 100) / 100, pnlPercent: tc > 0 ? Math.round(((tv - tc) / tc) * 1000) / 10 : 0 },
          holdings, sectorAllocation: sa, bestPerformers: sp.filter(h => h.pnlPercent > 0).slice(0, 5), worstPerformers: sp.filter(h => h.pnlPercent < 0).slice(-5).reverse(), fxRate,
        });
        console.log(`[SINGLE REPORT] Broker portfolio report sent to ${email}`);
        return true;
      }
      console.log(`[SINGLE REPORT] Broker exists but no valid snapshot for user ${userId}`);
      return false;
    }
    const { rows } = await pool.query(
      `SELECT id, ticker, name, shares, avg_cost, current_price, sector, market, broker_connection_id FROM portfolio_holdings WHERE user_id = $1 ORDER BY ticker`,
      [userId]
    );
    if (rows.length === 0) {
      console.log(`[SINGLE REPORT] User ${userId} has no real portfolio holdings`);
      return false;
    }
    const fxRate = await getFxRate();
    const holdings = [];
    let nseValue = 0, globalValue = 0, nseCost = 0, globalCost = 0;
    const brokerTickers = new Set(rows.filter(r => r.broker_connection_id > 0).map(r => r.ticker));
    const deduplicatedRows = rows.filter(r => r.broker_connection_id > 0 || !brokerTickers.has(r.ticker));
    for (const r of deduplicatedRows) {
      const lp = parseFloat(r.current_price) || await getLivePrice(r.market, r.ticker) || parseFloat(r.avg_cost) || 0;
      const ac = parseFloat(r.avg_cost) || 0;
      const sh = parseFloat(r.shares) || 0;
      const val = lp * sh, cost = ac * sh;
      if (r.market === 'NSE') { nseValue += val; nseCost += cost; } else { globalValue += val; globalCost += cost; }
      const currency = r.market === 'NSE' ? 'KES' : 'USD';
      holdings.push({
        ticker: r.ticker, name: r.name || r.ticker, shares: sh, currentPrice: lp,
        value: val, pnl: val - cost, pnlPercent: cost > 0 ? Math.round(((val - cost) / cost * 100) * 10) / 10 : 0,
        sector: r.sector || 'Other', market: r.market || 'NSE', currency,
      });
    }
    const deduped = deduplicateHoldings(holdings);
    holdings.length = 0;
    holdings.push(...deduped);
    let nseValue2 = 0, globalValue2 = 0, nseCost2 = 0, globalCost2 = 0;
    for (const h of holdings) {
      if (h.market === 'NSE') { nseValue2 += h.value; nseCost2 += h.value - h.pnl; } else { globalValue2 += h.value; globalCost2 += h.value - h.pnl; }
    }
    const tv = nseValue2 + globalValue2 * fxRate, tc = nseCost2 + globalCost2 * fxRate;
    const sectorMap = {};
    for (const h of holdings) { const vk = h.market === 'NSE' ? h.value : h.value * fxRate; sectorMap[h.sector] = (sectorMap[h.sector] || 0) + vk; }
    const sa = Object.entries(sectorMap).map(([s, v]) => ({ sector: s, value: v, pct: tv > 0 ? Math.round((v / tv) * 100) : 0 })).sort((a, b) => b.value - a.value);
    const sp = [...holdings].sort((a, b) => b.pnlPercent - a.pnlPercent);
    await sendPortfolioReportEmail(email, {
      userName: fullName, generatedAt: new Date().toISOString(),
      summary: { totalValue: Math.round(tv * 100) / 100, totalCost: Math.round(tc * 100) / 100, totalPnL: Math.round((tv - tc) * 100) / 100, pnlPercent: tc > 0 ? Math.round(((tv - tc) / tc) * 1000) / 10 : 0 },
      holdings, sectorAllocation: sa, bestPerformers: sp.filter(h => h.pnlPercent > 0).slice(0, 5), worstPerformers: sp.filter(h => h.pnlPercent < 0).slice(-5).reverse(), fxRate,
    });
    console.log(`[SINGLE REPORT] Real portfolio report sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[SINGLE REPORT] Error for user ${userId}:`, e.message);
    return false;
  }
}

// ── Send single paper trading portfolio report to a specific user ──
async function sendPaperTradingReportToUser(userId, email, fullName) {
  try {
    const { rows } = await pool.query(
      `SELECT id, ticker, name, shares, avg_cost, market, sector FROM paper_positions WHERE user_id = $1 ORDER BY ticker`,
      [userId]
    );
    if (rows.length === 0) {
      console.log(`[SINGLE REPORT] User ${userId} has no paper trading positions`);
      return false;
    }
    const fxRate = await getFxRate();
    const holdings = [];
    let nseValue = 0, globalValue = 0, nseCost = 0, globalCost = 0;
    for (const r of rows) {
      const lp = await getLivePrice(r.market, r.ticker) || parseFloat(r.avg_cost) || 0;
      const ac = parseFloat(r.avg_cost) || 0;
      const sh = parseFloat(r.shares) || 0;
      const val = lp * sh, cost = ac * sh;
      if (r.market === 'NSE') { nseValue += val; nseCost += cost; } else { globalValue += val; globalCost += cost; }
      const currency = r.market === 'NSE' ? 'KES' : 'USD';
      holdings.push({
        ticker: r.ticker, name: r.name || r.ticker, shares: sh, currentPrice: lp,
        value: val, pnl: val - cost, pnlPercent: cost > 0 ? Math.round(((val - cost) / cost * 100) * 10) / 10 : 0,
        sector: r.sector || 'Other', market: r.market || 'NSE', currency,
      });
    }
    const tv = nseValue + globalValue * fxRate, tc = nseCost + globalCost * fxRate;
    const sectorMap = {};
    for (const h of holdings) { const vk = h.market === 'NSE' ? h.value : h.value * fxRate; sectorMap[h.sector] = (sectorMap[h.sector] || 0) + vk; }
    const sa = Object.entries(sectorMap).map(([s, v]) => ({ sector: s, value: v, pct: tv > 0 ? Math.round((v / tv) * 100) : 0 })).sort((a, b) => b.value - a.value);
    const sp = [...holdings].sort((a, b) => b.pnlPercent - a.pnlPercent).filter(h => h.pnlPercent !== 0);

    const { rows: acctRows } = await pool.query('SELECT cash_balance, cash_balance_usd FROM paper_accounts WHERE user_id = $1', [userId]);
    const cashKes = acctRows.length > 0 ? parseFloat(acctRows[0].cash_balance) || 0 : 0;
    const cashUsd = acctRows.length > 0 ? parseFloat(acctRows[0].cash_balance_usd) || 0 : 0;
    const cashTotal = cashKes + cashUsd * fxRate;

    await sendPortfolioReportEmail(email, {
      userName: fullName + ' (Paper Trading)',
      generatedAt: new Date().toISOString(),
      summary: {
        totalValue: Math.round((tv + cashTotal) * 100) / 100,
        totalCost: Math.round((tc + cashTotal) * 100) / 100,
        totalPnL: Math.round((tv - tc) * 100) / 100,
        pnlPercent: tc > 0 ? Math.round(((tv - tc) / tc) * 1000) / 10 : 0,
      },
      holdings, sectorAllocation: sa, bestPerformers: sp.filter(h => h.pnlPercent > 0).slice(0, 5), worstPerformers: sp.filter(h => h.pnlPercent < 0).slice(-5).reverse(), fxRate,
    });
    console.log(`[SINGLE REPORT] Paper trading report sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[SINGLE REPORT] Error for user ${userId}:`, e.message);
    return false;
  }
}

async function sendHotNewsReportToUser(userId, email, fullName) {
  try {
    const { getAllNews } = require('./newsService');
    const news = await getAllNews(200);
    const hotNews = news.filter(a => a.hot).slice(0, 15);
    if (hotNews.length === 0) {
      console.log(`[HOT NEWS] No hot news found for ${email}`);
      return false;
    }
    const dateStr = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });
    const hotNewsData = hotNews.map(a => ({
      headline: a.headline,
      source: a.source,
      excerpt: a.excerpt || '',
      hotType: a.hotType,
      sentiment: a.sentiment,
      relatedStocks: a.relatedStocks || [],
      timestamp: a.timestamp,
      url: a.url,
    }));
    await withTimeout(
      sendHotNewsEmail(email, {
        userName: fullName || 'Trader',
        dateStr,
        hotNews: hotNewsData,
      }),
      30000, 'hot news email send'
    );
    console.log(`[HOT NEWS] Report sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[HOT NEWS] Error for ${email}:`, e.message);
    return false;
  }
}

async function sendDailyHotNewsReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE sentiment_opt_in = true`
    );
    if (users.length === 0) { console.log('[HOT NEWS CRON] No opted-in users'); return; }
    console.log(`[HOT NEWS CRON] Sending reports to ${users.length} users...`);
    for (const user of users) {
      try {
        await sendHotNewsReportToUser(user.id, user.email, user.full_name);
      } catch (e) {
        console.error(`[HOT NEWS CRON] Error for user ${user.id}:`, e.message);
      }
    }
    console.log('[HOT NEWS CRON] Finished');
  } catch (e) {
    console.error('[HOT NEWS CRON] Error:', e.message);
  }
}

async function sendDailySentimentReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE sentiment_opt_in = true`
    );
    if (users.length === 0) { console.log('[SENTIMENT] No opted-in users'); return; }
    console.log(`[SENTIMENT] Sending reports to ${users.length} users...`);

    // Fetch market summary data once, reuse for all users
    const [summaryRes, moversRes, globalIndicesRes] = await Promise.all([
      axios.get(`http://localhost:${port}/api/ai/market-summary`).then(r => r.data).catch(() => null),
      axios.get(`http://localhost:${port}/api/market/movers`).then(r => r.data).catch(() => ({})),
      axios.get(`http://localhost:${port}/api/indices/global`).then(r => r.data).catch(() => []),
    ]);

    const summary = summaryRes?.summary || 'Markets showing mixed activity today.';
    const sentiment = summaryRes?.sentiment || 'Neutral';
    const confidence = summaryRes?.confidence || null;
    const signals = summaryRes?.signals || { total: 0, strongBuys: 0, buys: 0, sells: 0 };
    const nseGainers = moversRes?.nse?.gainers?.slice(0, 8) || [];
    const nseLosers = moversRes?.nse?.losers?.slice(0, 8) || [];
    const globalGainers = moversRes?.global?.gainers?.slice(0, 8) || [];
    const globalLosers = moversRes?.global?.losers?.slice(0, 8) || [];
    const globalIndices = Array.isArray(globalIndicesRes) ? globalIndicesRes.slice(0, 5).map(g => ({
      name: g.name || g.label || '',
      exchange: g.exchange || '',
      value: g.price || g.value || g.close || '--',
      change: g.changePercent ? (g.changePercent.startsWith?.('+') || g.changePercent.startsWith?.('-') ? g.changePercent : (g.change >= 0 ? '+' : '') + g.changePercent + '%') : (g.change || '--'),
      ytd: g.ytd || '',
    })) : [];

    const dateStr = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });

    for (const user of users) {
      try {
        await sendDailySentimentEmail(user.email, {
          userName: user.full_name,
          summary, sentiment, confidence, dateStr,
          nseGainers, nseLosers, globalGainers, globalLosers, signals,
          globalIndices,
        });
        console.log(`[SENTIMENT] Report sent to ${user.email}`);
      } catch (e) {
        console.error(`[SENTIMENT] Error for user ${user.id}:`, e.message);
      }
    }
    console.log('[SENTIMENT] Finished');
  } catch (e) {
    console.error('[SENTIMENT] Error:', e.message);
  }
}

async function sendWeeklyDigestToUser(userId, email, fullName) {
  try {
    const [summaryRes, moversRes, newsRes, editorial, periodMovers] = await Promise.all([
      withTimeout(axios.get(`http://localhost:${port}/api/ai/market-summary`).then(r => r.data).catch(() => null), 15000, 'digest summary').catch(() => null),
      withTimeout(axios.get(`http://localhost:${port}/api/market/movers`).then(r => r.data).catch(() => ({})), 15000, 'digest movers').catch(() => ({})),
      withTimeout(axios.get(`http://localhost:${port}/api/news?limit=15`).then(r => r.data).catch(() => ({})), 15000, 'digest news').catch(() => ({})),
      withTimeout(generateWeeklyDigestContent().catch(() => ({})), 45000, 'digest content').catch(() => ({})),
      withTimeout(periodReturnsService.getPeriodMovers('1w').catch(() => ({ gainers: [], losers: [] })), 30000, 'weekly period movers').catch(() => ({ gainers: [], losers: [] })),
    ]);
    const dateStr = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });
    const newsArr = Array.isArray(newsRes) ? newsRes : (newsRes?.news || newsRes?.articles || []);
    let newsHeadlines = newsArr.slice(0, 8).map(a => ({
      headline: a.headline || a.title || '',
      source: a.source || a.sourceName || '',
    }));
    if (newsHeadlines.length === 0 && editorial?.hotNews?.length) {
      newsHeadlines = editorial.hotNews;
    }
    const nseGainers10 = editorial?.nseGainers?.length ? editorial.nseGainers.slice(0, 10) : (periodMovers?.gainers?.filter(r => r.currency === 'KES' || r.market === 'NSE').slice(0, 10) || moversRes?.nse?.gainers?.slice(0, 10) || []);
    const nseLosers10 = editorial?.nseLosers?.length ? editorial.nseLosers.slice(0, 10) : (periodMovers?.losers?.filter(r => r.currency === 'KES' || r.market === 'NSE').slice(0, 10) || moversRes?.nse?.losers?.slice(0, 10) || []);
    const globalGainers10 = editorial?.globalGainers?.length ? editorial.globalGainers.slice(0, 10) : (periodMovers?.gainers?.filter(r => r.currency !== 'KES' && r.market !== 'NSE').slice(0, 10) || moversRes?.global?.gainers?.slice(0, 10) || []);
    const globalLosers10 = editorial?.globalLosers?.length ? editorial.globalLosers.slice(0, 10) : (periodMovers?.losers?.filter(r => r.currency !== 'KES' && r.market !== 'NSE').slice(0, 10) || moversRes?.global?.losers?.slice(0, 10) || []);
    await withTimeout(
      sendWeeklyDigestEmail(email, {
        userName: fullName || 'Trader',
        dateStr,
        nseGainers: nseGainers10,
        nseLosers: nseLosers10,
        globalGainers: globalGainers10,
        globalLosers: globalLosers10,
        newsHeadlines,
        totalSignals: editorial.totalSignals || summaryRes?.signals?.total || 0,
        nseSummary: editorial.nseSummary || '',
        storyOfWeek: editorial.storyOfWeek || '',
        milestone: editorial.milestone || '',
        globalTheme: editorial.globalTheme || '',
        macroBackdrop: editorial.macroBackdrop || '',
        whatToWatch: editorial.whatToWatch || '',
        nseGlobalConnection: editorial.nseGlobalConnection || '',
        breadth: editorial.breadth,
        indices: editorial.indices,
      }),
      30000, 'digest email send'
    );
    console.log(`[DIGEST] Weekly digest sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[DIGEST] Error for ${email}:`, e.message);
    return false;
  }
}

async function sendWeeklyDigestReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE weekly_digest_opt_in = true`
    );
    if (users.length === 0) { console.log('[DIGEST] No opted-in users'); return; }
    console.log(`[DIGEST] Sending weekly digests to ${users.length} users...`);
    for (const user of users) {
      try {
        await sendWeeklyDigestToUser(user.id, user.email, user.full_name);
      } catch (e) {
        console.error(`[DIGEST] Error for user ${user.id}:`, e.message);
      }
    }
    console.log('[DIGEST] Weekly digest round finished');
  } catch (e) {
    console.error('[DIGEST] Error:', e.message);
  }
}

// ── TOP MOVERS (Weekly/Monthly/Quarterly) ──

async function sendTopMoversToUser(userId, email, fullName, period, type) {
  try {
    const editorial = await withTimeout(
      generateTopMoversContent(period).catch(() => ({})),
      60000, `top movers content (${period})`
    ).catch(() => ({}));

    const dateStr = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });

    await withTimeout(
      sendTopMoversEmail(email, {
        userName: fullName || 'Trader',
        periodLabel: editorial.periodLabel || (period === '1w' ? 'Weekly' : period === '1mo' ? 'Monthly' : 'Quarterly'),
        dateRange: editorial.dateRange || dateStr,
        period,
        nseGainers: editorial.nseGainers || [],
        nseLosers: editorial.nseLosers || [],
        globalGainers: editorial.globalGainers || [],
        globalLosers: editorial.globalLosers || [],
        sentiment: editorial.sentiment || 'Neutral',
        buys: editorial.buys || 0,
        sells: editorial.sells || 0,
        totalSignals: editorial.totalSignals || 0,
        topSectors: editorial.topSectors || [],
        worstSectors: editorial.worstSectors || [],
      }),
      30000, `top movers email send (${period})`
    );
    console.log(`[TOP MOVERS] ${type} top movers sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[TOP MOVERS] Error for ${email} (${type}):`, e.message);
    return false;
  }
}

async function sendWeeklyTopMoversReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE weekly_digest_opt_in = true`
    );
    if (users.length === 0) { console.log('[TOP MOVERS] No opted-in users for weekly'); return; }
    console.log(`[TOP MOVERS] Sending weekly top movers to ${users.length} users...`);
    for (const user of users) {
      try { await sendTopMoversToUser(user.id, user.email, user.full_name, '1w', 'weekly'); }
      catch (e) { console.error(`[TOP MOVERS] Error for user ${user.id}:`, e.message); }
    }
    console.log('[TOP MOVERS] Weekly top movers round finished');
  } catch (e) { console.error('[TOP MOVERS] Error:', e.message); }
}

async function sendMonthlyTopMoversReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE monthly_top_movers_opt_in = true`
    );
    if (users.length === 0) { console.log('[TOP MOVERS] No opted-in users for monthly'); return; }
    console.log(`[TOP MOVERS] Sending monthly top movers to ${users.length} users...`);
    for (const user of users) {
      try { await sendTopMoversToUser(user.id, user.email, user.full_name, '1mo', 'monthly'); }
      catch (e) { console.error(`[TOP MOVERS] Error for user ${user.id}:`, e.message); }
    }
    console.log('[TOP MOVERS] Monthly top movers round finished');
  } catch (e) { console.error('[TOP MOVERS] Error:', e.message); }
}

async function sendQuarterlyTopMoversReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE quarterly_top_movers_opt_in = true`
    );
    if (users.length === 0) { console.log('[TOP MOVERS] No opted-in users for quarterly'); return; }
    console.log(`[TOP MOVERS] Sending quarterly top movers to ${users.length} users...`);
    for (const user of users) {
      try { await sendTopMoversToUser(user.id, user.email, user.full_name, '3mo', 'quarterly'); }
      catch (e) { console.error(`[TOP MOVERS] Error for user ${user.id}:`, e.message); }
    }
    console.log('[TOP MOVERS] Quarterly top movers round finished');
  } catch (e) { console.error('[TOP MOVERS] Error:', e.message); }
}

// ── 2. DAILY MARKET BRIEF ──

function withTimeout(promise, ms, label = 'operation') {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

async function sendDailyBriefToUser(userId, email, fullName) {
  try {
    const editorial = await withTimeout(
      generateDailyBriefContent().catch(() => ({})),
      60000, 'brief content'
    ).catch(() => ({}));

    const dateStr = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });

    const indices = editorial?.indices || [];
    const yesterdayTopMovers = editorial?.yesterdayTopMovers || [];

    console.log(`[BRIEF] Data gathered for ${email}, sending email...`);
    await withTimeout(
      sendDailyBriefEmail(email, {
        userName: fullName || 'Trader',
        dateStr,
        indices,
        yesterdayTopMovers,
        aiSignal: editorial.aiSignal || null,
        aiSignalContext: editorial.aiSignalContext || '',
        globalIndices: editorial?.globalIndices || [],
        globalToNseConnection: editorial.globalToNseConnection || 'Global market movements overnight can set the tone for NSE open. Watch for any significant gap-ups or gap-downs in the first 30 minutes of trading.',
        calendar: editorial.calendar || [],
        analystTake: editorial.analystTake || '',
      }),
      30000, 'email send'
    );
    console.log(`[BRIEF] Daily brief sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[BRIEF] Error for ${email}:`, e.message);
    return false;
  }
}

async function sendDailyBriefReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE daily_brief_opt_in = true`
    );
    if (users.length === 0) { console.log('[BRIEF] No opted-in users'); return; }
    console.log(`[BRIEF] Sending daily briefs to ${users.length} users...`);
    for (const user of users) {
      try { await sendDailyBriefToUser(user.id, user.email, user.full_name); }
      catch (e) { console.error(`[BRIEF] Error for user ${user.id}:`, e.message); }
    }
    console.log('[BRIEF] Daily brief round finished');
  } catch (e) {
    console.error('[BRIEF] Error:', e.message);
  }
}

// ── CURATED NEWS DIGEST ──

async function sendCuratedNewsToUser(userId, email, fullName) {
  try {
    const { getAllNews } = require('./newsService');
    const dateStr = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });

    const allNews = await getAllNews(200).catch(() => []);

    const topStories = allNews.slice(0, 6).map(a => ({
      headline: a.headline,
      source: a.source,
      excerpt: a.excerpt || '',
      category: a.hotType || a.category || 'News',
      sentiment: a.sentiment || 'neutral',
      relatedStocks: a.relatedStocks || [],
    }));

    const aiInsights = allNews.filter(a => a.sentiment && a.relatedStocks?.length).slice(0, 3).map(a => ({
      ticker: a.relatedStocks[0] || '',
      insight: a.excerpt || a.headline,
      signal: a.sentiment === 'positive' ? 'BULLISH' : a.sentiment === 'negative' ? 'BEARISH' : 'NEUTRAL',
    }));

    const marketMovers = allNews.filter(a => a.relatedStocks?.length).slice(0, 8).map(a => ({
      symbol: a.relatedStocks[0] || '',
      name: a.headline?.slice(0, 50) || '',
      change: a.sentiment === 'positive' ? '+' + (Math.random() * 3 + 0.5).toFixed(2) : a.sentiment === 'negative' ? '-' + (Math.random() * 3 + 0.5).toFixed(2) : '0.00',
    }));

    const summary = allNews.length > 0
      ? `${allNews.length} curated stories today. ${allNews.filter(a => a.sentiment === 'positive').length} positive, ${allNews.filter(a => a.sentiment === 'negative').length} negative, ${allNews.filter(a => !a.sentiment || a.sentiment === 'neutral').length} neutral.`
      : 'No curated stories available right now.';

    await withTimeout(
      sendCuratedNewsEmail(email, {
        userName: fullName || 'Trader',
        dateStr,
        topStories,
        aiInsights,
        marketMovers,
        sectorHighlights: [],
        whatToWatch: [],
        summary,
      }),
      30000, 'curated news email send'
    );
    console.log(`[CURATED NEWS] Report sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[CURATED NEWS] Error for ${email}:`, e.message);
    return false;
  }
}

// ── 3. EARNINGS & CORPORATE ACTIONS ──

async function sendEarningsReportToUser(userId, email, fullName) {
  try {
    const dateStr = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });
    const editorial = await withTimeout(generateEarningsContent().catch(() => ({})), 45000, 'earnings content');

    await withTimeout(
      sendEarningsReportEmail(email, {
        userName: fullName || 'Trader',
        dateStr,
        earningsCalendar: editorial.earningsCalendar || [],
        earningsResults: editorial.earningsResults || [],
        corporateActions: editorial.corporateActions || [],
        globalEarnings: editorial.globalEarnings || [],
      }),
      30000, 'earnings email send'
    );
    console.log(`[EARNINGS] Earnings report sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[EARNINGS] Error for ${email}:`, e.message);
    return false;
  }
}

async function sendEarningsReportReports() {
  try {
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE earnings_report_opt_in = true`
    );
    if (users.length === 0) { console.log('[EARNINGS] No opted-in users'); return; }
    console.log(`[EARNINGS] Sending earnings reports to ${users.length} users...`);
    for (const user of users) {
      try { await sendEarningsReportToUser(user.id, user.email, user.full_name); }
      catch (e) { console.error(`[EARNINGS] Error for user ${user.id}:`, e.message); }
    }
    console.log('[EARNINGS] Earnings report round finished');
  } catch (e) {
    console.error('[EARNINGS] Error:', e.message);
  }
}

// ── STOCK INSIGHTS NEWSLETTER ──

const stockInsightsService = require('./stockInsightsService');

async function sendStockInsightsReports() {
  try {
    const result = await stockInsightsService.sendApprovedDraft();
    console.log(`[INSIGHTS] Newsletter round finished: ${result.sent} sent`);
  } catch (e) {
    console.error('[INSIGHTS] Error:', e.message);
  }
}

async function sendStockInsightsToUser(userId, email, fullName) {
  try {
    const { rows: drafts } = await pool.query(
      `SELECT id, subject, content FROM newsletter_drafts WHERE status = 'approved' ORDER BY draft_date DESC, id DESC LIMIT 1`
    );
    if (drafts.length === 0) return false;
    const draft = drafts[0];
    const { sendStockInsightsEmail } = require('./mailer');
    await withTimeout(
      sendStockInsightsEmail(email, { ...draft.content, userName: fullName || 'Trader' }),
      30000, 'insights email send'
    );
    console.log(`[INSIGHTS] Newsletter sent to ${email}`);
    return true;
  } catch (e) {
    console.error(`[INSIGHTS] Error for ${email}:`, e.message);
    return false;
  }
}

// ── Admin Newsletter API ─────────────────────────────────────────

app.get('/api/admin/newsletter/drafts', async (req, res) => {
  try {
    const { status, limit = 20 } = req.query;
    let sql = 'SELECT id, draft_date, subject, content, status, sent_count, created_at, updated_at, sent_at FROM newsletter_drafts';
    const params = [];
    if (status) { sql += ' WHERE status = $1'; params.push(status); }
    sql += ' ORDER BY draft_date DESC, id DESC LIMIT $' + (params.length + 1);
    params.push(parseInt(limit));
    const { rows } = await pool.query(sql, params);
    res.json({ drafts: rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/admin/newsletter/drafts/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM newsletter_drafts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Draft not found' });
    res.json(rows[0]);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/admin/newsletter/drafts/:id', async (req, res) => {
  try {
    const { subject, content } = req.body;
    const { rows: existing } = await pool.query('SELECT id, status FROM newsletter_drafts WHERE id = $1', [req.params.id]);
    if (!existing.length) return res.status(404).json({ error: 'Draft not found' });
    if (existing[0].status === 'sent') return res.status(409).json({ error: 'Cannot edit a sent draft' });

    const updates = [];
    const params = [];
    if (subject) { updates.push('subject = $' + (updates.length + 1)); params.push(subject); }
    if (content) { updates.push('content = $' + (updates.length + 1)); params.push(JSON.stringify(content)); }
    updates.push('updated_at = NOW()');
    params.push(req.params.id);

    await pool.query(`UPDATE newsletter_drafts SET ${updates.join(', ')} WHERE id = $${params.length}`, params);
    res.json({ success: true, message: 'Draft updated' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/admin/newsletter/drafts/:id/approve', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, status FROM newsletter_drafts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Draft not found' });
    if (rows[0].status === 'sent') return res.status(409).json({ error: 'Draft already sent' });
    await pool.query(`UPDATE newsletter_drafts SET status = 'approved', updated_at = NOW() WHERE id = $1`, [req.params.id]);
    res.json({ success: true, status: 'approved', message: 'Draft approved — will be sent on next cron cycle' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/admin/newsletter/drafts/:id/reject', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, status FROM newsletter_drafts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Draft not found' });
    if (rows[0].status === 'sent') return res.status(409).json({ error: 'Cannot reject a sent draft' });
    await pool.query(`UPDATE newsletter_drafts SET status = 'rejected', updated_at = NOW() WHERE id = $1`, [req.params.id]);
    res.json({ success: true, status: 'rejected', message: 'Draft rejected' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/admin/newsletter/drafts/:id/send', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { rows } = await pool.query('SELECT id, status, content, subject FROM newsletter_drafts WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Draft not found' });
    if (rows[0].status === 'sent') return res.status(409).json({ error: 'Already sent' });

    const draft = rows[0];
    const { rows: users } = await pool.query(
      `SELECT id, full_name, email FROM users WHERE stock_insights_opt_in = true AND email IS NOT NULL AND email != ''`
    );
    if (users.length === 0) return res.json({ success: true, sent: 0, message: 'No opted-in users' });

    // Respond immediately, send in background
    res.json({ success: true, message: `Sending to ${users.length} subscribers...`, sent: users.length, total: users.length });

    const { sendStockInsightsEmail } = require('./mailer');
    let sent = 0;
    for (const user of users) {
      try {
        await withTimeout(
          sendStockInsightsEmail(user.email, {
            ...draft.content,
            userName: user.full_name || 'Trader',
          }),
          30000,
          `insights email to ${user.email}`
        );
        sent++;
      } catch (e) {
        console.error(`[INSIGHTS] Failed to send to ${user.email}:`, e.message);
      }
    }

    await pool.query(
      `UPDATE newsletter_drafts SET status = 'sent', sent_at = NOW(), sent_count = $1, updated_at = NOW() WHERE id = $2`,
      [sent, id]
    );
    console.log(`[INSIGHTS] Newsletter "${draft.subject}" sent to ${sent}/${users.length} users`);
  } catch (e) {
    console.error('[INSIGHTS] Send error:', e.message);
  }
});

app.post('/api/admin/newsletter/generate', async (req, res) => {
  try {
    const force = req.body?.force === true || req.body?.force === 1 || req.query.force === '1' || req.query.force === 'true';
    const draft = await stockInsightsService.generateDailyInsights(force);
    if (!draft) return res.status(404).json({ error: 'No hot stocks found for today' });
    res.json({ success: true, draft });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/admin/newsletter/preview/:id', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT subject, content FROM newsletter_drafts WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Draft not found' });
    const { sendStockInsightsEmail } = require('./mailer');
    const html = await sendStockInsightsEmail('preview@stocksintels.com', {
      ...rows[0].content,
      userName: 'Preview User',
    }, { previewOnly: true });
    res.type('html').send(typeof html === 'string' ? html : '<p>Preview generated — check email transport</p>');
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── User preference endpoint ──

app.get('/api/user/stock-insights-preference', async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    const result = await pool.query('SELECT stock_insights_opt_in FROM users WHERE id = $1', [userId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json({ optedIn: result.rows[0].stock_insights_opt_in !== false });
  } catch (e) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

app.post('/api/user/stock-insights-preference', async (req, res) => {
  try {
    const { userId, optedIn } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId required' });
    await pool.query('UPDATE users SET stock_insights_opt_in = $1 WHERE id = $2', [!!optedIn, userId]);
    res.json({ success: true, optedIn: !!optedIn });
  } catch (e) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
});

// ── Error handling infrastructure ──────────────────────────────

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

class AppError extends Error {
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR' } = {}) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
  }
}

// ── Server-side redirects for legacy / short paths ────────
// Preserve query parameters when redirecting to /app/* routes
const redirectPaths = [
  { from: '/markets', to: '/app/markets' },
  { from: '/stocks', to: '/app/stocks' },
  { from: '/sectors', to: '/app/sectors' },
  { from: '/signals', to: '/app/signals' },
  { from: '/signals/engine', to: '/app/signals/engine' },
  { from: '/news', to: '/app/news' },
  { from: '/financials', to: '/app/financials' },
  { from: '/watchlist', to: '/app/watchlist' },
  { from: '/portfolio', to: '/app/portfolio' },
  { from: '/notifications', to: '/app/notifications' },
  { from: '/settings', to: '/app/settings' },
];

for (const { from, to } of redirectPaths) {
  app.get(from, (req, res) => {
    const search = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
    res.redirect(302, to + search);
  });
}

// Developer-portal API compatibility (documented endpoint aliases) — before SPA/404
try { require('./devportalCompat')(app); } catch (e) { console.error('[DevPortalCompat] mount failed:', e.message); }

// ── SPA fallback: serve index.html for all non-API routes ────────
// Only enabled when the backend is co-located with a built frontend.
// MUST run before the 404 handler below, or SPA deep links 404.
if (serveFrontend) {
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    // Never serve index.html for a missing static asset. Doing so returns
    // text/html for a hashed <script type="module"> request and the browser
    // fails with a strict-MIME error. A 404 is the correct, diagnosable answer.
    const lastSegment = req.path.split('/').pop() || '';
    if (req.path.startsWith('/assets/') || /\.[a-z0-9]+$/i.test(lastSegment)) {
      return res.status(404).type('text/plain').send('Not found');
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
} else {
  // API-only fallback for separate frontend deployments
  app.get('/', (_req, res) => res.json({ status: 'StocksIntels API', time: new Date().toISOString() }));
}

// 404 handler — must be after all routes
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
});

// Global error middleware — must be after 404 handler
app.use((err, _req, res, _next) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  if (err.code === 'LIMIT_FILE_SIZE' || err.message?.startsWith('File type not allowed')) {
    return res.status(400).json({ error: err.message, code: 'FILE_ERROR' });
  }
  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    return res.status(401).json({ error: 'Invalid or expired token', code: 'TOKEN_INVALID' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body', code: 'INVALID_JSON' });
  }
  console.error('[UNEXPECTED]', err.stack || err.message);
  res.status(500).json({ error: 'An unexpected error occurred', code: 'INTERNAL_ERROR' });
});

// ── Google Indexing API ──────────────────────────────────────────
const { publishUrl: gPublishUrl, batchPublish: gBatchPublish, getCredentials: gIsConfigured } = require('./googleIndexingService');

// IndexNow key verification
app.get('/fd858012a7b71d179dbf5cca330bfc1e.txt', (_req, res) => {
  res.type('text/plain').send('fd858012a7b71d179dbf5cca330bfc1e');
});

app.post('/api/admin/index-now', async (req, res) => {
  try {
    const { urls, type } = req.body;
    if (!urls || !Array.isArray(urls)) {
      return res.status(400).json({ error: 'urls array required' });
    }
    const results = await gBatchPublish(urls, type || 'URL_UPDATED');
    res.json({ results, count: results.length });
  } catch (err) {
    console.error('[IndexNow] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/indexing-status', (req, res) => {
  const configured = gIsConfigured();
  res.json({
    googleIndexingApi: configured ? 'configured' : 'not configured',
    help: configured
      ? 'POST /api/admin/index-now with { urls: [...], type: "URL_UPDATED" }'
      : 'Set GOOGLE_REFRESH_TOKEN env var on Railway',
  });
});

// ===================== START SERVER =====================

let startRetries = 0;
const MAX_START_RETRIES = 5;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    startRetries++;
    if (startRetries > MAX_START_RETRIES) {
      console.error(`Port ${port} is still in use after ${MAX_START_RETRIES} retries. Exiting.`);
      process.exit(1);
    }
    console.error(`Port ${port} is in use. Retrying in 3s... (attempt ${startRetries}/${MAX_START_RETRIES})`);
    setTimeout(() => server.listen(port, '0.0.0.0'), 3000);
  } else {
    console.error('Server error:', err.message);
  }
});

process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason instanceof Error ? reason.stack : reason);
});

process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err.stack || err.message);
  process.exit(1);
});



// Start listening immediately so health checks pass even if DB init is slow
server.listen(port, '0.0.0.0', async () => {
  console.log(`Backend server running at http://localhost:${port}`);
  try {
    await initDatabase();
    // Persist a daily NSE index close per refresh so the NSE benchmark has real
    // history to work with (no reachable free source exists - see
    // recordNseIndexHistory).
    startNseIndexHistoryRecorder();
    // Warm the turnover cache in the background so the Market page's first
    // request does not pay the full Yahoo/NSE fetch cost.
    computeTurnoverInBackground().catch(() => {});
    // Warm the daily brief too. JSE's listing page can take ~30s; doing this at
    // startup means the dashboard opens onto the cached brief instead of waiting
    // for the first on-demand generation.
    setTimeout(() => {
      if (!dailyBriefCache.data && !dailyBriefCache.inFlight) {
        dailyBriefCache.inFlight = generateDailyBriefContent()
          .then((out) => { dailyBriefCache.data = out; dailyBriefCache.at = Date.now(); return out; })
          .catch(() => null)
          .finally(() => { dailyBriefCache.inFlight = null; });
      }
    }, 10000).unref?.();
    await queueService.connect();
    queueService.onSignalUpdate((signal) => {
        if (signal.batch) {
          io.emit('signal:batch_update', signal);
          signal.signals.forEach(s => io.emit(`signal:update:${s.ticker}`, s));
          io.emit('signal:updates', signal.signals);
        } else {
          io.emit(`signal:update:${signal.ticker}`, signal);
          io.emit('signal:update', signal);
        }
      });
      queueService.onMarketUpdate((quote) => { io.emit('market:update', quote); });
      queueService.onIndexUpdate((indices) => { io.emit('indices:update', indices); });
      queueService.onSectorUpdate((sectors) => { io.emit('sectors:update', sectors); });
      queueService.onSignalNotification((payload) => {
        if (payload.batch) {
          payload.notifications.forEach((n) => {
            io.to(`user:${n.user_id}`).emit('notification', n);
          });
        }
      });
      signalEventBus.on('signal:resolved', async (payload) => {
        io.emit('signal:resolved', payload);
        io.emit(`signal:resolved:${payload.ticker}`, payload);
        // Notify all users when a monitored position hits its stop or target.
        const ticker = payload.ticker;
        const result = payload.result === 'win' ? 'target' : 'stop';
        const isWin = payload.result === 'win';
        const pct = payload.returnPct != null ? (payload.returnPct > 0 ? `+${payload.returnPct}` : `${payload.returnPct}`) : '—';
        const title = isWin ? `🎯 Target Hit: ${ticker}` : `🛑 Stop Hit: ${ticker}`;
        const body = `${ticker} ${isWin ? 'reached its target' : 'hit its stop loss'} — ${result} exit at ${payload.currentPrice != null ? payload.currentPrice : '—'} (${pct}%)`;
        const link = `/app/stock/${ticker}`;
        try {
          const { rows: users } = await pool.query('SELECT id FROM users').catch(() => ({ rows: [] }));
          for (const u of users) {
            // Dedup: skip if the same ticker/result notification was sent in the last 24h.
            const dup = await pool.query(
              `SELECT 1 FROM notifications WHERE user_id = $1 AND title = $2 AND type = 'signal' AND created_at > NOW() - INTERVAL '24 hours' LIMIT 1`,
              [u.id, title]
            );
            if (dup.rows.length > 0) continue;
            const n = await pool.query(
              `INSERT INTO notifications (user_id, title, body, type, link) VALUES ($1,$2,$3,'signal',$4)
               RETURNING id, user_id, title, body, type, read, link, created_at`,
              [u.id, title, body, link]
            );
            io.to(`user:${u.id}`).emit('notification', n.rows[0]);
          }
        } catch (e) {
          console.error('[Notifications] signal:resolved create error:', e.message);
        }
      });
      signalEventBus.on('signal:movement', async (payload) => {
        // Notify all users when a monitored position moves >5% from entry.
        const ticker = payload.ticker;
        const isUp = payload.isUp;
        const movePct = payload.movePct;
        const title = isUp ? `📈 ${ticker} up ${movePct}%` : `📉 ${ticker} down ${Math.abs(movePct)}%`;
        const body = `${ticker} moved ${isUp ? 'up' : 'down'} ${Math.abs(movePct)}% from entry ${payload.entryPrice} — current ${payload.currentPrice}`;
        const link = `/app/stock/${ticker}`;
        try {
          const { rows: users } = await pool.query('SELECT id FROM users').catch(() => ({ rows: [] }));
          for (const u of users) {
            const dup = await pool.query(
              `SELECT 1 FROM notifications WHERE user_id = $1 AND title = $2 AND type = 'price_alert' AND created_at > NOW() - INTERVAL '24 hours' LIMIT 1`,
              [u.id, title]
            );
            if (dup.rows.length > 0) continue;
            const n = await pool.query(
              `INSERT INTO notifications (user_id, title, body, type, link) VALUES ($1,$2,$3,'price_alert',$4)
               RETURNING id, user_id, title, body, type, read, link, created_at`,
              [u.id, title, body, link]
            );
            io.to(`user:${u.id}`).emit('notification', n.rows[0]);
          }
        } catch (e) {
          console.error('[Notifications] signal:movement create error:', e.message);
        }
      });
      signalEventBus.on('signal:progress', (payload) => {
        io.emit('signal:progress', payload);
        io.emit(`signal:progress:${payload.ticker}`, payload);
      });
      signalPublisher.start();
      signalPublisher.startNewsNotifications();

      // Warm the period-returns cache in the background so the first dashboard
      // visit shows Daily/Weekly/Quarterly/Yearly movers immediately instead of
      // waiting for an on-demand computation across the universe. Keeps running
      // on a loop so each period's cache is refreshed before its TTL expires.
      (async () => {
        try {
          const { warmPeriodCaches } = require('./periodReturnsService');
          warmPeriodCaches().catch(() => {});
        } catch {}
      })();

      // Immediate initial indices/sector publish
      (async () => {
        try {
          const [nse, global, sectors] = await Promise.all([
            indicesService.getNseIndices(),
            indicesService.getGlobalIndices(),
            indicesService.getSectorPerformance().catch(() => indicesService.getSyntheticSectors()),
          ]);
          const indices = [...nse, ...global];
          queueService.publishIndexUpdate(indices).catch(() => {});
          queueService.publishSectorUpdate(sectors).catch(() => {});
        } catch {}
      })();

      // Periodic indices & sector updates (every 30s)
      let idxInterval = setInterval(async () => {
        try {
          const [nse, global, sectors] = await Promise.all([
            indicesService.getNseIndices(),
            indicesService.getGlobalIndices(),
            indicesService.getSectorPerformance().catch(() => indicesService.getSyntheticSectors()),
          ]);
          const indices = [...nse, ...global];
          queueService.publishIndexUpdate(indices).catch(() => {});
          queueService.publishSectorUpdate(sectors).catch(() => {});
        } catch {}
      }, 30000);
      idxInterval.unref();
      console.log('Redis pub/sub and signal publisher initialized');

      // Deferred warmFMPCache - don't await, fire and forget
      warmFMPCache(ALL_SYMBOLS).catch(() => {});

      // Pre-warm the realtime quote cache so the first page loads are fast.
      // NSE symbols resolve from the single bulk portal ticker feed (one
      // request warms the whole universe) plus the KenyanStocks baseline, so
      // warming ALL symbols is cheap and makes cold `/api/market/quotes` fast.
      setTimeout(() => {
        const warmSymbols = ALL_SYMBOLS.map((s) => (NSE_SYMBOLS.includes(s) ? `NSE:${s}` : s));
        getQuotesBatch(warmSymbols).catch((e) => console.error('[warm] quote cache warm failed:', e.message));
      }, 8000);

      // Warm hero symbols (landing page) immediately, including NSE
      setTimeout(() => {
        const heroSymbols = ['NSE:SCOM', 'NSE:EQTY', 'NSE:KCB', 'NSE:EABL', 'AAPL', 'TSLA', 'MSFT', 'GOOGL', 'NVDA'];
        getQuotesBatch(heroSymbols).catch((e) => console.error('[warm] hero quote cache warm failed:', e.message));
      }, 3000);

      // Periodically re-warm hero symbols every 2 minutes so landing page is always fast
      setInterval(() => {
        const heroSymbols = ['NSE:SCOM', 'NSE:EQTY', 'NSE:KCB', 'NSE:EABL', 'AAPL', 'TSLA', 'MSFT', 'GOOGL', 'NVDA'];
        getQuotesBatch(heroSymbols).catch(() => {});
      }, 120000);

      // Periodically re-warm the full universe every 3 minutes so the frontend
      // batch poll (30s) always hits a warm cache and never shows stale data.
      setInterval(() => {
        const warmSymbols = ALL_SYMBOLS.map((s) => (NSE_SYMBOLS.includes(s) ? `NSE:${s}` : s));
        getQuotesBatch(warmSymbols).catch(() => {});
      }, 180000);

      // Seed NSE stock fundamentals from static data into DB (background)
      const nseFundamentals = require('./nseFundamentalsSeeder');
      nseFundamentals.startAutoSeed();
    } catch (err) {
      console.warn('Redis unavailable - signal publisher disabled:', err.message);
      console.warn('Signal generation will happen on-demand via REST endpoints.');
    }

    // Schedule daily portfolio report (real holdings) at midnight EAT (00:00 EAT)
    if (REAL_PORTFOLIO_REPORT_ENABLED) {
      cron.schedule('0 0 * * 1-5', () => {
        console.log('[CRON] Running daily real portfolio report...');
        sendDailyPortfolioReports();
      });
      console.log('[CRON] Daily real portfolio report scheduled Mon-Fri at midnight EAT (00:00 EAT)');
    } else {
      console.log('[CRON] Real portfolio report is DISABLED for now');
    }

    // Schedule daily paper trading portfolio report at midnight EAT (00:00 EAT)
    cron.schedule('0 0 * * 1-5', () => {
      console.log('[CRON] Running daily paper trading portfolio report...');
      sendDailyPaperTradingReports();
    });
    console.log('[CRON] Daily paper trading portfolio report scheduled Mon-Fri at midnight EAT (00:00 EAT)');

    // Schedule daily sentiment email at 8 AM EAT (05:00 UTC) Mon-Fri
    // Re-enabled: engine now generates real signal data (1392 signals, 66.4% live win rate),
    // market movers populate correctly, and the AI market summary endpoint returns live data.
    cron.schedule('0 5 * * 1-5', () => {
      console.log('[SENTIMENT CRON] Running daily sentiment report...');
      sendDailySentimentReports();
    });
    console.log('[SENTIMENT CRON] Daily sentiment email scheduled Mon-Fri at 8 AM EAT (05:00 UTC)');

    // Schedule ML model retraining check every 2 hours
    // The actual retrain frequency is controlled by engineConfig.training.retrain_frequency_hours (default 24)
    // maybeRetrain() will no-op if the interval hasn't elapsed yet
    cron.schedule('0 */2 * * *', async () => {
      console.log('[ML CRON] Checking if retraining is due...');
      try {
        const result = await mlModel.maybeRetrain();
        if (result && result.status === 'started') {
          console.log('[ML CRON] Retraining started in background');
        } else if (result && result.status === 'in_progress') {
          console.log('[ML CRON] Retraining already in progress, skipped');
        }
      } catch (err) {
        console.error('[ML CRON] Error:', err.message);
      }
    });
    console.log('[ML CRON] Retrain checker scheduled every 2 hours, actual interval from engineConfig.training.retrain_frequency_hours');

    // Schedule hot news email every 6 hours (Mon-Fri)
    cron.schedule('0 */6 * * 1-5', () => {
      console.log('[HOT NEWS CRON] Running hot news report...');
      sendDailyHotNewsReports();
    });
    console.log('[HOT NEWS CRON] Hot news email scheduled every 6 hours Mon-Fri');

    // Schedule daily subscription expiry reminders at 9 AM EAT (06:00 UTC)
    cron.schedule('0 6 * * *', async () => {
      console.log('[SUBSCRIPTION CRON] Sending expiry reminders...');
      try {
        const reminderDays = [7, 3, 1];
        for (const days of reminderDays) {
          const { rows: subs } = await pool.query(`
            SELECT s.id, s.user_id, s.end_date, sp.name as plan_name, u.full_name, u.email
            FROM subscriptions s
            JOIN users u ON u.id = s.user_id
            JOIN subscription_plans sp ON sp.id = s.plan_id
            WHERE s.status = 'active'
              AND s.end_date IS NOT NULL
              AND s.end_date BETWEEN CURRENT_TIMESTAMP + INTERVAL '${days - 1} days'
                                   AND CURRENT_TIMESTAMP + INTERVAL '${days} days'
          `);
          for (const sub of subs) {
            try {
              await sendSubscriptionExpiryReminder(sub.email, {
                userName: sub.full_name,
                planName: sub.plan_name,
                daysLeft: days,
                expiryDate: sub.end_date,
              });
              console.log(`[SUBSCRIPTION CRON] Sent ${days}-day reminder to ${sub.email}`);
            } catch (e) {
              console.error(`[SUBSCRIPTION CRON] Failed to send reminder to ${sub.email}:`, e.message);
            }
          }
        }
      } catch (err) { console.error('[SUBSCRIPTION CRON] Reminder error:', err.message); }
    });
    console.log('[SUBSCRIPTION CRON] Daily expiry reminders scheduled at 9 AM EAT (06:00 UTC)');

    // Schedule subscription expiry check every hour
    cron.schedule('0 * * * *', async () => {
      console.log('[SUBSCRIPTION CRON] Checking expired subscriptions...');
      try {
        // ── Step 1: Expire subscriptions that just passed end_date ──
        const { rows: expired } = await pool.query(`
          UPDATE subscriptions SET status = 'expired', updated_at = CURRENT_TIMESTAMP
          WHERE status = 'active' AND end_date IS NOT NULL AND end_date < CURRENT_TIMESTAMP
          RETURNING id, user_id
        `);
        if (expired.length > 0) {
          console.log(`[SUBSCRIPTION CRON] Expired ${expired.length} subscription(s)`);
          for (const sub of expired) {
            await pool.query(
              `UPDATE users SET subscription_status = 'expired', subscription_tier = 'free' WHERE id = $1 AND subscription_status = 'active'`,
              [sub.user_id]
            );
            // Send Email 1 (Soft Reminder) + set sent timestamp
            try {
              const userRes = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [sub.user_id]);
              const { full_name, email } = userRes.rows[0] || {};
              if (email) {
                await pool.query('UPDATE subscriptions SET expiry_email_1_sent_at = CURRENT_TIMESTAMP WHERE id = $1', [sub.id]);
                await sendSubscriptionExpiryEmail1(email, { userName: full_name || '' });
                console.log(`[SUBSCRIPTION CRON] Expiry Email 1 sent to ${email}`);
              }
            } catch (e) {
              console.error(`[SUBSCRIPTION CRON] Failed to send Expiry Email 1 to user ${sub.user_id}:`, e.message);
            }
          }
        }

        // ── Step 2: Send Email 1 to any expired subs that missed it (backfill) ──
        const { rows: needEmail1 } = await pool.query(`
          SELECT s.id, s.user_id, u.full_name, u.email
          FROM subscriptions s
          JOIN users u ON u.id = s.user_id
          WHERE s.status = 'expired' AND s.expiry_email_1_sent_at IS NULL
            AND u.email IS NOT NULL
        `);
        for (const sub of needEmail1) {
          try {
            await pool.query('UPDATE subscriptions SET expiry_email_1_sent_at = CURRENT_TIMESTAMP WHERE id = $1', [sub.id]);
            await sendSubscriptionExpiryEmail1(sub.email, { userName: sub.full_name || '' });
            console.log(`[SUBSCRIPTION CRON] Expiry Email 1 (backfill) sent to ${sub.email}`);
          } catch (e) {
            console.error(`[SUBSCRIPTION CRON] Failed backfill Email 1 for ${sub.email}:`, e.message);
          }
        }

        // ── Step 3: Send Email 2 (Win-Back 40% off) to subs expired >= 48h after Email 1 ──
        const { rows: readyEmail2 } = await pool.query(`
          SELECT s.id, u.full_name, u.email
          FROM subscriptions s
          JOIN users u ON u.id = s.user_id
          WHERE s.status = 'expired'
            AND s.expiry_email_1_sent_at IS NOT NULL
            AND s.expiry_email_2_sent_at IS NULL
            AND s.expiry_email_1_sent_at <= CURRENT_TIMESTAMP - INTERVAL '48 hours'
            AND u.email IS NOT NULL
        `);
        for (const sub of readyEmail2) {
          try {
            await pool.query('UPDATE subscriptions SET expiry_email_2_sent_at = CURRENT_TIMESTAMP WHERE id = $1', [sub.id]);
            await sendSubscriptionExpiryEmail2(sub.email, { userName: sub.full_name || '' });
            console.log(`[SUBSCRIPTION CRON] Expiry Email 2 (Win-Back) sent to ${sub.email}`);
          } catch (e) {
            console.error(`[SUBSCRIPTION CRON] Failed to send Expiry Email 2 to ${sub.email}:`, e.message);
          }
        }

        // Also catch users with expired end_date on the users table directly
        const { rows: expiredUsers } = await pool.query(`
          UPDATE users SET subscription_status = 'expired', subscription_tier = 'free'
          WHERE subscription_status = 'active' AND subscription_tier != 'free'
            AND subscription_end_date IS NOT NULL AND subscription_end_date < CURRENT_TIMESTAMP
          RETURNING id, full_name, email
        `);
        if (expiredUsers.length > 0) {
          console.log(`[SUBSCRIPTION CRON] Expired ${expiredUsers.length} user(s) via users table`);
          for (const user of expiredUsers) {
            try {
              if (user.email) {
                await sendSubscriptionExpiryEmail1(user.email, { userName: user.full_name || '' });
                console.log(`[SUBSCRIPTION CRON] Expiry Email 1 sent to ${user.email} (users table)`);
              }
            } catch (e) {
              console.error(`[SUBSCRIPTION CRON] Failed to send expired email to ${user.email}:`, e.message);
            }
          }
        }

        // Expire free trials that have run past 7 days
        const { rows: expiredTrials } = await pool.query(`
          UPDATE users SET subscription_tier = 'free', subscription_status = 'active'
          WHERE subscription_status = 'active' AND subscription_tier != 'free'
            AND (subscription_end_date IS NULL OR subscription_end_date < CURRENT_TIMESTAMP)
            AND trial_start_date IS NOT NULL
            AND trial_start_date < CURRENT_TIMESTAMP - INTERVAL '7 days'
          RETURNING id, full_name, email
        `);
        if (expiredTrials.length > 0) {
          console.log(`[SUBSCRIPTION CRON] Expired ${expiredTrials.length} trial(s)`);
          for (const t of expiredTrials) {
            try {
              if (t.email) {
                await sendSubscriptionExpiredEmail(t.email, { userName: t.full_name, planName: 'Pro Trial' });
              }
            } catch (e) {
              console.error(`[SUBSCRIPTION CRON] Failed to send trial expired email to ${t.email}:`, e.message);
            }
          }
        }
      } catch (err) { console.error('[SUBSCRIPTION CRON] Error:', err.message); }
    });
    console.log('[SUBSCRIPTION CRON] Expiry check scheduled every hour');

    // Schedule email sequence processing every 6 hours
    cron.schedule('0 */6 * * *', async () => {
      console.log('[EMAIL SEQ CRON] Processing pending onboarding emails...');
      try {
        const sent = await emailSequenceService.processPendingEmails();
        console.log(`[EMAIL SEQ CRON] Sent ${sent} onboarding email(s)`);
      } catch (err) {
        console.error('[EMAIL SEQ CRON] Error:', err.message);
      }
    });
    console.log('[EMAIL SEQ CRON] Onboarding email processing scheduled every 6 hours');

    // Schedule weekly market digest every Saturday at 8 AM EAT (05:00 UTC)
    cron.schedule('0 5 * * 6', () => {
      console.log('[DIGEST CRON] Running weekly market digest...');
      sendWeeklyDigestReports();
    });
    console.log('[DIGEST CRON] Weekly market digest scheduled for Saturday at 8 AM EAT (05:00 UTC)');

    // Schedule monthly top movers on 1st of month at 8 AM EAT (05:00 UTC)
    cron.schedule('0 5 1 * *', () => {
      console.log('[TOP MOVERS CRON] Running monthly top movers...');
      sendMonthlyTopMoversReports();
    });
    console.log('[TOP MOVERS CRON] Monthly top movers scheduled for 1st of month at 8 AM EAT');

    // Schedule quarterly top movers on 1st of quarter at 8 AM EAT (05:00 UTC)
    cron.schedule('0 5 1 1,4,7,10 *', () => {
      console.log('[TOP MOVERS CRON] Running quarterly top movers...');
      sendQuarterlyTopMoversReports();
    });
    console.log('[TOP MOVERS CRON] Quarterly top movers scheduled for 1st of quarter at 8 AM EAT');

    // Schedule daily market brief every weekday at 7 AM EAT (04:00 UTC)
    cron.schedule('0 4 * * 1-5', () => {
      console.log('[BRIEF CRON] Running daily market brief...');
      sendDailyBriefReports();
    });
    console.log('[BRIEF CRON] Daily market brief scheduled Mon-Fri at 7 AM EAT');

    // Schedule earnings report every Friday at 10 AM EAT (07:00 UTC)
    cron.schedule('0 7 * * 5', () => {
      console.log('[EARNINGS CRON] Running earnings report...');
      sendEarningsReportReports();
    });
    console.log('[EARNINGS CRON] Earnings report scheduled Friday at 10 AM EAT');

    // Schedule stock insights newsletter — generate draft at 5 AM EAT (02:00 UTC) Mon-Fri
    cron.schedule('0 2 * * 1-5', async () => {
      console.log('[INSIGHTS CRON] Generating daily stock insights draft...');
      try {
        const draft = await stockInsightsService.generateDailyInsights();
        if (draft) console.log(`[INSIGHTS CRON] Draft ${draft.id} created: ${draft.subject}`);
        else console.log('[INSIGHTS CRON] No hot stocks found, skipping');
      } catch (e) {
        console.error('[INSIGHTS CRON] Generation error:', e.message);
      }
    });
    console.log('[INSIGHTS CRON] Stock insights generation scheduled Mon-Fri at 5 AM EAT');

    // Schedule stock insights send — send approved drafts at 8 AM EAT (05:00 UTC) Mon-Fri
    cron.schedule('0 5 * * 1-5', async () => {
      console.log('[INSIGHTS CRON] Sending approved stock insights...');
      try {
        await sendStockInsightsReports();
      } catch (e) {
        console.error('[INSIGHTS CRON] Send error:', e.message);
      }
    });
    console.log('[INSIGHTS CRON] Stock insights send scheduled Mon-Fri at 8 AM EAT');
  });

  // Schedule NSE corporate actions scraping every hour during market hours (6 AM - 6 PM EAT, Mon-Fri)
  cron.schedule('0 6-17 * * 1-5', async () => {
    console.log('[NSE-CorpActions] Running scheduled corporate actions scrape...');
    try {
      const { scrapeCorporateActions } = require('./nseCorporateActionsScraper');
      const actions = await scrapeCorporateActions();
      if (actions.length > 0) {
        for (const a of actions) {
          const existing = await pool.query('SELECT id FROM nse_corporate_actions WHERE title = $1 AND ticker = $2', [a.title.substring(0, 200), a.ticker]);
          if (existing.rows.length === 0) {
            const eventDate = a.eventDate ? new Date(a.eventDate) : null;
            const recordDate = a.recordDate ? new Date(a.recordDate) : null;
            await pool.query(
              'INSERT INTO nse_corporate_actions (ticker, action_type, title, description, event_date, record_date, status) VALUES ($1,$2,$3,$4,$5,$6,$7)',
              [a.ticker || 'NSE', a.actionType, a.title, a.description, eventDate, recordDate, a.status || 'pending']
            );
          } else {
            // Update status if needed
            await pool.query(
              'UPDATE nse_corporate_actions SET status = $1, event_date = COALESCE($2, event_date), record_date = COALESCE($3, record_date) WHERE id = $4',
              [a.status || 'pending', a.eventDate ? new Date(a.eventDate) : null, a.recordDate ? new Date(a.recordDate) : null, existing.rows[0].id]
            );
          }
        }
        console.log('[NSE-CorpActions] Upserted', actions.length, 'corporate actions from nse.co.ke');
      }
    } catch (err) {
      console.error('[NSE-CorpActions] Scheduled scrape failed:', err.message);
    }
  });
  console.log('[NSE-CorpActions] Corporate actions scraper scheduled hourly Mon-Fri (6 AM - 6 PM EAT)');

  // Initial corporate actions scrape at startup
  setTimeout(async () => {
    console.log('[NSE-CorpActions] Running initial scrape at startup...');
    try {
      const { scrapeCorporateActions } = require('./nseCorporateActionsScraper');
      const actions = await scrapeCorporateActions();
      if (actions.length > 0) {
        let inserted = 0;
        for (const a of actions) {
          const existing = await pool.query('SELECT id FROM nse_corporate_actions WHERE title = $1 AND ticker = $2', [a.title.substring(0, 200), a.ticker]);
          if (existing.rows.length === 0) {
            await pool.query(
              'INSERT INTO nse_corporate_actions (ticker, action_type, title, description, event_date, record_date, status) VALUES ($1,$2,$3,$4,$5,$6,$7)',
              [a.ticker || 'NSE', a.actionType, a.title, a.description, a.eventDate ? new Date(a.eventDate) : null, a.recordDate ? new Date(a.recordDate) : null, a.status || 'pending']
            );
            inserted++;
          }
        }
        console.log(`[NSE-CorpActions] Initial scrape: inserted ${inserted} new actions`);
      }
    } catch (err) {
      console.error('[NSE-CorpActions] Initial scrape failed:', err.message);
    }
  }, 30000); // 30s after startup

  // NSE automated financial-report detection (africanfinancials.com) — alerts + auto-parse
  try {
    const { startNseReportDetection } = require('./nseReportsDetector');
    startNseReportDetection();
    console.log('[NSE-Reports] Automated NSE report detector started (daily 7:05 AM)');
  } catch (err) {
    console.error('[NSE-Reports] Failed to start detector:', err.message);
  }

  // Blog auto-ingestion from all sources (MyStocks, newsService, NSE)
  try {
    const { startBlogIngestion } = require('./blogIngestionService');
    startBlogIngestion();
    console.log('[BlogIngest] Auto-ingestion started (hourly)');
  } catch (err) {
    console.error('[BlogIngest] Failed to start ingestion:', err.message);
  }
