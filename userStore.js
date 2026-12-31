const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { MongoClient } = require('mongodb');
const demoUsers = require('./users');

const scrypt = promisify(crypto.scrypt);
const DEFAULT_DB = 'dark_matter_demo';
const COLLECTION = 'demo_users'; // not "users", which an existing database may already have

async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}

async function passwordMatches(password, stored) {
  const actual = Buffer.from(await hashPassword(password, stored.split(':')[0]));
  const expected = Buffer.from(stored);
  // timingSafeEqual throws on different lengths, for example a hash in another format.
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Uses the database at uri, or starts a temporary local MongoDB when there is none.
async function connectUserStore(uri) {
  let localServer;
  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    localServer = await MongoMemoryServer.create();
  }
  const client = new MongoClient(uri || localServer.getUri(), { serverSelectionTimeoutMS: 5000 });
  const close = async () => {
    await client.close();
    await localServer?.stop();
  };

  try {
    await client.connect();
    // Use the database named in the URI, but never the driver's default, "test".
    const named = client.options.dbName;
    const users = client.db(named && named !== 'test' ? named : DEFAULT_DB).collection(COLLECTION);
    await users.createIndex({ externalId: 1 }, { unique: true });
    await users.createIndex({ email: 1 }, { unique: true });

    // Only adds missing demo users, so edits in your own database are kept.
    for (const { password, ...user } of demoUsers) {
      const passwordHash = await hashPassword(password);
      const present = await users.findOne({ $or: [{ externalId: user.externalId }, { email: user.email }] });
      if (!present) await users.insertOne({ ...user, passwordHash });
    }

    // Checked when the email is unknown, so both failures take the same time.
    const dummyHash = await hashPassword(crypto.randomUUID());
    const withoutHash = { projection: { _id: 0, passwordHash: 0 } };

    return {
      users,
      close,
      findByExternalId: (externalId) => users.findOne({ externalId }, withoutHash),
      async verifyLogin(email, password) {
        // Strings only: an object such as {"$ne": null} would be run as a query.
        if (typeof email !== 'string' || typeof password !== 'string') return null;
        const found = await users.findOne({ email: email.trim().toLowerCase() });
        const matches = await passwordMatches(password, String(found?.passwordHash || dummyHash));
        if (!found || !matches) return null;
        const { _id, passwordHash, ...user } = found;
        return user;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { connectUserStore };
