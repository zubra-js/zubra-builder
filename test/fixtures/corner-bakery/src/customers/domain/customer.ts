import { fail, ok, type Result } from '../../shared/domain/result.ts';

export interface CustomerInput {
  name: string;
  email: string;
  phone: string;
}

export function checkCustomer(input: CustomerInput): Result<CustomerInput> {
  const name = input.name.trim();
  if (!name) return fail('name-missing');
  const email = input.email.trim().toLowerCase();
  if (email && !email.includes('@')) return fail('email-bad');
  const phone = input.phone.replace(/[^\d+]/g, '');
  if (!email && !phone) return fail('contact-missing');
  return ok({ name, email, phone });
}

export function checkNote(body: string): Result<string> {
  const text = body.trim();
  if (!text) return fail('note-empty');
  return text.length > 2000 ? fail('note-long') : ok(text);
}
