// All settings come from environment variables (see .env.example).
// Secrets (database password, API keys) only ever live on the server.
import 'dotenv/config';

function number(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && process.env[name] !== '' ? value : fallback;
}

export const config = {
  port: number('PORT', 3000),
  isProduction: process.env.NODE_ENV === 'production',
  databaseUrl: process.env.DATABASE_URL,

  sessionDays: number('SESSION_DAYS', 7),
  // Comma-separated emails that become admins once their owner confirms the address.
  adminEmails: (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),

  tmdbToken: process.env.TMDB_READ_TOKEN || '',
  igdbClientId: process.env.IGDB_CLIENT_ID || '',
  igdbClientSecret: process.env.IGDB_CLIENT_SECRET || '',
  // Optional: turns on the AI helper that drafts franchise pages (Claude, by Anthropic).
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',

  // The site's public address, used in emailed links, share previews and the sitemap
  // (e.g. https://digshelf.onrender.com). Without it, the address of the request is used.
  siteUrl: (process.env.SITE_URL || '').replace(/\/+$/, ''),
  // Email (verification, password reset, replies to visitors) is sent through Resend (resend.com).
  // Without a key, nothing is sent: links are printed to the server log in development.
  resendApiKey: process.env.RESEND_API_KEY || '',
  mailFrom: process.env.MAIL_FROM || 'DigShelf <onboarding@resend.dev>',
  // "off" turns every email feature off for members (confirming addresses, emailed password
  // resets). "auto" (default): on once a key and your own sender domain are set up.
  emailFeatures: (process.env.EMAIL_FEATURES || 'auto').toLowerCase(),

  // Who runs the site, shown in the privacy policy (privacy laws ask for this).
  operatorName: (process.env.OPERATOR_NAME || '').trim(),
  contactEmail: (process.env.CONTACT_EMAIL || '').trim(),

  // A franchise appears for members once it has this many titles (admins always see all).
  minFranchiseTitles: number('MIN_FRANCHISE_TITLES', 3),

  // How often to look for ongoing shows / upcoming titles to refresh. 0 turns it off.
  autoRefreshHours: number('AUTO_REFRESH_HOURS', 6),
};

if (!config.databaseUrl) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
  process.exit(1);
}
