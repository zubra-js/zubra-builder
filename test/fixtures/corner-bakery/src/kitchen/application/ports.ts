import type { Id, SharedDeps } from '../../shared/index.ts';

export interface QueueLine {
  lineId: Id;
  orderNumber: number;
  product: string;
  quantity: number;
  state: 'waiting' | 'baking' | 'done';
  pickupOn: string;
}

export interface KitchenStore {
  queue(day: string): QueueLine[];
  setLineState(lineId: Id, state: 'baking' | 'done'): boolean;
  planBatch(batch: { productId: Id; quantity: number; plannedFor: string; createdBy: Id }): Id;
}

export interface KitchenDeps extends SharedDeps {
  kitchen: KitchenStore;
}
