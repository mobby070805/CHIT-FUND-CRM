// Cookie sessions stored in SQLite, CSRF double-submit token, a tiny in-memory rate limiter.
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { one, run } = require('./db');
const { nowStamp } = require('./chit');

const IS_PROD = process.env.NODE_ENV === 'production';
const COOKIE = { customer: 'c_sid', admin: 'a_sid' };
const TTL = { customer: 30 * 24 * 3600e3, admin: 12 * 3600e3 };
const TABLE = { customer: 'customers', admin: 'admins' };

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const cookieOpts = (extra = {}) => ({ httpOnly: true, sameSite: 'lax', secure: IS_PROD, path: '/', ...extra });

function parseCookies(req, res, next) {
  req.cookies = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      try {
        req.cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        /* ignore bad cookie */
      }
    }
  }
  next();
}

function startSession(res, kind, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions (id, kind, user_id, expires_at) VALUES (?, ?, ?, ?)', sha(token), kind, userId, Date.now() + TTL[kind]);
  if (kind === 'customer') run('UPDATE customers SET last_login_at = ? WHERE id = ?', nowStamp(), userId);
  res.cookie(COOKIE[kind], token, cookieOpts({ maxAge: TTL[kind] }));
}

function endSession(req, res, kind) {
  const token = req.cookies[COOKIE[kind]];
  if (token) run('DELETE FROM sessions WHERE id = ?', sha(token));
  res.clearCookie(COOKIE[kind], cookieOpts());
}

const endAllSessions = (kind, userId) => run('DELETE FROM sessions WHERE kind = ? AND user_id = ?', kind, userId);

function loadSessions(req, res, next) {
  req.customer = null;
  req.admin = null;
  for (const kind of ['customer', 'admin']) {
    const token = req.cookies[COOKIE[kind]];
    if (!token || token.length !== 64) continue;
    const s = one('SELECT user_id FROM sessions WHERE id = ? AND kind = ? AND expires_at > ?', sha(token), kind, Date.now());
    if (s) req[kind] = one(`SELECT * FROM ${TABLE[kind]} WHERE id = ?`, s.user_id) || null;
  }
  res.locals.customer = req.customer;
  res.locals.admin = req.admin;
  next();
}

function safeEqual(a, b) {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

// Double-submit token: a random cookie that every form must echo back in _csrf.
function csrf(req, res, next) {
  let t = req.cookies.csrf;
  if (!t || t.length !== 32) {
    t = crypto.randomBytes(16).toString('hex');
    res.cookie('csrf', t, cookieOpts());
    req.cookies.csrf = null;
  }
  res.locals.csrf = t;
  // Multipart forms are checked by checkCsrf after multer has parsed the body.
  if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('multipart/')) return checkCsrf(req, res, next);
  next();
}

function checkCsrf(req, res, next) {
  const sent = req.body && req.body._csrf;
  if (!sent || !req.cookies.csrf || !safeEqual(sent, req.cookies.csrf)) {
    return res.status(403).send('This form expired. Please go back, refresh the page and try again.');
  }
  next();
}

const hits = new Map();
function tooMany(key, max, windowMs) {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || h.reset < now) {
    h = { n: 0, reset: now + windowMs };
    hits.set(key, h);
  }
  h.n++;
  if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  return h.n > max;
}

function safeNext(n, fallback) {
  return typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n : fallback;
}

function requireCustomer(req, res, next) {
  if (!req.customer) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  next();
}
function requireAdmin(req, res, next) {
  if (!req.admin) return res.redirect(`/admin/login?next=${encodeURIComponent(req.originalUrl)}`);
  next();
}

const hashPassword = (pw) => bcrypt.hash(pw, 10);
const checkPassword = (pw, hash) => (hash ? bcrypt.compare(pw, hash) : Promise.resolve(false));
// Easy to read out on the phone: no 0/O/1/l.
function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(8), (b) => chars[b % chars.length]).join('');
}

function cleanupSessions() {
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
}

module.exports = {
  parseCookies,
  loadSessions,
  startSession,
  endSession,
  endAllSessions,
  csrf,
  checkCsrf,
  tooMany,
  safeNext,
  requireCustomer,
  requireAdmin,
  hashPassword,
  checkPassword,
  tempPassword,
  cleanupSessions,
  cookieOpts,
};
