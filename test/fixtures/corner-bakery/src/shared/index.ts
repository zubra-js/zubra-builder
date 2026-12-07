// Shared: the pieces every feature uses. Results, ids and money; the ports for time, transactions,
// access and the activity log; the form binder; and the screens' shared blocks (in ui/).
export * from './domain/result.ts';
export * from './domain/money.ts';
export * from './application/ports.ts';
export { authorize, recordActivity } from './application/access.ts';
export { bindForms } from './api/forms.ts';
export type { FormOptions, Actor } from './api/forms.ts';
