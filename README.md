# Zendesk Messaging JWT demo

A simple website for testing Messaging authentication in Zendesk, playground style. Sign in to a mock coffee shop, watch each step of the JWT login as it happens, and break it on purpose to see what Zendesk says.

![The demo after signing in: the journey log on the left, the mock shop on the right](docs/screenshot.png)

> Not an official Zendesk product. It is not affiliated with or endorsed by Zendesk.

## Run it

```sh
npm install
npm start
```

Open http://localhost:3000. With no configuration it runs in **practice mode**: login and JWT signing are real, but no Zendesk widget loads.

## Connect your Zendesk account

You need to be a Zendesk admin. Use a sandbox or trial account: signing in creates end users from the demo accounts.

1. `cp .env.example .env`
2. **Widget key:** in Admin Center, open your messaging Web Widget and go to its installation code. Copy the value after `snippet.js?key=` into `ZENDESK_WIDGET_KEY`.
3. **Signing key:** go to Account > Security > End user authentication > Messaging, and create a key. Copy the ID into `ZENDESK_KEY_ID` and the secret into `ZENDESK_SIGNING_SECRET`. The full secret is shown only once.
4. Restart the server.

## Users in MongoDB

The backend looks users up in MongoDB, and issues a JWT only for a user it finds there. Zendesk trusts that JWT and never sees your database.

`npm start` runs a temporary local MongoDB, downloaded on the first run and reset on every restart. To use your own, set `MONGODB_URI` in `.env`. The demo users in `users.js` are added to a `demo_users` collection if missing, and existing records are not changed.

## What you can show

- **Journey log:** each step as it happens. "Show code" opens the code behind it, with JWT signing in Node.js, Python, PHP and Ruby.
- **JWT debugger:** decodes a token and checks it against Zendesk's rules.
- **Break it:** sends Zendesk a token with one mistake, then shows its real answer, the likely cause and the fix. Sign in first.
- **Agent view:** the same question from a guest and from a signed-in user, side by side as an agent sees them. It is an illustration, not live data.
- **Context for agents:** the customer's plan and chosen topic are sent as tags, such as `plan_premium`. They appear on tickets created afterwards. To fill in ticket fields too, see `.env.example`.
- **Copy report:** a summary for a support ticket, without passwords, tokens, names or emails. It does include external IDs, conversation IDs and the key ID.

Zendesk does not always say what is wrong with a token. An expired token, a wrong secret and an unknown key ID can all return the same 401, so check the token in the debugger first.

## How it works

```
Browser                     Your backend                Zendesk
  | 1. email + password -------> | checks the user in MongoDB
  | <------ session cookie       |                          |
  | 2. zE loginUser(getJwt) ------------------------------> |
  | <------------------------------ 3. widget calls getJwt  |
  | 4. POST /api/zendesk/jwt --> | loads user, signs JWT    |
  | <------------------- JWT     |                          |
  | 5. callback(jwt) -------------------------------------> | verifies signature
  | <------------------------------------- 6. success/error |
```

| File | Purpose |
| --- | --- |
| `zendeskJwt.js` | Signs the JWT. The part to copy into a real backend. |
| `brokenJwt.js` | The deliberately wrong tokens. Not for copying. |
| `app.js` | Login, session, and JWT endpoints |
| `public/widget.js` | Loads the widget, `loginUser`, widget events |
| `public/jwt.js` | JWT decoder and checks |
| `userStore.js` | MongoDB connection, password check, user lookup |
| `users.js` | The demo users |
| `config.js` | Validates settings |
| `public/scenarios.js` | Causes and fixes for rejected logins |
| `public/snippets.js` | The code shown in the log |
| `public/journey.js` | Journey log and redaction |

## Common mistakes

- **Signing in the browser.** Anyone with the secret can impersonate any user.
- **Trusting a user ID sent by the browser.** Take the identity from the session.
- **Passing `loginUser` a stored token.** Fetch a new one each time, because Zendesk asks again when one expires.
- **Using an email as `external_id`.** Emails change. Use a stable internal ID.
- **Setting `email_verified: true` for everyone.** Only do this if the user has proved they own the address.
- **Reusing an email under a new `external_id`.** Zendesk rejects the login as a conflict.
- **Not deciding what happens to anonymous chats.** At login, Zendesk moves an anonymous chat from the same browser into the user's account. This demo calls `resetWidget` first, so on a shared device one person's chat is not added to another's account. The trade-off is that a visitor's own pre-login chat does not follow them.
- **Forgetting `logoutUser`.** The next person on a shared device could see the conversation.

## Demo only

The demo passwords are public, sessions live in memory, and it runs over HTTP on localhost. A real app needs HTTPS, `Secure` cookies and login rate limiting.

Tests: `npm test`. Browser tests use a stand-in for the Zendesk widget: run `npx playwright install chromium` once, then `npm run test:browser`.

Reference: [Zendesk: Authenticating users in your application](https://developer.zendesk.com/documentation/conversations/messaging-platform/users/authenticating-users-your-app/)

## License

[MIT](LICENSE). The Inter Tight font has its own license, in `public/fonts/LICENSE.txt`.
