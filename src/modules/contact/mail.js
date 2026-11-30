import mongoose from 'mongoose';
import { escapeHtml } from '../../utils/mailer.js';
import { ContactMessageModel } from './contact.model.js';

const MAX_CONFIRMATIONS_PER_DAY = 2;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Builds the responsive HTML and plain-text confirmation email sent to the visitor.
 * Never includes the visitor's message content.
 * @param {{ name: string, siteUrl: string }} params
 * @returns {{ subject: string, text: string, html: string }}
 */
export function buildContactConfirmationEmail({ name, siteUrl }) {
  const escapedName = escapeHtml(name);
  const escapedSiteUrl = escapeHtml(siteUrl || '');

  const subject = 'Message received - Devendra Mukati';
  const textLines = [
    `Hi ${name},`,
    '',
    'Thank you for reaching out! Your message has reached Devendra Mukati. He will contact you soon.',
    '',
    'What happens next:',
    '- Status: Received & logged',
    '- Expected response time: Within 24-48 hours',
    '- Follow-up: Directly to your email address',
    '',
    'Best regards,',
    'Devendra Mukati',
  ];

  if (siteUrl) {
    textLines.push(siteUrl);
  }

  const text = textLines.join('\n');

  const portfolioButtonHtml = escapedSiteUrl
    ? `
              <table role="presentation" cellspacing="0" cellpadding="0" style="margin:22px 0 24px;">
                <tr>
                  <td align="center" style="border-radius:8px;background-color:#1e3a8a;">
                    <a href="${escapedSiteUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;background:linear-gradient(135deg,#2563eb 0%,#0d9488 100%);">
                      Visit Portfolio &rarr;
                    </a>
                  </td>
                </tr>
              </table>`
    : '';

  const footerSiteHtml = escapedSiteUrl
    ? `<a href="${escapedSiteUrl}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:none;">${escapedSiteUrl}</a>`
    : 'Devendra Mukati';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Message received - Devendra Mukati</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 12px;background-color:#f1f5f9;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;">
          <!-- Classic Colorful Header -->
          <tr>
            <td style="background-color:#1e3a8a;background:linear-gradient(135deg,#0f172a 0%,#1e3a8a 55%,#0f766e 100%);padding:28px 32px;text-align:left;">
              <span style="display:inline-block;padding:4px 10px;font-size:11px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:#ccfbf1;background-color:rgba(255,255,255,0.14);border-radius:999px;margin-bottom:12px;">
                &#10003; Message Received
              </span>
              <h1 style="margin:0;font-size:22px;line-height:1.3;font-weight:700;color:#ffffff;">
                Devendra Mukati
              </h1>
              <p style="margin:4px 0 0;font-size:13px;color:#cbd5e1;">
                Portfolio &amp; Contact Confirmation
              </p>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:28px 32px 24px;">
              <p style="margin:0 0 14px;font-size:16px;font-weight:600;color:#0f172a;">
                Hi ${escapedName},
              </p>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.7;color:#334155;">
                Thank you for getting in touch! Your message has reached Devendra Mukati. He will contact you soon.
              </p>

              <!-- Detail Card -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid #2563eb;border-radius:8px;margin:0 0 20px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <p style="margin:0 0 10px;font-size:12px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;color:#1e40af;">
                      What Happens Next
                    </p>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:13px;line-height:1.6;color:#475569;">
                      <tr>
                        <td style="padding:2px 0;width:130px;font-weight:600;color:#0f172a;">Status:</td>
                        <td style="padding:2px 0;">
                          <span style="display:inline-block;padding:1px 8px;font-size:12px;font-weight:600;color:#0f766e;background-color:#ccfbf1;border-radius:999px;">Received</span>
                        </td>
                      </tr>
                      <tr>
                        <td style="padding:4px 0 2px;width:130px;font-weight:600;color:#0f172a;">Response Time:</td>
                        <td style="padding:4px 0 2px;">Usually within 24&ndash;48 hours</td>
                      </tr>
                      <tr>
                        <td style="padding:2px 0;width:130px;font-weight:600;color:#0f172a;">Reply Channel:</td>
                        <td style="padding:2px 0;">Directly to your email address</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
${portfolioButtonHtml}
              <p style="margin:0;font-size:14px;line-height:1.6;color:#334155;">
                Best regards,<br />
                <strong style="color:#0f172a;">Devendra Mukati</strong>
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 32px;text-align:center;">
              <p style="margin:0 0 4px;font-size:12px;color:#64748b;">
                This is an automated confirmation that your inquiry was received.
              </p>
              <p style="margin:0;font-size:12px;color:#94a3b8;">
                ${footerSiteHtml}
              </p>
            </td>
          </tr>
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

    const mail = buildContactConfirmationEmail({
      name: messageDoc.name,
      siteUrl: env.SITE_URL,
    });

    const sendResult = await mailer.sendMail({
      to: messageDoc.email,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      type: 'contact_confirmation',
      toName: messageDoc.name,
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
