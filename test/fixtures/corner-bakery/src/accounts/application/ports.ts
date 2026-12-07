import type { Id, SharedDeps } from '../../shared/index.ts';

export interface StaffRecord {
  id: Id;
  email: string;
  displayName: string;
  passwordHash: string;
}

export interface AccountStore {
  staffByEmail(email: string): StaffRecord | null;
  staffBySession(sessionId: Id): StaffRecord | null;
  openSession(staffId: Id, expiresAt: string): Id;
  closeSession(sessionId: Id): void;
}

export interface PasswordCheck {
  matches(password: string, hash: string): boolean;
}

export interface AccountsDeps extends SharedDeps {
  accounts: AccountStore;
  passwords: PasswordCheck;
}
