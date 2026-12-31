const { test } = require('node:test');
const assert = require('node:assert/strict');
const { state, open, signIn, accepted, failed, callsTo, logouts, idsGiven } = require('./setup');

test('anonymous visitors are not logged out on load', async () => {
  const { page } = state;
  assert.equal(await logouts(page), 0);
});

test('the journey log shows the newest entry first, in view', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  const titles = await page.locator('#log .title').allTextContents();
  assert.equal(titles[0], 'Set context for agents');
  assert.equal(titles[1], 'Zendesk accepted the JWT');
  assert.equal(titles.at(-1), 'Page loaded');
  assert.equal(await page.$eval('#log', (log) => log.scrollTop), 0);
});

test('a new login resets the widget first, but a reload does not', async () => {
  const { page } = state;
  const relevant = (p) => p.evaluate(() => window.calls.filter((c) => /^(resetWidget|loginUser)$/.test(c)));
  await signIn(page, 'maya');
  await accepted(page);
  assert.deepEqual(await relevant(page), ['resetWidget', 'loginUser']);
  await page.reload();
  await accepted(page);
  assert.deepEqual(await relevant(page), ['loginUser']);
});

test('session state is shown, and messages are not logged', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  const before = await page.locator('#log li').count();
  const openConversation = (status) => page.evaluate((s) => window.handlers.conversationOpened({ payload: { conversation: { id: 'c1', status: s } } }), status);
  await openConversation('active');
  assert.equal(await page.textContent('#session'), 'Active');
  await openConversation('idle');
  assert.equal(await page.textContent('#session'), 'Idle');
  assert.equal(await page.evaluate(() => 'messageReceived' in window.handlers), false);
  assert.equal(await page.locator('#log li').count(), before);
  await page.click('#logout');
  await page.waitForSelector('#login:not([hidden])');
  assert.match(await page.textContent('#session'), /^Unknown/);
});

test('a reload after the session ended logs the widget out', async () => {
  const { page, context } = state;
  await signIn(page, 'maya');
  await accepted(page);
  await context.clearCookies();
  await page.reload();
  await page.waitForFunction(() => window.calls?.includes('logoutUser'));
  assert.equal(await page.isVisible('#login'), true);
});

test('a JWT that arrives after sign-out is discarded', async () => {
  const { page } = state;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/zendesk/jwt', async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const requested = page.waitForRequest('**/api/zendesk/jwt');
  await signIn(page, 'maya');
  await requested;
  await page.click('#logout');
  await page.waitForSelector('#login:not([hidden])');
  release();
  await page.waitForSelector('text=Discarded a JWT');
  assert.deepEqual(await idsGiven(page), []);
  assert.equal(await page.inputValue('#token'), '');
  assert.equal(await page.locator('[data-step=jwt].done').count(), 0);
});

test('a user change in another tab never passes the wrong JWT', async () => {
  const { page, context } = state;
  // Without BroadcastChannel, the check on each JWT is the only protection.
  await context.addInitScript(() => { delete window.BroadcastChannel; });
  await page.reload();
  await page.waitForSelector('[data-step=widget].done');
  await signIn(page, 'maya');
  await accepted(page);
  const other = await open();
  await accepted(other);
  await other.click('#logout');
  await signIn(other, 'theo');
  await accepted(other);

  await page.evaluate(() => window.askForJwt());
  await page.waitForSelector('text=Hello, Theo Barnes');
  await accepted(page);
  // The page showed Maya until the widget was logged out, then became Theo.
  assert.deepEqual(await idsGiven(page), ['usr_1001', 'usr_1002']);
  assert.deepEqual(await page.evaluate(() => window.calls.filter((c) => /User$/.test(c))), ['loginUser', 'logoutUser', 'loginUser']);
});

test('a failed sign-out leaves site and messaging signed in', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  await page.route('**/api/logout', (route) => route.abort());
  await page.click('#logout');
  await page.waitForSelector('#account-error:not(:empty)');
  assert.equal(await logouts(page), 0);
  assert.equal(await page.isVisible('#account'), true);
  await page.unroute('**/api/logout');
  await page.click('#logout');
  await page.waitForSelector('#login:not([hidden])');
  assert.equal(await logouts(page), 1);
});

test('an expired session returns the page to sign-in', async () => {
  const { page, context } = state;
  await signIn(page, 'maya');
  await accepted(page);
  await context.clearCookies();
  await page.evaluate(() => window.askForJwt());
  await page.waitForSelector('text=Your session ended');
  assert.equal(await page.isVisible('#login'), true);
  assert.equal(await logouts(page), 1);
  await signIn(page, 'maya');
  await accepted(page);
});

test('a pasted token survives a background refresh', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  await page.click('#tab-jwt');
  await page.fill('#token', 'my.pasted.token');
  await page.evaluate(() => window.askForJwt());
  await page.waitForFunction(() => window.tokens.length === 2);
  assert.equal(await page.inputValue('#token'), 'my.pasted.token');
});

test('signing out in one tab updates the others at once', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  const other = await open();
  await accepted(other);
  await other.click('#logout');
  await page.waitForSelector('#login:not([hidden])');
  assert.equal(await logouts(page), 1);
  await signIn(other, 'theo');
  await page.waitForSelector('text=Hello, Theo Barnes');
  await accepted(page);
  assert.deepEqual(await idsGiven(page), ['usr_1001', 'usr_1002']);
  assert.equal(await logouts(other), 1);
});

test('login stops when the reset is not confirmed, and can be retried', async () => {
  const { page } = state;
  await page.evaluate(() => { window.ignoreReset = true; });
  await signIn(page, 'maya');
  await failed(page);
  assert.deepEqual(await callsTo(page, 'loginUser'), []);
  await page.evaluate(() => { window.ignoreReset = false; });
  await page.click('#retry');
  await accepted(page);
});

test('a brief server failure is retried, a lasting one offers Try again', async () => {
  const { page } = state;
  let failures = 1;
  await page.route('**/api/zendesk/jwt', (route) => {
    failures -= 1;
    return failures >= 0 ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Server error."}' }) : route.continue();
  });
  await signIn(page, 'maya');
  await accepted(page);
  await page.click('#logout');
  await page.waitForSelector('#login:not([hidden])');
  failures = 3;
  await signIn(page, 'maya');
  await failed(page);
  assert.equal(await page.isVisible('#open-widget'), false);
  await page.click('#retry');
  await accepted(page);
});

test('a first conversation lights up the last step', async () => {
  const { page } = state;
  await signIn(page, 'maya');
  await accepted(page);
  await page.evaluate(() => window.handlers.conversationOpened({ payload: { conversation: { id: null, status: null } } }));
  assert.equal(await page.locator('[data-step=chat].done').count(), 0);
  await page.evaluate(() => window.handlers.conversationStarted({ payload: { conversation: { id: 'c1' } } }));
  assert.equal(await page.locator('[data-step=chat].done').count(), 1);
  assert.equal(await page.textContent('#session'), 'Started');
});

test('without a widget, signing in still updates other tabs', async () => {
  const { context, base } = state;
  await context.route('**/api/config', (route) => route.fulfill({ json: { widgetKey: '', hasSigningKey: false, fields: {} } }));
  const [first, second] = [await context.newPage(), await context.newPage()];
  for (const p of [first, second]) {
    await p.goto(base);
    await p.waitForSelector('text=Practice mode');
  }
  await signIn(first, 'maya');
  await second.waitForSelector('text=Hello, Maya Lindqvist');
  await first.click('#logout');
  await second.waitForSelector('#login:not([hidden])');
});
