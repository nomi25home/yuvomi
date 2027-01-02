// An operator account: a `users` row that administers the household but is
// never one of its members (#2086, from Discussion #2057).
//
// `operator_accounts`: the marker table, the same shape as `display_accounts`
// (Migration 215) - the one thing this table answers is "which users row is
// an operator", everything else about the account (name, password, the admin
// flag) stays where every other account keeps it.
//
// `last_signed_in_at` on `users`: when the row last completed a sign-in, for
// every account, not only operators - an operator with nobody watching it is
// exactly the case that asked for it. Guarded like migration 312: a second
// run on a drifted database must not fail.
export default {
    version: 336,
    description: 'Operator accounts: an administrator who is never a household member (#2086)',
    up(database: import('../authorize/index.ts').Database) {
      database.exec(`
        CREATE TABLE IF NOT EXISTS operator_accounts (
          user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );
      `);
      const columns = database.prepare('PRAGMA table_info(users)').all() as { name: string }[];
      if (!columns.some((c) => c.name === 'last_signed_in_at')) {
        database.exec('ALTER TABLE users ADD COLUMN last_signed_in_at TEXT');
      }
    },
  };
