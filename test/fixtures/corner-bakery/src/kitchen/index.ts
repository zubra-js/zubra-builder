// Kitchen: the baking list, and moving each order line from waiting to done.
export { kitchenQueue, startLine, finishLine, planBatch } from './application/kitchen.ts';
export type { KitchenDeps, QueueLine } from './application/ports.ts';
export { kitchenRoutes } from './api/kitchen-routes.ts';
