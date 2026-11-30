import mongoose from 'mongoose';
import { escapeHtml } from '../../utils/mailer.js';
import { ContactMessageModel } from './contact.model.js';

const MAX_CONFIRMATIONS_PER_DAY = 2;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FIRST_NAME_LENGTH = 40;
const EMAIL_SUBJECT = 'Message received - Devendra Mukati';

/**
 * Strips CR, LF, and ASCII control characters to prevent email header injection.
 * @param {unknown} value
 * @returns {string}
 */
export function stripHeaderNewlines(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts a safe, bounded first name for the email greeting.
 * Falls back to `'there'` when the input is missing or whitespace-only.
 * @param {unknown} name
 * @returns {string}
 */
export function extractFirstName(name) {
  const cleaned = stripHeaderNewlines(name);
  if (!cleaned) {
    return 'there';
  }
  const firstToken = cleaned.split(' ')[0];
  if (!firstToken) {
    return 'there';
  }
  return firstToken.slice(0, MAX_FIRST_NAME_LENGTH);
}

/**
 * Validates and normalizes a portfolio URL, allowing only http and https schemes.
 * Returns an empty string for empty, malformed, or unsafe URLs.
 * @param {unknown} siteUrl
 * @returns {string}
 */
export function sanitizeSiteUrl(siteUrl) {
  const cleaned = stripHeaderNewlines(siteUrl);
  if (!cleaned) {
    return '';
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Formats the last 8 characters of a MongoDB ObjectId as an uppercase reference ID.
 * Returns an empty string when no ID is provided.
 * @param {unknown} id
 * @returns {string}
 */
export function formatReferenceId(id) {
  if (id === null || id === undefined) {
    return '';
  }
  const raw = String(id).trim();
  if (!raw) {
    return '';
  }
  return raw.slice(-8).toUpperCase();
}

/**
 * Builds the dark solid-color header block for the confirmation email.
 * @returns {string}
 */
function buildEmailHeader() {
  return `          <tr>
            <td bgcolor="#0f172a" style="background-color:#0f172a;padding:28px 32px;text-align:left;">
              <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#94a3b8;">
                Confirmation
              </p>
              <h1 style="margin:0;font-size:21px;line-height:1.3;font-weight:700;color:#ffffff;">
                Devendra Mukati
              </h1>
              <p style="margin:4px 0 0;font-size:13px;line-height:1.4;color:#cbd5e1;">
                Portfolio &amp; Engineering
              </p>
            </td>
          </tr>`;
}

/**
 * Builds the compact summary card displaying status, response window, reply channel, and optional reference ID.
 * @param {{ referenceId: string }} params
 * @returns {string}
 */
function buildSummaryCard({ referenceId }) {
  const escapedRefId = escapeHtml(referenceId);
  const referenceRow = escapedRefId
    ? `
                      <tr>
                        <td style="padding:5px 0 0;width:136px;font-size:13px;font-weight:600;color:#334155;vertical-align:top;">Reference ID</td>
                        <td style="padding:5px 0 0;font-size:13px;font-family:Consolas,Monaco,'Courier New',monospace;color:#0f172a;vertical-align:top;">#${escapedRefId}</td>
                      </tr>`
    : '';

  return `              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f8fafc" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-left:3px solid #1e3a8a;border-radius:6px;margin:0 0 22px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <p style="margin:0 0 10px;font-size:11px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:#1e3a8a;">
                      Message Summary
                    </p>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td style="padding:4px 0;width:136px;font-size:13px;font-weight:600;color:#334155;vertical-align:top;">Status</td>
                        <td style="padding:4px 0;font-size:13px;font-weight:600;color:#0f766e;vertical-align:top;">Received</td>
                      </tr>
                      <tr>
                        <td style="padding:4px 0;width:136px;font-size:13px;font-weight:600;color:#334155;vertical-align:top;">Response time</td>
                        <td style="padding:4px 0;font-size:13px;color:#0f172a;vertical-align:top;">Within 24-48 hours</td>
                      </tr>
                      <tr>
                        <td style="padding:4px 0;width:136px;font-size:13px;font-weight:600;color:#334155;vertical-align:top;">Reply channel</td>
                        <td style="padding:4px 0;font-size:13px;color:#0f172a;vertical-align:top;">Directly to this email</td>
                      </tr>${referenceRow}
                    </table>
                  </td>
                </tr>
              </table>`;
}

/**
 * Builds a bulletproof portfolio CTA button with Outlook VML fallback.
 * Returns an empty string when no valid URL is provided.
 * @param {string} safeSiteUrl
 * @returns {string}
 */
function buildPortfolioButton(safeSiteUrl) {
  if (!safeSiteUrl) {
    return '';
  }
  const escapedSiteUrl = escapeHtml(safeSiteUrl);

  return `
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px;">
                <tr>
                  <td align="left">
                    <!--[if mso]>
                    <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${escapedSiteUrl}" style="height:40px;v-text-anchor:middle;width:170px;" arcsize="15%" strokecolor="#1e3a8a" fillcolor="#1e3a8a">
                      <w:anchorlock/>
                      <center style="color:#ffffff;font-family:Segoe UI,Arial,sans-serif;font-size:14px;font-weight:600;">Visit Portfolio</center>
                    </v:roundrect>
                    <![endif]-->
                    <!--[if !mso]><!-->
                    <a href="${escapedSiteUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 22px;font-size:14px;font-weight:600;line-height:20px;color:#ffffff;background-color:#1e3a8a;border:1px solid #1e3a8a;border-radius:6px;text-decoration:none;">
                      Visit Portfolio
                    </a>
                    <!--<![endif]-->
                  </td>
                </tr>
              </table>`;
}

/**
 * Builds the email footer explaining why the visitor received the message.
 * @returns {string}
 */
function buildEmailFooter() {
  return `          <tr>
            <td bgcolor="#f8fafc" style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 32px;text-align:left;">
              <p style="margin:0 0 4px;font-size:12px;line-height:1.5;color:#475569;">
                You received this email because you submitted the contact form on my portfolio. No action is needed on your part.
              </p>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                Devendra Mukati
              </p>
            </td>
          </tr>`;
}

/**
 * Builds the plain-text confirmation email carrying the same details as the HTML version.
 * @param {{ firstName: string, referenceId: string, safeSiteUrl: string }} params
 * @returns {string}
 */
function buildPlainTextEmail({ firstName, referenceId, safeSiteUrl }) {
  const lines = [
    `Hi ${firstName},`,
    '',
    'Thank you for reaching out. I have received your message and will get back to you soon.',
    '',
    'Message Summary',
    '---------------',
    'Status:        Received',
    'Response time: Within 24-48 hours',
    'Reply channel: Directly to this email',
  ];

  if (referenceId) {
    lines.push(`Reference ID:  #${referenceId}`);
  }

  if (safeSiteUrl) {
    lines.push('', `Portfolio: ${safeSiteUrl}`);
  }

  lines.push(
    '',
    'Best regards,',
    'Devendra Mukati',
    '',
    '---',
    'You received this email because you submitted the contact form on my portfolio.',
    'No action is needed on your part.',
  );

  return lines.join('\n');
}

/**
 * Builds the responsive HTML and plain-text confirmation email sent to the visitor.
 * Never includes the visitor's message content.
 * @param {{ name: string, siteUrl: string, referenceId?: string }} params
 * @returns {{ subject: string, text: string, html: string }}
 */
export function buildContactConfirmationEmail({ name, siteUrl, referenceId = '' }) {
  const firstName = extractFirstName(name);
  const escapedFirstName = escapeHtml(firstName);
  const safeSiteUrl = sanitizeSiteUrl(siteUrl);
  const safeReferenceId = stripHeaderNewlines(referenceId).slice(0, 16);

  const subject = stripHeaderNewlines(EMAIL_SUBJECT);
  const text = buildPlainTextEmail({
    firstName,
    referenceId: safeReferenceId,
    safeSiteUrl,
  });

  const headerHtml = buildEmailHeader();
  const summaryCardHtml = buildSummaryCard({ referenceId: safeReferenceId });
  const buttonHtml = buildPortfolioButton(safeSiteUrl);
  const footerHtml = buildEmailFooter();

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <title>${escapeHtml(subject)}</title>
</head>
<body bgcolor="#f4f5f7" style="margin:0;padding:0;background-color:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;font-size:1px;color:#f4f5f7;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">
    I have received your message and will reply within 24-48 hours.
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f4f5f7" style="background-color:#f4f5f7;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="max-width:580px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
${headerHtml}
          <tr>
            <td bgcolor="#ffffff" style="background-color:#ffffff;padding:28px 32px 24px;">
              <p style="margin:0 0 14px;font-size:16px;line-height:1.5;font-weight:600;color:#0f172a;">
                Hi ${escapedFirstName},
              </p>
              <p style="margin:0 0 20px;font-size:15px;line-height:1.65;color:#334155;">
                Thank you for reaching out. I have received your message and will get back to you soon.
              </p>
${summaryCardHtml}${buttonHtml}
              <p style="margin:0;font-size:14px;line-height:1.6;color:#334155;">
                Best regards,<br />
                <strong style="color:#0f172a;">Devendra Mukati</strong>
              </p>
            </td>
          </tr>
${footerHtml}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

/**
 * Sends a contact confirmation email to the visitor in the background.
 * Enforces AUTO_REPLY_ENABLED and max 2 confirmations per recipient per 24 hours.
 * Never throws; failures are logged safely and tracked on `confirmationEmail`.
 *
 * Deliverability note:
 * - Configure `replyTo` in mailer defaults (or pass `replyTo: env.REPLY_TO_EMAIL`) so replies
 *   go directly to your personal inbox.
 * - Ensure SPF, DKIM, and DMARC records are configured on the sending domain before deploying.
 *
 * @param {{
 *   messageDoc: { _id: any, name: string, email: string },
 *   env: import('../../config/env.js').Env,
 *   mailer: import('../../utils/mailer.js').Mailer,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<void>}
 */
export async function sendContactConfirmationEmail({ messageDoc, env, mailer, logger }) {
  try {
    if (!env.AUTO_REPLY_ENABLED || !mailer.isEnabled()) {
      await ContactMessageModel.updateOne(
        { _id: messageDoc._id },
        { $set: { confirmationEmail: 'skipped' } },
      );
      return;
    }

    const cutoff = new Date(Date.now() - ONE_DAY_MS);
    const recentSentCount = await ContactMessageModel.countDocuments({
      email: messageDoc.email,
      confirmationEmail: 'sent',
      createdAt: mongoose.trusted({ $gte: cutoff }),
    });

    if (recentSentCount >= MAX_CONFIRMATIONS_PER_DAY) {
      logger.info(
        { messageId: String(messageDoc._id) },
        'Skipped contact confirmation email (per-recipient 24h limit reached)',
      );
      await ContactMessageModel.updateOne(
        { _id: messageDoc._id },
        { $set: { confirmationEmail: 'skipped' } },
      );
      return;
    }

    const referenceId = formatReferenceId(messageDoc._id);
    const mail = buildContactConfirmationEmail({
      name: messageDoc.name,
      siteUrl: env.SITE_URL,
      referenceId,
    });

    const sendResult = await mailer.sendMail({
      to: messageDoc.email,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      type: 'contact_confirmation',
      toName: stripHeaderNewlines(messageDoc.name),
      relatedContactMessageId: messageDoc._id,
    });

    await ContactMessageModel.updateOne(
      { _id: messageDoc._id },
      { $set: { confirmationEmail: sendResult?.skipped ? 'skipped' : 'sent' } },
    );
  } catch (err) {
    logger.error(
      { err, messageId: String(messageDoc._id) },
      'Failed to send contact confirmation email',
    );
    try {
      await ContactMessageModel.updateOne(
        { _id: messageDoc._id },
        { $set: { confirmationEmail: 'failed' } },
      );
    } catch {
      // ignore secondary DB error
    }
  }
}
