import { authorize, fail, ok, recordActivity, type Id, type Result } from '../../shared/index.ts';
import { checkProduct, checkQuantity } from '../domain/product.ts';
import type { CatalogDeps, CartLine, ProductView } from './ports.ts';

export function listProducts(deps: CatalogDeps): ProductView[] {
  return deps.products.listed();
}

export function productBySlug(deps: CatalogDeps, slug: string): ProductView | null {
  return deps.products.bySlug(slug);
}

export function cartLines(deps: CatalogDeps, cartId: Id): CartLine[] {
  return deps.carts.lines(cartId);
}

export function addToCart(deps: CatalogDeps, _actorId: Id, input: { cartId: Id; slug: string; quantity: number }): Result<true> {
  const quantity = checkQuantity(input.quantity);
  if (!quantity.ok) return quantity;
  const product = deps.products.bySlug(input.slug);
  if (!product) return fail('product-gone');
  deps.carts.add(input.cartId, product.id, quantity.value);
  return ok(true);
}

export function removeFromCart(deps: CatalogDeps, _actorId: Id, input: { cartId: Id; productId: Id }): Result<true> {
  deps.carts.remove(input.cartId, input.productId);
  return ok(true);
}

export function addProduct(deps: CatalogDeps, actorId: Id, input: { name: string; slug: string; priceMinor: number }): Result<Id> {
  const allowed = authorize(deps, actorId, 'catalog.edit');
  if (!allowed.ok) return allowed;
  const checked = checkProduct(input);
  if (!checked.ok) return checked;
  return deps.transact(() => {
    const id = deps.products.add(checked.value);
    recordActivity(deps, actorId, 'catalog.product-added', id);
    return ok(id);
  });
}

export function hideProduct(deps: CatalogDeps, actorId: Id, input: { slug: string }): Result<true> {
  const allowed = authorize(deps, actorId, 'catalog.edit');
  if (!allowed.ok) return allowed;
  return deps.transact(() => {
    if (!deps.products.hide(input.slug)) return fail('product-gone');
    recordActivity(deps, actorId, 'catalog.product-hidden');
    return ok(true);
  });
}
