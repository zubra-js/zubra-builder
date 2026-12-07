import { createHmac } from 'node:crypto';
import type { Notices } from '../application/ports.ts';

/** Sends text messages through the bakery's message gateway; each request is signed with the secret. */
export function textNotices({ secret, endpoint }: { secret: string; endpoint: string }): Notices {
  return {
    async send(phone, text) {
      const body = JSON.stringify({ to: phone, text });
      const signature = createHmac('sha256', secret).update(body).digest('hex');
      const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature': signature }, body });
      return response.ok;
    },
  };
}
