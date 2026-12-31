// What the "Break it" tab offers. The backend creates each token in brokenJwt.js.
export const SCENARIOS = {
  expired: {
    title: 'Expired token',
    problem: 'The exp time passed an hour ago.',
    cause: 'The page reused an old token, or the server clock is wrong.',
    fix: 'Fetch a new JWT every time the widget asks, and keep the server clock in sync.',
  },
  wrongSecret: {
    title: 'Wrong secret',
    problem: 'Signed with a secret that does not belong to this key ID.',
    cause: 'The secret was cut off when copied, or belongs to a different key. The debugger cannot show this, because checking a signature needs the secret.',
    fix: 'Create a new signing key and copy its ID and secret together.',
  },
  unknownKey: {
    title: 'Unknown key ID',
    problem: 'The kid header names a key that Zendesk does not have.',
    cause: 'The key was deleted, or belongs to another Zendesk account, such as a sandbox.',
    fix: 'Use a key ID listed under End user authentication in this account.',
  },
  noExternalId: {
    title: 'Missing external_id',
    problem: 'The token does not say who the user is.',
    cause: 'The claim is misspelled (externalId, user_id), or the user record has no ID.',
    fix: 'Send external_id as a stable, unique string for every user.',
  },
  wrongScope: {
    title: 'Wrong scope',
    problem: 'scope is "User" instead of "user".',
    cause: 'The value is case-sensitive.',
    fix: 'Always send scope as "user", in lowercase.',
  },
};

// For failures nobody planned. Based on the reasons Zendesk returns.
export function explainRejection(reason = '') {
  if (/kid/i.test(reason)) return SCENARIOS.unknownKey;
  if (/invalid scope/i.test(reason)) return SCENARIOS.wrongScope;
  if (/userId is required|external_?id/i.test(reason)) return SCENARIOS.noExternalId;
  if (/409|conflict/i.test(reason)) {
    return {
      cause: 'This email already belongs to a user with a different external ID.',
      fix: 'Find that user in Zendesk, then correct the external ID or the email.',
    };
  }
  if (/invalid jwt|authorization is required/i.test(reason)) {
    return {
      cause: 'The token has expired, or its key ID and secret are not a matching pair from this account. Zendesk can give the same answer for each.',
      fix: 'Check the expiry in the JWT debugger, then the key ID in Admin Center. If both are fine, create a new signing key.',
    };
  }
  return {
    cause: 'Zendesk did not give a specific reason.',
    fix: 'Try again. If it keeps failing, copy the report and check the Network tab.',
  };
}
