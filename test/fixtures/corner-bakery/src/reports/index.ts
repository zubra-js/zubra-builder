// Reports: sales by day, on a page and as a CSV file. No rules and no storage of its own: it reads
// orders through services.ts. Its routes (the CSV) are not mounted in app.ts yet.
export { salesByDay, salesCsv } from './application/sales-report.ts';
export type { ReportsDeps, DayTotal } from './application/sales-report.ts';
export { reportsRoutes } from './api/reports-routes.ts';
