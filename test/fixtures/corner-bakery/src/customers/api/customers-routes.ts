import { Hono } from 'hono';
import { bindForms, type FormOptions } from '../../shared/index.ts';
import { addCustomer, addCustomerNote, updateCustomer } from '../application/customers.ts';
import type { CustomersDeps } from '../application/ports.ts';

const MESSAGES = {
  'name-missing': 'Give the customer a name.',
  'email-bad': 'That email address doesn\'t look right.',
  'contact-missing': 'Add an email or a phone number.',
  'customer-gone': 'That customer was removed.',
  'note-empty': 'Write something in the note.',
  'note-long': 'Keep notes under 2,000 characters.',
  'not-allowed': 'You can\'t change customers.',
};

export function customersRoutes({ deps, actorOf }: { deps: CustomersDeps; actorOf: FormOptions['actorOf'] }) {
  const app = new Hono();
  const { post } = bindForms(app, { actorOf, messages: MESSAGES });

  post('/customers', (actorId, form) => addCustomer(deps, actorId, { name: form.name ?? '', email: form.email ?? '', phone: form.phone ?? '' }), {
    done: '/customers',
    back: '/customers',
    message: 'Customer added.',
  });

  post('/customers/:id', (actorId, form, params) => updateCustomer(deps, actorId, { id: params.id, name: form.name ?? '', email: form.email ?? '', phone: form.phone ?? '' }), {
    done: (params) => `/customers/${params.id}`,
    back: (params) => `/customers/${params.id}`,
    message: 'Saved.',
  });

  app.post('/customers/:id/notes', async (c) => {
    const actor = await actorOf(c);
    const id = c.req.param('id');
    const form = await c.req.parseBody();
    const result = addCustomerNote(deps, actor?.id ?? 'anyone', { id, body: String(form.body ?? '') });
    const message = result.ok ? 'done=Note%20added.' : `problem=${encodeURIComponent(MESSAGES[result.problem as keyof typeof MESSAGES] ?? 'Not saved.')}`;
    return c.redirect(`/customers/${id}?${message}`, 303);
  });

  return app;
}
