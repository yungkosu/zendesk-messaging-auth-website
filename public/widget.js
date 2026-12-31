import { log, setSession, setStep } from './journey.js';
import { SCENARIOS, explainRejection } from './scenarios.js';

// Milestones worth a log entry. Every message, open and close would drown out the rest.
const WIDGET_EVENTS = {
  conversationStarted: 'Conversation started',
  conversationWithAgentRequested: 'User asked for a human agent',
  conversationAgentAssigned: 'Agent assigned',
};

// The widget remembers its login across page loads, so we remember whose it is:
// "usr_1001" once Zendesk has accepted them, "pending:usr_1001" until then.
// Storage can be blocked by the browser, hence the guards.
const MARKER_KEY = 'demo-messaging-owner';
function marker() {
  try { return localStorage.getItem(MARKER_KEY); } catch { return null; }
}
function setMarker(value) {
  try {
    if (value) localStorage.setItem(MARKER_KEY, value);
    else localStorage.removeItem(MARKER_KEY);
  } catch { /* storage blocked */ }
}
export const widgetMayBeLoggedIn = () => Boolean(marker());

// Identifies the current login. Replies that belong to an older one are ignored.
let currentLogin = null;

export function logoutWidget() {
  currentLogin = null;
  setSession(null);
  try {
    window.zE('messenger', 'logoutUser');
    setMarker(null);
    log('browser', "Called zE('messenger', 'logoutUser')", {
      detail: 'Without this, the next person on this device could see the conversation.',
      code: 'logoutUser',
    });
  } catch (error) {
    log('browser', 'Could not log out of messaging', { bad: true, detail: error.message });
  }
}

export const showWidget = () => window.zE('messenger', 'show');
export const openWidget = () => window.zE('messenger', 'open');

// The snippet defines window.zE. Its script id must be "ze-snippet".
export function loadWidget(key) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.id = 'ze-snippet';
    script.src = `https://static.zdassets.com/ekr/snippet.js?key=${encodeURIComponent(key)}`;
    script.onload = () => (window.zE ? resolve() : reject(new Error('The script loaded but did not define zE.')));
    script.onerror = () => reject(new Error('The script could not be loaded.'));
    document.head.append(script);
  });
}

export function subscribeToEvents() {
  for (const [name, title] of Object.entries(WIDGET_EVENTS)) {
    window.zE('messenger:on', name, (event) => {
      log('zendesk', title, { data: event?.payload });
      if (name === 'conversationStarted') {
        setStep('chat');
        setSession('started'); // this event does not say whether it is active or idle
      }
    });
  }
  // The only widget event that reports the session state, so it is as fresh as the
  // last time a conversation was opened. There is no event for a change of state.
  window.zE('messenger:on', 'conversationOpened', (event) => {
    const conversation = event?.payload?.conversation;
    if (!conversation?.id) return;
    setStep('chat');
    if (conversation.status) setSession(conversation.status);
  });
}

// Tells agents about the customer. Zendesk adds it when a ticket is created.
export function sendContext({ plan, topic }, fieldIds = {}) {
  const context = { plan, topic };
  const known = Object.keys(context).filter((name) => context[name]);
  const tags = known.map((name) => `${name}_${context[name]}`);
  const fields = known.filter((name) => fieldIds[name]).map((name) => ({ id: fieldIds[name], value: context[name] }));
  try {
    window.zE('messenger:set', 'conversationTags', tags);
    if (fields.length) window.zE('messenger:set', 'conversationFields', fields);
    log('browser', 'Set context for agents', {
      detail: [
        `Tags: ${tags.join(', ')}.${fields.length ? ` Ticket fields: ${fields.length}.` : ''}`,
        'Zendesk adds this to the next ticket created from this page, so it can be used for routing.',
      ],
      code: 'context',
    });
  } catch (error) {
    log('browser', 'Could not set context for agents', { bad: true, detail: error.message });
  }
}

// Resolves to false if the widget does not confirm the reset in time.
function resetWidget() {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 5000);
    try {
      window.zE('messenger', 'resetWidget', () => {
        clearTimeout(timer);
        resolve(true);
      });
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}

// getJwt must fetch a NEW token every time. Zendesk calls the first callback again
// whenever it needs one, for example after the previous token has expired.
// onResult receives "accepted" or "failed", and may be called again after a refresh.
export async function loginWidget({ externalId, getJwt, scenario, onResult }) {
  if (marker() && (scenario || marker() !== externalId)) logoutWidget();
  const login = {};
  currentLogin = login;

  // Hidden until Zendesk accepts, so nobody writes as an anonymous visitor by mistake.
  window.zE('messenger', 'hide');

  // Zendesk moves an anonymous chat from this browser into the account that logs in.
  // On a shared device it may be someone else's, so clear it first. A page reload by
  // the same user skips this and keeps their open conversation.
  if (marker() !== externalId) {
    log('browser', "Called zE('messenger', 'resetWidget')", {
      detail: 'Clears any anonymous chat in this browser, so it is not added to this user.',
      code: 'resetWidget',
    });
    setSession(null);
    const reset = await resetWidget();
    if (login !== currentLogin) return; // signed out while waiting
    if (!reset) {
      log('browser', 'Stopped: the widget did not confirm the reset', {
        bad: true,
        detail: 'Logging in now could add someone else\'s anonymous chat to this account.',
      });
      onResult('failed');
      return;
    }
    setMarker(`pending:${externalId}`);
  }

  let requests = 0;
  let answered = false;
  log('browser', "Called zE('messenger', 'loginUser')", {
    detail: 'This hands the widget a function that fetches a JWT, not the JWT itself.',
    code: 'loginUser',
  });

  window.zE(
    'messenger',
    'loginUser',
    async (callback) => {
      if (login !== currentLogin) return;
      requests += 1;
      // Zendesk retries a refused token a few times before it reports the failure.
      const retry = requests > 1 && !answered;
      if (retry) log('zendesk', `Refused the JWT and asked for another (request ${requests})`);
      else log('zendesk', answered ? 'Widget asked for a fresh JWT' : 'Widget asked for a JWT', {
        detail: answered ? 'It needs a new one, usually because the last token expired.' : '',
      });
      const token = await getJwt({ quiet: retry });
      if (login !== currentLogin) return; // signed out while the request was running
      if (token) {
        callback(token);
      } else {
        answered = true;
        onResult('failed');
      }
    },
    (error) => {
      answered = true;
      if (login !== currentLogin) {
        // A login that finished after sign-out must not stay active.
        if (!error && !currentLogin) logoutWidget();
        return;
      }
      setStep('auth', error ? 'failed' : 'done');
      if (error) {
        setMarker(`pending:${externalId}`);
        window.zE('messenger', 'hide');
        const { cause, fix } = SCENARIOS[scenario] || explainRejection(error.reason);
        log('zendesk', 'Zendesk rejected the login', {
          bad: true,
          detail: [
            `Zendesk said: ${[error.message, error.reason].filter(Boolean).join('. ')}`,
            `Likely cause: ${cause}`,
            `Fix: ${fix}`,
          ],
        });
        onResult('failed');
      } else {
        setMarker(externalId);
        window.zE('messenger', 'show');
        log('zendesk', 'Zendesk accepted the JWT', {
          detail: scenario
            ? 'This was not expected for a broken token.'
            : 'The signature matched, so conversations now belong to this user on any device.',
        });
        onResult('accepted');
      }
    },
  );

  setTimeout(() => {
    if (answered || login !== currentLogin) return;
    setStep('auth', 'failed');
    log('browser', 'No login result from Zendesk after 15 seconds', {
      bad: true,
      detail: 'Check the Network tab, and that messaging is enabled for this widget.',
    });
    onResult('failed');
  }, 15000);
}
