/**
 * Every failure is one of three kinds, and the offline queue behaves differently for each:
 *  - network: no connection / server hiccup -> keep the item, try again later
 *  - auth:    the login expired            -> keep the item, ask the person to sign in again
 *  - business: the server said no for good  -> stop retrying, show it to a human
 */
export type ErrorKind = 'network' | 'auth' | 'business';

export class ApiError extends Error {
  constructor(public kind: ErrorKind, public code: string, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

type Raw = { message?: string; code?: string; status?: number; details?: string } | null | undefined;

/** Plain-language text for the codes our database functions raise (see 0001_init.sql). */
const FRIENDLY: Record<string, string> = {
  service_not_open: 'This service is closed.',
  service_already_open: 'A service is already open. Close it first.',
  no_role: 'Choose at least one role.',
  minister_not_found: 'That minister is not active.',
  checkin_not_found: 'That check-in no longer exists (the service may be closed).',
  checkin_conflict: 'That check-in clashes with another one.',
  not_allowed: 'Your account is not allowed to do that.',
  bad_tag_count: 'Enter a whole number of tags, zero or more.',
  already_closed: 'This service is already closed.',
  followups_in_progress: 'Follow-ups were already worked on.',
  returned_not_more_than_taken: 'Cannot return more tags than were taken.',
};

export function classifyError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const e = (err && typeof err === 'object' ? err : { message: String(err) }) as Raw;
  const message = String(e?.message ?? '');
  const status = typeof e?.status === 'number' ? e.status : undefined;

  if (status === 401 || e?.code === 'PGRST301' || /jwt|not authenticated|invalid token/i.test(message)) {
    return new ApiError('auth', 'auth', 'Your session expired. Sign in again.');
  }
  // Database functions raise "code_in_snake_case: explanation".
  const m = /^([a-z][a-z_]*):\s*(.*)$/s.exec(message);
  if (m) return new ApiError('business', m[1], FRIENDLY[m[1]] ?? m[2] ?? message);
  // Check constraints / row-level security.
  for (const key of Object.keys(FRIENDLY)) {
    if (message.includes(key)) return new ApiError('business', key, FRIENDLY[key]);
  }
  if (e?.code === '42501' || /row-level security|permission denied/i.test(message)) {
    return new ApiError('business', 'not_allowed', FRIENDLY.not_allowed);
  }
  if (
    status === 0 || (status !== undefined && status >= 500) ||
    /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|timed out|offline|econn|aborted/i.test(message) ||
    (err instanceof TypeError)
  ) {
    return new ApiError('network', 'network', 'No connection.');
  }
  return new ApiError('business', e?.code || 'unknown', message || 'Something went wrong.');
}
