// Customers: the people who order, with notes the counter keeps about them.
export { listCustomers, customerDetails, addCustomer, updateCustomer, addCustomerNote, findOrAddCustomer } from './application/customers.ts';
export type { CustomersDeps, CustomerLine, CustomerView } from './application/ports.ts';
export { customersRoutes } from './api/customers-routes.ts';
