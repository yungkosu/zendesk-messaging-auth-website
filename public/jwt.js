// Pure functions: decoding needs no secret, which is the lesson.
function decodePart(part) {
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function decodeJwt(token) {
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error(`A JWT has three parts separated by dots. This has ${parts.length}.`);
  }
  const names = ['header', 'payload', 'signature'];
  parts.forEach((part, i) => {
    if (!part) throw new Error(`The ${names[i]} is empty. Check that the whole token was copied.`);
    if (!/^[A-Za-z0-9_-]+$/.test(part)) {
      throw new Error(`The ${names[i]} contains characters that are not Base64URL, such as a space or line break.`);
    }
  });
  let decoded;
  try {
    decoded = { header: decodePart(parts[0]), payload: decodePart(parts[1]) };
  } catch {
    throw new Error('The header or payload is not valid Base64URL-encoded JSON. Check that the whole token was copied.');
  }
  for (const value of Object.values(decoded)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('The header and payload must both be JSON objects.');
    }
  }
  return decoded;
}

export const hideSignature = (token) => `${token.split('.').slice(0, 2).join('.')}.signature-hidden`;

// Returns [status, message] pairs, where status is ok, fail or note.
export function checkForZendesk({ header, payload }, now = Date.now() / 1000) {
  const check = (ok, good, bad) => [ok ? 'ok' : 'fail', ok ? good : bad];
  const id = payload.external_id;
  const results = [
    check(header.alg === 'HS256', 'alg is HS256', 'alg must be HS256, the only algorithm Zendesk supports'),
    check(header.typ === 'JWT', 'typ is JWT', 'typ must be JWT'),
    check(typeof header.kid === 'string' && header.kid, 'kid is present. It must match a key ID in Admin Center', 'kid is missing. Zendesk needs it to know which key signed the token'),
    check(payload.scope === 'user', 'scope is user', 'scope must be exactly "user", in lowercase'),
    check(typeof id === 'string' && id && id.length <= 255, 'external_id is present', 'external_id must be a non-empty string of up to 255 characters'),
  ];

  if (payload.exp === undefined) {
    results.push(['note', 'No exp, so this token never expires. A short lifetime is safer']);
  } else if (!Number.isFinite(payload.exp)) {
    results.push(['fail', 'exp must be a number, in seconds']);
  } else if (payload.exp > 1e11) {
    results.push(['fail', 'exp looks like milliseconds. It must be in seconds']);
  } else {
    const left = Math.round(payload.exp - now);
    results.push(check(left > 0, `Expires in ${left} seconds`, `Expired ${-left} seconds ago`));
  }

  if (payload.email && payload.email_verified !== true) {
    results.push(['note', 'email_verified is not true, so Zendesk will not treat this email as a verified identity']);
  }
  return results;
}
