import { Hono } from 'hono';
import type { FormOptions } from '../../shared/index.ts';
import { salesCsv, type ReportsDeps } from '../application/sales-report.ts';

export function reportsRoutes({ deps, actorOf }: { deps: ReportsDeps; actorOf: FormOptions['actorOf'] }) {
  const app = new Hono();

  // Sales by day as a spreadsheet file.
  app.get('/reports/sales.csv', async (c) => {
    const actor = await actorOf(c);
    const from = c.req.query('from') ?? '';
    const to = c.req.query('to') ?? '';
    const result = salesCsv(deps, actor?.id ?? 'anyone', { from, to });
    if (!result.ok) return c.text('Not allowed', 403);
    return c.body(result.value, 200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="sales-${from}-to-${to}.csv"`,
    });
  });

  return app;
}
