import { waitUntil } from '@vercel/functions';
import mongoose from 'mongoose';
import { hashIp } from '../../utils/hash.js';
import { EmailLogModel } from '../emails/emails.model.js';
import { notifyNewContactMessage } from '../notifications/notifications.service.js';
import { ContactMessageModel } from './contact.model.js';
import { sendContactConfirmationEmail } from './mail.js';

/**
 * Escapes special regular expression characters in user-supplied search strings.
 * @param {string} input
 * @returns {string}
 */
function escapeRegex(input) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Handles contact form submission: checks honeypot, persists to MongoDB first,
 * and schedules background confirmation email + Firebase push via waitUntil.
 * @param {{
 *   input: { name: string, email: string, subject: string, message: string, website: string },
 *   ip: string,
 *   userAgent: string,
 *   env: import('../../config/env.js').Env,
 *   mailer: import('../../utils/mailer.js').Mailer,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ success: true, message: string }>}
 */
export async function submitContactMessage({
  input,
  ip,
  userAgent,
  env,
  mailer,
  messaging,
  logger,
}) {
  // Honeypot triggered: silently succeed without saving, emailing, or pushing
  if (input.website && input.website.trim().length > 0) {
    logger.info('Honeypot field triggered on contact submission');
    return { success: true, message: 'Message sent successfully' };
  }

  const mailActive = env.AUTO_REPLY_ENABLED && mailer.isEnabled();
  const saved = await ContactMessageModel.create({
    name: input.name,
    email: input.email,
    subject: input.subject,
    message: input.message,
    status: 'new',
    ipHash: hashIp(ip, env.IP_HASH_SALT),
    userAgent: userAgent.slice(0, 512) || 'unknown',
    confirmationEmail: mailActive ? 'pending' : 'skipped',
    pushNotification: env.PUSH_ENABLED && messaging ? 'pending' : 'skipped',
  });

  // Schedule background email & push with Vercel waitUntil (works locally too)
  waitUntil(
    sendContactConfirmationEmail({
      messageDoc: saved,
      env,
      mailer,
      logger,
    }),
  );

  waitUntil(
    notifyNewContactMessage({
      messageDoc: saved,
      env,
      messaging,
      logger,
    }),
  );

  return { success: true, message: 'Message sent successfully' };
}

/**
 * Lists contact messages for the admin inbox with pagination, sorting, and filtering.
 * @param {{
 *   page: number,
 *   limit: number,
 *   status?: 'new' | 'read' | 'archived',
 *   search?: string,
 *   from?: string,
 *   to?: string
 * }} query
 * @returns {Promise<{
 *   data: Array<{
 *     id: string,
 *     name: string,
 *     email: string,
 *     subject: string,
 *     message: string,
 *     status: 'new' | 'read' | 'archived',
 *     confirmationEmail: 'pending' | 'sent' | 'failed' | 'skipped',
 *     pushNotification: 'pending' | 'sent' | 'failed' | 'skipped',
 *     userAgent: string,
 *     createdAt: string
 *   }>,
 *   pagination: { page: number, limit: number, total: number, totalPages: number }
 * }>}
 */
export async function listAdminMessages(query) {
  /** @type {Record<string, any>} */
  const filter = {};

  if (query.status) {
    filter.status = query.status;
  }

  if (query.search && query.search.length > 0) {
    const regex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ name: regex }, { email: regex }, { subject: regex }];
  }

  if (query.from || query.to) {
    /** @type {Record<string, Date>} */
    const dateFilter = {};
    if (query.from) {
      dateFilter.$gte = new Date(query.from);
    }
    if (query.to) {
      const toDate = new Date(query.to);
      if (/^\d{4}-\d{2}-\d{2}$/.test(query.to)) {
        toDate.setUTCHours(23, 59, 59, 999);
      }
      dateFilter.$lte = toDate;
    }
    filter.createdAt = mongoose.trusted(dateFilter);
  }

  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    ContactMessageModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .select(
        'name email subject message status confirmationEmail pushNotification userAgent createdAt',
      )
      .lean(),
    ContactMessageModel.countDocuments(filter),
  ]);

  const msgIds = docs.map((d) => d._id);
  const emailLogs =
    msgIds.length > 0
      ? await EmailLogModel.find({
          relatedContactMessageId: mongoose.trusted({ $in: msgIds }),
        })
          .sort({ createdAt: -1 })
          .select('relatedContactMessageId status')
          .lean()
      : [];

  /** @type {Map<string, string>} */
  const emailStatusByMsgId = new Map();
  for (const log of emailLogs) {
    const key = String(log.relatedContactMessageId);
    if (!emailStatusByMsgId.has(key)) {
      emailStatusByMsgId.set(key, log.status);
    }
  }

  const data = docs.map((doc) => {
    const id = String(doc._id);
    const confirmationEmail = doc.confirmationEmail ?? 'skipped';
    return {
      id,
      name: doc.name,
      email: doc.email,
      subject: doc.subject,
      message: doc.message,
      status: doc.status,
      confirmationEmail,
      emailStatus: emailStatusByMsgId.get(id) ?? confirmationEmail,
      pushNotification: doc.pushNotification ?? 'skipped',
      userAgent: doc.userAgent,
      createdAt: new Date(doc.createdAt).toISOString(),
    };
  });

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    data,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    },
  };
}
