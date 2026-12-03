import mongoose from 'mongoose';
import {
  assertCronConfig,
  assertDatabaseConfig,
  assertJwtConfigValue,
  getEnv,
} from './config/env.js';
import { createApp } from './createApp.js';
import { ensureDefaultWarden } from './routes/auth.js';
import { startPaymentScheduler } from './services/scheduler.js';
import serverlessApp from './serverless.js';

async function connectDatabase() {
  const currentEnv = getEnv();
  assertJwtConfigValue();

  if (currentEnv.cronEnabled && currentEnv.isProduction) {
    assertCronConfig();
  }

  if (currentEnv.useInMemoryDb && !currentEnv.isProduction) {
    console.warn('[DB] USE_IN_MEMORY_DB=true: starting disposable in-memory MongoDB session.');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const memServer = await MongoMemoryServer.create();
    const uri = memServer.getUri();
    await mongoose.connect(uri);
    console.log('[DB] Connected to MongoMemoryServer.');
    return;
  }

  const uri = assertDatabaseConfig();
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    console.log('[DB] Connected to MongoDB.');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to connect to MongoDB (${currentEnv.hasExplicitMongoUri ? 'MONGODB_URI' : 'default local MongoDB'}). ` +
        `Verify MongoDB is running / Atlas IP access list & credentials are valid, or set USE_IN_MEMORY_DB=true for disposable local testing. ` +
        `Original error: ${message}`
    );
  }
}

async function main() {
  await connectDatabase();

  const currentEnv = getEnv();
  if (!currentEnv.isProduction && currentEnv.allowDemoSeed) {
    await ensureDefaultWarden();
  }

  if (!currentEnv.isProduction || currentEnv.cronEnabled) {
    startPaymentScheduler();
  }

  const app = createApp();
  app.listen(currentEnv.port, () => {
    console.log(`[Server] Hostel Bed Tracker API running on http://localhost:${currentEnv.port}`);
  });
}

const isDirectRun = /[\\/]index\.[jt]s$/.test(process.argv[1] ?? '');
const isServerlessRuntime = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);

if (isDirectRun && !isServerlessRuntime && !process.env.VITEST) {
  void main().catch((err) => {
    console.error('[Server Startup Failed]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}

export default serverlessApp;
