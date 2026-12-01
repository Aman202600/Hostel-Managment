import dotenv from 'dotenv';

dotenv.config();

function parseOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

const configuredOrigins = [
  ...parseOrigins(process.env.CORS_ORIGINS),
  ...parseOrigins(process.env.CLIENT_URL),
];

const rawJwtSecret = (process.env.JWT_SECRET ?? '').trim();
const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

export const env = {
  port: Number(process.env.PORT ?? 4000),
  mongodbUri: (process.env.MONGODB_URI ?? '').trim() || 'mongodb://127.0.0.1:27017/hostel_bed_tracker',
  hasExplicitMongoUri: Boolean((process.env.MONGODB_URI ?? '').trim()),
  jwtSecret: rawJwtSecret || (isProd ? '' : 'hostel-bed-tracker-dev-secret-change-in-production'),
  cronSchedule: (process.env.CRON_SCHEDULE ?? '0 9 * * *').trim() || '0 9 * * *',
  cronTimezone: (process.env.CRON_TIMEZONE ?? 'Asia/Kolkata').trim() || 'Asia/Kolkata',
  cronSecret: (process.env.CRON_SECRET ?? '').trim(),
  clientUrl: configuredOrigins[0] ?? '',
  corsOrigins: configuredOrigins,
};
