import { DatabaseSync } from 'node:sqlite';
import type { Clock, Transact } from '../application/ports.ts';

export type Database = DatabaseSync;

export function openDatabase(path: string): Database {
  const db = new DatabaseSync(path);
  db.exec('pragma journal_mode = wal');
  db.exec('pragma foreign_keys = on');
  return db;
}

export function transactionOn(db: Database): Transact {
  return (work) => {
    db.exec('begin immediate');
    try {
      const value = work();
      db.exec('commit');
      return value;
    } catch (error) {
      db.exec('rollback');
      throw error;
    }
  };
}

export function systemClock(): Clock {
  return { now: () => new Date().toISOString() };
}
