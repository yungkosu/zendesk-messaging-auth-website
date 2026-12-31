const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const { isScenario, signBrokenJwt } = require('./brokenJwt');
const { signZendeskJwt } = require('./zendeskJwt');

const SESSION_MS = 60 * 60 * 1000;

function createApp({ userStore, widgetKey = '', keyId = '', secret = '', ttlSeconds = 900, fields = {} } = {}) {
  const app = express();
  const sessions = new Map(); // in memory: restarting the server signs everyone out
  const hasSigningKey = Boolean(keyId && secret);

  // Without a real key we still sign, using a throwaway one Zendesk will not accept.
  const signing = {
    keyId: hasSigningKey ? keyId : 'practice_key_id',
    secret: hasSigningKey ? secret : crypto.randomBytes(32).toString('hex'),
    ttlSeconds,
  };

  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const sid = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
    const session = sessions.get(sid);
    if (session && session.expiresAt > Date.now()) {
      req.sid = sid;
      req.externalId = session.externalId;
    } else if (sid) {
      sessions.delete(sid);
    }
    next();
  });

  // Loaded fresh each time, so a deleted or changed user takes effect at once. Only
  // called where it is needed: signing out must work even if the database is down.
  const loadUser = (req) => (req.externalId ? userStore.findByExternalId(req.externalId) : null);

  // Everything here is safe for the browser. The signing secret is never included.
  app.get('/api/config', (req, res) => {
    res.json({ widgetKey, hasSigningKey, fields });
  });

  app.get('/api/me', async (req, res) => {
    const user = await loadUser(req);
    res.json({ user: user ? publicUser(user) : null });
  });

  // "trace" reports what the server really did, for the journey log.
  app.post('/api/login', async (req, res) => {
    const { email, password } = req.body || {};
    const user = await userStore.verifyLogin(email, password);
    if (!user) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    sessions.delete(req.sid);
    const sid = crypto.randomBytes(32).toString('hex');
    sessions.set(sid, { externalId: user.externalId, expiresAt: Date.now() + SESSION_MS });
    res.cookie('sid', sid, { httpOnly: true, sameSite: 'lax', maxAge: SESSION_MS });
    res.json({
      user: publicUser(user),
      trace: [
        { title: `Found ${user.externalId} in MongoDB and checked the password hash` },
        { title: 'Created a session and set an HttpOnly cookie, which page scripts cannot read', code: 'session' },
      ],
    });
  });

  // The identity comes from the session, never from the request. If this accepted
  // a user ID from the browser, anyone could get a JWT for someone else.
  app.post('/api/zendesk/jwt', async (req, res) => {
    const { scenario } = req.body || {};
    if (scenario && !isScenario(scenario)) {
      return res.status(400).json({ error: 'Unknown scenario.' });
    }
    const user = await loadUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Not signed in, so no JWT was issued.' });
    }
    res.json({
      token: scenario ? signBrokenJwt(scenario, user, signing) : signZendeskJwt(user, signing),
      externalId: user.externalId, // lets the page notice if the session changed
      trace: [
        { title: `Read the session cookie and loaded ${user.externalId} from MongoDB`, code: 'jwtRoute' },
        scenario
          ? { title: 'Signed a deliberately broken JWT' }
          : { title: `Signed a JWT with HS256 and key ID ${signing.keyId}, valid for ${ttlSeconds} seconds`, code: 'sign' },
      ],
    });
  });

  app.post('/api/logout', (req, res) => {
    sessions.delete(req.sid);
    res.clearCookie('sid', { httpOnly: true, sameSite: 'lax' });
    res.json({ trace: [{ title: 'Deleted the session and cleared the cookie' }] });
  });

  app.use(express.static(path.join(__dirname, 'public')));

  // Never echo request bodies: a malformed login could contain a password.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status || 500;
    if (status >= 500) console.error(err.message);
    res.status(status).json({ error: status >= 500 ? 'Server error.' : 'Invalid request.' });
  });

  return app;
}

function publicUser({ externalId, name, email, emailVerified, plan }) {
  return { externalId, name, email, emailVerified, plan };
}

module.exports = { createApp };
