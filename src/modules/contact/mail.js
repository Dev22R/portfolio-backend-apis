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
  const escapedSiteUrl = escapeHtml(siteUrl);

  const subject = 'Message received - Devendra Mukati';
  const text = [
    `Hi ${name},`,
    '',
    'Your message has reached Devendra Mukati. He will contact you soon.',
    '',
    'Best regards,',
    'Devendra Mukati',
    siteUrl,
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Message received - Devendra Mukati</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2937;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:8px;border:1px solid #e5e7eb;padding:24px;">
          <tr>
            <td>
              <p style="margin:0 0 12px;font-size:15px;">Hi ${escapedName},</p>
              <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#374151;">
                Your message has reached Devendra Mukati. He will contact you soon.
              </p>
              <p style="margin:0;font-size:14px;color:#374151;">
                Best regards,<br />
                <strong>Devendra Mukati</strong><br />
                <a href="${escapedSiteUrl}" style="color:#2563eb;text-decoration:none;">${escapedSiteUrl}</a>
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
