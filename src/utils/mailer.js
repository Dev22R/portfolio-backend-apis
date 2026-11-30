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
 * Creates a shared, lazily-initialized Nodemailer mailer instance that automatically
 * records every outgoing email in `EmailLog` (without ever storing body or OTPs).
 * @param {import('../config/env.js').Env} env - Validated environment configuration.
 * @returns {Mailer} Shared mailer instance.
 */
export function createMailer(env) {
  /** @type {import('nodemailer').Transporter | null} */
  let transporter = null;

  function isEnabled() {
    return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.MAIL_FROM);
  }

  function getTransporter() {
    if (!isEnabled()) {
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

        const messageId = typeof info?.messageId === 'string' ? info.messageId.trim() : null;
        const smtpResponse =
          typeof info?.response === 'string' ? info.response.slice(0, 300) : '';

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
        const rawMsg = err instanceof Error ? err.message : 'SMTP send failed';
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
      return getTransporter().verify();
    },
  };
}
