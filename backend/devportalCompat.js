// Developer-portal API compatibility layer.
// Mounts the endpoint names documented/used by the developer portal & playground
// onto the existing implementation (no business-logic duplication).
// Auth: optionalTokenOrApiKey (public read allowed; API keys and user JWTs accepted).

module.exports = function mountDevPortalCompat(app) {
  const { getStockQuote } = require('./marketService');
  const { getIncomeStatement, getBalanceSheet, getCashFlowStatement, getKeyMetrics } = require('./financialReportsService');
  const { optionalTokenOrApiKey, authenticateTokenOrApiKey, normalizeTier } = require('./auth');
  const specialFunds = require('./specialFundsService');
  const cmaFundReports = require('./cmaFundReports');
  const pool = require('./db').pool;
  const http = require('http');

  // Resolve bare NSE tickers (e.g. SCOM, EQTY) to their canonical "NSE:SCOM"
  // form so documented endpoints work without a market hint from the caller.
  const { NSE_SYMBOLS } = require('./stockData');
  const NSE_SET = new Set((NSE_SYMBOLS || []).map(s => String(s).toUpperCase()));
  const resolveSymbol = (raw) => {
    const u = String(raw || '').toUpperCase().trim();
    if (!u || u.includes(':')) return u; // already exchange-qualified (NSE:, NGX:, JSE:)
    if (u.endsWith('.NSE') || u.endsWith('.KE') || u.endsWith('.NR') || u.endsWith('.NG') || u.endsWith('.ZA')) return u;
    return NSE_SET.has(u) ? ('NSE:' + u) : u;
  };

  const PORT = process.env.PORT || 3001;

  // Managed funds are a paid dataset (Starter+). CMA scheme context is reserved
  // for Pro and Enterprise.
  const FUND_TIERS = new Set(['starter', 'pro', 'premium', 'enterprise']);
  const SCHEME_TIERS = new Set(['pro', 'premium', 'enterprise']);
  const requestTier = (req) => normalizeTier(
    (req.apiKeyUser && req.apiKeyUser.subscription_tier) ||
    (req.user && req.user.subscription_tier) ||
    'free'
  );
  function requireFundsAccess(req, res, next) {
    if (!FUND_TIERS.has(requestTier(req))) {
      return res.status(403).json({
        error: 'Managed funds data requires the Starter plan or higher.',
        code: 'PLAN_UPGRADE_REQUIRED',
        required_plan: 'starter',
        upgrade_url: 'https://stocksintels.com/developers/pricing',
      });
    }
    next();
  }

  // GET /api/market/quote/:symbol  (docs + playground default)
  app.get('/api/market/quote/:symbol', optionalTokenOrApiKey, async (req, res) => {
    try {
      const symbol = resolveSymbol(req.params.symbol);
      const preferredExchange = req.query.market || (symbol.startsWith('NSE:') ? 'NSE' : undefined);
      const quote = await getStockQuote(symbol, { refresh: true, preferredExchange });
      if (!quote) return res.status(404).json({ error: 'Symbol not found' });
      res.json(quote);
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch quote' });
    }
  });

  // GET /api/market/quotes?symbols=A,B  (batch, GET form)
  app.get('/api/market/quotes', optionalTokenOrApiKey, async (req, res) => {
    try {
      const symbols = req.query.symbols ? String(req.query.symbols).split(',').map(s => s.trim()).filter(Boolean) : [];
      if (symbols.length === 0) return res.json([]);
      const quotes = await Promise.all(symbols.map(s => getStockQuote(resolveSymbol(s)).catch(() => null)));
      res.json(quotes.filter(Boolean));
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch quotes' });
    }
  });

  // GET /api/market/history/:symbol
  app.get('/api/market/history/:symbol', optionalTokenOrApiKey, async (req, res) => {
    try {
      const { symbol } = req.params;
      const { range, interval } = req.query;
      const upper = resolveSymbol(symbol);
      const isNse = upper.startsWith('NSE:') || upper.endsWith('.NSE') || upper.endsWith('.KE');
      const isNgx = upper.startsWith('NGX:') || upper.endsWith('.NG');
      const isJse = upper.startsWith('JSE:') || upper.endsWith('.ZA');

      let bars = null;
      if (isNse || isNgx || isJse) {
        try {
          const msa = require('./mystocksAfricaApi');
          let africaSymbol = upper;
          if (upper.endsWith('.NSE')) africaSymbol = `NSE:${upper.slice(0, -4)}`;
          else if (upper.endsWith('.NR')) africaSymbol = `NSE:${upper.slice(0, -3)}`;
          else if (upper.endsWith('.KE')) africaSymbol = `NSE:${upper.slice(0, -3)}`;
          bars = await msa.fetchHistorical(africaSymbol, range || '6mo');
        } catch (e) { /* optional module */ }
      }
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
      if (!bars || bars.length === 0) return res.json({ symbol: upper, bars: [], count: 0 });
      res.json({ symbol: upper, bars, count: bars.length });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch price history' });
    }
  });

  // Financial statement variants documented by the portal
  app.get('/api/financials/:symbol/income-statement', optionalTokenOrApiKey, async (req, res) => {
    try { res.json((await getIncomeStatement(req.params.symbol.toUpperCase())) || []); }
    catch (e) { res.status(500).json({ error: 'Failed to fetch income statement' }); }
  });
  app.get('/api/financials/:symbol/balance-sheet', optionalTokenOrApiKey, async (req, res) => {
    try { res.json((await getBalanceSheet(req.params.symbol.toUpperCase())) || []); }
    catch (e) { res.status(500).json({ error: 'Failed to fetch balance sheet' }); }
  });
  app.get('/api/financials/:symbol/cash-flow', optionalTokenOrApiKey, async (req, res) => {
    try { res.json((await getCashFlowStatement(req.params.symbol.toUpperCase())) || []); }
    catch (e) { res.status(500).json({ error: 'Failed to fetch cash flow statement' }); }
  });
  app.get('/api/financials/:symbol/key-metrics', optionalTokenOrApiKey, async (req, res) => {
    try { res.json((await getKeyMetrics(req.params.symbol.toUpperCase())) || []); }
    catch (e) { res.status(500).json({ error: 'Failed to fetch key metrics' }); }
  });

  // GET /api/portfolio  (bare) — resolve the authenticated user / API-key owner
  app.get('/api/portfolio', optionalTokenOrApiKey, async (req, res) => {
    try {
      const uid = (req.user && req.user.id) || (req.apiKeyUser && req.apiKeyUser.id) || req.query.userId;
      if (!uid) return res.status(400).json({ error: 'userId required' });
      const holdings = await pool.query('SELECT * FROM portfolio_holdings WHERE user_id = $1 ORDER BY sector, ticker', [uid]);
      const account = await pool.query('SELECT * FROM paper_accounts WHERE user_id = $1', [uid]);
      res.json({ holdings: holdings.rows, account: account.rows[0] || null });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch portfolio' });
    }
  });

  // Recommended positions -> surface existing AI recommendations in a stable shape
  function fetchRecs(uid) {    return new Promise((resolve) => {
      const qs = uid ? ('?userId=' + encodeURIComponent(uid)) : '';
      const r = http.request({ hostname: '127.0.0.1', port: PORT, path: '/api/ai/recommendations' + qs, method: 'GET', timeout: 12000 }, (x) => {
        let o = ''; x.on('data', c => o += c); x.on('end', () => { try { const j = JSON.parse(o); resolve(j.recommendations || j.positions || []); } catch { resolve([]); } });
      });
      r.on('error', () => resolve([])); r.on('timeout', () => { r.destroy(); resolve([]); }); r.end();
    });
  }
  app.get('/api/recommended-positions', optionalTokenOrApiKey, async (req, res) => {
    const uid = (req.user && req.user.id) || (req.apiKeyUser && req.apiKeyUser.id) || req.query.userId || null;
    const recs = await fetchRecs(uid);
    res.json({ positions: recs, total: recs.length, source: 'ai-recommendations', updatedAt: new Date().toISOString() });
  });
  app.get('/api/recommended-positions/:symbol', optionalTokenOrApiKey, async (req, res) => {
    const uid = (req.user && req.user.id) || (req.apiKeyUser && req.apiKeyUser.id) || req.query.userId || null;
    const sym = String(req.params.symbol).toUpperCase();
    const recs = await fetchRecs(uid);
    const one = (recs || []).find(r => String(r.symbol || r.ticker || '').toUpperCase() === sym) || null;
    res.json({ position: one, symbol: sym, source: 'ai-recommendations', updatedAt: new Date().toISOString() });
  });

  // Managed funds (delegates to the special-funds service; API key or JWT).
  // Starter gets the fund directory; Pro/Enterprise also get CMA scheme context.
  app.get('/api/managed-funds', authenticateTokenOrApiKey, requireFundsAccess, async (req, res) => {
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
      let shaped = funds;
      if (SCHEME_TIERS.has(requestTier(req))) {
        try { shaped = await cmaFundReports.attachSchemeContext(funds); } catch { /* optional context */ }
      }
      res.json({ success: true, tier: requestTier(req), count: shaped.length, funds: shaped });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch managed funds' });
    }
  });
  app.get('/api/managed-funds/:id', authenticateTokenOrApiKey, requireFundsAccess, async (req, res) => {
    try {
      const fund = await specialFunds.getFund(req.params.id);
      if (!fund) return res.status(404).json({ error: 'Fund not found' });
      let schemeContext = null;
      if (SCHEME_TIERS.has(requestTier(req))) {
        try { schemeContext = await cmaFundReports.getSchemeContextForFund(fund); } catch { /* optional */ }
      }
      res.json({ success: true, tier: requestTier(req), fund: { ...fund, schemeContext } });
    } catch (e) {
      res.status(500).json({ error: 'Failed to fetch fund' });
    }
  });

  console.log('[DevPortalCompat] mounted developer-portal API aliases');
};
