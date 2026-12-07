import type { Id, Minor, Result, SharedDeps } from '../../shared/index.ts';
import type { LineState, OrderState } from '../domain/order.ts';

export interface OrderLine {
  id: Id;
  number: number;
  customerName: string;
  state: OrderState;
  pickupOn: string;
  totalMinor: Minor;
}

export interface OrderView extends OrderLine {
  customerId: Id;
  paidAt: string | null;
  lines: { id: Id; name: string; quantity: number; priceMinor: Minor; state: LineState }[];
}

export interface OrderStore {
  list(day: string): OrderLine[];
  get(id: Id): OrderView | null;
  place(order: { customerId: Id; pickupOn: string; lines: { productId: Id; quantity: number; priceMinor: Minor }[] }): { id: Id; number: number };
  addLine(orderId: Id, line: { productId: Id; quantity: number; priceMinor: Minor }): void;
  markReady(id: Id): void;
  cancel(id: Id): void;
  markPaid(id: Id, at: string): void;
  between(from: string, to: string): OrderView[];
}

export interface ReceiptMaker {
  pdf(order: OrderView): Uint8Array;
}

export interface OrdersDeps extends SharedDeps {
  orders: OrderStore;
  receipts: ReceiptMaker;
  /** From customers, wired in services.ts. */
  findOrAddCustomer(who: { name: string; email: string; phone: string }): Result<Id>;
  /** From catalog, wired in services.ts. */
  basket(cartId: Id): { productId: Id; quantity: number; priceMinor: Minor }[];
  emptyBasket(cartId: Id): void;
  /** Told when an order becomes ready; services.ts passes it to reminders. */
  onOrderReady(order: { id: Id; number: number; customerId: Id }): void;
}
