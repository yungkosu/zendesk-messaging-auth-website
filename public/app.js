import { buildReport, clearLog, log, setStep } from './journey.js';
import { checkForZendesk, decodeJwt, hideSignature } from './jwt.js';
import { SCENARIOS } from './scenarios.js';
import { loadWidget, loginWidget, logoutWidget, openWidget, sendContext, showWidget, subscribeToEvents, widgetMayBeLoggedIn } from './widget.js';

const $ = (id) => document.getElementById(id);
const RETRY_DELAYS = [500, 1500];
let user = null;
let config = {};
let widgetReady = false;
let widgetPending = true;
let pendingScenario; // a test requested before the widget had loaded
let demoToken = ''; // the last token this page put in the debugger
let lastChecks = []; // results for the last JWT issued, for the report
const namesSeen = new Set(); // removed from the report

async function api(path, body) {
  const response = await fetch(path, body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  if (!body?.quiet) data.trace?.forEach(({ title, code }) => log('backend', title, { code }));
  return data;
}

// Shows the message under one test in the "Break it" tab, and clears the others.
function showScenarioError(key) {
  document.querySelectorAll('#scenarios .error').forEach((node) => {
    node.textContent = node.dataset.error === key
      ? 'You are not signed in. Sign in with a demo account, then press Send again.'
      : '';
  });
}

function render() {
  $('login').hidden = Boolean(user);
  $('account').hidden = !user;
  if (user) showScenarioError(null);
  $('break-hint').hidden = Boolean(user);
  renderAgentView();
  if (!user) return;
  namesSeen.add(user.name);
  $('greeting').textContent = `Hello, ${user.name}`;
  $('acc-id').textContent = user.externalId;
  $('acc-plan').textContent = user.plan || 'Not set';
  $('acc-email').textContent = `${user.email} (${user.emailVerified ? 'verified' : 'not verified'})`;
}

// Fills in the signed-in example, and marks which of the two visitors this page is now.
const EXAMPLE = { name: 'Maya Lindqvist', externalId: 'usr_1001', email: 'maya@example.com', emailVerified: true };
function renderAgentView() {
  const shown = user || EXAMPLE;
  $('agent-name').textContent = shown.name;
  $('agent-id').textContent = shown.externalId;
  $('agent-email').textContent = shown.emailVerified ? shown.email : 'Not added: unverified';
  const practice = !widgetReady && !widgetPending;
  $('visitor-anonymous').classList.toggle('is-current', !user);
  $('visitor-signed-in').classList.toggle('is-current', Boolean(user) && (messaging === 'accepted' || practice));
}

// Shows whether the user can message support: none, pending, accepted or failed.
let messaging = 'none';
function setMessaging(state) {
  messaging = state;
  renderAgentView();
  $('support').hidden = state !== 'accepted';
  $('connecting').hidden = state !== 'pending';
  $('support-failed').hidden = state !== 'failed';
}

// Other open tabs share the session cookie, so they need to know when it changes.
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('demo-session') : null;
const tellOtherTabs = () => channel?.postMessage('changed');
channel?.addEventListener('message', async () => {
  const before = user;
  try {
    const me = await api('/api/me');
    if (user !== before || me.user?.externalId === before?.externalId) return;
    log('browser', 'The session changed in another tab');
    switchUser(me.user);
    if (user) authenticateMessaging();
  } catch { /* the next JWT request will find out */ }
});

// Moves the page and the widget to a different user, or to signed out (null).
function switchUser(next) {
  const previous = user;
  user = next;
  if (widgetReady) {
    if (previous) logoutWidget();
    if (!next) showWidget();
  }
  pendingScenario = undefined;
  $('topic').selectedIndex = 0; // the last user's choice must not tag the next user's ticket
  setMessaging('none');
  ['login', 'jwt', 'auth', 'chat'].forEach((step) => setStep(step, null));
  if (user) setStep('login');
  if ($('token').value === demoToken) $('token').value = '';
  demoToken = '';
  renderToken();
  $('account-error').textContent = '';
  render();
  if (previous && !next) tellOtherTabs();
}

function showDemoToken(token) {
  const box = $('token');
  const canReplace = !box.value.trim() || box.value === demoToken;
  if (!canReplace) return false; // never overwrite a token the user pasted
  demoToken = hideSignature(token);
  box.value = demoToken;
  renderToken();
  return true;
}

// Retries when the network or server fails, but not when the server says no.
async function requestJwt(body, isCurrent) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await api('/api/zendesk/jwt', body);
    } catch (error) {
      const temporary = !error.status || error.status >= 500;
      if (!temporary || attempt >= RETRY_DELAYS.length || !isCurrent()) throw error;
      log('browser', 'Could not get a JWT, trying again', { detail: error.message });
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt]));
    }
  }
}

// Returns a JWT for the user shown on this page, or null. quiet skips the log
// entries for the retries Zendesk makes after refusing a token.
async function getJwt({ scenario, quiet = false } = {}) {
  const expected = user;
  try {
    if (!quiet) log('browser', 'Requested a JWT from the backend', { detail: 'POST /api/zendesk/jwt, with the session cookie and no user ID.' });
    const { token, externalId } = await requestJwt({ scenario, quiet }, () => user === expected);
    if (user !== expected) {
      log('browser', 'Discarded a JWT', { detail: 'The user signed out while it was being requested.' });
      return null;
    }
    if (externalId !== expected.externalId) {
      log('browser', 'Discarded a JWT for a different user', { bad: true, detail: 'Someone else signed in from another tab. This page will switch to them.' });
      const me = await api('/api/me');
      if (user === expected) {
        switchUser(me.user);
        if (user) authenticateMessaging();
      }
      return null;
    }
    setStep('jwt');
    lastChecks = checkForZendesk(decodeJwt(token));
    const shown = showDemoToken(token);
    if (!quiet) log('browser', 'Received a JWT', {
      detail: shown
        ? `${widgetReady ? 'Passing it to the widget. ' : ''}Open the JWT debugger tab to see what is inside.`
        : 'The JWT debugger still shows the token you pasted. Clear it to see demo tokens.',
    });
    return token;
  } catch (error) {
    if (user !== expected) return null;
    log('backend', 'No JWT issued', { bad: true, detail: error.message });
    if (error.status === 401) {
      switchUser(null);
      $('login-error').textContent = 'Your session ended. Please sign in again.';
      log('browser', 'Session ended', { detail: 'The site session expired, so messaging was logged out too.' });
    }
    setStep('jwt', 'failed');
    return null;
  }
}

// scenario is a key of SCENARIOS, to send a deliberately broken JWT.
async function authenticateMessaging(scenario) {
  if (widgetReady) {
    setMessaging('pending');
    loginWidget({
      externalId: user.externalId,
      scenario,
      getJwt: (options) => getJwt({ ...options, scenario }),
      onResult(result) {
        setMessaging(result);
        if (result === 'accepted') sendCurrentContext();
        tellOtherTabs();
      },
    });
    return;
  }
  if (widgetPending) {
    pendingScenario = scenario; // start() continues with this once the widget has loaded
    return;
  }
  tellOtherTabs(); // with a widget, this waits for the login result instead
  if (await getJwt({ scenario })) {
    log('browser', 'Stopped before Zendesk', {
      detail: scenario
        ? ['There is no widget to receive the JWT. Zendesk would reject this one.', `Likely cause: ${SCENARIOS[scenario].cause}`, `Fix: ${SCENARIOS[scenario].fix}`]
        : 'There is no widget to receive the JWT. In a live setup it would now go to Zendesk for verification.',
    });
  }
}

function sendCurrentContext() {
  sendContext({ plan: user.plan, topic: $('topic').value }, config.fields);
}
$('topic').addEventListener('change', sendCurrentContext);

// Repeats only the messaging login. The site session stays as it is.
function retryMessaging(scenario) {
  ['jwt', 'auth', 'chat'].forEach((step) => setStep(step, null));
  authenticateMessaging(scenario);
}
$('retry').addEventListener('click', () => retryMessaging());

$('scenarios').append(...Object.entries({ valid: { title: 'Valid token', problem: 'Nothing is wrong. Use this to recover after a test.' }, ...SCENARIOS }).map(([key, { title, problem }]) => {
  const item = document.createElement('li');
  const text = document.createElement('div');
  const heading = document.createElement('h2');
  const description = document.createElement('p');
  const error = document.createElement('p');
  const button = document.createElement('button');
  heading.textContent = title;
  description.textContent = problem;
  button.textContent = 'Send';
  button.className = 'quiet';
  button.dataset.scenario = key;
  button.setAttribute('aria-label', `Send: ${title}`);
  error.className = 'error';
  error.setAttribute('role', 'alert');
  error.dataset.error = key;
  button.addEventListener('click', () => {
    if (!user) {
      showScenarioError(key);
      return;
    }
    const scenario = key === 'valid' ? undefined : key;
    log('browser', `Test: ${title}`, { detail: problem });
    selectTab($('tab-log'));
    retryMessaging(scenario);
  });
  text.append(heading, description, error);
  item.append(text, button);
  return item;
}));

$('login').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  $('login-error').textContent = '';
  log('browser', 'Submitted the sign-in form', { detail: 'The password goes to your backend only. It is never logged or sent to Zendesk.' });
  try {
    ({ user } = await api('/api/login', { email: $('email').value, password: $('password').value }));
    $('login').reset();
    setStep('login');
    log('browser', `Signed in to the site as ${user.name}`, { detail: 'Zendesk does not know this yet. Signing in to your site and to messaging are separate.' });
    render();
    authenticateMessaging();
  } catch (error) {
    $('login-error').textContent = error.message;
    setStep('login', 'failed');
    log('backend', 'Sign-in refused', { bad: true, detail: error.message });
  } finally {
    button.disabled = false;
  }
});

$('logout').addEventListener('click', async () => {
  $('logout').disabled = true;
  $('account-error').textContent = '';
  try {
    // Server first: if this fails, the site and messaging both stay signed in.
    await api('/api/logout', {});
    switchUser(null);
    log('browser', 'Signed out');
  } catch (error) {
    $('account-error').textContent = 'Could not sign out. Please try again.';
    log('backend', 'Sign-out failed', { bad: true, detail: error.message });
  } finally {
    $('logout').disabled = false;
  }
});

document.querySelectorAll('.demo button').forEach((button) => {
  button.addEventListener('click', () => {
    $('email').value = button.dataset.email;
    $('password').value = button.dataset.password;
  });
});
$('open-widget').addEventListener('click', openWidget);
$('clear').addEventListener('click', clearLog);

$('report').addEventListener('click', async () => {
  const button = $('report');
  const report = buildReport({ mode: $('mode').textContent, checks: lastChecks, hide: [...namesSeen] });
  try {
    await navigator.clipboard.writeText(report);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Could not copy';
  }
  setTimeout(() => { button.textContent = 'Copy report'; }, 2000);
});

const tabs = [$('tab-log'), $('tab-jwt'), $('tab-break'), $('tab-agent')];
function selectTab(selected) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', active);
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
  }
}
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const next = tabs[(i + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    selectTab(next);
    next.focus();
  });
});

function renderToken() {
  const token = $('token').value.trim();
  $('decoded').hidden = true;
  $('jwt-error').textContent = '';
  if (!token) return;
  try {
    const decoded = decodeJwt(token);
    $('jwt-header').textContent = JSON.stringify(decoded.header, null, 2);
    $('jwt-payload').textContent = JSON.stringify(decoded.payload, null, 2);
    renderChecks(decoded);
    $('decoded').hidden = false;
  } catch (error) {
    $('jwt-error').textContent = error.message;
  }
}

function renderChecks(decoded) {
  $('checks').replaceChildren(...checkForZendesk(decoded).map(([status, message]) => {
    const item = document.createElement('li');
    const label = document.createElement('b');
    item.className = status;
    label.textContent = { ok: 'OK', fail: 'Fail', note: 'Note' }[status];
    item.append(label, message);
    return item;
  }));
}
$('token').addEventListener('input', renderToken);
setInterval(() => {
  if (!$('panel-jwt').hidden && !$('decoded').hidden) renderChecks(decodeJwt($('token').value));
}, 1000);

async function start() {
  setStep('page');
  log('browser', 'Page loaded');
  const [loadedConfig, me] = await Promise.all([api('/api/config'), api('/api/me')]);
  config = loadedConfig;
  user = me.user;
  render();
  if (user) {
    setStep('login');
    log('backend', `Existing session found for ${user.name}`, { detail: 'After a page reload, loginUser must be called again.' });
  }

  const live = config.widgetKey && config.hasSigningKey;
  $('mode').classList.toggle('warn', !live);
  $('mode').textContent = live
    ? 'Live: connected to your Zendesk widget'
    : config.widgetKey
      ? 'Signing key missing: Zendesk will reject the JWT. See the README.'
      : 'Practice mode: real JWTs, no Zendesk widget. See the README to connect one.';

  if (config.widgetKey) {
    try {
      await loadWidget(config.widgetKey);
      widgetReady = true;
      setStep('widget');
      log('zendesk', 'Widget script ready', { detail: 'Visitors are anonymous until loginUser succeeds.', code: 'loadWidget' });
      subscribeToEvents();
    } catch (error) {
      setStep('widget', 'failed');
      log('zendesk', 'Widget did not load', { bad: true, detail: `${error.message} Check ZENDESK_WIDGET_KEY and any ad blocker.` });
    }
  }
  widgetPending = false;
  render();
  if (user) {
    authenticateMessaging(pendingScenario);
  } else if (widgetReady && widgetMayBeLoggedIn()) {
    log('browser', 'Messaging was still logged in from an earlier session');
    logoutWidget();
    tellOtherTabs();
  }
}

start().catch((error) => {
  $('mode').textContent = 'Could not reach the demo backend. Reload to try again.';
  log('browser', 'Startup failed', { bad: true, detail: error.message });
});
