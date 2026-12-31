// Short versions of the code behind each step, for "Show code" in the journey log.
// Plain text is shown as is. An object offers a choice of languages.
export const SNIPPETS = {
  loadWidget: `<script id="ze-snippet"
  src="https://static.zdassets.com/ekr/snippet.js?key=YOUR_WIDGET_KEY"></script>`,

  session: `// After the password check. The browser gets a random ID, not the user's identity.
const sid = crypto.randomBytes(32).toString('hex');
sessions.set(sid, { externalId: user.externalId, expiresAt });

res.cookie('sid', sid, {
  httpOnly: true,   // page scripts cannot read it
  sameSite: 'lax',
  secure: true,     // needs HTTPS, so this localhost demo leaves it out
});`,

  resetWidget: `// Clear any anonymous chat before a different person logs in.
zE('messenger', 'resetWidget', () => {
  // safe to call loginUser now
});`,

  loginUser: `zE('messenger', 'loginUser',
  async (callback) => {
    // Called again whenever Zendesk needs a new token, so always fetch a fresh one.
    const response = await fetch('/api/zendesk/jwt', { method: 'POST' });
    const { token } = await response.json();
    callback(token);
  },
  (error) => {
    if (error) console.error(error.message, error.reason);
    else zE('messenger', 'show');
  },
);`,

  jwtRoute: `app.post('/api/zendesk/jwt', async (req, res) => {
  // Identity comes from the session, never from the request body.
  const user = await findUser(req.session.externalId);
  if (!user) return res.status(401).end();

  res.json({ token: signZendeskJwt(user) });
});`,

  sign: {
    'Node.js': `// npm install jsonwebtoken
const jwt = require('jsonwebtoken');

const token = jwt.sign(
  {
    scope: 'user',
    external_id: user.id,
    name: user.name,
    email: user.email,
    email_verified: user.emailVerified,
  },
  process.env.ZENDESK_SIGNING_SECRET,
  { algorithm: 'HS256', keyid: process.env.ZENDESK_KEY_ID, expiresIn: 900 },
);`,
    Python: `# pip install pyjwt
import os, time
import jwt

token = jwt.encode(
    {
        "scope": "user",
        "external_id": user["id"],
        "name": user["name"],
        "email": user["email"],
        "email_verified": user["email_verified"],
        "exp": int(time.time()) + 900,
    },
    os.environ["ZENDESK_SIGNING_SECRET"],
    algorithm="HS256",
    headers={"kid": os.environ["ZENDESK_KEY_ID"]},
)`,
    PHP: `<?php
// composer require firebase/php-jwt
use Firebase\\JWT\\JWT;

$token = JWT::encode(
    [
        'scope' => 'user',
        'external_id' => $user['id'],
        'name' => $user['name'],
        'email' => $user['email'],
        'email_verified' => $user['email_verified'],
        'exp' => time() + 900,
    ],
    getenv('ZENDESK_SIGNING_SECRET'),
    'HS256',
    getenv('ZENDESK_KEY_ID') // becomes "kid"
);`,
    Ruby: `# gem install jwt
require 'jwt'

token = JWT.encode(
  {
    scope: 'user',
    external_id: user[:id],
    name: user[:name],
    email: user[:email],
    email_verified: user[:email_verified],
    exp: Time.now.to_i + 900
  },
  ENV['ZENDESK_SIGNING_SECRET'],
  'HS256',
  { kid: ENV['ZENDESK_KEY_ID'], typ: 'JWT' }
)`,
  },

  context: `// Call after login: logging out or resetting the widget clears these.
// Tags need no setup in Zendesk.
zE('messenger:set', 'conversationTags', ['plan_premium', 'topic_delivery']);

// Fields need a custom ticket field that end users can edit. Use its ID.
zE('messenger:set', 'conversationFields', [
  { id: '123456789', value: 'premium' },
]);`,

  logoutUser: `// End your own session first, then log out of messaging.
await fetch('/api/logout', { method: 'POST' });
zE('messenger', 'logoutUser');`,
};
