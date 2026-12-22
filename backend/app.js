/**
 * app.js — Express app factory (separated from server.js so tests can import it
 * without binding to a port or starting cron jobs).
 */
require('dotenv').config();

// ── Startup environment validation ──────────────────────────────────
// Fail loudly at boot instead of producing weird runtime errors later
// when a required env var is missing. Only enforced in production; in
// dev / test we let the server boot so missing setup is easy to spot.
const REQUIRED_ENV = ['JWT_SECRET', 'DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];
const RECOMMENDED_ENV = ['EMAIL_USER', 'EMAIL_PASS', 'ADMIN_EMAIL'];
if (process.env.NODE_ENV === 'production') {
  const missing = REQUIRED_ENV.filter(k => !process.env[k]);
  if (missing.length > 0) {
    console.error(`[FATAL] Missing required env vars in production: ${missing.join(', ')}`);
    process.exit(1);
  }
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 32) {
    console.error('[FATAL] JWT_SECRET must be at least 32 characters in production');
    process.exit(1);
  }
  const missingOpt = RECOMMENDED_ENV.filter(k => !process.env[k]);
  if (missingOpt.length > 0) {
    console.warn(`[WARN] Recommended env vars not set: ${missingOpt.join(', ')} — features that depend on them will be disabled.`);
  }
}

// Sentry must be imported (and init'd) before anything that might throw.
const { Sentry, enabled: sentryEnabled } = require('./sentry');

const express    = require('express');
const cors       = require('cors');
const pinoHttp   = require('pino-http');
const crypto     = require('crypto');
const path       = require('path');
const rateLimit  = require('express-rate-limit');

const logger = require('./logger');

const app = express();
/* Two internal proxies sit in front of us: the VPS system nginx terminates TLS
 * for nxtpeople.altiusnxt.tech and forwards to 127.0.0.1:3006, which is the
 * frontend container's nginx, which forwards to this app. Each appends to
 * X-Forwarded-For, so the header arriving here reads `realClientIP, 127.0.0.1`.
 *
 * `trust proxy: 1` trusted only one hop and therefore resolved req.ip to
 * 127.0.0.1 for EVERY request from EVERY employee. Every per-IP rate limiter
 * was consequently one shared bucket for the whole company — 100 requests per
 * 15 minutes across all of /api/auth, which the morning login rush exhausted
 * in minutes and locked everybody out.
 *
 * Trusting the proxies by address rather than by a hop count is deliberate: a
 * count silently resolves to the wrong entry the day a proxy is added or
 * removed, whereas loopback + RFC1918 describes exactly where our proxies live.
 * It is also spoof-proof — a client that forges X-Forwarded-For with a public
 * address just makes the walk stop there, on its own real address.
 *
 * A THIRD hop sits in front of both of these and was missing from this list:
 * Cloudflare, which proxies the site's public traffic. Its edge IP is also
 * public, so the walk stopped there instead of continuing to the real
 * visitor — every employee behind Cloudflare showed up as one of a few dozen
 * Cloudflare addresses, the exact same failure as the 127.0.0.1 one above,
 * one hop further out. That silently broke three things at once: the rate
 * limiter (shared across whichever Cloudflare edge node answered, not per
 * employee), the audit log (recorded Cloudflare's address, not the
 * employee's), and attendance's office-network detection (a real office IP
 * can never match one of Cloudflare's). Cloudflare's ranges are published and
 * static enough to hardcode — see https://www.cloudflare.com/ips/ if they
 * ever need updating. */
const CLOUDFLARE_IPS = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
  '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32',
  '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];
app.set('trust proxy', ['loopback', 'uniquelocal', ...CLOUDFLARE_IPS]);

/* Trusting Cloudflare's ranges above still resolved req.ip to a Cloudflare
 * address in production — proof the VPS system nginx in front of us is not
 * appending to whatever X-Forwarded-For Cloudflare set, but replacing it with
 * its own single value, so the real visitor IP never reaches this app in that
 * header at all. No trust-proxy configuration on our side can recover a value
 * that was already discarded one hop upstream.
 *
 * Cloudflare also sets CF-Connecting-IP independently of X-Forwarded-For —
 * to the real visitor, always, regardless of what any downstream proxy does
 * with the other header — so this reads that instead wherever it is present,
 * before anything downstream (the rate limiters, the audit log, attendance's
 * geofence IP check) ever looks at req.ip. Absent the header — local dev, a
 * direct request, anything not actually behind Cloudflare — req.ip resolves
 * exactly as the trust-proxy setting above already decides. */
app.use((req, res, next) => {
  const cfIp = req.headers['cf-connecting-ip'];
  if (cfIp) Object.defineProperty(req, 'ip', { value: cfIp, configurable: true, enumerable: true });
  next();
});

// Sentry's request handler must be the FIRST middleware on the app — only when enabled.
if (sentryEnabled && Sentry.Handlers?.requestHandler) {
  app.use(Sentry.Handlers.requestHandler());
}

// ── Core middleware ────────────────────────────────────────────────────────────
// In production, CORS_ORIGIN MUST be set explicitly to the public URL. The
// previous fallback to localhost:5173 in production was a silent footgun:
// the frontend's real origin got rejected while localhost-from-the-server
// silently passed, masking the misconfiguration until users reported "logged
// in but every API call fails".
if (process.env.NODE_ENV === 'production' && !process.env.CORS_ORIGIN) {
  console.error('FATAL: CORS_ORIGIN must be set in production. Refusing to start.');
  process.exit(1);
}
const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
app.use(cors({ origin: corsOrigin, credentials: true, methods: ['GET','POST','PUT','DELETE','OPTIONS'], allowedHeaders: ['Content-Type','Authorization'], exposedHeaders: ['X-Photo-Crop'] }));
app.use(express.json({ limit: '10mb' }));
// Structured request/response logger with a per-request UUID so log lines can be
// correlated across DB queries, errors, and audit entries.
if (process.env.NODE_ENV !== 'test') {
  app.use(pinoHttp({
    logger,
    genReqId: (req) => req.headers['x-request-id'] || crypto.randomUUID(),
    customLogLevel: (req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400)        return 'warn';
      return 'info';
    },
    // Quiet noisy paths in dev.
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, url: req.url }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  }));
}
// Profile photos are displayed in <img> tags which cannot send Authorization headers.
// Serve them publicly from the /photos sub-path; all other uploads require a valid JWT.
app.use('/uploads/photos', express.static(path.join(__dirname, 'uploads', 'photos')));
// Cover images are the same case: a CSS background cannot carry an
// Authorization header either, and a banner is no more sensitive than the
// profile photo beside it. Everything else under /uploads stays behind the
// token check below.
app.use('/uploads/covers', express.static(path.join(__dirname, 'uploads', 'covers')));
// And the organization logo, for the same reason: it renders in an <img> on
// the sign-in page, which nobody has a token on yet.
app.use('/uploads/logos', express.static(path.join(__dirname, 'uploads', 'logos')));
// Announcement images are the same case again: they render in an <img> on
// the announcement card and detail view, neither of which can carry an
// Authorization header, and an announcement image is no more sensitive than
// the cover banner beside it.
app.use('/uploads/announcements', express.static(path.join(__dirname, 'uploads', 'announcements')));
// Profile photos kept in the employee folders. Only the exact
// <ID>_Profile-Photo.<ext> name is served without a token; servePublicPhoto
// answers 404 to everything else in those folders — it never falls through
// to the generic mount below, which has no ownership check to catch it.
app.use('/uploads/employees', require('./utils/profilePhoto').servePublicPhoto);
const jwt = require('jsonwebtoken');
app.use('/uploads', (req, res, next) => {
  // Backstop, in case something new ever mounts ahead of this one without
  // knowing the rule: employee documents have exactly one authorized door,
  // GET /api/documents/:employeeId/:docId/file, which checks that the
  // caller owns the file, not just that they're signed in. This generic
  // static mount only ever checked the latter, so a colleague's Aadhaar was
  // one guessed filename away from anyone holding any valid token.
  if (req.path.startsWith('/employees/')) return res.status(404).end();
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : req.query.t;
  if (!token) return res.status(401).json({ success: false, message: 'Not authorized' });
  try {
    jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch { return res.status(401).json({ success: false, message: 'Token invalid' }); }
}, express.static(path.join(__dirname, 'uploads')));

// ── Auth rate limiter — outer guard for the whole /api/auth namespace.
// Tighter per-route limiters (login, forgot-password) live inside routes/auth.js.
// Bypass in non-production so local dev and Cypress can iterate freely.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  /* A whole company shares one address.
   *
   * This is keyed by IP, and the office sits behind a single NAT address, so
   * every employee spends from the same budget. Signing in costs two requests
   * — /check-email then /login — so 57 people arriving in the morning is 114,
   * and the 100 that used to be here ran out before the last of them was in.
   * Whoever got there late was told to wait, having done nothing at all.
   *
   * Brute force is not what this stops; the per-route limiters in
   * routes/auth.js do that, and they do it better because they key on IP AND
   * email: login is 10 failed attempts per 15 minutes per address, and a
   * successful one is not counted. An attacker rotating passwords is stopped
   * by that, not by this. This is only a backstop against a runaway client,
   * so it is set where a script trips it and a floor of people does not. */
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    if (process.env.NODE_ENV !== 'production' || process.env.RATE_LIMIT_DISABLED === 'true') return true;
    /* Session upkeep, not a credential-guessing surface. /auth/me runs on every
     * page load (AuthContext) and already requires a valid token, so billing it
     * to the brute-force budget meant ordinary use consumed the allowance that
     * exists to stop password guessing.
     *
     * /auth/refresh is the same thing and used to be billed anyway. It needs a
     * refresh token that is already the caller's own, so it is not a surface
     * anybody guesses at: a stolen token needs ONE request, not a hundred.
     * What it is, is every open tab quietly renewing itself — which on a
     * shared address is precisely the traffic that used to lock the front
     * door on people who had not touched it. */
    if (req.path === '/me' || req.path === '/refresh') return true;
    return false;
  },
  /* Without an explicit message express-rate-limit answers with a plain-text
   * body, so the UI cannot read `data.message` and shows the raw axios string
   * "Request failed with status code 429" — which tells the person nothing. */
  message: { success: false, message: 'Too many requests. Please wait a few minutes and try again.' },
});

// ── Mutating-method limiter — defence against a logged-in client (or stolen
// token) hammering POST/PUT/PATCH/DELETE endpoints. Generous limit so it
// doesn't trip normal bulk-form use, but cuts off runaway scripts. GETs are
// left unlimited; reads scale better and are protected upstream by nginx.
const mutatingLimiter = rateLimit({
  windowMs: 60 * 1000,           // per minute
  max: 120,                      // 120 writes/min/IP — well above any human pace
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    if (process.env.NODE_ENV !== 'production' || process.env.RATE_LIMIT_DISABLED === 'true') return true;
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
    // /api/auth and /api/external have their own (tighter) limiters; skip here to avoid double-billing.
    if (req.path.startsWith('/api/auth/') || req.path.startsWith('/api/external')) return true;
    return false;
  },
  message: { success: false, message: 'Too many write requests. Slow down and try again in a minute.' },
});
app.use(mutatingLimiter);

/* ── API responses are never stored by the browser ────────────────────────
 * Nothing here sent a cache header, so the browser was free to decide for
 * itself — and on the session-restore path ("Restore pages?" after a
 * shutdown) Chrome reuses what it has WITHOUT revalidating. An employee who
 * checked in yesterday and forgot to check out came back to a clock still
 * running from yesterday's punch, because /attendance/today replayed from
 * cache. A hard refresh cleared it, which is not something to ask people to
 * do.
 *
 * nginx.conf already carried the comment "API — never cached"; it was true
 * of nginx's own proxy cache and never of the browser. It is true of both
 * now — the header is set here so it holds however the app is served, and
 * repeated in nginx as a belt.
 *
 * Scoped to /api only. Photos, covers and logos are served from /uploads and
 * SHOULD stay cacheable; making avatars re-download on every screen would
 * trade one bug for a slower product. */
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');       // HTTP/1.0 proxies and old Android WebViews
  res.set('Expires', '0');
  next();
});

// ── Routes ─────────────────────────────────────────────────────────────────────
app.use('/api/auth',             authLimiter, require('./routes/auth'));
// Sign-in screen facts (date, open/closed, next holiday) — no login, no personal data.
app.use('/api/public',           authLimiter, require('./routes/public'));
app.use('/api/mfa',              require('./routes/mfa'));
app.use('/api/employees',        require('./routes/employees'));
// Operations -> Employee Information. Groups here are distribution lists, not
// applicability_groups (which decides which policy applies to whom).
app.use('/api/employee-groups',  require('./routes/employee-groups'));
app.use('/api/delegations',      require('./routes/delegations'));
app.use('/api/saved-views',      require('./routes/saved-views'));
app.use('/api/employee-insights', require('./routes/employee-insights'));
app.use('/api/employee-io',      require('./routes/employee-io'));
// Settings -> Employee Information: the rules behind those records.
app.use('/api/employee-info-settings',    require('./routes/employee-info-settings'));
app.use('/api/employee-info-permissions', require('./routes/employee-info-permissions'));
app.use('/api/employee-records',          require('./routes/employee-records'));
app.use('/api/employee-activity',         require('./routes/employee-activity'));
app.use('/api/employee-lifecycle',        require('./routes/employee-lifecycle'));
app.use('/api/record-approvals',          require('./routes/record-approvals'));
app.use('/api/attendance',       require('./routes/attendance'));
// Editing a reportee's entry. Its own file because the checks it needs — the
// setting, the reporting line, the audit trail — do not belong in the punch
// routes, and mounting it under /api/attendance would be caught by that
// router's own /:something handlers.
app.use('/api/attendance-entry', require('./routes/attendance-entry'));
app.use('/api/leaves',           require('./routes/leaves'));
app.use('/api/leave-types',      require('./routes/leave-types'));
app.use('/api/timesheets',       require('./routes/timesheets'));
app.use('/api/time-logs',        require('./routes/time-logs'));
app.use('/api/jobs',             require('./routes/jobs'));
app.use('/api/reports',          require('./routes/reports'));
app.use('/api/report-favorites', require('./routes/report-favorites'));
app.use('/api/manual-attendance', require('./routes/manual-attendance'));
app.use('/api/biometric-id-mapping', require('./routes/biometric-id-mapping'));
app.use('/api/attendance-import-export', require('./routes/attendance-import-export'));
app.use('/api/exports', require('./routes/exports'));
app.use('/api/shifts',           require('./routes/shifts'));
app.use('/api/holidays',         require('./routes/holidays'));
app.use('/api/weekend-rules',    require('./routes/weekend-rules'));
app.use('/api/pay-periods',      require('./routes/pay-periods'));
app.use('/api/work-calendars',   require('./routes/work-calendars'));
app.use('/api/leave-config',     require('./routes/leave-config'));
app.use('/api/attendance-config', require('./routes/attendance-config'));
app.use('/api/attendance-lock', require('./routes/attendance-lock'));
app.use('/api/overtime', require('./routes/overtime'));
app.use('/api/shift-swap', require('./routes/shift-swap'));
app.use('/api/privacy', require('./routes/privacy'));
app.use('/api/leave-year-end', require('./routes/leave-year-end'));
app.use('/api/night-safety', require('./routes/night-safety'));
app.use('/api/pending-actions', require('./routes/pending-actions'));
app.use('/api/payroll-extras', require('./routes/payroll-extras'));
app.use('/api/increment-planning', require('./routes/increment-planning'));
app.use('/api/project-hours', require('./routes/project-hours'));
app.use('/api/benefits', require('./routes/benefits'));
app.use('/api/attendance-methods', require('./routes/attendance-methods'));
app.use('/api/kiosk', require('./routes/kiosk'));
app.use('/api/headcount', require('./routes/headcount'));
app.use('/api/payroll-ecr', require('./routes/payroll-ecr'));
app.use('/api/insights', require('./routes/insights'));
app.use('/api/compliance-calendar', require('./routes/compliance-calendar'));
app.use('/api/payroll/ctc-calculator', require('./routes/ctc-calculator'));
app.use('/api/attendance-streak', require('./routes/streaks'));
app.use('/api/inbox', require('./routes/inbox'));
app.use('/api/payroll-safety', require('./routes/payroll-safety'));
app.use('/api/org-setup',        require('./routes/org-setup'));
app.use('/api/org-users',        require('./routes/org-users'));
app.use('/api/org-details',      require('./routes/org-details'));
app.use('/api/report-email-config', require('./routes/report-email-config'));
app.use('/api/feature-flags',    require('./routes/feature-flags'));
app.use('/api/cover-image',      require('./routes/cover-image'));
app.use('/api/access',           require('./routes/access-control'));
app.use('/api/workflows',        require('./routes/workflows'));
app.use('/api/shift-patterns',   require('./routes/shift-patterns'));
app.use('/api/shift-groups',     require('./routes/shift-groups'));
app.use('/api/shift-rotation',   require('./routes/shift-rotation'));
app.use('/api/shift-change',     require('./routes/shift-change'));
app.use('/api/approval-rules',   require('./routes/approval-rules'));
app.use('/api/automation',       require('./routes/automation'));
app.use('/api/shift-config',     require('./routes/shift-config'));
app.use('/api/approvals',        require('./routes/approvals'));
app.use('/api/settings',         require('./routes/settings'));
app.use('/api/dashboard',        require('./routes/dashboard'));
app.use('/api/registrations',    require('./routes/registrations'));
app.use('/api/companies',        require('./routes/companies'));
app.use('/api/api-connections',  require('./routes/api-connections'));
app.use('/api/my-apps',          require('./routes/my-apps'));
// external-access mounted BEFORE external so the more-specific path wins;
// Express dispatches by registration order, not by specificity.
app.use('/api/external/access',  require('./routes/external-access'));
app.use('/api/external',         require('./routes/external'));
app.use('/api/notifications',    require('./routes/notifications'));
app.use('/api/announcements',    require('./routes/announcements'));
app.use('/api/feeds',            require('./routes/feeds'));
app.use('/api/profile',          require('./routes/profile'));
app.use('/api/chat',             require('./routes/chat'));
app.use('/api/team',             require('./routes/team'));
app.use('/api/regularizations',  require('./routes/regularizations'));
app.use('/api/on-duty',          require('./routes/on-duty'));
app.use('/api/wfh',              require('./routes/wfh'));
app.use('/api/comp-off',         require('./routes/comp-off'));
app.use('/api/performance',      require('./routes/performance'));
app.use('/api/feedback',         require('./routes/feedback'));
app.use('/api/documents',        require('./routes/documents'));
app.use('/api/exit',             require('./routes/exit'));
app.use('/api/exit-interview',   require('./routes/exit-interview'));
app.use('/api/exit-fnf',         require('./routes/exit-fnf'));
app.use('/api/roster',           require('./routes/roster'));
app.use('/api/payroll',                       require('./routes/payroll'));
app.use('/api/payroll/increments',            require('./routes/payroll-increments'));
app.use('/api/payroll/templates',             require('./routes/payroll-templates'));
app.use('/api/payroll/compliance-settings',   require('./routes/payroll-compliance-settings'));
app.use('/api/payroll/wage-rules',            require('./routes/payroll-wage-rules'));
app.use('/api/payroll/tax-proofs',            require('./routes/payroll-tax-proofs'));
app.use('/api/payroll/mypay',                 require('./routes/payroll-mypay'));
app.use('/api/payroll/declaration-windows',   require('./routes/payroll-declaration-windows'));
app.use('/api/payroll/reports',               require('./routes/payroll-reports'));
app.use('/api/encashments',      require('./routes/encashments'));
// /api/messages removed — superseded by /api/chat (chat_dm_threads / chat_dm_messages).
// The legacy chat_conversations/chat_messages tables are no longer read by the UI.
app.use('/api/projects',         require('./routes/projects'));
app.use('/api/tasks',            require('./routes/tasks'));
app.use('/api/departments',      require('./routes/departments'));
app.use('/api/org',              require('./routes/org'));
app.use('/api/audit',            require('./routes/audit'));
app.use('/api/admin',            require('./routes/admin-zoho'));
app.use('/api/travel',           require('./routes/travel'));
app.use('/api/ux',               require('./routes/ux'));
app.use('/api/compensation',     require('./routes/compensation'));
app.use('/api/hr-letters',       require('./routes/hr-letters'));
app.use('/api/letters',          require('./routes/letters'));
app.use('/api/onboarding',       require('./routes/onboarding'));
app.use('/api/assets',           require('./routes/assets'));
app.use('/api/engagement',       require('./routes/engagement'));
app.use('/api/cases',            require('./routes/cases'));
app.use('/api/policy-library',   require('./routes/policy-library'));
app.use('/api/desks',            require('./routes/desks'));
app.use('/api/learning',         require('./routes/learning'));
app.use('/api/perks',            require('./routes/perks'));
app.use('/api/hiring',           require('./routes/hiring'));
app.use('/api/conference',       require('./routes/conference'));
app.use('/api/support-tickets',  require('./routes/support-tickets'));

// ── Health check ───────────────────────────────────────────────────────────────
app.get('/api/health', (_req, res) => res.json({ status: 'OK', timestamp: new Date() }));

// Local development only: opening the API port in a browser sends you to the
// React app instead of a 404. Production serves the frontend via nginx.
if (process.env.NODE_ENV === 'development') {
  app.get('/', (_req, res) => res.redirect(process.env.FRONTEND_URL || 'http://localhost:5173'));
}

// ── 404 handler ────────────────────────────────────────────────────────────────
app.use((req, res) => res.status(404).json({ success: false, message: `Route ${req.method} ${req.path} not found` }));

// Sentry error handler — captures 5xx automatically. Must come BEFORE our handler.
if (sentryEnabled && Sentry.Handlers?.errorHandler) {
  app.use(Sentry.Handlers.errorHandler({ shouldHandleError: (err) => (err.statusCode || 500) >= 500 }));
}

// ── Global error handler ───────────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  const statusCode = err.statusCode || 500;
  // Attach to the request-scoped logger so the request-id is automatically included.
  (req.log || logger).error({ err, statusCode, path: req.path }, 'Request failed');
  const message = process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message;
  res.status(statusCode).json({ success: false, message });
});

module.exports = app;
