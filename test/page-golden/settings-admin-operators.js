/**
 * Golden master page: the settings sheet /settings/admin/operators (test/test-page-golden.js runs it)
 * Purpose: operator accounts (#2086): the seed operator, an empty household and a failed read,
 *          plus the delete confirmation. One file per sheet of SETTINGS_LEAVES; how the sheets
 *          are drawn: test/settings-golden.js.
 */
import { settingsSheet, widths, failing, answering } from '../settings-golden.js';
import { OPERATORS } from '../settings-golden-stubs.js';

/** Position in the Phase 4 plan: the suite draws and the seeds run in this order. */
export const order = 68;

/** @type {import('../page-golden-pages.js').PageSpec} */
export const spec = settingsSheet('/settings/admin/operators', {
  ...widths(),
  'member': { role: 'member' },
  'admin-empty': { role: 'admin', stubs: answering('/operators', { data: [] }) },
  'admin-error': { role: 'admin', stubs: failing('/operators') },
  'admin-delete': { role: 'admin', actions: ['[data-operator-delete]'] },
}, OPERATORS);
