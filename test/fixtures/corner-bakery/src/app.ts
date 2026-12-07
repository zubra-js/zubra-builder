// The bakery's web app: pages (the router), the forms they send (Hono), the receipt download and
// /healthz. Pages reach the features only through the facades `context()` builds here, one per feature.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { createZubra } from '@zubra/server';
import { createRouter } from '@zubra/router';
import { createServices } from './services.ts';
import { sendResponse, toRequest, type Database } from './shared/adapters.ts';
import { formatMinor, type Actor } from './shared/index.ts';
import { accountsRoutes, actorFromSession } from './accounts/index.ts';
import { cartLines, catalogRoutes, listProducts, productBySlug } from './catalog/index.ts';
import { customerDetails, customersRoutes, listCustomers } from './customers/index.ts';
import { listOrders, orderDetails, ordersRoutes } from './orders/index.ts';
import { kitchenQueue, kitchenRoutes } from './kitchen/index.ts';
import { salesByDay } from './reports/index.ts';

class SignInNeeded extends Error {}

const cookieIn = (header: string | null, name: string) =>
  header?.split(/;\s*/).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);

export async function createApp(db: Database, settings: { noticeSecret: string }) {
  const services = createServices(db, settings);
  const actorOf = async (c: Context): Promise<Actor> => actorFromSession(services.accounts, getCookie(c, 'session'));

  const zubra = createZubra({ components: 'src', inline: false });
  const router = await createRouter({
    zubra,
    components: 'src',
    lang: 'en-GB',
    onError: (error: unknown, request: Request) => {
      if (!(error instanceof SignInNeeded)) console.error(request.url, error);
    },
    context: ({ request }: { request: Request }) => {
      const cookies = request.headers.get('cookie');
      const actor = actorFromSession(services.accounts, cookieIn(cookies, 'session'));
      const actorId = actor?.id ?? 'anyone';
      const permissions = actor ? services.accounts.access.permissionsOf(actor.id) : new Set<string>();
      const cartId = cookieIn(cookies, 'cart') ?? '';
      return {
        actor,
        cartId,
        guard() {
          if (!actor) throw new SignInNeeded();
        },
        can: {
          editOrders: permissions.has('orders.edit'),
          refund: permissions.has('orders.refund'),
          editCustomers: permissions.has('customers.edit'),
          editCatalog: permissions.has('catalog.edit'),
          bake: permissions.has('kitchen.work'),
          viewReports: permissions.has('reports.view'),
        },
        catalog: {
          list: () => listProducts(services.catalog).map((product) => ({ ...product, price: formatMinor(product.priceMinor) })),
          product: (slug: string) => productBySlug(services.catalog, slug),
          cart: () => cartLines(services.catalog, cartId),
          basketCount: () => cartLines(services.catalog, cartId).reduce((count, line) => count + line.quantity, 0),
        },
        customers: {
          list: (search: string) => {
            const result = listCustomers(services.customers, actorId, { search });
            return result.ok ? result.value : [];
          },
          details: (id: string) => {
            const result = customerDetails(services.customers, actorId, { id });
            return result.ok ? result.value : null;
          },
        },
        orders: {
          list: (day: string) => {
            const result = listOrders(services.orders, actorId, { day });
            return result.ok ? result.value.map((order) => ({ ...order, total: formatMinor(order.totalMinor) })) : [];
          },
          details: (id: string) => {
            const result = orderDetails(services.orders, actorId, { id });
            return result.ok ? result.value : null;
          },
        },
        kitchen: {
          queue: (day: string) => {
            const result = kitchenQueue(services.kitchen, actorId, { day });
            return result.ok ? result.value : [];
          },
        },
        reports: {
          salesByDay: (from: string, to: string) => {
            const result = salesByDay(services.reports, actorId, { from, to });
            return result.ok ? result.value.map((day) => ({ ...day, total: formatMinor(day.totalMinor) })) : [];
          },
        },
      };
    },
  });

  // Every form post, and the receipt download, by feature.
  const forms = new Hono();
  forms.route('/', accountsRoutes({ deps: services.accounts, actorOf }));
  forms.route('/', catalogRoutes({ deps: services.catalog, actorOf }));
  forms.route('/', customersRoutes({ deps: services.customers, actorOf }));
  forms.route('/', ordersRoutes({ deps: services.orders, actorOf }));
  forms.route('/', kitchenRoutes({ deps: services.kitchen, actorOf }));
  // reportsRoutes (the sales CSV) is not mounted yet: the numbers are still being checked.

  const site = new Hono();
  site.get('/healthz', (c) => c.text('ok'));
  site.route('/', forms);

  async function listener(req: IncomingMessage, res: ServerResponse) {
    if (zubra.handle(req, res)) return;
    const path = (req.url ?? '/').split('?')[0];
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) {
        res.writeHead(403).end('Forbidden');
        return;
      }
    }
    if (req.method !== 'GET' || path === '/healthz' || path.endsWith('.pdf')) {
      const response = await site.fetch(toRequest(req));
      if (response.status !== 404) return sendResponse(res, response);
    }
    if (await router.handle(req, res)) return;
    await router.notFound(req, res);
  }

  return { listener };
}
