import { waitUntil } from '@vercel/functions';
import mongoose from 'mongoose';
import { NotFoundError } from '../../utils/errors.js';
import { hashIp } from '../../utils/hash.js';
import { EmailLogModel } from '../emails/emails.model.js';
import {
  notifyMessagesChanged,
  notifyNewContactMessage,
} from '../notifications/notifications.service.js';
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

  const [docs, total, unreadCount] = await Promise.all([
    ContactMessageModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .select(
        'name email subject message status readAt confirmationEmail pushNotification userAgent createdAt',
      )
      .lean(),
    ContactMessageModel.countDocuments(filter),
    countUnreadMessages(),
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
      readAt: doc.readAt ? new Date(doc.readAt).toISOString() : null,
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
    meta: {
      unreadCount,
    },
  };
}

/**
 * Counts all contact messages that are not marked as `read`.
 * Treats legacy or non-read statuses as unread without requiring a migration.
 * @returns {Promise<number>}
 */
export async function countUnreadMessages() {
  return ContactMessageModel.countDocuments({
    status: mongoose.trusted({ $ne: 'read' }),
  });
}

/**
 * Marks a single contact message as read (idempotent).
 * @param {{
 *   id: string,
 *   adminId: string,
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ success: true, data: { id: string, status: 'read' } }>}
 */
export async function markMessageAsRead({ id, adminId, env, messaging, logger }) {
  const existing = await ContactMessageModel.findById(id).select('_id status').lean();
  if (!existing) {
    throw new NotFoundError('Message not found', 'MESSAGE_NOT_FOUND');
  }

  let modified = 0;
  if (existing.status !== 'read') {
    const updateRes = await ContactMessageModel.updateOne(
      { _id: existing._id, status: mongoose.trusted({ $ne: 'read' }) },
      { $set: { status: 'read', readAt: new Date() } },
    );
    modified = updateRes.modifiedCount ?? 0;
  }

  const unreadCount = await countUnreadMessages();
  logger.info({ action: 'read_one', adminId, modified, unreadCount }, 'Admin marked message read');

  if (modified > 0) {
    waitUntil(
      notifyMessagesChanged({
        action: 'read_one',
        count: 1,
        unreadCount,
        env,
        messaging,
        logger,
      }),
    );
  }

  return {
    success: true,
    data: {
      id: String(existing._id),
      status: 'read',
    },
  };
}

/**
 * Marks multiple contact messages as read in bulk (idempotent, deduplicated).
 * @param {{
 *   ids: string[],
 *   adminId: string,
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ success: true, data: { requested: number, matched: number, modified: number, alreadyRead: number, notFound: string[], unreadCount: number } }>}
 */
export async function markMessagesAsReadBulk({ ids, adminId, env, messaging, logger }) {
  const requested = ids.length;
  const existingDocs = await ContactMessageModel.find({
    _id: mongoose.trusted({ $in: ids }),
  })
    .select('_id status')
    .lean();

  const existingIds = new Set(existingDocs.map((doc) => String(doc._id)));
  const notFound = ids.filter((id) => !existingIds.has(id));
  const matched = existingDocs.length;

  const unreadObjectIds = existingDocs
    .filter((doc) => doc.status !== 'read')
    .map((doc) => doc._id);

  let modified = 0;
  if (unreadObjectIds.length > 0) {
    const updateRes = await ContactMessageModel.updateMany(
      {
        _id: mongoose.trusted({ $in: unreadObjectIds }),
        status: mongoose.trusted({ $ne: 'read' }),
      },
      { $set: { status: 'read', readAt: new Date() } },
    );
    modified = updateRes.modifiedCount ?? 0;
  }

  const alreadyRead = matched - modified;
  const unreadCount = await countUnreadMessages();

  logger.info(
    { action: 'read_multiple', adminId, requested, matched, modified, alreadyRead, unreadCount },
    'Admin bulk marked messages read',
  );

  if (modified > 0) {
    waitUntil(
      notifyMessagesChanged({
        action: 'read_multiple',
        count: modified,
        unreadCount,
        env,
        messaging,
        logger,
      }),
    );
  }

  return {
    success: true,
    data: {
      requested,
      matched,
      modified,
      alreadyRead,
      notFound,
      unreadCount,
    },
  };
}

/**
 * Marks all unread contact messages as read.
 * @param {{
 *   adminId: string,
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ success: true, data: { modified: number, unreadCount: number } }>}
 */
export async function markAllMessagesAsRead({ adminId, env, messaging, logger }) {
  const updateRes = await ContactMessageModel.updateMany(
    { status: mongoose.trusted({ $ne: 'read' }) },
    { $set: { status: 'read', readAt: new Date() } },
  );

  const modified = updateRes.modifiedCount ?? 0;
  const unreadCount = await countUnreadMessages();

  logger.info(
    { action: 'read_all', adminId, modified, unreadCount },
    'Admin marked all messages read',
  );

  if (modified > 0) {
    waitUntil(
      notifyMessagesChanged({
        action: 'read_all',
        count: modified,
        unreadCount,
        env,
        messaging,
        logger,
      }),
    );
  }

  return {
    success: true,
    data: {
      modified,
      unreadCount,
    },
  };
}

/**
 * Deletes a single contact message by ID.
 * Preserves related EmailLog rows (they hold no message body).
 * @param {{
 *   id: string,
 *   adminId: string,
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ success: true, data: { id: string, deleted: true } }>}
 */
export async function deleteMessageById({ id, adminId, env, messaging, logger }) {
  const deleteRes = await ContactMessageModel.deleteOne({ _id: id });
  if (!deleteRes.deletedCount) {
    throw new NotFoundError('Message not found', 'MESSAGE_NOT_FOUND');
  }

  const unreadCount = await countUnreadMessages();
  logger.info({ action: 'delete_one', adminId, deleted: 1, unreadCount }, 'Admin deleted message');

  waitUntil(
    notifyMessagesChanged({
      action: 'delete_one',
      count: 1,
      unreadCount,
      env,
      messaging,
      logger,
    }),
  );

  return {
    success: true,
    data: {
      id,
      deleted: true,
    },
  };
}

/**
 * Deletes multiple contact messages in bulk (deduplicated).
 * Preserves related EmailLog rows.
 * @param {{
 *   ids: string[],
 *   adminId: string,
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ success: true, data: { requested: number, deleted: number, notFound: string[], unreadCount: number } }>}
 */
export async function deleteMessagesBulk({ ids, adminId, env, messaging, logger }) {
  const requested = ids.length;
  const existingDocs = await ContactMessageModel.find({
    _id: mongoose.trusted({ $in: ids }),
  })
    .select('_id')
    .lean();

  const existingIds = new Set(existingDocs.map((doc) => String(doc._id)));
  const notFound = ids.filter((id) => !existingIds.has(id));
  const objectIdsToDelete = existingDocs.map((doc) => doc._id);

  let deleted = 0;
  if (objectIdsToDelete.length > 0) {
    const deleteRes = await ContactMessageModel.deleteMany({
      _id: mongoose.trusted({ $in: objectIdsToDelete }),
    });
    deleted = deleteRes.deletedCount ?? 0;
  }

  const unreadCount = await countUnreadMessages();
  logger.info(
    { action: 'delete_multiple', adminId, requested, deleted, unreadCount },
    'Admin bulk deleted messages',
  );

  if (deleted > 0) {
    waitUntil(
      notifyMessagesChanged({
        action: 'delete_multiple',
        count: deleted,
        unreadCount,
        env,
        messaging,
        logger,
      }),
    );
  }

  return {
    success: true,
    data: {
      requested,
      deleted,
      notFound,
      unreadCount,
    },
  };
}

/**
 * Deletes all contact messages in the collection.
 * Preserves related EmailLog rows.
 * @param {{
 *   adminId: string,
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ success: true, data: { deleted: number, unreadCount: 0 } }>}
 */
export async function deleteAllMessages({ adminId, env, messaging, logger }) {
  const deleteRes = await ContactMessageModel.deleteMany({});
  const deleted = deleteRes.deletedCount ?? 0;

  logger.info({ action: 'delete_all', adminId, deleted, unreadCount: 0 }, 'Admin deleted all messages');

  if (deleted > 0) {
    waitUntil(
      notifyMessagesChanged({
        action: 'delete_all',
        count: deleted,
        unreadCount: 0,
        env,
        messaging,
        logger,
      }),
    );
  }

  return {
    success: true,
    data: {
      deleted,
      unreadCount: 0,
    },
  };
}
