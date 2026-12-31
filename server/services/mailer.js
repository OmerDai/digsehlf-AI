// Sending email: account confirmation, password reset, email changes, replies to visitors.
//
// Uses Resend's HTTP API (RESEND_API_KEY). Without a key nothing is sent: in development
// the message (with its link) is printed to the log so you can click it; in production
// a warning is logged instead, never the link, since a reset link is as good as a password.
import { config } from '../config.js';
import { HttpError } from '../lib/errors.js';

const outbox = []; // the last messages, for tests

export const isConfigured = () => Boolean(config.resendApiKey);
export const sentMail = () => outbox;

/**
 * The site's address for links in emails. SITE_URL, else the address Render gives the
 * service (RENDER_EXTERNAL_URL). Only in development do we fall back to the address the
 * request came in on: in production that header could be forged to point a reset link
 * at someone else's site.
 */
export function siteUrl(req) {
  if (config.siteUrl) return config.siteUrl;
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
  if (config.isProduction) {
    console.error('SITE_URL is not set, so DigShelf cannot put links in emails. Set it to the site address (e.g. https://digshelf.com).');
    throw new HttpError(503, "Email links aren't set up on this site yet. Please contact the team.", 'NO_SITE_URL');
  }
  return req ? `${req.protocol}://${req.get('host')}` : `http://localhost:${config.port}`;
}

/** The site's address for page tags and the sitemap (never fails; a wrong host only affects tags). */
export function publicBaseUrl(req) {
  if (config.siteUrl) return config.siteUrl;
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
  return req ? `${req.protocol}://${req.get('host')}` : `http://localhost:${config.port}`;
}

/**
 * Are email features on for members? Only when real email can reach them: a key, and a
 * sender on your own domain (Resend's shared test sender reaches only your own inbox).
 * While off, nobody is asked to confirm an email and password resets go through the team.
 */
export function emailEnabled() {
  if (config.emailFeatures === 'off') return false;
  return isConfigured() && !/@resend\.dev>?$/i.test(config.mailFrom);
}

/** For the admin dashboard: can the site send email, and to whom? */
export function mailStatus() {
  const from = config.mailFrom;
  return {
    configured: isConfigured(),
    from,
    // Resend's shared test sender only delivers to the Resend account owner's own address.
    testSender: /@resend\.dev>?$/i.test(from),
    enabled: emailEnabled(),
    siteUrl: config.siteUrl || process.env.RENDER_EXTERNAL_URL || null,
  };
}

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** A plain, readable email: a few paragraphs and one button. */
function layout({ paragraphs, button, footer }) {
  const text = [...paragraphs, button ? `${button.label}: ${button.url}` : null, footer].filter(Boolean).join('\n\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#070d1d;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#e8edf7">
  <div style="max-width:520px;margin:0 auto;background:#0f1a33;border-radius:16px;padding:28px">
    <p style="margin:0 0 18px;font-size:20px;font-weight:800">Dig<span style="color:#44F565">Shelf</span></p>
    ${paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${escape(p)}</p>`).join('')}
    ${button ? `<p style="margin:22px 0"><a href="${escape(button.url)}" style="display:inline-block;background:#44F565;color:#04120a;font-weight:800;text-decoration:none;padding:12px 22px;border-radius:999px">${escape(button.label)}</a></p><p style="margin:0 0 14px;font-size:12px;color:#8ea0c2;word-break:break-all">${escape(button.url)}</p>` : ''}
    ${footer ? `<p style="margin:18px 0 0;font-size:12px;color:#8ea0c2">${escape(footer)}</p>` : ''}
  </div></body></html>`;
  return { text, html };
}

/** Send one email. Returns true when it was handed to the mail service. Never throws. */
export async function sendMail({ to, subject, paragraphs, button, footer, replyTo }) {
  const { text, html } = layout({ paragraphs, button, footer });
  outbox.push({ to, subject, text, url: button?.url ?? null });
  if (outbox.length > 50) outbox.shift();
  if (!isConfigured()) {
    if (config.isProduction) console.warn(`Email not sent (RESEND_API_KEY is not set): "${subject}"`);
    else if (process.env.NODE_ENV !== 'test') console.log(`\n── Email to ${to}: ${subject}\n${text}\n──`);
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.mailFrom, to: [to], subject, text, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`Email "${subject}" failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
      return false;
    }
    return true;
  } catch (error) {
    console.error(`Email "${subject}" failed: ${error.message}`);
    return false;
  }
}
