/** A price in a small rounded tag, written as a JSX component. "was" shows the old price struck out. */
export default function PriceTag({ price = "0.00", was = "" }) {
  return (
    <span class="price-tag">
      {was ? <s>{was}</s> : null}
      <strong>{price}</strong>
    </span>
  )
}
