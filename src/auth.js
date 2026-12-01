const crypto = require('node:crypto');

const COOKIE_NAME = 'aquafarm_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  });
  return out;
}

function createSession(db, userId, rememberMe = false) {
  const token = crypto.randomBytes(32).toString('hex');
  const ttlMs = (rememberMe ? 30 : 1) * 86400000;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  // Clean expired sessions occasionally
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());

  db.prepare(`
    INSERT INTO sessions (token, user_id, remember_me, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(token, userId, rememberMe ? 1 : 0, expiresAt.toISOString(), now.toISOString());

  return { token, maxAgeSeconds: Math.floor(ttlMs / 1000) };
}

function getSessionUser(db, req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  const row = db.prepare(`
    SELECT u.id, u.username, u.email, u.full_name, u.role, u.created_at, u.last_login, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);

  if (!row) return null;
  if (row.expires_at <= new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    created_at: row.created_at,
    last_login: row.last_login,
  };
}

function deleteSession(db, req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
}

function isSecureRequest(req) {
  if (!req) return false;
  const proto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https' || Boolean(req.socket?.encrypted);
}

function buildSessionCookie(token, maxAgeSeconds, req = null) {
  const secure = isSecureRequest(req) ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function buildClearSessionCookie(req = null) {
  const secure = isSecureRequest(req) ? '; Secure' : '';
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/**
 * In-memory sliding-window rate limiter to protect auth endpoints in production.
 */
function createRateLimiter({ windowMs = 60000, max = 20 } = {}) {
  const buckets = new Map();
  return {
    check(key) {
      const now = Date.now();
      const cutoff = now - windowMs;
      let timestamps = buckets.get(key);
      if (timestamps) {
        timestamps = timestamps.filter((t) => t > cutoff);
      } else {
        timestamps = [];
      }
      if (timestamps.length >= max) {
        buckets.set(key, timestamps);
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((timestamps[0] + windowMs - now) / 1000)) };
      }
      timestamps.push(now);
      buckets.set(key, timestamps);
      if (buckets.size > 2000) {
        for (const [k, ts] of buckets.entries()) {
          if (!ts.length || ts[ts.length - 1] <= cutoff) buckets.delete(k);
        }
      }
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  parseCookies,
  createSession,
  getSessionUser,
  deleteSession,
  buildSessionCookie,
  buildClearSessionCookie,
  createRateLimiter,
};
