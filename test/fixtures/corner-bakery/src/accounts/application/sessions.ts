import { fail, ok, recordActivity, type Id, type Result } from '../../shared/index.ts';
import type { AccountsDeps } from './ports.ts';

const DAY = 24 * 60 * 60 * 1000;

export function signIn(deps: AccountsDeps, _actorId: Id, input: { email: string; password: string }): Result<{ sessionId: Id }> {
  const staff = deps.accounts.staffByEmail(input.email.trim().toLowerCase());
  if (!staff || !deps.passwords.matches(input.password, staff.passwordHash)) return fail('wrong-password');
  return deps.transact(() => {
    const expiresAt = new Date(Date.parse(deps.clock.now()) + 14 * DAY).toISOString();
    const sessionId = deps.accounts.openSession(staff.id, expiresAt);
    recordActivity(deps, staff.id, 'accounts.signed-in');
    return ok({ sessionId });
  });
}

export function signOut(deps: AccountsDeps, actorId: Id, input: { sessionId: Id }): Result<true> {
  deps.accounts.closeSession(input.sessionId);
  recordActivity(deps, actorId, 'accounts.signed-out');
  return ok(true);
}

export function actorFromSession(deps: AccountsDeps, sessionId: Id | undefined) {
  if (!sessionId) return null;
  const staff = deps.accounts.staffBySession(sessionId);
  return staff ? { id: staff.id, name: staff.displayName } : null;
}
