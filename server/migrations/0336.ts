// Displays: an administrator can switch on creating calendar events from a
// paired wall tablet (#4280). Off by default, same shape as show_screensaver
// (migration 244): a plain boolean column on the display's own account row.
export default {
  version: 336,
  description: 'Displays: an administrator can switch on creating calendar events for a chosen person (#4280)',
  up: `
    ALTER TABLE display_accounts ADD COLUMN can_create_calendar_event INTEGER NOT NULL DEFAULT 0 CHECK(can_create_calendar_event IN (0, 1));
  `,
};
