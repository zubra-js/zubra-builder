/** Money is whole pennies: 350 is 3.50. */
export type Minor = number;

export function formatMinor(minor: Minor): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function sumMinor(values: Minor[]): Minor {
  return values.reduce((total, value) => total + value, 0);
}
