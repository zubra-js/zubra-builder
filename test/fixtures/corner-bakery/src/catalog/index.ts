// Catalog: what the shop sells, and the basket. The shop's pages have their own frame (ui/shop-layout.zb).
export { listProducts, productBySlug, cartLines, addToCart, removeFromCart, addProduct, hideProduct } from './application/catalog.ts';
export type { CatalogDeps, ProductView, CartLine } from './application/ports.ts';
export { catalogRoutes } from './api/catalog-routes.ts';
