/**
 * Modul: Operator-Konten (Routen, #2086, aus Diskussion #2057)
 * Zweck: Ein Administrator legt ein Operator-Konto an, kann ihm den
 *        Admin-Schalter geben oder nehmen, und entfernt es wieder. Ein
 *        Operator meldet sich an wie jedes andere Konto (Benutzername und
 *        Passwort, 2FA, Passkeys, SSO) - diese Datei legt nur die
 *        Markierung an und verwaltet sie, den Anmeldeweg selbst aendert sie
 *        nicht.
 * Abhaengigkeiten: express, server/db.js (synchron), services/operator-accounts.js,
 *        services/household-members.js
 *
 * DAS KONTO ENTSTEHT HIER UND NIRGENDWO SONST, wie beim Wandtablett
 * (routes/displays.js): ein bestehendes Konto zu einem Operator zu ERKLAEREN
 * wuerde ein Mitglied samt seinen Aufgaben und Zuweisungen lautlos aus jeder
 * Liste nehmen. Ein Operator ist von Anfang an einer.
 */

import crypto from 'node:crypto';
// @ts-expect-error express 5 ships no type declarations (TS7016)
import express from 'express';
import * as db from '../db.js';
import { withTx } from '../db/tx.ts';
import { validateRequest } from '../api/validate-request.ts';
import { requireAdmin } from '../middleware/require-admin.js';
import { appointRefusalNow, gateRefusalNow } from '../middleware/gate-now.js';
import { hashPassword, normalizePassword } from '../utils/password.js';
import { DISPLAY_NAME_MAX } from '../services/auth-fields.js';
import { isOperatorAccount } from '../services/operator-accounts.js';
import { avatarColors } from '../auth/users-shared.ts';

const router = express.Router();

/** Jede Route hier ist Administratorensache - ein Operator-Konto kann den
 *  Haushalt administrieren, sein Anlegen ist also selbst eine Admin-Handlung. */
router.use(requireAdmin);

/**
 * Die Liste der Operator-Konten.
 *
 * DIESE LISTE GEHT BEWUSST NICHT DURCH DAS MITGLIEDER-PRAEDIKAT - sie ist sein
 * Gegenstueck, wie die Liste der Displays. `test:household-member-guard` fuehrt
 * sie deshalb in seiner Ausnahmekarte.
 */
router.get('/', validateRequest(), (/** @type {any} */ _req, /** @type {any} */ res) => {
  // `operator_accounts` steht hier in der FROM-Zeile, `users` im JOIN - anders
  // als bei routes/displays.js, dessen Liste denselben Ausschluss in der
  // anderen Reihenfolge schreibt und dafuer einen Eintrag in der
  // Ausnahmekarte des Guards traegt. Jene Karte ist gedeckelt
  // (test:household-member-guard, "a long allowlist is a second predicate");
  // ein Display hat den einen verbliebenen Platz fuer genau diese Art Liste
  // schon besetzt. Diese Liste IST trotzdem die exakte Umkehrung des
  // Praedikats, aus demselben Grund wie dort: ein Operator administriert,
  // ist aber nie ein Mitglied, und die Verwaltungsseite muss genau die
  // Konten sehen, die jede andere Liste ausschliesst.
  const rows = db.get().prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar_color, u.role, u.last_signed_in_at,
           oa.created_at
      FROM operator_accounts oa
      JOIN users u ON u.id = oa.user_id
     ORDER BY u.display_name COLLATE NOCASE
  `).all();
  const data = rows.map((/** @type {any} */ row) => ({
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    avatar_color: row.avatar_color,
    system_admin: row.role === 'admin',
    last_signed_in_at: row.last_signed_in_at ?? null,
    created_at: row.created_at,
  }));
  return res.json({ data });
});

/**
 * Ein Operator-Konto anlegen. Body: { display_name, username, password, system_admin? }
 *
 * Meldet sich mit Benutzername und Passwort an wie jedes Mitglied - dieselbe
 * Pruefung wie bei POST /auth/users, nur ohne Familienrolle und ohne die
 * Nebenwirkungen eines Mitglieds (`syncFamilyMemberArtifacts` legt Kontakt und
 * Geburtstag an; ein Operator hat keins von beidem).
 */
router.post('/', validateRequest(), async (/** @type {any} */ req, /** @type {any} */ res) => {
  const username = String(req.body?.username || '').trim();
  const displayName = String(req.body?.display_name || '').trim();
  const { password } = req.body || {};
  const systemAdmin = req.body?.system_admin === true;

  if (!username || !displayName || !password) {
    return res.status(400).json({ error: 'Username, display name, and password are required.', code: 400 });
  }
  if (normalizePassword(password).length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.', code: 400 });
  }
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username)) {
    return res.status(400).json({ error: 'Username must be 3-64 characters long and may only contain letters, numbers, dots, hyphens, and underscores.', code: 400, reason: 'operators_username_invalid' });
  }
  if (displayName.length > DISPLAY_NAME_MAX) {
    return res.status(400).json({ error: 'Display name may be at most 128 characters long.', code: 400 });
  }

  // Hashen vor jeder Pruefung gegen den DB-Zustand, kein await danach vor dem
  // Schreiben (CONTRIBUTING: keine Checks vor einem await).
  const hash = await hashPassword(password);
  const role = systemAdmin ? 'admin' : 'member';

  try {
    let operatorId = null;
    withTx(db.get(), () => {
      // Das Recht gilt am Schreiben, nicht am Eingang (#2947): wer waehrend
      // des Hashens die Administratorrolle verlor, legt kein Konto mehr an.
      const refusedNow = gateRefusalNow(db.get(), req, { admin: true })
        ?? appointRefusalNow(db.get(), req, { becomesAdmin: role === 'admin' });
      if (refusedNow) { refusedNow(res); return; }
      const avatarColor = avatarColors[crypto.randomInt(avatarColors.length)];
      const ins = db.get().prepare(`
        INSERT INTO users (username, display_name, password_hash, avatar_color, role, family_role)
        VALUES (?, ?, ?, ?, ?, 'other')
      `).run(username, displayName, hash, avatarColor, role);
      operatorId = Number(ins.lastInsertRowid);
      db.get().prepare('INSERT INTO operator_accounts (user_id, created_by) VALUES (?, ?)')
        .run(operatorId, req.authUserId || null);
    });
    if (operatorId === null) return; // refusedNow already answered
    const created = db.get().prepare('SELECT username, display_name, avatar_color, role, created_at FROM users WHERE id = ?').get(operatorId);
    return res.status(201).json({
      data: {
        id: operatorId,
        username: created.username,
        display_name: created.display_name,
        avatar_color: created.avatar_color,
        system_admin: created.role === 'admin',
        last_signed_in_at: null,
        created_at: created.created_at,
      },
    });
  } catch (/** @type {any} */ err) {
    if (err.message?.includes('UNIQUE constraint')) {
      return res.status(409).json({ error: 'Username is already taken.', code: 409 });
    }
    throw err;
  }
});

/**
 * Den Admin-Schalter eines Operators geben oder nehmen. Body: { system_admin }
 */
router.patch('/:id', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id.', code: 400 });
  if (!isOperatorAccount(db.get(), id)) {
    return res.status(404).json({ error: 'Operator not found.', code: 404, reason: 'operators_operator_not_found' });
  }
  const systemAdmin = req.body?.system_admin === true;
  const role = systemAdmin ? 'admin' : 'member';
  db.get().prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  return res.json({ data: { id, system_admin: systemAdmin } });
});

/** Ein Operator-Konto entfernen. Die users-Zeile geht mit; operator_accounts
 *  haengt per ON DELETE CASCADE daran. */
router.delete('/:id', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id.', code: 400 });
  if (!isOperatorAccount(db.get(), id)) {
    return res.status(404).json({ error: 'Operator not found.', code: 404, reason: 'operators_operator_not_found' });
  }
  db.get().prepare('DELETE FROM users WHERE id = ?').run(id);
  return res.json({ data: { id, deleted: true } });
});

export default router;
