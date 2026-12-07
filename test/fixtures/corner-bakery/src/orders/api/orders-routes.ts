import { Hono } from 'hono';
import { bindForms, type FormOptions } from '../../shared/index.ts';
import { addOrderLine, cancelOrder, markPaid, markReady, placeOrder, receiptFor } from '../application/orders.ts';
import type { OrdersDeps } from '../application/ports.ts';

const MESSAGES = {
  'basket-empty': 'Your basket is empty.',
  'pickup-bad': 'Choose a pick-up day.',
  'pickup-past': 'Choose a pick-up day from today on.',
  'name-missing': 'Tell us your name.',
  'contact-missing': 'Give us a phone number so we can tell you when it\'s ready.',
  'order-gone': 'That order was removed.',
  'order-cancelled': 'That order was cancelled.',
  'already-ready': 'That order is already ready.',
  'still-baking': 'Some of it is still in the oven.',
  'too-late-to-cancel': 'The kitchen has started on it; it can\'t be cancelled now.',
  'quantity-bad': 'Choose how many.',
  'not-allowed': 'You can\'t change orders.',
};

export function ordersRoutes({ deps, actorOf }: { deps: OrdersDeps; actorOf: FormOptions['actorOf'] }) {
  const app = new Hono();
  const { post } = bindForms(app, { actorOf, messages: MESSAGES });

  post('/shop/orders', (actorId, form) => placeOrder(deps, actorId, { cartId: form.cart ?? '', name: form.name ?? '', phone: form.phone ?? '', pickup: form.pickup ?? '' }), {
    done: '/shop/thanks',
    back: '/shop/cart',
    message: 'Order placed.',
  });

  post('/orders/:id/ready', (actorId, _form, params) => markReady(deps, actorId, { id: params.id }), {
    done: (params) => `/orders/${params.id}`,
    back: (params) => `/orders/${params.id}`,
    message: 'Marked as ready. The customer will get a message.',
  });

  post('/orders/:id/cancel', (actorId, _form, params) => cancelOrder(deps, actorId, { id: params.id }), {
    done: '/orders',
    back: (params) => `/orders/${params.id}`,
    message: 'Order cancelled.',
  });

  post('/orders/:id/lines', (actorId, form, params) => addOrderLine(deps, actorId, { id: params.id, productId: form.product ?? '', quantity: Number(form.quantity), priceMinor: Number(form.price) }), {
    done: (params) => `/orders/${params.id}`,
    back: (params) => `/orders/${params.id}`,
    message: 'Added.',
  });

  app.post('/orders/:id/paid', async (c) => {
    const actor = await actorOf(c);
    const id = c.req.param('id');
    const result = markPaid(deps, actor?.id ?? 'anyone', { id });
    return c.redirect(`/orders/${id}?${result.ok ? 'done=Paid.' : 'problem=Not%20saved.'}`, 303);
  });

  // The receipt, as a PDF the counter can print or email.
  app.get('/orders/:id/receipt.pdf', async (c) => {
    const actor = await actorOf(c);
    const result = receiptFor(deps, actor?.id ?? 'anyone', { id: c.req.param('id') });
    if (!result.ok) return c.notFound();
    return c.body(result.value, 200, {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="receipt-${c.req.param('id')}.pdf"`,
    });
  });

  return app;
}
