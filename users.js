// Fictional accounts, added to MongoDB at startup. Passwords are hashed before storage.
// externalId is what Zendesk identifies a person by: stable, opaque, never reused.
module.exports = [
  { externalId: 'usr_1001', name: 'Maya Lindqvist', email: 'maya@example.com', emailVerified: true, plan: 'premium', password: 'demo-maya' },
  { externalId: 'usr_1002', name: 'Theo Barnes', email: 'theo@example.com', emailVerified: false, plan: 'free', password: 'demo-theo' },
  { externalId: 'usr_1003', name: 'Priya Nair', email: 'priya@example.com', emailVerified: true, plan: 'free', password: 'demo-priya' },
  { externalId: 'usr_1004', name: 'Sam Okafor', email: 'sam@example.com', emailVerified: false, plan: 'premium', password: 'demo-sam' },
];
