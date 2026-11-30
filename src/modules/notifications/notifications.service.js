import mongoose from 'mongoose';
import { parseUserAgent } from '../analytics/analytics.utils.js';
import { AdminUserModel } from '../auth/auth.model.js';
import { ContactMessageModel } from '../contact/contact.model.js';
import { AdminDeviceModel } from './notifications.model.js';

const MAX_MULTICAST_BATCH = 500;
const MAX_FAILURE_COUNT = 5;

const PERMANENT_FCM_ERRORS = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

/** @type {Map<string, number>} */
const lastPushByAdmin = new Map();

/** @type {Map<string, number>} */
const lastActionPushByAdmin = new Map();

/**
 * Resets in-memory push throttle state (primarily for tests).
 * @returns {void}
 */
export function resetPushThrottleState() {
  lastPushByAdmin.clear();
  lastActionPushByAdmin.clear();
}

/**
 * Masks an FCM token so only the last 8 characters are visible.
 * @param {string} token
 * @returns {string}
 */
function maskToken(token) {
  if (!token || token.length <= 8) return '****';
  return `...${token.slice(-8)}`;
}

/**
 * Registers or updates an FCM device token for the authenticated admin.
 * Idempotent and ensures one token can never belong to two admins.
 * @param {{ adminId: string, token: string, deviceLabel?: string, userAgent: string }} params
 * @returns {Promise<{ registered: true, device: Record<string, any> }>}
 */
export async function registerAdminDevice({ adminId, token, deviceLabel, userAgent }) {
  const ua = parseUserAgent(userAgent);
  const now = new Date();
  const label =
    deviceLabel && deviceLabel.length > 0
      ? deviceLabel
      : `${ua.browser} on ${ua.os}`.slice(0, 100);

  const doc = await AdminDeviceModel.findOneAndUpdate(
    { fcmToken: token },
    {
      $set: {
        adminId,
        fcmToken: token,
        platform: ua.deviceType,
        browser: ua.browser,
        os: ua.os,
        deviceLabel: label,
        lastUsedAt: now,
        failureCount: 0,
        isActive: true,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
    .select('deviceLabel platform browser os lastUsedAt lastSuccessAt isActive')
    .lean();

  return {
    registered: true,
    device: {
      id: String(doc._id),
      tokenSuffix: maskToken(token),
      deviceLabel: doc.deviceLabel,
      platform: doc.platform,
      browser: doc.browser,
      os: doc.os,
      lastUsedAt: new Date(doc.lastUsedAt).toISOString(),
      lastSuccessAt: doc.lastSuccessAt ? new Date(doc.lastSuccessAt).toISOString() : null,
      isActive: doc.isActive,
    },
  };
}

/**
 * Unregisters an FCM device token for the authenticated admin.
 * @param {{ adminId: string, token: string }} params
 * @returns {Promise<{ unregistered: true }>}
 */
export async function unregisterAdminDevice({ adminId, token }) {
  await AdminDeviceModel.deleteOne({ adminId, fcmToken: token });
  return { unregistered: true };
}

/**
 * Lists registered devices for the authenticated admin (with masked token suffixes).
 * @param {string} adminId
 * @returns {Promise<{ enabled: boolean, devices: Array<Record<string, any>> }>}
 */
export async function listAdminDevices(adminId) {
  const [admin, devices] = await Promise.all([
    AdminUserModel.findById(adminId).select('pushNotificationsEnabled').lean(),
    AdminDeviceModel.find({ adminId })
      .sort({ lastUsedAt: -1 })
      .limit(50)
      .select('fcmToken deviceLabel platform browser os lastUsedAt lastSuccessAt failureCount isActive')
      .lean(),
  ]);

  return {
    enabled: admin?.pushNotificationsEnabled !== false,
    devices: devices.map((d) => ({
      id: String(d._id),
      tokenSuffix: maskToken(d.fcmToken),
      deviceLabel: d.deviceLabel,
      platform: d.platform,
      browser: d.browser,
      os: d.os,
      lastUsedAt: new Date(d.lastUsedAt).toISOString(),
      lastSuccessAt: d.lastSuccessAt ? new Date(d.lastSuccessAt).toISOString() : null,
      failureCount: d.failureCount,
      isActive: d.isActive,
    })),
  };
}

/**
 * Updates the master push notification preference for an admin user.
 * @param {{ adminId: string, enabled: boolean }} params
 * @returns {Promise<{ enabled: boolean }>}
 */
export async function updatePushPreferences({ adminId, enabled }) {
  await AdminUserModel.updateOne(
    { _id: adminId },
    { $set: { pushNotificationsEnabled: enabled } },
  );
  return { enabled };
}

/**
 * Sends a data-only multicast push notification to an admin's active devices in batches of 500.
 * Handles invalid/unregistered token cleanup and temporary failure tracking.
 * @param {{
 *   adminId: string,
 *   data: Record<string, string>,
 *   link: string,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ sentCount: number, failedCount: number, removedCount: number }>}
 */
export async function sendMulticastToAdmin({ adminId, data, link, messaging, logger }) {
  if (!messaging) {
    return { sentCount: 0, failedCount: 0, removedCount: 0 };
  }

  const devices = await AdminDeviceModel.find({ adminId, isActive: true })
    .select('_id fcmToken failureCount')
    .lean();

  if (devices.length === 0) {
    return { sentCount: 0, failedCount: 0, removedCount: 0 };
  }

  let sentCount = 0;
  let failedCount = 0;
  let removedCount = 0;
  const now = new Date();

  for (let i = 0; i < devices.length; i += MAX_MULTICAST_BATCH) {
    const batch = devices.slice(i, i + MAX_MULTICAST_BATCH);
    const tokens = batch.map((d) => d.fcmToken);

    const response = await messaging.sendEachForMulticast({
      tokens,
      data,
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '86400',
        },
        fcmOptions: {
          link,
        },
      },
    });

    /** @type {Array<any>} */
    const successIds = [];
    /** @type {Array<any>} */
    const removeIds = [];
    /** @type {Array<{ id: any, nextFailures: number }>} */
    const tempFailures = [];

    response.responses.forEach((res, idx) => {
      const device = batch[idx];
      if (!device) return;

      if (res.success) {
        sentCount += 1;
        successIds.push(device._id);
      } else {
        failedCount += 1;
        const errCode = res.error?.code || '';
        if (PERMANENT_FCM_ERRORS.has(errCode)) {
          removeIds.push(device._id);
          removedCount += 1;
        } else {
          tempFailures.push({
            id: device._id,
            nextFailures: (device.failureCount || 0) + 1,
          });
        }
      }
    });

    if (successIds.length > 0) {
      await AdminDeviceModel.updateMany(
        { _id: mongoose.trusted({ $in: successIds }) },
        { $set: { lastSuccessAt: now, lastUsedAt: now, failureCount: 0 } },
      );
    }

    if (removeIds.length > 0) {
      await AdminDeviceModel.deleteMany({ _id: mongoose.trusted({ $in: removeIds }) });
    }

    for (const item of tempFailures) {
      await AdminDeviceModel.updateOne(
        { _id: item.id },
        {
          $set: {
            failureCount: item.nextFailures,
            ...(item.nextFailures >= MAX_FAILURE_COUNT ? { isActive: false } : {}),
          },
        },
      );
    }
  }

  logger.info({ sentCount, failedCount, removedCount }, 'Processed FCM multicast push');
  return { sentCount, failedCount, removedCount };
}

/**
 * Sends a test push notification to the authenticated admin's active devices.
 * @param {{
 *   adminId: string,
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ sentCount: number, failedCount: number, removedCount: number }>}
 */
export async function sendTestPush({ adminId, env, messaging, logger }) {
  const link = `${env.ADMIN_PANEL_URL.replace(/\/+$/, '')}/messages`;
  return sendMulticastToAdmin({
    adminId,
    data: {
      type: 'test_notification',
      messageId: 'test',
      title: 'Test notification',
      body: 'Web push notifications are working!',
      tag: 'test-notification',
      unreadCount: '0',
      url: link,
    },
    link,
    messaging,
    logger,
  });
}

/**
 * Dispatches a push notification to all enabled admins when a new contact message is saved.
 * Enforces collapse throttling and updates `ContactMessage.pushNotification`.
 * Never throws; failures are logged without exposing tokens or message content.
 * @param {{
 *   messageDoc: { _id: any, name: string, message: string },
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<void>}
 */
export async function notifyNewContactMessage({ messageDoc, env, messaging, logger }) {
  const messageId = String(messageDoc._id);

  try {
    if (!env.PUSH_ENABLED || !messaging) {
      await ContactMessageModel.updateOne(
        { _id: messageDoc._id },
        { $set: { pushNotification: 'skipped' } },
      );
      return;
    }

    const admins = await AdminUserModel.find({
      pushNotificationsEnabled: mongoose.trusted({ $ne: false }),
    })
      .select('_id')
      .lean();

    if (admins.length === 0) {
      await ContactMessageModel.updateOne(
        { _id: messageDoc._id },
        { $set: { pushNotification: 'skipped' } },
      );
      return;
    }

    const unreadCount = await ContactMessageModel.countDocuments({ status: 'new' });
    const link = `${env.ADMIN_PANEL_URL.replace(/\/+$/, '')}/messages?highlight=${messageId}`;

    const snippet =
      messageDoc.message.length > 80
        ? `${messageDoc.message.slice(0, 80)}...`
        : messageDoc.message;

    const body = env.PUSH_INCLUDE_PREVIEW
      ? `${messageDoc.name}: ${snippet}`
      : 'You have a new message';

    const data = {
      type: 'new_message',
      messageId,
      title: 'New message',
      body,
      tag: 'new-message',
      unreadCount: String(unreadCount),
      url: link,
    };

    const nowMs = Date.now();
    const collapseMs = env.PUSH_COLLAPSE_SECONDS * 1000;

    let totalSent = 0;
    let totalFailed = 0;
    let throttledAll = true;

    for (const admin of admins) {
      const adminId = String(admin._id);
      const lastSentAt = lastPushByAdmin.get(adminId) ?? 0;

      if (collapseMs > 0 && nowMs - lastSentAt < collapseMs) {
        continue;
      }

      throttledAll = false;
      lastPushByAdmin.set(adminId, nowMs);

      const res = await sendMulticastToAdmin({
        adminId,
        data,
        link,
        messaging,
        logger,
      });
      totalSent += res.sentCount;
      totalFailed += res.failedCount;
    }

    let pushStatus = 'skipped';
    if (!throttledAll) {
      if (totalSent > 0) {
        pushStatus = 'sent';
      } else if (totalFailed > 0) {
        pushStatus = 'failed';
      }
    }

    await ContactMessageModel.updateOne(
      { _id: messageDoc._id },
      { $set: { pushNotification: pushStatus } },
    );
  } catch (err) {
    logger.error({ err, messageId }, 'Failed to send push notification for contact message');
    try {
      await ContactMessageModel.updateOne(
        { _id: messageDoc._id },
        { $set: { pushNotification: 'failed' } },
      );
    } catch {
      // ignore secondary failure
    }
  }
}

/**
 * Formats the visible notification body for an admin message management action.
 * @param {'read_one' | 'read_multiple' | 'read_all' | 'delete_one' | 'delete_multiple' | 'delete_all'} action
 * @param {number} count
 * @returns {string}
 */
function formatMessageActionBody(action, count) {
  switch (action) {
    case 'read_one':
      return '1 message marked as read';
    case 'read_multiple':
      return `${count} messages marked as read`;
    case 'read_all':
      return 'All messages marked as read';
    case 'delete_one':
      return '1 message deleted';
    case 'delete_multiple':
      return `${count} messages deleted`;
    case 'delete_all':
      return 'All messages deleted';
    default:
      return 'Messages updated';
  }
}

/**
 * Dispatches a single push notification to all enabled admin devices when messages are
 * marked as read or deleted. Respects `PUSH_MESSAGE_ACTION_MODE` (`visible` | `silent` | `off`)
 * and `PUSH_COLLAPSE_SECONDS`. Never throws and never includes message content or PII.
 * @param {{
 *   action: 'read_one' | 'read_multiple' | 'read_all' | 'delete_one' | 'delete_multiple' | 'delete_all',
 *   count: number,
 *   unreadCount: number,
 *   env: import('../../config/env.js').Env,
 *   messaging: any,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<void>}
 */
export async function notifyMessagesChanged({
  action,
  count,
  unreadCount,
  env,
  messaging,
  logger,
}) {
  try {
    if (count <= 0) {
      return;
    }

    if (env.PUSH_MESSAGE_ACTION_MODE === 'off' || !env.PUSH_ENABLED || !messaging) {
      return;
    }

    const admins = await AdminUserModel.find({
      pushNotificationsEnabled: mongoose.trusted({ $ne: false }),
    })
      .select('_id')
      .lean();

    if (admins.length === 0) {
      return;
    }

    const link = `${env.ADMIN_PANEL_URL.replace(/\/+$/, '')}/messages`;
    const tag = `messages-changed-${action}`;

    /** @type {Record<string, string>} */
    const data = {
      type: 'messages_changed',
      action,
      count: String(count),
      unreadCount: String(unreadCount),
      tag,
      url: link,
    };

    if (env.PUSH_MESSAGE_ACTION_MODE === 'visible') {
      data.title = 'Messages updated';
      data.body = formatMessageActionBody(action, count);
    }

    const nowMs = Date.now();
    const collapseMs = env.PUSH_COLLAPSE_SECONDS * 1000;

    for (const admin of admins) {
      const adminId = String(admin._id);
      const throttleKey = `${adminId}:${action}`;
      const lastSentAt = lastActionPushByAdmin.get(throttleKey) ?? 0;

      if (collapseMs > 0 && nowMs - lastSentAt < collapseMs) {
        continue;
      }

      lastActionPushByAdmin.set(throttleKey, nowMs);

      await sendMulticastToAdmin({
        adminId,
        data,
        link,
        messaging,
        logger,
      });
    }
  } catch (err) {
    logger.error({ err, action, count }, 'Failed to dispatch messages_changed push notification');
  }
}
