const jwt = require('jsonwebtoken');

// This is the part customers need to reproduce in their own backend.
function buildPayload(user) {
  return {
    scope: 'user', // required, always exactly "user"
    external_id: user.externalId, // required, the stable ID of the user
    name: user.name,
    email: user.email,
    email_verified: user.emailVerified, // true only if the user proved ownership
  };
}

function signZendeskJwt(user, { keyId, secret, ttlSeconds }) {
  return jwt.sign(buildPayload(user), secret, {
    algorithm: 'HS256', // the only algorithm Zendesk supports here
    keyid: keyId, // becomes "kid", telling Zendesk which secret to verify with
    expiresIn: ttlSeconds, // becomes "exp"
  });
}

module.exports = { buildPayload, signZendeskJwt };
