import { authorize, formatMinor, ok, type Id, type Result, type SharedDeps } from '../../shared/index.ts';
import type { OrderView } from '../../orders/index.ts';

export interface ReportsDeps extends Pick<SharedDeps, 'access'> {
  /** From orders, wired in services.ts. */
  ordersBetween(from: string, to: string): OrderView[];
}

export interface DayTotal {
  day: string;
  orders: number;
  totalMinor: number;
}

export function salesByDay(deps: ReportsDeps, actorId: Id, input: { from: string; to: string }): Result<DayTotal[]> {
  const allowed = authorize(deps, actorId, 'reports.view');
  if (!allowed.ok) return allowed;
  const days = new Map<string, DayTotal>();
  for (const order of deps.ordersBetween(input.from, input.to)) {
    if (order.state === 'cancelled') continue;
    const day = days.get(order.pickupOn) ?? { day: order.pickupOn, orders: 0, totalMinor: 0 };
    day.orders += 1;
    day.totalMinor += order.totalMinor;
    days.set(order.pickupOn, day);
  }
  return ok([...days.values()].sort((a, b) => a.day.localeCompare(b.day)));
}

export function salesCsv(deps: ReportsDeps, actorId: Id, input: { from: string; to: string }): Result<string> {
  const days = salesByDay(deps, actorId, input);
  if (!days.ok) return days;
  const rows = days.value.map((day) => `${day.day},${day.orders},${formatMinor(day.totalMinor)}`);
  return ok(['day,orders,total', ...rows].join('\n'));
}
