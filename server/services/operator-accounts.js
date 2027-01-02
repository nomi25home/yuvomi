/**
 * Modul: Operator-Konten (#2086, aus Diskussion #2057)
 * Zweck: Die eine Markierung "diese users-Zeile ist ein Operator" - ein Konto,
 *        das den Haushalt administriert, ohne eines seiner Mitglieder zu sein.
 * Abhaengigkeiten: keine eigene DB-Verbindung; der Aufrufer reicht `db` durch.
 *
 * EIN OPERATOR IST EIN NORMALES KONTO MIT EINER MARKIERUNG, KEIN ZWEITER
 * ANMELDEWEG. Anders als das Wandtablett (services/display-accounts.js) meldet
 * sich ein Operator mit Benutzername und Passwort an wie jedes Mitglied -
 * dafuer gibt es #672, 2FA, Passkeys und SSO schon, und keines davon muesste
 * einen Operator je unterscheiden. Die einzige Frage, die dieses Modul
 * beantwortet, ist dieselbe wie bei `isDisplayAccount()`: gehoert diese Zeile
 * zu der einen Markierungstabelle. Die Ausnahme aus den Mitgliederlisten
 * lebt, wie beim Display, in `household-members.js` - zwei Antworten auf
 * dieselbe Frage an zwei Orten waeren die zweite Wahrheit, gegen die jenes
 * Modul gebaut ist.
 */

/**
 * Ist diese users-Zeile ein Operator?
 * @param {any} db
 * @param {number} userId
 */
export function isOperatorAccount(db, userId) {
  return Boolean(db.prepare('SELECT 1 FROM operator_accounts WHERE user_id = ?').get(userId));
}

// Die Liste der Operator-Konten selbst steht NICHT hier, sondern in
// routes/operators.js (GET /): sie ist das Gegenstueck des Mitgliederpraedikats
// und gehoert damit in die Ausnahmekarte des Guards an der Stelle, die sie
// auch anzeigt - derselbe Grund, aus dem routes/displays.js seine Liste selbst
// schreibt statt services/display-accounts.js.
