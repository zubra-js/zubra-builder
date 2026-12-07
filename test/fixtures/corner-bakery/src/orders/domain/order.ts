import { fail, ok, type Result } from '../../shared/domain/result.ts';

export type OrderState = 'placed' | 'baking' | 'ready' | 'collected' | 'cancelled';
export type LineState = 'waiting' | 'baking' | 'done';

const LABELS: Record<OrderState | LineState, string> = {
  placed: 'Placed',
  baking: 'In the oven',
  ready: 'Ready to collect',
  collected: 'Collected',
  cancelled: 'Cancelled',
  waiting: 'Waiting',
  done: 'Done',
};

export function statusLabel(state: string): string {
  return LABELS[state as OrderState] ?? state;
}

/** An order is ready when every line is done and it isn't cancelled or collected. */
export function canMarkReady(order: { state: OrderState; lines: { state: LineState }[] }): Result<true> {
  if (order.state === 'cancelled') return fail('order-cancelled');
  if (order.state === 'ready' || order.state === 'collected') return fail('already-ready');
  if (order.lines.some((line) => line.state !== 'done')) return fail('still-baking');
  return ok(true);
}

export function canCancel(order: { state: OrderState }): Result<true> {
  return order.state === 'placed' ? ok(true) : fail('too-late-to-cancel');
}

export function checkPickupDay(day: string, today: string): Result<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail('pickup-bad');
  return day < today ? fail('pickup-past') : ok(day);
}
