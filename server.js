const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
const { createApp } = require('./app');
const { parseFieldId, parseTtl } = require('./config');
const { connectUserStore } = require('./userStore');

async function main() {
  const { ZENDESK_WIDGET_KEY, ZENDESK_KEY_ID, ZENDESK_SIGNING_SECRET, JWT_TTL_SECONDS, MONGODB_URI } = process.env;
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || 'localhost';
  const ttlSeconds = parseTtl(JWT_TTL_SECONDS);
  const fields = {
    plan: parseFieldId('ZENDESK_PLAN_FIELD_ID', process.env.ZENDESK_PLAN_FIELD_ID),
    topic: parseFieldId('ZENDESK_TOPIC_FIELD_ID', process.env.ZENDESK_TOPIC_FIELD_ID),
  };

  console.log(MONGODB_URI ? 'Connecting to MongoDB...' : 'Starting a local MongoDB (the first run downloads it)...');
  const userStore = await connectUserStore(MONGODB_URI);

  const app = createApp({
    userStore,
    widgetKey: ZENDESK_WIDGET_KEY,
    keyId: ZENDESK_KEY_ID,
    secret: ZENDESK_SIGNING_SECRET,
    ttlSeconds,
    fields,
  });

  const server = app.listen(port, host, async (err) => {
    if (err) {
      await userStore.close();
      return fail(err);
    }
    console.log(`Demo running at http://${host}:${port}`);
    if (!MONGODB_URI) console.log('- Local MongoDB: users are reset on every restart');
    if (!ZENDESK_WIDGET_KEY) console.log('- No ZENDESK_WIDGET_KEY: the widget will not load');
    if (!ZENDESK_KEY_ID || !ZENDESK_SIGNING_SECRET) {
      console.log('- No signing key: JWTs are signed with a throwaway key Zendesk will not accept');
    }
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => {
      server.close();
      await userStore.close();
      process.exit(0);
    });
  }
}

function fail(error) {
  // A MongoDB URI can contain a password, so hide it if the error repeats it.
  console.error(`Could not start: ${error.message.replace(/\/\/[^@\s]*@/g, '//[hidden]@')}`);
  process.exit(1);
}

main().catch(fail);
