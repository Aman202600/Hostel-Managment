import dotenv from 'dotenv';

dotenv.config();

const DEV_JWT_SECRET = 'hostel-bed-tracker-dev-secret-change-in-production';
const DEV_MONGODB_URI = 'mongodb://127.0.0.1:27017/hostel_bed_tracker';
const PLACEHOLDER_JWT_SECRETS = new Set([
  DEV_JWT_SECRET,
  'replace-with-a-long-random-secret',
  'changeme',
  'secret',
]);
const PLACEHOLDER_CRON_SECRETS = new Set([
  'replace-with-a-random-cron-secret',
  'changeme',
  'secret',
]);

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function parseOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function parseBoolFlag(raw: string | undefined): boolean {
  const val = (raw ?? '').trim().toLowerCase();
  return val === '1' || val === 'true' || val === 'yes';
}

export function isProductionEnv(): boolean {
  const nodeEnv = (process.env.NODE_ENV ?? '').trim().toLowerCase();
  const vercelEnv = (process.env.VERCEL_ENV ?? '').trim().toLowerCase();
  return (
    nodeEnv === 'production' ||
    Boolean((process.env.VERCEL ?? '').trim()) ||
    vercelEnv === 'production' ||
    vercelEnv === 'preview'
  );
}

export function getEnv() {
  const isProduction = isProductionEnv();
  const configuredOrigins = [
    ...parseOrigins(process.env.CORS_ORIGINS),
    ...parseOrigins(process.env.CLIENT_URL),
  ];

  const rawPort = Number((process.env.PORT ?? '4000').trim());
  const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 4000;
  const rawMongoUri = (process.env.MONGODB_URI ?? '').trim();
  const rawJwtSecret = (process.env.JWT_SECRET ?? '').trim();
  const rawCronSchedule = (process.env.CRON_SCHEDULE ?? '').trim() || '0 9 * * *';
  const rawCronTimezone = (process.env.CRON_TIMEZONE ?? '').trim() || 'Asia/Kolkata';
  const rawCronSecret = (process.env.CRON_SECRET ?? '').trim();

  return {
    port,
    isProduction,
    hasExplicitMongoUri: Boolean(rawMongoUri),
    mongodbUri: rawMongoUri || (isProduction ? '' : DEV_MONGODB_URI),
    jwtSecret: rawJwtSecret || (isProduction ? '' : DEV_JWT_SECRET),
    cronSchedule: rawCronSchedule,
    cronTimezone: rawCronTimezone,
    cronSecret: rawCronSecret,
    cronEnabled: parseBoolFlag(process.env.ENABLE_CRON) || Boolean(rawCronSecret),
    allowDemoSeed:
      !isProduction && (parseBoolFlag(process.env.ALLOW_DEMO_SEED) || Boolean(process.env.VITEST)),
    useInMemoryDb: !isProduction && parseBoolFlag(process.env.USE_IN_MEMORY_DB),
    clientUrl: configuredOrigins[0] ?? '',
    corsOrigins: configuredOrigins,
  };
}

export function assertDatabaseConfig(): string {
  const current = getEnv();
  const uri = current.mongodbUri.trim();

  if (!uri) {
    throw new ConfigError('MONGODB_URI environment variable is missing.');
  }

  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new ConfigError('MONGODB_URI must start with mongodb:// or mongodb+srv://.');
  }

  if (
    current.isProduction &&
    /(?:^|\/\/|@|,)(?:localhost|127\.0\.0\.1|\[::1\]|::1)(?=[:/,?]|$)/i.test(uri)
  ) {
    throw new ConfigError('Production MONGODB_URI must point to MongoDB Atlas, not localhost.');
  }

  return uri;
}

export function assertJwtConfigValue(): string {
  const current = getEnv();
  const secret = current.jwtSecret.trim();

  if (!secret) {
    throw new ConfigError('JWT_SECRET environment variable is missing.');
  }

  if (current.isProduction && PLACEHOLDER_JWT_SECRETS.has(secret)) {
    throw new ConfigError('JWT_SECRET must be set to a secure secret in production.');
  }

  return secret;
}

export function assertCronConfig(): string {
  const current = getEnv();
  const secret = current.cronSecret.trim();

  if (!secret) {
    throw new ConfigError('CRON_SECRET environment variable is missing.');
  }

  if (current.isProduction && PLACEHOLDER_CRON_SECRETS.has(secret)) {
    throw new ConfigError('CRON_SECRET must be set to a secure secret in production.');
  }

  return secret;
}

export function validateProductionConfig(options: { requireCronSecret?: boolean } = {}): void {
  const current = getEnv();
  assertDatabaseConfig();
  assertJwtConfigValue();
  if (options.requireCronSecret || current.cronEnabled) {
    assertCronConfig();
  }
}

export const env = {
  get port() {
    return getEnv().port;
  },
  get isProduction() {
    return getEnv().isProduction;
  },
  get hasExplicitMongoUri() {
    return getEnv().hasExplicitMongoUri;
  },
  get mongodbUri() {
    return getEnv().mongodbUri;
  },
  get jwtSecret() {
    return getEnv().jwtSecret;
  },
  get cronSchedule() {
    return getEnv().cronSchedule;
  },
  get cronTimezone() {
    return getEnv().cronTimezone;
  },
  get cronSecret() {
    return getEnv().cronSecret;
  },
  get cronEnabled() {
    return getEnv().cronEnabled;
  },
  get allowDemoSeed() {
    return getEnv().allowDemoSeed;
  },
  get useInMemoryDb() {
    return getEnv().useInMemoryDb;
  },
  get clientUrl() {
    return getEnv().clientUrl;
  },
  get corsOrigins() {
    return getEnv().corsOrigins;
  },
};
