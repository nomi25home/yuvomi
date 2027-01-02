// Displays: an administrator can switch on creating calendar events from a
// paired wall tablet (#4280). Off by default, same shape as show_screensaver
// (migration 244): a plain boolean column on the display's own account row.
// Guarded like 312/314: a second run on a drifted database must not fail.
export default {
  version: 336,
  description: 'Displays: an administrator can switch on creating calendar events for a chosen person (#4280)',
  up(database: import('../authorize/index.ts').Database) {
    const columns = database.prepare('PRAGMA table_info(display_accounts)').all() as { name: string }[];
    if (!columns.some((c) => c.name === 'can_create_calendar_event')) {
      database.exec('ALTER TABLE display_accounts ADD COLUMN can_create_calendar_event INTEGER NOT NULL DEFAULT 0 CHECK(can_create_calendar_event IN (0, 1))');
    }
  },
};
