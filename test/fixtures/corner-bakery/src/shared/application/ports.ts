import type { Id } from '../domain/result.ts';

export interface Clock {
  now(): string;
}

/** Runs `work` in one database transaction. */
export type Transact = <T>(work: () => T) => T;

export interface ActivityLog {
  record(entry: { actorId: Id | null; action: string; subjectId?: Id }): void;
}

export interface AccessCheck {
  permissionsOf(actorId: Id): Set<string>;
}

/** What every feature's Deps carries. */
export interface SharedDeps {
  clock: Clock;
  transact: Transact;
  activity: ActivityLog;
  access: AccessCheck;
}
