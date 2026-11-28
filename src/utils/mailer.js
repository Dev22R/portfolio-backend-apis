import nodemailer from 'nodemailer';
import { z } from 'zod';
import { escapeHtml, stripHeaderNewlines } from './sanitize.js';

const recipientEmailSchema = z
  .string()
  .trim()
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
 */

/**
 * @typedef {Object} Mailer
 * @property {() => boolean} isEnabled
 * @property {(options: SendMailOptions) => Promise<void>} sendMail
 * @property {() => Promise<boolean>} verify
 */

/**
 * Creates a shared, lazily-initialized Nodemailer mailer instance.
 * Supports STARTTLS (port 587, secure=false) and TLS (port 465, secure=true).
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

    async sendMail({ to, subject, text, html }) {
      const safeTo = recipientEmailSchema.parse(to);
      if (/[\r\n\0]/.test(subject)) {
        throw new Error('Invalid characters in email subject');
      }
      const safeSubject = stripHeaderNewlines(subject);

      await getTransporter().sendMail({
        from: env.MAIL_FROM,
        to: safeTo,
        subject: safeSubject,
        text,
        html,
      });
    },

    async verify() {
      return getTransporter().verify();
    },
  };
}
