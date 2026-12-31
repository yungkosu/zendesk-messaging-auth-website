// Deliberately wrong JWTs for the "Break it" tab. Not something to copy.
// Every one is still for the signed-in user, so none can be used to become someone else.
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { buildPayload } = require('./zendeskJwt');

const now = () => Math.floor(Date.now() / 1000);

const SCENARIOS = {
  expired: { claims: () => ({ iat: now() - 7200, exp: now() - 3600 }) },
  wrongSecret: { secret: () => crypto.randomBytes(32).toString('hex') },
  unknownKey: { keyId: 'app_000000000000000000000000' },
  noExternalId: { claims: () => ({ external_id: undefined }) },
  wrongScope: { claims: () => ({ scope: 'User' }) },
};

const isScenario = (name) => typeof name === 'string' && Object.hasOwn(SCENARIOS, name);

function signBrokenJwt(name, user, { keyId, secret, ttlSeconds }) {
  const broken = SCENARIOS[name];
  const payload = { ...buildPayload(user), iat: now(), exp: now() + ttlSeconds, ...broken.claims?.() };
  // Through JSON, so a claim set to undefined is left out.
  return jwt.sign(JSON.parse(JSON.stringify(payload)), broken.secret?.() ?? secret, {
    algorithm: 'HS256',
    keyid: broken.keyId ?? keyId,
  });
}

module.exports = { isScenario, signBrokenJwt };
