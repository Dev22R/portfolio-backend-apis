import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import {
  LIVE_VISITORS_WINDOW_MS,
  MAX_HEARTBEAT_DURATION_SECONDS,
  MAX_IP_HISTORY_ENTRIES,
  SESSION_INACTIVITY_MS,
} from '../../config/constants.js';
import { NotFoundError } from '../../utils/errors.js';
import { hashIp } from '../../utils/hash.js';
import {
  DailyStatsModel,
  PageViewModel,
  SessionModel,
  VisitorModel,
} from './analytics.model.js';
import { lookupGeoIp, normalizeTrackPath, parseUserAgent } from './analytics.utils.js';

/**
 * Escapes special regex characters in user-supplied search strings.
 * @param {string} input
 * @returns {string}
 */
function escapeRegex(input) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Formats a Date as UTC YYYY-MM-DD.
 * @param {Date} date
 * @returns {string}
 */
function toUtcDateKey(date) {
  return date.toISOString().slice(0, 10);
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
  if (from) {
    range.$gte = new Date(from);
  }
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
 * Records a pageview event, upserting Visitor, Session, PageView, and DailyStats.
 * Never throws or blocks the caller on DB failures.
 * @param {{
 *   input: Record<string, any>,
 *   ip: string,
 *   userAgent: string,
 *   dntHeader: string | undefined,
 *   gpcHeader: string | undefined,
 *   env: import('../../config/env.js').Env,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<void>}
 */
export async function recordPageview({
  input,
  ip,
  userAgent,
  dntHeader,
  gpcHeader,
  env,
  logger,
}) {
  try {
    const normalizedPath = normalizeTrackPath(input.path);
    if (!normalizedPath) {
      return;
    }

    const now = new Date();
    const dateKey = toUtcDateKey(now);
    const ua = parseUserAgent(userAgent);

    // Bot handling: either skip storing raw records or store with isBot=true
    if (ua.isBot && !env.TRACK_BOTS) {
      await DailyStatsModel.updateOne(
        { date: dateKey },
        { $inc: { botPageviews: 1 } },
        { upsert: true },
      );
      return;
    }

    const dntBlocked = env.RESPECT_DNT && (dntHeader === '1' || gpcHeader === '1');
    const consentBlocked = env.TRACKING_REQUIRES_CONSENT && input.consent !== true;
    const isAnonymous = dntBlocked || consentBlocked;

    if (isAnonymous) {
      await PageViewModel.create({
        sessionId: 'anonymous',
        visitorId: 'anonymous',
        path: normalizedPath,
        title: input.title || '',
        referrer: input.referrer || '',
        timestamp: now,
        durationSeconds: 0,
        ip: null,
        ipHash: 'anonymous',
        isBot: ua.isBot,
        isAnonymous: true,
      });

      await DailyStatsModel.updateOne(
        { date: dateKey },
        { $inc: { totalPageviews: 1 } },
        { upsert: true },
      );
      return;
    }

    const geo = lookupGeoIp(ip);
    const ipHash = hashIp(ip, env.IP_HASH_SALT);
    const storedIp = env.STORE_RAW_IP ? ip : null;

    const visitorId = input.visitorId || randomUUID();
    let sessionId = input.sessionId || randomUUID();

    // Prevent sessionId spoofing across different visitors or expired (>30m inactive) sessions
    const existingSession = await SessionModel.findOne({ sessionId })
      .select('visitorId lastActivityAt')
      .lean();

    let isNewSession = false;
    if (!existingSession) {
      isNewSession = true;
    } else if (existingSession.visitorId !== visitorId) {
      sessionId = randomUUID();
      isNewSession = true;
    } else if (now.getTime() - new Date(existingSession.lastActivityAt).getTime() > SESSION_INACTIVITY_MS) {
      await SessionModel.updateOne(
        { sessionId },
        { $set: { endedAt: existingSession.lastActivityAt } },
      );
      sessionId = randomUUID();
      isNewSession = true;
    }

    // Upsert Visitor with capped ipHistory (last 5 distinct ipHashes)
    const existingVisitor = await VisitorModel.findOne({ visitorId })
      .select('ipHistory')
      .lean();

    /** @type {Array<{ ipHash: string, ip: string | null, lastSeen: Date }>} */
    const nextIpHistory = (existingVisitor?.ipHistory ?? []).filter((entry) => entry.ipHash !== ipHash);
    nextIpHistory.push({ ipHash, ip: storedIp, lastSeen: now });
    const cappedIpHistory = nextIpHistory.slice(-MAX_IP_HISTORY_ENTRIES);

    await VisitorModel.updateOne(
      { visitorId },
      {
        $setOnInsert: {
          visitorId,
          firstSeen: now,
        },
        $set: {
          lastSeen: now,
          ip: storedIp,
          ipHash,
          country: geo.country,
          region: geo.region,
          city: geo.city,
          deviceType: ua.deviceType,
          browser: ua.browser,
          os: ua.os,
          isBot: ua.isBot,
          ipHistory: cappedIpHistory,
        },
        $inc: {
          totalPageviews: 1,
          totalSessions: isNewSession ? 1 : 0,
        },
      },
      { upsert: true },
    );

    if (isNewSession) {
      await SessionModel.create({
        sessionId,
        visitorId,
        startedAt: now,
        lastActivityAt: now,
        endedAt: null,
        entryPage: normalizedPath,
        exitPage: normalizedPath,
        pageCount: 1,
        durationSeconds: 0,
        referrer: input.referrer || '',
        utmSource: input.utm_source || '',
        utmMedium: input.utm_medium || '',
        utmCampaign: input.utm_campaign || '',
        ip: storedIp,
        ipHash,
        userAgent: userAgent.slice(0, 512),
        deviceType: ua.deviceType,
        browser: ua.browser,
        browserVersion: ua.browserVersion,
        os: ua.os,
        osVersion: ua.osVersion,
        country: geo.country,
        region: geo.region,
        city: geo.city,
        latitude: geo.latitude,
        longitude: geo.longitude,
        ipType: geo.ipType,
        isBot: ua.isBot,
      });
    } else {
      await SessionModel.updateOne(
        { sessionId, visitorId },
        {
          $set: {
            lastActivityAt: now,
            exitPage: normalizedPath,
          },
          $inc: { pageCount: 1 },
        },
      );
    }

    await PageViewModel.create({
      sessionId,
      visitorId,
      path: normalizedPath,
      title: input.title || '',
      referrer: input.referrer || '',
      timestamp: now,
      durationSeconds: 0,
      ip: storedIp,
      ipHash,
      isBot: ua.isBot,
      isAnonymous: false,
    });

    await DailyStatsModel.updateOne(
      { date: dateKey },
      {
        $inc: {
          totalPageviews: ua.isBot ? 0 : 1,
          botPageviews: ua.isBot ? 1 : 0,
          sessionsCount: isNewSession && !ua.isBot ? 1 : 0,
        },
      },
      { upsert: true },
    );
  } catch (err) {
    logger.error({ err }, 'Failed to record pageview');
  }
}

/**
 * Updates time spent on a page via heartbeat / sendBeacon.
 * Caps duration at 30 minutes and ignores negative/NaN values.
 * @param {{
 *   input: { sessionId: string, path: string, durationSeconds: number },
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<void>}
 */
export async function recordHeartbeat({ input, logger }) {
  try {
    const normalizedPath = normalizeTrackPath(input.path);
    if (!normalizedPath) return;

    const rawDuration = input.durationSeconds;
    if (typeof rawDuration !== 'number' || !Number.isFinite(rawDuration) || rawDuration <= 0) {
      return;
    }

    const clampedDuration = Math.min(Math.round(rawDuration), MAX_HEARTBEAT_DURATION_SECONDS);
    const now = new Date();

    const latestPageView = await PageViewModel.findOne({
      sessionId: input.sessionId,
      path: normalizedPath,
    })
      .sort({ timestamp: -1 })
      .select('_id durationSeconds')
      .lean();

    if (!latestPageView) {
      return;
    }

    const delta = Math.max(0, clampedDuration - (latestPageView.durationSeconds || 0));

    await Promise.all([
      PageViewModel.updateOne(
        { _id: latestPageView._id },
        { $max: { durationSeconds: clampedDuration } },
      ),
      SessionModel.updateOne(
        { sessionId: input.sessionId },
        {
          $set: { lastActivityAt: now },
          $inc: { durationSeconds: delta },
        },
      ),
      delta > 0
        ? DailyStatsModel.updateOne(
            { date: toUtcDateKey(now) },
            { $inc: { totalDurationSeconds: delta } },
            { upsert: true },
          )
        : Promise.resolve(),
    ]);
  } catch (err) {
    logger.error({ err }, 'Failed to record heartbeat');
  }
}

/**
 * Computes overview metrics for a date range plus today / 7d / 30d summaries.
 * @param {{ from?: string, to?: string }} query
 * @returns {Promise<Record<string, any>>}
 */
export async function getAnalyticsOverview(query) {
  const dateFilter = buildDateRangeFilter(query.from, query.to);

  /** @type {Record<string, any>} */
  const pvMatch = { isBot: false };
  /** @type {Record<string, any>} */
  const botPvMatch = { isBot: true };
  /** @type {Record<string, any>} */
  const sessionMatch = { isBot: false };

  if (dateFilter) {
    pvMatch.timestamp = dateFilter;
    botPvMatch.timestamp = dateFilter;
    sessionMatch.startedAt = dateFilter;
  }

  const [pvAgg, botCount, sessionAgg, visitorRetentionAgg] = await Promise.all([
    PageViewModel.aggregate([
      { $match: pvMatch },
      {
        $group: {
          _id: null,
          totalPageviews: { $sum: 1 },
          uniqueVisitors: { $addToSet: '$visitorId' },
        },
      },
      {
        $project: {
          _id: 0,
          totalPageviews: 1,
          uniqueVisitors: {
            $size: {
              $filter: {
                input: '$uniqueVisitors',
                as: 'v',
                cond: { $ne: ['$$v', 'anonymous'] },
              },
            },
          },
        },
      },
    ]),
    PageViewModel.countDocuments(botPvMatch),
    SessionModel.aggregate([
      { $match: sessionMatch },
      {
        $group: {
          _id: null,
          totalSessions: { $sum: 1 },
          avgDurationSeconds: { $avg: '$durationSeconds' },
          bouncedSessions: {
            $sum: { $cond: [{ $lte: ['$pageCount', 1] }, 1, 0] },
          },
        },
      },
    ]),
    SessionModel.aggregate([
      { $match: sessionMatch },
      { $group: { _id: '$visitorId', sessionCount: { $sum: 1 } } },
      {
        $lookup: {
          from: 'visitors',
          localField: '_id',
          foreignField: 'visitorId',
          as: 'visitor',
        },
      },
      { $unwind: { path: '$visitor', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: null,
          newVisitors: {
            $sum: { $cond: [{ $lte: ['$visitor.totalSessions', 1] }, 1, 0] },
          },
          returningVisitors: {
            $sum: { $cond: [{ $gt: ['$visitor.totalSessions', 1] }, 1, 0] },
          },
        },
      },
    ]),
  ]);

  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const last7DaysStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const last30DaysStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  /** @param {Date} since */
  const summarizeSince = async (since) => {
    const trustedSince = mongoose.trusted({ $gte: since });
    const [views, visitors, sessions] = await Promise.all([
      PageViewModel.countDocuments({ isBot: false, timestamp: trustedSince }),
      PageViewModel.distinct('visitorId', {
        isBot: false,
        visitorId: mongoose.trusted({ $ne: 'anonymous' }),
        timestamp: trustedSince,
      }),
      SessionModel.countDocuments({ isBot: false, startedAt: trustedSince }),
    ]);
    return {
      pageviews: views,
      uniqueVisitors: visitors.length,
      sessions,
    };
  };

  const [today, last7Days, last30Days] = await Promise.all([
    summarizeSince(startOfToday),
    summarizeSince(last7DaysStart),
    summarizeSince(last30DaysStart),
  ]);

  const totalSessions = sessionAgg[0]?.totalSessions ?? 0;
  const bouncedSessions = sessionAgg[0]?.bouncedSessions ?? 0;
  const bounceRate = totalSessions > 0 ? Number(((bouncedSessions / totalSessions) * 100).toFixed(2)) : 0;

  return {
    totalPageviews: pvAgg[0]?.totalPageviews ?? 0,
    uniqueVisitors: pvAgg[0]?.uniqueVisitors ?? 0,
    totalSessions,
    newVisitors: visitorRetentionAgg[0]?.newVisitors ?? 0,
    returningVisitors: visitorRetentionAgg[0]?.returningVisitors ?? 0,
    averageSessionDurationSeconds: Math.round(sessionAgg[0]?.avgDurationSeconds ?? 0),
    bounceRate,
    botCount,
    periods: {
      today,
      last7Days,
      last30Days,
    },
  };
}

/**
 * Returns top pages with views, unique visitors, and average time on page.
 * @param {{ from?: string, to?: string, page: number, limit: number }} query
 * @returns {Promise<{ data: Array<Record<string, any>>, pagination: { page: number, limit: number, total: number, totalPages: number } }>}
 */
export async function getTopPages(query) {
  const dateFilter = buildDateRangeFilter(query.from, query.to);
  /** @type {Record<string, any>} */
  const match = { isBot: false };
  if (dateFilter) {
    match.timestamp = dateFilter;
  }

  const skip = (query.page - 1) * query.limit;

  const [result] = await PageViewModel.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$path',
        views: { $sum: 1 },
        visitors: { $addToSet: '$visitorId' },
        avgDurationSeconds: { $avg: '$durationSeconds' },
      },
    },
    {
      $project: {
        _id: 0,
        path: '$_id',
        views: 1,
        uniqueVisitors: { $size: '$visitors' },
        avgDurationSeconds: { $round: ['$avgDurationSeconds', 1] },
      },
    },
    { $sort: { views: -1, path: 1 } },
    {
      $facet: {
        data: [{ $skip: skip }, { $limit: query.limit }],
        meta: [{ $count: 'total' }],
      },
    },
  ]);

  const data = result?.data ?? [];
  const total = result?.meta?.[0]?.total ?? 0;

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
 * Lists visitors with pagination and filtering.
 * @param {Record<string, any>} query
 * @returns {Promise<{ data: Array<Record<string, any>>, pagination: { page: number, limit: number, total: number, totalPages: number } }>}
 */
export async function listVisitors(query) {
  /** @type {Record<string, any>} */
  const filter = {};

  if (query.country) filter.country = query.country;
  if (query.deviceType) filter.deviceType = query.deviceType;
  if (query.browser) filter.browser = new RegExp(escapeRegex(query.browser), 'i');
  if (typeof query.isBot === 'boolean') filter.isBot = query.isBot;

  const dateFilter = buildDateRangeFilter(query.from, query.to);
  if (dateFilter) {
    filter.lastSeen = dateFilter;
  }

  if (query.search && query.search.length > 0) {
    const regex = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ visitorId: regex }, { ip: regex }];
  }

  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    VisitorModel.find(filter)
      .sort({ lastSeen: -1 })
      .skip(skip)
      .limit(query.limit)
      .select(
        'visitorId ip country region city deviceType browser os firstSeen lastSeen totalSessions totalPageviews isBot',
      )
      .lean(),
    VisitorModel.countDocuments(filter),
  ]);

  const data = docs.map((v) => ({
    visitorId: v.visitorId,
    ip: v.ip ?? null,
    country: v.country,
    region: v.region,
    city: v.city,
    deviceType: v.deviceType,
    browser: v.browser,
    os: v.os,
    firstSeen: new Date(v.firstSeen).toISOString(),
    lastSeen: new Date(v.lastSeen).toISOString(),
    totalSessions: v.totalSessions,
    totalPageviews: v.totalPageviews,
    isBot: v.isBot,
  }));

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
 * Returns the full journey of a single visitor (all sessions + ordered pageviews per session).
 * @param {string} visitorId
 * @returns {Promise<Record<string, any>>}
 * @throws {NotFoundError} When visitor does not exist.
 */
export async function getVisitorJourney(visitorId) {
  const visitor = await VisitorModel.findOne({ visitorId }).lean();
  if (!visitor) {
    throw new NotFoundError('Visitor not found', 'VISITOR_NOT_FOUND');
  }

  const [sessions, pageViews] = await Promise.all([
    SessionModel.find({ visitorId }).sort({ startedAt: -1 }).limit(100).lean(),
    PageViewModel.find({ visitorId }).sort({ timestamp: 1 }).limit(1000).lean(),
  ]);

  /** @type {Map<string, Array<Record<string, any>>>} */
  const viewsBySession = new Map();
  for (const pv of pageViews) {
    const list = viewsBySession.get(pv.sessionId) ?? [];
    list.push({
      path: pv.path,
      title: pv.title,
      referrer: pv.referrer,
      timestamp: new Date(pv.timestamp).toISOString(),
      durationSeconds: pv.durationSeconds,
    });
    viewsBySession.set(pv.sessionId, list);
  }

  return {
    visitor: {
      visitorId: visitor.visitorId,
      ip: visitor.ip ?? null,
      country: visitor.country,
      region: visitor.region,
      city: visitor.city,
      deviceType: visitor.deviceType,
      browser: visitor.browser,
      os: visitor.os,
      firstSeen: new Date(visitor.firstSeen).toISOString(),
      lastSeen: new Date(visitor.lastSeen).toISOString(),
      totalSessions: visitor.totalSessions,
      totalPageviews: visitor.totalPageviews,
      isBot: visitor.isBot,
    },
    sessions: sessions.map((s) => ({
      sessionId: s.sessionId,
      startedAt: new Date(s.startedAt).toISOString(),
      lastActivityAt: new Date(s.lastActivityAt).toISOString(),
      endedAt: s.endedAt ? new Date(s.endedAt).toISOString() : null,
      entryPage: s.entryPage,
      exitPage: s.exitPage,
      pageCount: s.pageCount,
      durationSeconds: s.durationSeconds,
      referrer: s.referrer,
      utmSource: s.utmSource,
      utmMedium: s.utmMedium,
      utmCampaign: s.utmCampaign,
      ip: s.ip ?? null,
      deviceType: s.deviceType,
      browser: s.browser,
      browserVersion: s.browserVersion,
      os: s.os,
      osVersion: s.osVersion,
      country: s.country,
      region: s.region,
      city: s.city,
      pages: viewsBySession.get(s.sessionId) ?? [],
    })),
  };
}

/**
 * Returns visitors active in the last 5 minutes and their current page.
 * @returns {Promise<{ activeCount: number, visitors: Array<Record<string, any>> }>}
 */
export async function getLiveVisitors() {
  const cutoff = new Date(Date.now() - LIVE_VISITORS_WINDOW_MS);
  const sessions = await SessionModel.find({
    isBot: false,
    lastActivityAt: mongoose.trusted({ $gte: cutoff }),
  })
    .sort({ lastActivityAt: -1 })
    .limit(100)
    .select('visitorId sessionId exitPage lastActivityAt country city deviceType browser os ip')
    .lean();

  return {
    activeCount: sessions.length,
    visitors: sessions.map((s) => ({
      visitorId: s.visitorId,
      sessionId: s.sessionId,
      currentPage: s.exitPage,
      lastActivityAt: new Date(s.lastActivityAt).toISOString(),
      country: s.country,
      city: s.city,
      deviceType: s.deviceType,
      browser: s.browser,
      os: s.os,
      ip: s.ip ?? null,
    })),
  };
}

/**
 * Returns top referrers, UTM sources, countries, devices, and browsers.
 * @param {{ from?: string, to?: string, limit: number }} query
 * @returns {Promise<Record<string, Array<{ name: string, count: number }>>>}
 */
export async function getTrafficSources(query) {
  const dateFilter = buildDateRangeFilter(query.from, query.to);
  /** @type {Record<string, any>} */
  const match = { isBot: false };
  if (dateFilter) {
    match.startedAt = dateFilter;
  }

  /** @param {string} field @param {boolean} [excludeEmpty=false] */
  const aggregateField = (field, excludeEmpty = false) =>
    SessionModel.aggregate([
      {
        $match: excludeEmpty
          ? { ...match, [field]: mongoose.trusted({ $nin: ['', null] }) }
          : match,
      },
      { $group: { _id: `$${field}`, count: { $sum: 1 } } },
      { $project: { _id: 0, name: { $ifNull: ['$_id', 'Unknown'] }, count: 1 } },
      { $sort: { count: -1, name: 1 } },
      { $limit: query.limit },
    ]);

  const [referrers, utmSources, countries, devices, browsers] = await Promise.all([
    aggregateField('referrer', true),
    aggregateField('utmSource', true),
    aggregateField('country'),
    aggregateField('deviceType'),
    aggregateField('browser'),
  ]);

  return {
    referrers,
    utmSources,
    countries,
    devices,
    browsers,
  };
}

/**
 * Deletes all stored analytics records (Visitor, Sessions, PageViews) for a visitorId.
 * @param {string} visitorId
 * @returns {Promise<{ deleted: true, visitorId: string }>}
 * @throws {NotFoundError} When visitor does not exist.
 */
export async function deleteVisitorData(visitorId) {
  const deletedVisitor = await VisitorModel.findOneAndDelete({ visitorId }).lean();
  if (!deletedVisitor) {
    throw new NotFoundError('Visitor not found', 'VISITOR_NOT_FOUND');
  }

  await Promise.all([
    SessionModel.deleteMany({ visitorId }),
    PageViewModel.deleteMany({ visitorId }),
  ]);

  return { deleted: true, visitorId };
}
