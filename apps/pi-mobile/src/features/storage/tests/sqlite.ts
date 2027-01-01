import { Database, type SQLQueryBindings } from 'bun:sqlite';
import { afterEach, beforeEach, mock } from 'bun:test';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { LocalStore } from '../../../persistence';

// Only the native bridge is replaced. Exercise the schema, triggers, transactions and file reopen with real SQLite.
let directory: string;
export let sqlite: Database;
await mock.module('expo-sqlite', () => ({
  openDatabaseSync(name: string) {
    const db = new Database(join(directory, name), { create: true, strict: true });
    sqlite = db;
    const query = (sql: string) => db.query<unknown, SQLQueryBindings[]>(sql);
    return {
      execSync: (sql: string) => db.exec(sql),
      runSync: (sql: string, ...args: SQLQueryBindings[]) => query(sql).run(...args),
      getFirstSync: (sql: string, ...args: SQLQueryBindings[]) => query(sql).get(...args),
      getAllSync: (sql: string, ...args: SQLQueryBindings[]) => query(sql).all(...args),
      withTransactionSync: (task: () => void) => db.transaction(task)(),
      closeSync: () => db.close(),
    };
  },
  deleteDatabaseSync: (name: string) => unlinkSync(join(directory, name)),
}));
export const { openStore, eraseStore } = await import('../index');


export function useTestStorage() {
  const stores: LocalStore[] = [];
  beforeEach(() => {
    directory = mkdtempSync(join(import.meta.dir, '.test-sqlite-'));
  });

  afterEach(() => {
    for (const store of stores) store.close();
    stores.length = 0;
    rmSync(directory, { recursive: true });
  });
  return { stores };
}
