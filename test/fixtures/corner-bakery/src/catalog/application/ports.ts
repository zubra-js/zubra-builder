import type { Id, Minor, SharedDeps } from '../../shared/index.ts';

export interface ProductView {
  id: Id;
  slug: string;
  name: string;
  description: string;
  priceMinor: Minor;
}

export interface CartLine {
  productId: Id;
  name: string;
  quantity: number;
  priceMinor: Minor;
}

export interface ProductStore {
  listed(): ProductView[];
  bySlug(slug: string): ProductView | null;
  add(product: { name: string; slug: string; priceMinor: Minor }): Id;
  hide(slug: string): boolean;
}

export interface CartStore {
  lines(cartId: Id): CartLine[];
  add(cartId: Id, productId: Id, quantity: number): void;
  remove(cartId: Id, productId: Id): void;
}

export interface CatalogDeps extends SharedDeps {
  products: ProductStore;
  carts: CartStore;
}
