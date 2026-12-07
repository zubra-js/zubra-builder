// Builds every feature's Deps from the storage doors (adapters.ts), and wires the features to each
// other: orders finds customers and empties baskets, reports reads orders, and a ready order
// queues a reminder.
import { sqliteActivityLog, systemClock, transactionOn, type Database } from './shared/adapters.ts';
import type { SharedDeps } from './shared/index.ts';
import { sqliteAccessStore, sqliteAccountStore, scryptPasswords } from './accounts/adapters.ts';
import { sqliteCartStore, sqliteProductStore } from './catalog/adapters.ts';
import { sqliteCustomerStore } from './customers/adapters.ts';
import { plainPdfReceipts, sqliteOrderStore } from './orders/adapters.ts';
import { sqliteKitchenStore } from './kitchen/adapters.ts';
import { sqliteReminderStore, textNotices } from './reminders/adapters.ts';
import type { AccountsDeps } from './accounts/index.ts';
import { cartLines, removeFromCart, type CatalogDeps } from './catalog/index.ts';
import { findOrAddCustomer, type CustomersDeps } from './customers/index.ts';
import { ordersBetween, type OrdersDeps } from './orders/index.ts';
import type { KitchenDeps } from './kitchen/index.ts';
import type { ReportsDeps } from './reports/index.ts';
import { noteOrderReady, type RemindersDeps } from './reminders/index.ts';

export interface Services {
  accounts: AccountsDeps;
  catalog: CatalogDeps;
  customers: CustomersDeps;
  orders: OrdersDeps;
  kitchen: KitchenDeps;
  reports: ReportsDeps;
  reminders: RemindersDeps;
}

export function createServices(db: Database, settings: { noticeSecret: string }): Services {
  const shared: SharedDeps = {
    clock: systemClock(),
    transact: transactionOn(db),
    activity: sqliteActivityLog(db),
    access: sqliteAccessStore(db),
  };

  const accounts: AccountsDeps = { ...shared, accounts: sqliteAccountStore(db), passwords: scryptPasswords() };
  const catalog: CatalogDeps = { ...shared, products: sqliteProductStore(db), carts: sqliteCartStore(db) };
  const customers: CustomersDeps = { ...shared, customers: sqliteCustomerStore(db) };
  const kitchen: KitchenDeps = { ...shared, kitchen: sqliteKitchenStore(db) };
  const reminders: RemindersDeps = {
    ...shared,
    reminders: sqliteReminderStore(db),
    notices: textNotices({ secret: settings.noticeSecret, endpoint: 'https://messages.example/send' }),
  };

  const orders: OrdersDeps = {
    ...shared,
    orders: sqliteOrderStore(db),
    receipts: plainPdfReceipts(),
    findOrAddCustomer: (who) => findOrAddCustomer(customers, who),
    basket: (cartId) => cartLines(catalog, cartId),
    emptyBasket: (cartId) => {
      for (const line of cartLines(catalog, cartId)) removeFromCart(catalog, 'system', { cartId, productId: line.productId });
    },
    onOrderReady: (order) => {
      noteOrderReady(reminders, 'system', order);
    },
  };

  const reports: ReportsDeps = {
    access: shared.access,
    ordersBetween: (from, to) => ordersBetween(orders, { from, to }),
  };

  return { accounts, catalog, customers, orders, kitchen, reports, reminders };
}
