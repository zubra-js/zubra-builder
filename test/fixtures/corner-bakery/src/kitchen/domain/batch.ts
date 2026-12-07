import { fail, ok, type Result } from '../../shared/domain/result.ts';

/** Trays hold twelve; a batch is whole trays. */
export const TRAY = 12;

export function traysFor(quantity: number): number {
  return Math.ceil(quantity / TRAY);
}

export function checkBatch(input: { quantity: number; plannedFor: string }): Result<{ quantity: number; plannedFor: string }> {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > TRAY * 20) return fail('batch-size-bad');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.plannedFor)) return fail('batch-day-bad');
  return ok(input);
}
