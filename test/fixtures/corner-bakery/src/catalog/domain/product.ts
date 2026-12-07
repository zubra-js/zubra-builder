import { fail, ok, type Result } from '../../shared/domain/result.ts';

export interface NewProduct {
  name: string;
  slug: string;
  priceMinor: number;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function checkProduct(input: NewProduct): Result<NewProduct> {
  if (!input.name.trim()) return fail('name-missing');
  if (!SLUG.test(input.slug)) return fail('slug-bad');
  if (!Number.isInteger(input.priceMinor) || input.priceMinor <= 0) return fail('price-bad');
  return ok({ ...input, name: input.name.trim() });
}

export function checkQuantity(quantity: number): Result<number> {
  return Number.isInteger(quantity) && quantity > 0 && quantity <= 48 ? ok(quantity) : fail('quantity-bad');
}
