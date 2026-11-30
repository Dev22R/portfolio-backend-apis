import mongoose from 'mongoose';
import { NotFoundError } from '../../utils/errors.js';
import { stripHeaderNewlines } from '../../utils/sanitize.js';
import { ContactMessageModel } from '../contact/contact.model.js';
import { EmailLogModel, SuppressedEmailModel } from './emails.model.js';
import {
  BREVO_EVENT_MAP,
  IGNORED_BREVO_EVENTS,
  STATUS_PRIORITY,
  extractBrevoLogTag,
} from './emails.utils.js';

/**
 * Escapes special regex characters in user-supplied search strings.
 * @param {string} input
 * @returns {string}
 */
function escapeRegex(input) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a MongoDB date range filter from optional `from` and `to` query strings.
 * @param {string} [from]
 * @param {string} [to]
 * @returns {Record<string, Date> | null}
 */
function buildDateRangeFilter(from, to) {
  if (!from && !to) return null;
  /** @type {Record<string, Date>} */
  const range = {};
  if (from) range.$gte = new Date(from);
  if (to) {
    const toDate = new Date(to);
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      toDate.setUTCHours(23, 59, 59, 999);
    }
    range.$lte = toDate;
  }
  return mongoose.trusted(range);
}

/**
 * Resolves the event timestamp from Brevo's `ts_epoch`, `ts_event`, `ts`, or `date` fields.
 * @param {Record<string, any>} ev
 * @returns {Date}
 */
function resolveBrevoEventDate(ev) {
  if (typeof ev.ts_epoch === 'number' && Number.isFinite(ev.ts_epoch)) {
    return new Date(ev.ts_epoch);
  }
  if (typeof ev.ts_event === 'number' && Number.isFinite(ev.ts_event)) {
    return new Date(ev.ts_event * 1000);
  }
  if (typeof ev.ts === 'number' && Number.isFinite(ev.ts)) {
    return new Date(ev.ts * 1000);
  }
  if (typeof ev.date === 'string') {
    const parsed = new Date(ev.date);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

/**
 * Processes a single Brevo transactional webhook event or an array of events.
 * Matches EmailLog by `providerTag` first, then `providerMessageId` as fallback.
 * Enforces idempotency, status priority, and recipient suppression on hard failures.
 * @param {{
 *   payload: Record<string, any> | Array<Record<string, any>>,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<void>}
 */
export async function processBrevoWebhookEvents({ payload, logger }) {
  const events = Array.isArray(payload) ? payload : [payload];

  for (const ev of events) {
    const eventName = String(ev.event || '').trim().toLowerCase();
    if (!eventName || IGNORED_BREVO_EVENTS.has(eventName)) {
      continue;
    }

    const mapped = BREVO_EVENT_MAP[eventName];
    if (!mapped) {
      logger.debug({ event: eventName }, 'Ignoring unknown Brevo webhook event');
      continue;
    }

    const logTag = extractBrevoLogTag(ev.tag, ev.tags);
    const rawMsgId = ev['message-id'] || ev.messageId || '';
    const messageId = typeof rawMsgId === 'string' ? rawMsgId.trim() : '';

    let emailLog = null;
    if (logTag) {
      emailLog = await EmailLogModel.findOne({ providerTag: logTag });
    }
    if (!emailLog && messageId) {
      emailLog = await EmailLogModel.findOne({ providerMessageId: messageId });
    }

    if (!emailLog) {
      logger.debug({ event: eventName }, 'Unmatched Brevo webhook event');
      continue;
    }

    const occurredAt = resolveBrevoEventDate(ev);
    const reason =
      typeof ev.reason === 'string' ? stripHeaderNewlines(ev.reason).slice(0, 300) : '';

    // Idempotency: ignore duplicate event + timestamp
    const isDuplicate = emailLog.events.some(
      (existing) =>
        existing.event === eventName &&
        Math.abs(new Date(existing.occurredAt).getTime() - occurredAt.getTime()) < 1000,
    );
    if (isDuplicate) {
      continue;
    }

    emailLog.events.push({
      event: eventName,
      occurredAt,
      reason,
      receivedAt: new Date(),
    });

    const currentPriority = STATUS_PRIORITY[emailLog.status] ?? 0;
    if (mapped.priority > currentPriority) {
      emailLog.status = /** @type {any} */ (mapped.status);
    }

    if (mapped.status === 'delivered' && !emailLog.deliveredAt) {
      emailLog.deliveredAt = occurredAt;
    }

    await emailLog.save();

    // Add to suppression list on hard_bounce, blocked, spam, or invalid
    if (mapped.suppressReason && emailLog.toEmail) {
      await SuppressedEmailModel.updateOne(
        { email: emailLog.toEmail },
        {
          $set: {
            email: emailLog.toEmail,
            reason: mapped.suppressReason,
            sourceEvent: eventName,
            suppressedAt: new Date(),
          },
        },
        { upsert: true },
      );
    }
  }
}

/**
 * Lists email logs for the admin panel with pagination and filters.
 * @param {Record<string, any>} query
 * @returns {Promise<{ data: Array<Record<string, any>>, pagination: { page: number, limit: number, total: number, totalPages: number } }>}
 */
export async function listAdminEmails(query) {
  /** @type {Record<string, any>} */
  const filter = {};

  if (query.type) filter.type = query.type;
  if (query.status) filter.status = query.status;

  if (query.search && query.search.length > 0) {
    const regex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ toEmail: regex }, { subject: regex }];
  }

  const dateFilter = buildDateRangeFilter(query.from, query.to);
  if (dateFilter) {
    filter.createdAt = dateFilter;
  }

  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    EmailLogModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .select(
        'type toEmail toName subject status sentAt deliveredAt attempts relatedContactMessageId events createdAt',
      )
      .lean(),
    EmailLogModel.countDocuments(filter),
  ]);

  const relatedMsgIds = docs
    .map((doc) => doc.relatedContactMessageId)
    .filter(Boolean);

  const existingMsgs =
    relatedMsgIds.length > 0
      ? await ContactMessageModel.find({
          _id: mongoose.trusted({ $in: relatedMsgIds }),
        })
          .select('_id')
          .lean()
      : [];

  const existingMsgIdSet = new Set(existingMsgs.map((m) => String(m._id)));

  const data = docs.map((doc) => {
    const lastEvt =
      Array.isArray(doc.events) && doc.events.length > 0
        ? doc.events[doc.events.length - 1]
        : null;
    const rawRelatedId = doc.relatedContactMessageId ? String(doc.relatedContactMessageId) : null;

    return {
      id: String(doc._id),
      type: doc.type,
      toEmail: doc.toEmail,
      toName: doc.toName || '',
      subject: doc.subject,
      status: doc.status,
      sentAt: doc.sentAt ? new Date(doc.sentAt).toISOString() : null,
      deliveredAt: doc.deliveredAt ? new Date(doc.deliveredAt).toISOString() : null,
      attempts: doc.attempts,
      relatedContactMessageId:
        rawRelatedId && existingMsgIdSet.has(rawRelatedId) ? rawRelatedId : null,
      lastEvent: lastEvt
        ? {
            event: lastEvt.event,
            occurredAt: new Date(lastEvt.occurredAt).toISOString(),
            reason: lastEvt.reason || '',
          }
        : null,
      createdAt: new Date(doc.createdAt).toISOString(),
    };
  });

  return {
    data,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

/**
 * Returns full details and event timeline for a single EmailLog document.
 * @param {string} id
 * @returns {Promise<Record<string, any>>}
 * @throws {NotFoundError} When log is not found.
 */
export async function getAdminEmailById(id) {
  const doc = await EmailLogModel.findById(id).lean();
  if (!doc) {
    throw new NotFoundError('Email log not found', 'EMAIL_LOG_NOT_FOUND');
  }

  let relatedContactMessageId = null;
  if (doc.relatedContactMessageId) {
    const exists = await ContactMessageModel.exists({ _id: doc.relatedContactMessageId });
    if (exists) {
      relatedContactMessageId = String(doc.relatedContactMessageId);
    }
  }

  return {
    id: String(doc._id),
    type: doc.type,
    toEmail: doc.toEmail,
    toName: doc.toName || '',
    subject: doc.subject,
    status: doc.status,
    providerMessageId: doc.providerMessageId ?? null,
    providerTag: doc.providerTag,
    smtpResponse: doc.smtpResponse || '',
    errorMessage: doc.errorMessage || '',
    relatedContactMessageId,
    attempts: doc.attempts,
    sentAt: doc.sentAt ? new Date(doc.sentAt).toISOString() : null,
    deliveredAt: doc.deliveredAt ? new Date(doc.deliveredAt).toISOString() : null,
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString(),
    events: (doc.events ?? []).map((ev) => ({
      event: ev.event,
      occurredAt: new Date(ev.occurredAt).toISOString(),
      reason: ev.reason || '',
      receivedAt: new Date(ev.receivedAt).toISOString(),
    })),
  };
}

/**
 * Aggregates email counts by status and type, delivery/bounce rates, spam count,
 * and failures in the last 24 hours.
 * @param {{ from?: string, to?: string }} query
 * @returns {Promise<Record<string, any>>}
 */
export async function getAdminEmailStats(query) {
  /** @type {Record<string, any>} */
  const match = {};
  const dateFilter = buildDateRangeFilter(query.from, query.to);
  if (dateFilter) {
    match.createdAt = dateFilter;
  }

  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [byStatusAgg, byTypeAgg, failuresLast24h] = await Promise.all([
    EmailLogModel.aggregate([
      { $match: match },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    EmailLogModel.aggregate([
      { $match: match },
      { $group: { _id: '$type', count: { $sum: 1 } } },
    ]),
    EmailLogModel.countDocuments({
      status: mongoose.trusted({
        $in: ['failed', 'hard_bounce', 'soft_bounce', 'blocked', 'invalid'],
      }),
      createdAt: mongoose.trusted({ $gte: twentyFourHoursAgo }),
    }),
  ]);

  /** @type {Record<string, number>} */
  const byStatus = {};
  let total = 0;
  for (const row of byStatusAgg) {
    byStatus[row._id] = row.count;
    total += row.count;
  }

  /** @type {Record<string, number>} */
  const byType = {};
  for (const row of byTypeAgg) {
    byType[row._id] = row.count;
  }

  const delivered = byStatus.delivered ?? 0;
  const bounces = (byStatus.hard_bounce ?? 0) + (byStatus.soft_bounce ?? 0);
  const spamCount = byStatus.spam ?? 0;

  return {
    total,
    byStatus,
    byType,
    deliveryRate: total > 0 ? Number(((delivered / total) * 100).toFixed(2)) : 0,
    bounceRate: total > 0 ? Number(((bounces / total) * 100).toFixed(2)) : 0,
    spamCount,
    failuresLast24h,
  };
}
