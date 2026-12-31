const { test } = require('node:test');
const assert = require('node:assert/strict');
const { state, signIn, accepted, failed, callsTo } = require('./setup');

async function sendBroken(page, scenario) {
  await page.click('#tab-break');
  await page.click(`[data-scenario=${scenario}]`);
}

test('a broken token is explained, blocks messaging, and can be recovered', async () => {
  const { page } = state;
  await page.click('#tab-break');
  await page.click('[data-scenario=expired]');
  await page.click('[data-scenario=unknownKey]');
  const errors = page.locator('#scenarios .error:not(:empty)');
  assert.equal(await errors.count(), 1);
  assert.match(await errors.innerText(), /not signed in/);
  assert.deepEqual(await callsTo(page, 'loginUser'), []);
  await signIn(page, 'maya');
  await accepted(page);
  assert.equal(await errors.count(), 0);
  await sendBroken(page, 'unknownKey');
  await failed(page);

  const latest = await page.locator('#log li').first().innerText();
  assert.match(latest, /Zendesk rejected the login/);
  assert.match(latest, /Invalid key id \(kid\)/);
  assert.match(latest, /Likely cause: .+/);
  assert.match(latest, /Fix: .+/);
  assert.equal(await page.isVisible('#support'), false);
  assert.equal((await callsTo(page, '^(show|hide)$')).at(-1), 'hide');
  // Not recorded as this user's widget, so the next login resets it again.
  assert.equal(await page.evaluate(() => localStorage.getItem('demo-messaging-owner')), 'pending:usr_1001');

  const resets = (await callsTo(page, 'resetWidget')).length;
  await page.click('#retry');
  await accepted(page);
  assert.equal((await callsTo(page, 'resetWidget')).length, resets + 1);
  assert.equal((await callsTo(page, '^(show|hide)$')).at(-1), 'show');
});

test('the debugger flags a broken token', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  await sendBroken(page, 'wrongScope');
  await page.waitForSelector('text=Signed a deliberately broken JWT');
  await page.click('#tab-jwt');
  await page.waitForSelector('.checks .fail');
  assert.match(await page.textContent('.checks .fail'), /scope must be exactly/);
});

test('agents get the plan and topic as tags', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  assert.deepEqual(await page.evaluate(() => window.tags), ['plan_premium', 'topic_delivery']);
  await page.selectOption('#topic', 'returns');
  assert.deepEqual(await page.evaluate(() => window.tags), ['plan_premium', 'topic_returns']);
});

test('the topic does not carry over to the next user', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  await page.selectOption('#topic', 'returns');
  await page.click('#logout');
  await page.waitForSelector('#login:not([hidden])');
  await signIn(page, 'theo');
  await accepted(page);
  assert.deepEqual(await page.evaluate(() => window.tags), ['plan_free', 'topic_delivery']);
});

test('a broken token requested while the widget loads is still sent', async () => {
  const { page, context } = state;
  await signIn(page, 'maya');
  await accepted(page);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await context.route('**/static.zdassets.com/**', async (route) => {
    await held;
    await route.fallback();
  });
  await page.reload({ waitUntil: 'commit' });
  await page.waitForSelector('#account:not([hidden])');
  await sendBroken(page, 'unknownKey');
  release();
  await failed(page);
  assert.equal(await page.locator('#log .title', { hasText: 'Zendesk accepted the JWT' }).count(), 0);
});

test('log entries show code, with a choice of languages for signing', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  const entry = page.locator('#log li', { hasText: 'Signed a JWT with HS256' });
  await entry.locator('summary').click();
  assert.match(await entry.locator('pre').innerText(), /jsonwebtoken/);
  await entry.locator('select').selectOption('Python');
  assert.match(await entry.locator('pre').innerText(), /pyjwt/);
});

test('the report has the diagnosis but no personal data or tokens', async () => {
  const { page, context, base } = state;
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await signIn(page, 'maya');
  await accepted(page);
  await sendBroken(page, 'unknownKey');
  await failed(page);
  await page.click('#report');
  await page.waitForSelector('text=Copied');
  const report = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(report, /Zendesk accepted: FAILED/);
  assert.match(report, /ERROR Zendesk rejected the login/);
  assert.match(report, /usr_1001/);
  assert.doesNotMatch(report, /Maya|Lindqvist|@example|demo-maya|eyJ/);
  assert.ok(report.indexOf('Page loaded') < report.indexOf('Zendesk rejected'));
});

test('the agent view marks which visitor this is', async () => {
  const { page } = state;
  await page.click('#tab-agent');
  assert.equal(await page.isVisible('#visitor-anonymous .current'), true);
  assert.equal(await page.isVisible('#visitor-signed-in .current'), false);
  await signIn(page, 'theo');
  await accepted(page);
  assert.equal(await page.isVisible('#visitor-anonymous .current'), false);
  assert.equal(await page.isVisible('#visitor-signed-in .current'), true);
  assert.equal(await page.textContent('#agent-name'), 'Theo Barnes');
  assert.match(await page.textContent('#agent-email'), /unverified/);
  await sendBroken(page, 'unknownKey');
  await failed(page);
  assert.equal(await page.locator('.visitor.is-current').count(), 0);
});
