import { ApiError } from './api/client';
import { BuildingResponse, NotificationItem } from './types';

export function isConfirmedSessionInvalidError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || err.status === 403);
}

export function isRequestCancelledError(err: unknown): boolean {
  return err instanceof ApiError && err.category === 'cancelled';
}

export interface ReconciledLoadResult {
  shouldSignOut: boolean;
  buildingData: BuildingResponse | null;
  buildingError: string | null;
  notifications: NotificationItem[] | null;
  notificationsError: string | null;
}

/**
 * Resolves parallel building and notification requests independently so a
 * notifications failure does not block rendering the hostel map, and transient
 * server errors do not clear an otherwise valid authentication session.
 */
export function reconcileInitialLoad(params: {
  buildingResult: PromiseSettledResult<BuildingResponse>;
  notificationsResult: PromiseSettledResult<{ notifications: NotificationItem[] }>;
}): ReconciledLoadResult {
  const { buildingResult, notificationsResult } = params;

  if (
    (buildingResult.status === 'rejected' && isConfirmedSessionInvalidError(buildingResult.reason)) ||
    (notificationsResult.status === 'rejected' &&
      isConfirmedSessionInvalidError(notificationsResult.reason))
  ) {
    return {
      shouldSignOut: true,
      buildingData: null,
      buildingError: null,
      notifications: null,
      notificationsError: null,
    };
  }

  let buildingData: BuildingResponse | null = null;
  let buildingError: string | null = null;
  if (buildingResult.status === 'fulfilled') {
    buildingData = buildingResult.value;
  } else if (!isRequestCancelledError(buildingResult.reason)) {
    buildingError =
      buildingResult.reason instanceof Error
        ? buildingResult.reason.message
        : 'Could not load hostel data.';
  }

  let notifications: NotificationItem[] | null = null;
  let notificationsError: string | null = null;
  if (notificationsResult.status === 'fulfilled') {
    notifications = notificationsResult.value.notifications;
  } else if (!isRequestCancelledError(notificationsResult.reason)) {
    notificationsError =
      notificationsResult.reason instanceof Error
        ? notificationsResult.reason.message
        : 'Could not load reminders right now.';
  }

  return {
    shouldSignOut: false,
    buildingData,
    buildingError,
    notifications,
    notificationsError,
  };
}
