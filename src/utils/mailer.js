import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { EmailLogModel, SuppressedEmailModel } from '../modules/emails/emails.model.js';
import { escapeHtml, stripHeaderNewlines } from './sanitize.js';

const recipientEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(254)
  .refine((v) => !/[\r\n\0]/.test(v), 'Header newline detected');

export { escapeHtml };

/**
 * Parses `"Display Name <email@domain.com>"` or `"email@domain.com"` for Brevo HTTP API.
 * @param {string} mailFrom
 * @returns {{ name?: string, email: string }}
 */
function parseMailFrom(mailFrom) {
  const match = mailFrom.match(/^(?:"?([^"<]+)"?\s*)?<([^>]+)>$/);
  if (match && match[2]) {
    const email = match[2].trim();
    const name = match[1]?.trim();
    return name ? { name, email } : { email };
  }
  return { email: mailFrom.trim() };
}

/**
 * @typedef {Object} SendMailOptions
 * @property {string} to
 * @property {string} subject
 * @property {string} text
 * @property {string} html
 * @property {'contact_confirmation' | 'admin_otp'} [type]
 * @property {string} [toName]
 * @property {any} [relatedContactMessageId]
 * @property {boolean} [skipLog]
 */

/**
 * @typedef {Object} Mailer
 * @property {() => boolean} isEnabled
 * @property {(options: SendMailOptions) => Promise<{ skipped?: boolean, emailLogId?: string, messageId?: string }>} sendMail
 * @property {() => Promise<boolean>} verify
 */

/**
 * Creates a shared mailer instance that uses Brevo's HTTPS API (port 443, Render-free compatible)
 * when `BREVO_API_KEY` is set, or Nodemailer SMTP otherwise.
 * Automatically records every outgoing email in `EmailLog` without storing body or OTPs.
 * @param {import('../config/env.js').Env} env - Validated environment configuration.
 * @returns {Mailer} Shared mailer instance.
 */
export function createMailer(env) {
  /** @type {import('nodemailer').Transporter | null} */
  let transporter = null;

  function isUsingBrevoApi() {
    return Boolean(env.BREVO_API_KEY && env.MAIL_FROM);
  }

  function isUsingSmtp() {
    return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.MAIL_FROM);
  }

  function isEnabled() {
    return isUsingBrevoApi() || isUsingSmtp();
  }

  function getTransporter() {
    if (!isUsingSmtp()) {
      throw new Error('SMTP email service is not configured');
    }
    if (!transporter) {
      transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth: {
          user: env.SMTP_USER,
          pass: env.SMTP_PASS,
        },
        connectionTimeout: 8_000,
        greetingTimeout: 8_000,
        socketTimeout: 8_000,
      });
    }
    return transporter;
  }

  /**
   * Sends an email via Brevo's HTTPS REST API (port 443).
   * @param {{ to: string, toName: string, subject: string, text: string, html: string, providerTag: string }} params
   * @returns {Promise<{ messageId: string | null, response: string }>}
   */
  async function sendViaBrevoApi({ to, toName, subject, text, html, providerTag }) {
    const sender = parseMailFrom(env.MAIL_FROM ?? '');
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': env.BREVO_API_KEY ?? '',
      },
      body: JSON.stringify({
        sender,
        to: [{ email: to, ...(toName ? { name: toName } : {}) }],
        subject,
        htmlContent: html,
        textContent: text,
        tags: [providerTag],
      }),
      signal: AbortSignal.timeout(8_000),
    });

    const data = /** @type {{ messageId?: string, message?: string } | null} */ (
      await res.json().catch(() => null)
    );

    if (!res.ok) {
      throw new Error(`Brevo API ${res.status}: ${data?.message || res.statusText}`);
    }

    return {
      messageId: typeof data?.messageId === 'string' ? data.messageId.trim() : null,
      response: `${res.status} Brevo HTTP API`,
    };
  }

  return {
    isEnabled,

    async sendMail({
      to,
      subject,
      text,
      html,
      type = 'contact_confirmation',
      toName = '',
      relatedContactMessageId = null,
      skipLog = false,
    }) {
      if (!isEnabled()) {
        throw new Error('Email service is not configured');
      }

      const safeTo = recipientEmailSchema.parse(to);
      if (/[\r\n\0]/.test(subject)) {
        throw new Error('Invalid characters in email subject');
      }
      const safeSubject = stripHeaderNewlines(subject);

      const dbConnected = !skipLog && mongoose.connection.readyState === 1;

      // Suppression check applies ONLY to contact_confirmation, NEVER to admin_otp
      if (dbConnected && type === 'contact_confirmation') {
        const suppressed = await SuppressedEmailModel.findOne({ email: safeTo })
          .select('reason')
          .lean();
        if (suppressed) {
          const skippedId = new mongoose.Types.ObjectId();
          await EmailLogModel.create({
            _id: skippedId,
            type,
            toEmail: safeTo,
            toName: toName.slice(0, 120),
            subject: safeSubject.slice(0, 200),
            status: 'skipped',
            providerTag: `log_${String(skippedId)}`,
            errorMessage: `Suppressed recipient (${suppressed.reason})`,
            relatedContactMessageId,
            attempts: 0,
          });
          return { skipped: true, emailLogId: String(skippedId) };
        }
      }

      const logId = new mongoose.Types.ObjectId();
      const providerTag = `log_${String(logId)}`;

      if (dbConnected) {
        await EmailLogModel.create({
          _id: logId,
          type,
          toEmail: safeTo,
          toName: toName.slice(0, 120),
          subject: safeSubject.slice(0, 200),
          status: 'queued',
          providerTag,
          relatedContactMessageId,
          attempts: 1,
        });
      }

      try {
        /** @type {string | null} */
        let messageId = null;
        let smtpResponse = '';

        if (isUsingBrevoApi()) {
          const apiResult = await sendViaBrevoApi({
            to: safeTo,
            toName,
            subject: safeSubject,
            text,
            html,
            providerTag,
          });
          messageId = apiResult.messageId;
          smtpResponse = apiResult.response.slice(0, 300);
        } else {
          const info = await getTransporter().sendMail({
            from: env.MAIL_FROM,
            to: safeTo,
            subject: safeSubject,
            text,
            html,
            headers: {
              'X-Mailin-Tag': providerTag,
            },
          });
          messageId = typeof info?.messageId === 'string' ? info.messageId.trim() : null;
          smtpResponse = typeof info?.response === 'string' ? info.response.slice(0, 300) : '';
        }

        if (dbConnected) {
          await EmailLogModel.updateOne(
            { _id: logId },
            {
              $set: {
                status: 'sent',
                providerMessageId: messageId,
                smtpResponse,
                sentAt: new Date(),
              },
            },
          );
        }

        return {
          skipped: false,
          emailLogId: String(logId),
          ...(messageId ? { messageId } : {}),
        };
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : 'Email send failed';
        const safeErrMsg = stripHeaderNewlines(rawMsg).slice(0, 300);

        if (dbConnected) {
          await EmailLogModel.updateOne(
            { _id: logId },
            {
              $set: {
                status: 'failed',
                errorMessage: safeErrMsg,
              },
            },
          );
        }

        throw err;
      }
    },

    async verify() {
      if (isUsingBrevoApi()) {
        const res = await fetch('https://api.brevo.com/v3/account', {
          headers: { accept: 'application/json', 'api-key': env.BREVO_API_KEY ?? '' },
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) {
          throw new Error(`Brevo API verification failed (${res.status})`);
        }
        return true;
      }
      return getTransporter().verify();
    },
  };
}
