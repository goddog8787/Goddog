import { AsyncLocalStorage } from 'node:async_hooks';

interface Database {
  exec(query: string, ...bindings: string[]): Iterable<Record<string, string>>;
}

export const requestDatabase = new AsyncLocalStorage<Database>();

// Render uses process memory. The Worker supplies its Durable Object's SQLite database per request.
export function recordStore<T>(collection: string) {
  const memory = new Map<string, T>();
  return {
    get(id: string): T | undefined {
      const db = requestDatabase.getStore();
      if (!db) return memory.get(id);
      for (const row of db.exec('SELECT value FROM records WHERE collection = ? AND id = ?', collection, id)) {
        return JSON.parse(row.value);
      }
    },
    set(id: string, value: T) {
      const db = requestDatabase.getStore();
      if (!db) { memory.set(id, value); return; }
      db.exec('INSERT OR REPLACE INTO records(collection, id, value) VALUES(?, ?, ?)', collection, id, JSON.stringify(value));
    },
    values(): T[] {
      const db = requestDatabase.getStore();
      if (!db) return Array.from(memory.values());
      return Array.from(db.exec('SELECT value FROM records WHERE collection = ?', collection), row => JSON.parse(row.value));
    },
  };
}
