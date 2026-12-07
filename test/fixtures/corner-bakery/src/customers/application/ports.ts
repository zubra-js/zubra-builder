import type { Id, SharedDeps } from '../../shared/index.ts';

export interface CustomerLine {
  id: Id;
  name: string;
  phone: string;
}

export interface CustomerView extends CustomerLine {
  email: string;
  notes: { id: Id; body: string; createdAt: string }[];
}

export interface CustomerStore {
  list(search: string): CustomerLine[];
  get(id: Id): CustomerView | null;
  findByContact(email: string, phone: string): Id | null;
  add(customer: { name: string; email: string; phone: string }): Id;
  update(id: Id, customer: { name: string; email: string; phone: string }): boolean;
  addNote(customerId: Id, body: string, writtenBy: Id): Id;
}

export interface CustomersDeps extends SharedDeps {
  customers: CustomerStore;
}
