// Runs the page in a real browser against a stand-in for the Zendesk widget.
const { before, after, beforeEach, afterEach } = require('node:test');
const { chromium } = require('playwright');
const { createApp } = require('../app');
const { connectUserStore } = require('../userStore');

// Records calls, asks for another JWT when a test tells it to, and refuses an unknown
// key ID the way Zendesk does: it retries once, then reports the reason.
const widgetStub = `
  window.calls = []; window.tokens = []; window.handlers = {}; window.tags = [];
  window.zE = (target, name, value, onResult) => {
    window.calls.push(name);
    if (target === 'messenger:on') window.handlers[name] = value;
    if (name === 'conversationTags') window.tags = value;
    if (name === 'resetWidget' && !window.ignoreReset) setTimeout(value, 10);
    if (name !== 'loginUser') return;
    let refused = 0;
    window.askForJwt = () => value((token) => {
      window.tokens.push(token);
      const { kid } = JSON.parse(atob(token.split('.')[0]));
      setTimeout(() => {
        if (kid === 'app_1') return onResult(null);
        refused += 1;
        if (refused < 2) return window.askForJwt();
        onResult({ type: 'LoginFailedError', message: 'Authentication failed', reason: '401: Invalid key id (kid)' });
      }, 10);
    });
    window.askForJwt();
  };`;

const state = {};

before(async () => {
  state.browser = await chromium.launch();
  state.userStore = await connectUserStore();
  state.server = createApp({ userStore: state.userStore, widgetKey: 'k', keyId: 'app_1', secret: 'test-secret' }).listen(0, '127.0.0.1');
  await new Promise((resolve) => state.server.once('listening', resolve));
  state.base = `http://127.0.0.1:${state.server.address().port}`;
});
after(async () => {
  await state.browser.close();
  state.server.close();
  await state.userStore.close();
});
beforeEach(async () => {
  state.context = await state.browser.newContext();
  await state.context.route('**/static.zdassets.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: widgetStub }));
  state.page = await open();
});
afterEach(() => state.context.close());

async function open() {
  const page = await state.context.newPage();
  await page.goto(state.base);
  await page.waitForSelector('[data-step=widget].done');
  return page;
}
async function signIn(page, name) {
  await page.click(`[data-email^=${name}]`);
  await page.click('#login .primary');
}

module.exports = {
  state,
  open,
  signIn,
  accepted: (page) => page.waitForSelector('#support:not([hidden])'),
  failed: (page) => page.waitForSelector('#support-failed:not([hidden])'),
  callsTo: (page, pattern) => page.evaluate((p) => window.calls.filter((c) => new RegExp(p).test(c)), pattern),
  logouts: (page) => page.evaluate(() => window.calls.filter((c) => c === 'logoutUser').length),
  idsGiven: (page) => page.evaluate(() => window.tokens.map((t) => JSON.parse(atob(t.split('.')[1])).external_id)),
};
