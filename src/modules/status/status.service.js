import { DEFAULT_STATUS } from '../../config/constants.js';
import { SiteStatusModel } from './status.model.js';

/**
 * Formats a SiteStatus document into the public API response shape.
 * @param {import('./status.model.js').SiteStatusDocument | Record<string, any>} doc
 * @returns {{ currentCompany: string, currentRole: string, openToWork: boolean, openToWorkText: string, updatedAt: string }}
 */
function toPublicStatus(doc) {
  return {
    currentCompany: doc.currentCompany,
    currentRole: doc.currentRole,
    openToWork: doc.openToWork,
    openToWorkText: doc.openToWorkText,
    updatedAt: new Date(doc.updatedAt).toISOString(),
  };
}

/**
 * Ensures the singleton SiteStatus document exists in MongoDB.
 * @returns {Promise<{ currentCompany: string, currentRole: string, openToWork: boolean, openToWorkText: string, updatedAt: string }>}
 */
export async function ensureSeededStatus() {
  const doc = await SiteStatusModel.findOneAndUpdate(
    { singletonKey: 'site_status' },
    {
      $setOnInsert: {
        singletonKey: 'site_status',
        currentCompany: DEFAULT_STATUS.currentCompany,
        currentRole: DEFAULT_STATUS.currentRole,
        openToWork: DEFAULT_STATUS.openToWork,
        openToWorkText: DEFAULT_STATUS.openToWorkText,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  )
    .select('currentCompany currentRole openToWork openToWorkText updatedAt')
    .lean();

  return toPublicStatus(doc);
}

/**
 * Fetches the current public site status (seeding on first run if needed).
 * @returns {Promise<{ currentCompany: string, currentRole: string, openToWork: boolean, openToWorkText: string, updatedAt: string }>}
 */
export async function getPublicStatus() {
  const existing = await SiteStatusModel.findOne({ singletonKey: 'site_status' })
    .select('currentCompany currentRole openToWork openToWorkText updatedAt')
    .lean();

  if (!existing) {
    return ensureSeededStatus();
  }

  return toPublicStatus(existing);
}

/**
 * Updates company, role, and openToWorkText on the singleton status document.
 * @param {{ currentCompany: string, currentRole: string, openToWorkText: string }} input
 * @returns {Promise<{ currentCompany: string, currentRole: string, openToWork: boolean, openToWorkText: string, updatedAt: string }>}
 */
export async function updateStatus(input) {
  await ensureSeededStatus();

  const updated = await SiteStatusModel.findOneAndUpdate(
    { singletonKey: 'site_status' },
    {
      $set: {
        currentCompany: input.currentCompany,
        currentRole: input.currentRole,
        openToWorkText: input.openToWorkText,
      },
    },
    { returnDocument: 'after' },
  )
    .select('currentCompany currentRole openToWork openToWorkText updatedAt')
    .lean();

  return toPublicStatus(updated);
}

/**
 * Toggles the `openToWork` boolean flag on the singleton status document.
 * @param {boolean} openToWork
 * @returns {Promise<{ currentCompany: string, currentRole: string, openToWork: boolean, openToWorkText: string, updatedAt: string }>}
 */
export async function toggleOpenToWork(openToWork) {
  await ensureSeededStatus();

  const updated = await SiteStatusModel.findOneAndUpdate(
    { singletonKey: 'site_status' },
    { $set: { openToWork } },
    { returnDocument: 'after' },
  )
    .select('currentCompany currentRole openToWork openToWorkText updatedAt')
    .lean();

  return toPublicStatus(updated);
}
