import { authorize, fail, ok, recordActivity, type Id, type Result } from '../../shared/index.ts';
import { checkBatch } from '../domain/batch.ts';
import type { KitchenDeps, QueueLine } from './ports.ts';

export function kitchenQueue(deps: KitchenDeps, actorId: Id, input: { day: string }): Result<QueueLine[]> {
  const allowed = authorize(deps, actorId, 'kitchen.work');
  return allowed.ok ? ok(deps.kitchen.queue(input.day)) : allowed;
}

export function startLine(deps: KitchenDeps, actorId: Id, input: { lineId: Id }): Result<true> {
  const allowed = authorize(deps, actorId, 'kitchen.work');
  if (!allowed.ok) return allowed;
  return deps.transact(() => {
    if (!deps.kitchen.setLineState(input.lineId, 'baking')) return fail('line-gone');
    recordActivity(deps, actorId, 'kitchen.line-started', input.lineId);
    return ok(true);
  });
}

export function finishLine(deps: KitchenDeps, actorId: Id, input: { lineId: Id }): Result<true> {
  const allowed = authorize(deps, actorId, 'kitchen.work');
  if (!allowed.ok) return allowed;
  return deps.transact(() => {
    if (!deps.kitchen.setLineState(input.lineId, 'done')) return fail('line-gone');
    recordActivity(deps, actorId, 'kitchen.line-done', input.lineId);
    return ok(true);
  });
}

export function planBatch(deps: KitchenDeps, actorId: Id, input: { productId: Id; quantity: number; plannedFor: string }): Result<Id> {
  const allowed = authorize(deps, actorId, 'kitchen.work');
  if (!allowed.ok) return allowed;
  const checked = checkBatch(input);
  if (!checked.ok) return checked;
  return deps.transact(() => {
    const id = deps.kitchen.planBatch({ productId: input.productId, ...checked.value, createdBy: actorId });
    recordActivity(deps, actorId, 'kitchen.batch-planned', id);
    return ok(id);
  });
}
