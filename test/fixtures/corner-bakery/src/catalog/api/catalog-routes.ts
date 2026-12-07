import { Hono } from 'hono';
import { bindForms, type FormOptions } from '../../shared/index.ts';
import { addProduct, addToCart, hideProduct, removeFromCart } from '../application/catalog.ts';
import type { CatalogDeps } from '../application/ports.ts';

const MESSAGES = {
  'quantity-bad': 'Choose between 1 and 48.',
  'product-gone': 'That isn\'t on sale any more.',
  'name-missing': 'Give it a name.',
  'slug-bad': 'Use lowercase letters, numbers and dashes for the web name.',
  'price-bad': 'Enter a price above zero.',
  'not-allowed': 'You can\'t change the shop.',
};

export function catalogRoutes({ deps, actorOf }: { deps: CatalogDeps; actorOf: FormOptions['actorOf'] }) {
  const app = new Hono();
  const { post } = bindForms(app, { actorOf, messages: MESSAGES });

  post('/shop/cart/add', (actorId, form) => addToCart(deps, actorId, { cartId: form.cart ?? '', slug: form.slug ?? '', quantity: Number(form.quantity) }), {
    done: '/shop/cart',
    back: (params) => `/shop/${params.slug ?? ''}`,
    message: 'Added to your basket.',
  });

  post('/shop/cart/remove', (actorId, form) => removeFromCart(deps, actorId, { cartId: form.cart ?? '', productId: form.product ?? '' }), {
    done: '/shop/cart',
    back: '/shop/cart',
    message: 'Taken out.',
  });

  // Staff add and hide products from the shop pages; written out by hand before bindForms existed.
  app.post('/catalog/products', async (c) => {
    const actor = await actorOf(c);
    const form = await c.req.parseBody();
    const result = addProduct(deps, actor?.id ?? 'anyone', { name: String(form.name ?? ''), slug: String(form.slug ?? ''), priceMinor: Number(form.price) });
    return c.redirect(result.ok ? '/shop?done=Added.' : `/shop?problem=${encodeURIComponent(MESSAGES[result.problem as keyof typeof MESSAGES] ?? 'Not added.')}`, 303);
  });

  app.post('/catalog/products/:slug/hide', async (c) => {
    const actor = await actorOf(c);
    const result = hideProduct(deps, actor?.id ?? 'anyone', { slug: c.req.param('slug') });
    return c.redirect(result.ok ? '/shop?done=Hidden.' : '/shop?problem=Not%20hidden.', 303);
  });

  return app;
}
