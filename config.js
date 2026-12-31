const DEFAULT_TTL_SECONDS = 900;

function parseTtl(value) {
  const text = (value ?? '').trim();
  if (!text) return DEFAULT_TTL_SECONDS;
  const seconds = Number(text);
  if (!/^\d+$/.test(text) || seconds < 1 || !Number.isSafeInteger(seconds)) {
    throw new Error(`JWT_TTL_SECONDS must be a whole number of seconds above 0, for example 900. Got "${text}".`);
  }
  return seconds;
}

function parseFieldId(name, value) {
  const text = (value ?? '').trim();
  if (text && !/^\d+$/.test(text)) {
    throw new Error(`${name} must be the numeric ID of a Zendesk ticket field. Got "${text}".`);
  }
  return text;
}

module.exports = { parseFieldId, parseTtl };
