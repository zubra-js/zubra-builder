import { Hono } from 'hono';
import { bindForms, type FormOptions } from '../../shared/index.ts';
import { finishLine, planBatch, startLine } from '../application/kitchen.ts';
import type { KitchenDeps } from '../application/ports.ts';

const MESSAGES = {
  'line-gone': 'That line was taken off the order.',
  'batch-size-bad': 'A batch is between 1 and 240.',
  'batch-day-bad': 'Choose a day for the batch.',
  'not-allowed': 'Only the kitchen can do that.',
};

export function kitchenRoutes({ deps, actorOf }: { deps: KitchenDeps; actorOf: FormOptions['actorOf'] }) {
  const app = new Hono();
  const { post } = bindForms(app, { actorOf, messages: MESSAGES });

  post('/kitchen/:lineId/start', (actorId, _form, params) => startLine(deps, actorId, { lineId: params.lineId }), {
    done: '/kitchen',
    back: '/kitchen',
    message: 'In the oven.',
  });

  post('/kitchen/:lineId/done', (actorId, _form, params) => finishLine(deps, actorId, { lineId: params.lineId }), {
    done: '/kitchen',
    back: '/kitchen',
    message: 'Done.',
  });

  app.post('/kitchen/batches', async (c) => {
    const actor = await actorOf(c);
    const form = await c.req.parseBody();
    const result = planBatch(deps, actor?.id ?? 'anyone', { productId: String(form.product ?? ''), quantity: Number(form.quantity), plannedFor: String(form.day ?? '') });
    const problem = result.ok ? '' : (MESSAGES[result.problem as keyof typeof MESSAGES] ?? 'Not planned.');
    return c.redirect(result.ok ? '/kitchen?done=Batch%20planned.' : `/kitchen?problem=${encodeURIComponent(problem)}`, 303);
  });

  return app;
}
