import { SNIPPETS } from './snippets.js';

// The journey log and progress bar. Anything logged here also goes to the
// browser console, so nothing sensitive may pass through: redact() is the guard.
const SENSITIVE = /password|secret|token|jwt|cookie|authorization/i;
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]*/g;

export function redact(value) {
  if (typeof value === 'string') return value.replace(JWT, '[JWT hidden]');
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SENSITIVE.test(k) ? '[hidden]' : redact(v)]),
    );
  }
  return value;
}

const LANES = { browser: 'Browser', backend: 'Your backend', zendesk: 'Zendesk' };
const MAX_ENTRIES = 300;
let entries = []; // oldest first, already redacted

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function codeDetails(snippet) {
  const details = document.createElement('details');
  const pre = element('pre', '', '');
  details.append(element('summary', '', 'Show code'));
  if (typeof snippet === 'string') {
    pre.textContent = snippet;
  } else {
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Language');
    select.append(...Object.keys(snippet).map((name) => new Option(name)));
    select.addEventListener('change', () => { pre.textContent = snippet[select.value]; });
    pre.textContent = snippet[select.value];
    details.append(select);
  }
  details.append(pre);
  return details;
}

// detail is one sentence or a list of them. code is a key of SNIPPETS.
export function log(lane, title, { detail = [], data, code, bad = false } = {}) {
  title = redact(title);
  data = redact(data);
  const lines = redact([detail].flat().filter(Boolean));
  const time = new Date().toLocaleTimeString([], { hour12: false });
  entries.push({ time, lane: LANES[lane], title, lines, data, bad });

  const list = document.getElementById('log');
  const item = element('li', bad ? 'bad' : '', '');
  const meta = element('div', 'meta', '');
  meta.append(element('span', `lane ${lane}`, LANES[lane]), element('time', '', time));
  item.append(meta, element('p', 'title', title), ...lines.map((line) => element('p', 'detail', line)));
  if (data) {
    const details = document.createElement('details');
    details.append(element('summary', '', 'Event data'), element('pre', '', JSON.stringify(data, null, 2)));
    item.append(details);
  }
  if (SNIPPETS[code]) item.append(codeDetails(SNIPPETS[code]));
  list.prepend(item); // newest first
  if (entries.length > MAX_ENTRIES) {
    entries.shift();
    list.lastElementChild.remove();
  }
  console[bad ? 'warn' : 'log'](`[${LANES[lane]}] ${title}`, ...lines, ...(data ? [data] : []));
}

export function clearLog() {
  entries = [];
  document.getElementById('log').replaceChildren();
}

// Plain text for a support ticket. hide lists names to remove; emails always are.
export function buildReport({ mode, checks = [], hide = [] }) {
  const steps = [...document.querySelectorAll('[data-step]')].map((step) => {
    const state = step.classList.contains('done') ? 'done' : step.classList.contains('failed') ? 'FAILED' : 'not reached';
    return `- ${step.textContent}: ${state}`;
  });
  const text = [
    '# Zendesk Messaging authentication report',
    `Created: ${new Date().toISOString()}`,
    `Setup: ${mode}`,
    `Browser: ${navigator.userAgent}`,
    '', '## Steps', ...steps,
    `- Messaging session: ${document.getElementById('session').textContent}`,
    '', '## Last JWT', ...(checks.length ? checks.map(([status, message]) => `- ${status.toUpperCase()}: ${message}`) : ['- None issued']),
    '', '## Events, oldest first',
    ...entries.flatMap(({ time, lane, title, lines, data, bad }) => [
      `${time} [${lane}]${bad ? ' ERROR' : ''} ${title}`,
      ...lines.map((line) => `    ${line}`),
      ...(data ? [`    ${JSON.stringify(data)}`] : []),
    ]),
  ].join('\n');
  return hide
    .reduce((result, name) => result.replaceAll(name, '[name hidden]'), redact(text))
    .replace(/[^\s@"'(<]+@[^\s@"')>]+\.[a-z]+/gi, '[email hidden]');
}

export function setStep(name, state = 'done') {
  const step = document.querySelector(`[data-step="${name}"]`);
  step.classList.remove('done', 'failed');
  if (state) step.classList.add(state);
}

const SESSION_LABELS = { started: 'Started', active: 'Active', idle: 'Idle' };

// Shown above the log. Pass null when no conversation has been opened.
export function setSession(status) {
  const label = SESSION_LABELS[status];
  const node = document.getElementById('session');
  node.textContent = label || 'Unknown until a conversation is opened';
  node.dataset.status = label ? status : '';
  document.getElementById('session-time').textContent = label
    ? `as of ${new Date().toLocaleTimeString([], { hour12: false })}`
    : '';
}
