import { scryptSync, timingSafeEqual } from 'node:crypto';
import type { PasswordCheck } from '../application/ports.ts';

/** Hashes look like `salt:hex`. */
export function scryptPasswords(): PasswordCheck {
  return {
    matches(password, hash) {
      const [salt, hex] = hash.split(':');
      if (!salt || !hex) return false;
      const expected = Buffer.from(hex, 'hex');
      const actual = scryptSync(password, salt, expected.length);
      return timingSafeEqual(actual, expected);
    },
  };
}
