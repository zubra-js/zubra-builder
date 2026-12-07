/** Wait a quarter of an hour after "ready" before telling the customer, in case of a mistake. */
export const GRACE_MINUTES = 15;

/** Give up after three tries. */
export const MAX_ATTEMPTS = 3;

export function sendAfter(readyAt: string): string {
  return new Date(Date.parse(readyAt) + GRACE_MINUTES * 60 * 1000).toISOString();
}

export function shouldRetry(attempts: number): boolean {
  return attempts < MAX_ATTEMPTS;
}

export function reminderText(orderNumber: number): string {
  return `Your Corner Bakery order ${orderNumber} is ready to collect.`;
}
