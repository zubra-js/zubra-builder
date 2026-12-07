import { authorize, fail, ok, recordActivity, type Id, type Result } from '../../shared/index.ts';
import { checkCustomer, checkNote, type CustomerInput } from '../domain/customer.ts';
import type { CustomerLine, CustomersDeps, CustomerView } from './ports.ts';

export function listCustomers(deps: CustomersDeps, actorId: Id, input: { search: string }): Result<CustomerLine[]> {
  const allowed = authorize(deps, actorId, 'customers.view');
  return allowed.ok ? ok(deps.customers.list(input.search)) : allowed;
}

export function customerDetails(deps: CustomersDeps, actorId: Id, input: { id: Id }): Result<CustomerView | null> {
  const allowed = authorize(deps, actorId, 'customers.view');
  return allowed.ok ? ok(deps.customers.get(input.id)) : allowed;
}

export function addCustomer(deps: CustomersDeps, actorId: Id, input: CustomerInput): Result<Id> {
  const allowed = authorize(deps, actorId, 'customers.edit');
  if (!allowed.ok) return allowed;
  const checked = checkCustomer(input);
  if (!checked.ok) return checked;
  return deps.transact(() => {
    const id = deps.customers.add(checked.value);
    recordActivity(deps, actorId, 'customers.added', id);
    return ok(id);
  });
}

export function updateCustomer(deps: CustomersDeps, actorId: Id, input: CustomerInput & { id: Id }): Result<true> {
  const allowed = authorize(deps, actorId, 'customers.edit');
  if (!allowed.ok) return allowed;
  const checked = checkCustomer(input);
  if (!checked.ok) return checked;
  return deps.transact(() => {
    if (!deps.customers.update(input.id, checked.value)) return fail('customer-gone');
    recordActivity(deps, actorId, 'customers.changed', input.id);
    return ok(true);
  });
}

export function addCustomerNote(deps: CustomersDeps, actorId: Id, input: { id: Id; body: string }): Result<Id> {
  const allowed = authorize(deps, actorId, 'customers.edit');
  if (!allowed.ok) return allowed;
  const note = checkNote(input.body);
  if (!note.ok) return note;
  return deps.transact(() => {
    const noteId = deps.customers.addNote(input.id, note.value, actorId);
    recordActivity(deps, actorId, 'customers.note-added', input.id);
    return ok(noteId);
  });
}

/** For the shop: the customer with this email or phone, or a new one. Used by orders through services.ts. */
export function findOrAddCustomer(deps: CustomersDeps, input: CustomerInput): Result<Id> {
  const checked = checkCustomer(input);
  if (!checked.ok) return checked;
  const found = deps.customers.findByContact(checked.value.email, checked.value.phone);
  return ok(found ?? deps.customers.add(checked.value));
}
