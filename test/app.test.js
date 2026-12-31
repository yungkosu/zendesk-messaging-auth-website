const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createApp } = require('../app');
const { connectUserStore } = require('../userStore');
const { MongoMemoryServer } = require('mongodb-memory-server');

const secret = 'test-secret-that-must-not-leak';
let server;
let base;
let userStore;

before(async () => {
  userStore = await connectUserStore();
  server = createApp({ userStore, widgetKey: 'wk', keyId: 'app_test', secret, ttlSeconds: 60 }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await userStore.close();
});

const post = (path, body = {}, cookie = '') => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify(body),
});
const login = () => post('/api/login', { email: 'maya@example.com', password: 'demo-maya' });
const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];

test('refuses a JWT without a session', async () => {
  assert.equal((await post('/api/zendesk/jwt')).status, 401);
});

test('refuses wrong credentials without echoing them', async () => {
  const res = await post('/api/login', { email: 'maya@example.com', password: 'wrong-pass' });
  assert.equal(res.status, 401);
  assert.ok(!(await res.text()).includes('wrong-pass'));
});

test('login sets an HttpOnly cookie and returns no password', async () => {
  const res = await login();
  assert.match(res.headers.get('set-cookie'), /HttpOnly/);
  assert.ok(!(await res.text()).includes('demo-maya'));
});

test('signs a valid Zendesk JWT for the session user, ignoring the body', async () => {
  const res = await post('/api/zendesk/jwt', { external_id: 'usr_1002' }, cookieOf(await login()));
  const { token, externalId } = await res.json();
  assert.equal(externalId, 'usr_1001');
  const { header, payload } = jwt.verify(token, secret, { algorithms: ['HS256'], complete: true });
  assert.deepEqual(header, { alg: 'HS256', typ: 'JWT', kid: 'app_test' });
  const { iat, exp, ...claims } = payload;
  assert.equal(exp - iat, 60);
  assert.deepEqual(claims, {
    scope: 'user', external_id: 'usr_1001', name: 'Maya Lindqvist', email: 'maya@example.com', email_verified: true,
  });
});

test('stores hashed passwords only', async () => {
  const stored = JSON.stringify(await userStore.users.find().toArray());
  assert.equal(await userStore.users.countDocuments(), 4);
  assert.ok(!stored.includes('demo-maya'));
});

test('login rejects MongoDB operators', async () => {
  const res = await post('/api/login', { email: { $ne: null }, password: { $ne: null } });
  assert.equal(res.status, 401);
});

test('a JWT uses current database values, and a deleted user gets none', async () => {
  const cookie = cookieOf(await post('/api/login', { email: 'sam@example.com', password: 'demo-sam' }));
  await userStore.users.updateOne({ externalId: 'usr_1004' }, { $set: { emailVerified: true } });
  const { token } = await (await post('/api/zendesk/jwt', {}, cookie)).json();
  assert.equal(jwt.decode(token).email_verified, true);
  await userStore.users.deleteOne({ externalId: 'usr_1004' });
  assert.equal((await post('/api/zendesk/jwt', {}, cookie)).status, 401);
});

test('broken scenarios have exactly the promised flaw', async () => {
  const cookie = cookieOf(await login());
  const get = async (scenario) => {
    const res = await post('/api/zendesk/jwt', { scenario }, cookie);
    const { token } = await res.json();
    return { status: res.status, token, ...(token && jwt.decode(token, { complete: true })) };
  };
  const options = { algorithms: ['HS256'] };

  const expired = await get('expired');
  assert.throws(() => jwt.verify(expired.token, secret, options), /jwt expired/);
  const wrongSecret = await get('wrongSecret');
  assert.throws(() => jwt.verify(wrongSecret.token, secret, options), /invalid signature/);
  const unknownKey = await get('unknownKey');
  assert.notEqual(unknownKey.header.kid, 'app_test');
  assert.equal(jwt.verify(unknownKey.token, secret, options).external_id, 'usr_1001');
  assert.equal('external_id' in (await get('noExternalId')).payload, false);
  assert.equal((await get('wrongScope')).payload.scope, 'User');
  for (const bad of ['nope', 'constructor', { a: 1 }]) assert.equal((await get(bad)).status, 400);
  assert.equal((await post('/api/zendesk/jwt', { scenario: 'expired' })).status, 401);
});

test('signing out works while the database is down', async () => {
  let down = false;
  const flaky = {
    verifyLogin: (...args) => userStore.verifyLogin(...args),
    findByExternalId: async (id) => {
      if (down) throw new Error('database down');
      return userStore.findByExternalId(id);
    },
  };
  const other = createApp({ userStore: flaky }).listen(0, '127.0.0.1');
  await new Promise((resolve) => other.once('listening', resolve));
  const call = (path, cookie, body) => fetch(`http://127.0.0.1:${other.address().port}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body || {}),
  });
  try {
    const cookie = cookieOf(await call('/api/login', '', { email: 'maya@example.com', password: 'demo-maya' }));
    down = true;
    assert.equal((await call('/api/zendesk/jwt', cookie)).status, 500);
    assert.equal((await call('/api/logout', cookie)).status, 200);
    down = false;
    assert.equal((await call('/api/zendesk/jwt', cookie)).status, 401);
  } finally {
    other.close();
  }
});

test('starts with a database that already has users or edited demo users', async () => {
  const mongo = await MongoMemoryServer.create();
  try {
    const uri = mongo.getUri('shop');
    let store = await connectUserStore(uri);
    await store.users.updateOne({ externalId: 'usr_1001' }, { $set: { externalId: 'usr_2001', passwordHash: '$2b$10$bcrypt' } });
    await store.close();
    store = await connectUserStore(uri);
    assert.equal(await store.users.countDocuments(), 4);
    assert.equal(store.users.collectionName, 'demo_users');
    assert.equal(await store.verifyLogin('maya@example.com', 'demo-maya'), null);
    await store.close();
  } finally {
    await mongo.stop();
  }
});

test('rejections are explained from the reasons Zendesk returns', async () => {
  const { explainRejection } = await import('../public/scenarios.js');
  assert.match(explainRejection('401: Invalid key id (kid)').fix, /key ID/);
  assert.match(explainRejection('403: Invalid scope').fix, /scope/);
  assert.match(explainRejection('401: Invalid JWT body. userId is required for appUser scope').fix, /external_id/);
  assert.match(explainRejection('409: email conflict').cause, /email/);
  for (const vague of ['401: Invalid JWT', '401: Authorization is required']) assert.match(explainRejection(vague).cause, /expired/);
  assert.match(explainRejection(undefined).cause, /specific reason/);
});

test('ticket field IDs must be numeric', () => {
  const { parseFieldId } = require('../config');
  assert.equal(parseFieldId('X', ' 123 '), '123');
  assert.equal(parseFieldId('X', undefined), '');
  assert.throws(() => parseFieldId('X', 'plan'), /X must be the numeric ID/);
});

test('logout ends the session', async () => {
  const cookie = cookieOf(await login());
  await post('/api/logout', {}, cookie);
  assert.equal((await post('/api/zendesk/jwt', {}, cookie)).status, 401);
});

test('config never exposes the signing secret', async () => {
  assert.ok(!(await (await fetch(`${base}/api/config`)).text()).includes(secret));
});

test('JWT lifetime must be a positive whole number', () => {
  const { parseTtl } = require('../config');
  assert.equal(parseTtl(undefined), 900);
  assert.equal(parseTtl(''), 900);
  assert.equal(parseTtl('60'), 60);
  for (const bad of ['1.5', '-5', '0', '15m', 'NaN']) assert.throws(() => parseTtl(bad), /JWT_TTL_SECONDS/);
});

test('debugger decodes and flags common mistakes', async () => {
  const { decodeJwt, checkForZendesk } = await import('../public/jwt.js');
  const { redact } = await import('../public/journey.js');
  const good = jwt.sign({ scope: 'user', external_id: 'u1', name: 'Zoë 🌿' }, 's', { keyid: 'k', expiresIn: 60 });
  assert.equal(decodeJwt(good).payload.name, 'Zoë 🌿');
  assert.ok(checkForZendesk(decodeJwt(good)).every(([status]) => status === 'ok'));
  const bad = jwt.sign({ scope: 'User', exp: 1000 }, 's');
  assert.equal(checkForZendesk(decodeJwt(bad)).filter(([s]) => s === 'fail').length, 4);
  assert.throws(() => decodeJwt('a.b'), /three parts/);
  assert.throws(() => decodeJwt('a.b.c'), /Base64URL/);
  const [head, body, signature] = good.split('.');
  assert.throws(() => decodeJwt(`${head}.${body}.`), /signature is empty/);
  assert.throws(() => decodeJwt(`${head}.${body.slice(0, 5)}\n${body.slice(5)}.${signature}`), /payload contains/);
  assert.deepEqual(redact({ password: 'x', note: `t ${good}` }), { password: '[hidden]', note: 't [JWT hidden]' });
});
