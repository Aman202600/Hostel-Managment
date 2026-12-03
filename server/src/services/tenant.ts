import mongoose, { ClientSession, Types } from 'mongoose';
import { AuthWarden } from '../middleware/auth.js';
import { Building, IBuilding } from '../models/Building.js';
import { Warden } from '../models/Warden.js';
import { HttpError, sessionOpts } from './db.js';

export function assertValidObjectId(id: string, label = 'record'): Types.ObjectId {
  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, `Invalid ${label} ID.`, 'VALIDATION_ERROR');
  }
  return new Types.ObjectId(id);
}

/**
 * Resolves the building belonging to the authenticated warden.
 *
 * Newly registered wardens (tenantScoped=true) only access buildings where they
 * are owner or member. Pre-existing legacy wardens (created before multi-hostel
 * membership) safely adopt an unowned legacy building non-destructively.
 */
export async function findWardenBuilding(
  warden: AuthWarden,
  session?: ClientSession
): Promise<IBuilding | null> {
  const wardenObjectId = assertValidObjectId(warden.id, 'warden');

  const ownedOrMember = await Building.findOne(
    {
      $or: [{ memberIds: wardenObjectId }, { ownerId: wardenObjectId }],
    },
    null,
    sessionOpts(session)
  );

  if (ownedOrMember) {
    return ownedOrMember;
  }

  const wardenRecord = await Warden.findById(
    wardenObjectId,
    'tenantScoped buildingId',
    sessionOpts(session)
  ).lean();

  if (!wardenRecord || wardenRecord.tenantScoped) {
    return null;
  }

  // Legacy non-destructive fallback: adopt an unowned building created before tenant isolation.
  const legacyBuilding = await Building.findOne(
    {
      $or: [{ ownerId: { $exists: false } }, { ownerId: null }],
    },
    null,
    sessionOpts(session)
  );

  if (!legacyBuilding) {
    return null;
  }

  const hasMembers = Array.isArray(legacyBuilding.memberIds) && legacyBuilding.memberIds.length > 0;
  if (!hasMembers) {
    legacyBuilding.ownerId = wardenObjectId;
    legacyBuilding.memberIds = [wardenObjectId];
    await legacyBuilding.save(sessionOpts(session));
    await Warden.updateOne(
      { _id: wardenObjectId },
      { $set: { buildingId: legacyBuilding._id, tenantScoped: true } },
      sessionOpts(session)
    );
  }

  return legacyBuilding;
}
