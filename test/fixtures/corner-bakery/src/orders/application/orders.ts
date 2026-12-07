import { authorize, fail, ok, recordActivity, type Id, type Result } from '../../shared/index.ts';
import { canCancel, canMarkReady, checkPickupDay } from '../domain/order.ts';
import type { OrderLine, OrdersDeps, OrderView } from './ports.ts';

export function listOrders(deps: OrdersDeps, actorId: Id, input: { day: string }): Result<OrderLine[]> {
  const allowed = authorize(deps, actorId, 'orders.view');
  return allowed.ok ? ok(deps.orders.list(input.day)) : allowed;
}

export function orderDetails(deps: OrdersDeps, actorId: Id, input: { id: Id }): Result<OrderView | null> {
  const allowed = authorize(deps, actorId, 'orders.view');
  return allowed.ok ? ok(deps.orders.get(input.id)) : allowed;
}

/** From the shop's basket: anyone may place an order. */
export function placeOrder(deps: OrdersDeps, _actorId: Id, input: { cartId: Id; name: string; phone: string; pickup: string }): Result<{ id: Id; number: number }> {
  const day = checkPickupDay(input.pickup, deps.clock.now().slice(0, 10));
  if (!day.ok) return day;
  const lines = deps.basket(input.cartId);
  if (lines.length === 0) return fail('basket-empty');
  const customer = deps.findOrAddCustomer({ name: input.name, email: '', phone: input.phone });
  if (!customer.ok) return customer;
  return deps.transact(() => {
    const placed = deps.orders.place({ customerId: customer.value, pickupOn: day.value, lines });
    deps.emptyBasket(input.cartId);
    recordActivity(deps, null, 'orders.placed', placed.id);
    return ok(placed);
  });
}

export function markReady(deps: OrdersDeps, actorId: Id, input: { id: Id }): Result<true> {
  const allowed = authorize(deps, actorId, 'orders.edit');
  if (!allowed.ok) return allowed;
  return deps.transact(() => {
    const order = deps.orders.get(input.id);
    if (!order) return fail('order-gone');
    const ready = canMarkReady(order);
    if (!ready.ok) return ready;
    deps.orders.markReady(order.id);
    recordActivity(deps, actorId, 'orders.ready', order.id);
    deps.onOrderReady({ id: order.id, number: order.number, customerId: order.customerId });
    return ok(true);
  });
}

export function cancelOrder(deps: OrdersDeps, actorId: Id, input: { id: Id }): Result<true> {
  const allowed = authorize(deps, actorId, 'orders.edit');
  if (!allowed.ok) return allowed;
  return deps.transact(() => {
    const order = deps.orders.get(input.id);
    if (!order) return fail('order-gone');
    const cancel = canCancel(order);
    if (!cancel.ok) return cancel;
    deps.orders.cancel(order.id);
    recordActivity(deps, actorId, 'orders.cancelled', order.id);
    return ok(true);
  });
}

export function addOrderLine(deps: OrdersDeps, actorId: Id, input: { id: Id; productId: Id; quantity: number; priceMinor: number }): Result<true> {
  const allowed = authorize(deps, actorId, 'orders.edit');
  if (!allowed.ok) return allowed;
  if (!Number.isInteger(input.quantity) || input.quantity < 1) return fail('quantity-bad');
  return deps.transact(() => {
    deps.orders.addLine(input.id, { productId: input.productId, quantity: input.quantity, priceMinor: input.priceMinor });
    recordActivity(deps, actorId, 'orders.line-added', input.id);
    return ok(true);
  });
}

export function markPaid(deps: OrdersDeps, actorId: Id, input: { id: Id }): Result<true> {
  const allowed = authorize(deps, actorId, 'orders.edit');
  if (!allowed.ok) return allowed;
  return deps.transact(() => {
    deps.orders.markPaid(input.id, deps.clock.now());
    recordActivity(deps, actorId, 'orders.paid', input.id);
    return ok(true);
  });
}

export function receiptFor(deps: OrdersDeps, actorId: Id, input: { id: Id }): Result<Uint8Array> {
  const allowed = authorize(deps, actorId, 'orders.view');
  if (!allowed.ok) return allowed;
  const order = deps.orders.get(input.id);
  return order ? ok(deps.receipts.pdf(order)) : fail('order-gone');
}

/** For reports: every order picked up between two days. */
export function ordersBetween(deps: OrdersDeps, input: { from: string; to: string }): OrderView[] {
  return deps.orders.between(input.from, input.to);
}
