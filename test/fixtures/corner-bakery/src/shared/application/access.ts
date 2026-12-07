import { fail, ok, type Id, type Result } from '../domain/result.ts';
import type { SharedDeps } from './ports.ts';

/** Ok when the person may do `permission`; "not-allowed" otherwise. */
export function authorize(deps: Pick<SharedDeps, 'access'>, actorId: Id, permission: string): Result<true> {
  if (actorId === 'system') return ok(true);
  return deps.access.permissionsOf(actorId).has(permission) ? ok(true) : fail('not-allowed');
}

export function recordActivity(deps: Pick<SharedDeps, 'activity'>, actorId: Id | null, action: string, subjectId?: Id): void {
  deps.activity.record({ actorId, action, subjectId });
}
