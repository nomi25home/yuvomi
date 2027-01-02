/**
 * Einstellungen: Operatoren (#2086)
 *
 * Ein Operator-Konto verwaltet den Haushalt, ohne eines seiner Mitglieder zu
 * sein - wie das Wandtablett (admin-displays.ts) ein eigenes, nicht ein
 * Mitgliedskonto, aber mit Benutzername und Passwort statt Kopplung. Die
 * Seite ist bewusst duenn: das Konto entsteht, wird gesehen und verschwindet
 * wieder, der Rest (Ausschluss aus jeder Personenliste) liegt im Server
 * (server/services/household-members.js).
 */

import { html } from 'lit-html';
import { api } from '/api.js';
import { t } from '/i18n.js';
import { confirmModal } from '/components/modal/index.ts';
import { refocusAfterRender } from '/components/dialog-focus.ts';
import { constraintErrors, reportFieldErrors } from '/components/form-feedback.ts';
import { createRetryState, settingRowTemplate, settingSwitchRowTemplate } from '/settings/components.ts';
import { dateTimeText } from '/utils/date-format.ts';
import { errorSentence, loadErrorSentence } from '/utils/friendly-error.ts';
import { REQUIRED_MARK } from '/utils/html.ts';
import { draw, foreign } from '/utils/lit-draw.ts';
import { reloadAfterSave } from '/utils/reload-after-save.ts';
import { showToast } from '/utils/toast-show.ts';

type Operator = {
  id: number;
  username: string;
  display_name: string;
  system_admin: boolean;
  last_signed_in_at?: string | null;
};

function lastSignedInText(operator: Operator) {
  return operator.last_signed_in_at
    ? t('settings.lastSignedInLabel', { when: dateTimeText(operator.last_signed_in_at) })
    : t('settings.neverSignedIn');
}

function renderOperator(operator: Operator) {
  return html`
    <li class="settings-card" data-operator="${operator.id}">
      <h2 class="settings-card__title">${operator.display_name}</h2>
      <p class="form-hint">${operator.username}</p>
      <p class="form-hint" data-operator-last-signed-in="${operator.id}">${lastSignedInText(operator)}</p>
      <div class="row-divided settings-group">
        ${settingSwitchRowTemplate({
          label: t('settings.systemAdminLabel'),
          checked: operator.system_admin === true,
          icon: 'shield-check',
          description: t('settings.systemAdminHint'),
          descriptionId: `operator-admin-hint-${operator.id}`,
          attrs: { id: `operator-admin-${operator.id}`, 'data-operator-admin': operator.id },
        })}
      </div>
      <div class="settings-actions">
        <button type="button" class="btn btn--ghost btn--sm" data-operator-delete="${operator.id}"
                data-name="${operator.display_name}">
          ${t('settings.displayDelete')}
        </button>
      </div>
    </li>`;
}

function renderList(container: HTMLElement, operators: Operator[]) {
  const list = container.querySelector('#operator-list');
  if (!list) return;
  draw(list, operators.length
    ? html`${operators.map(renderOperator)}`
    : html`<li class="form-hint">${t('settings.operatorEmpty')}</li>`);
}

function page() {
  return html`
    <section class="settings-section">
      <div class="settings-card">
        <p class="form-hint">${t('settings.operatorsLead')}</p>
        <ul class="settings-cards" id="operator-list"></ul>
        <form id="operator-form" class="settings-form" autocomplete="off" novalidate>
          <div class="form-rows">
            ${settingRowTemplate({
              label: t('settings.usernameLabel'), labelFor: 'operator-username', labelExtra: foreign(REQUIRED_MARK), field: true,
              control: html`<input class="form-input" type="text" id="operator-username" required autocomplete="off">`,
            })}
            ${settingRowTemplate({
              label: t('settings.displayNameLabel'), labelFor: 'operator-display-name', labelExtra: foreign(REQUIRED_MARK), field: true,
              control: html`<input class="form-input" type="text" id="operator-display-name" required maxlength="128">`,
            })}
            ${settingRowTemplate({
              label: t('settings.memberPasswordLabel'), labelFor: 'operator-password', labelExtra: foreign(REQUIRED_MARK), field: true,
              control: html`<input class="form-input" type="password" id="operator-password" minlength="8" required autocomplete="new-password">`,
            })}
          </div>
          <div id="operator-error" class="form-error" role="alert" hidden></div>
          <div class="settings-form-actions">
            <button type="submit" class="btn btn--primary">${t('settings.operatorCreate')}</button>
          </div>
        </form>
      </div>
    </section>
  `;
}

async function reload(container: HTMLElement) {
  const res = await api.get('/operators');
  renderList(container, res.data ?? []);
}

async function load(container: HTMLElement) {
  try {
    await reload(container);
  } catch (err) {
    const list = container.querySelector('#operator-list');
    if (list) {
      draw(list, html`<li>${createRetryState({
        message: loadErrorSentence(err) ?? t('common.errorGeneric'),
        onRetry: () => load(container),
      })}</li>`);
    }
  }
}

function bindEvents(container: HTMLElement) {
  const form = container.querySelector<HTMLFormElement>('#operator-form');
  const list = container.querySelector<HTMLElement>('#operator-list');
  const errorEl = container.querySelector<HTMLElement>('#operator-error');
  if (!form || !list) return;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (errorEl) { errorEl.hidden = true; errorEl.textContent = ''; }
    if (reportFieldErrors(constraintErrors(form))) return;
    const username = container.querySelector<HTMLInputElement>('#operator-username')!;
    const displayName = container.querySelector<HTMLInputElement>('#operator-display-name')!;
    const password = container.querySelector<HTMLInputElement>('#operator-password')!;
    const btn = form.querySelector<HTMLButtonElement>('[type=submit]')!;
    btn.disabled = true;
    try {
      const res = await api.post('/operators', {
        username: username.value.trim(),
        display_name: displayName.value.trim(),
        password: password.value,
      });
      username.value = '';
      displayName.value = '';
      password.value = '';
      await reloadAfterSave(() => reload(container));
      showToast(t('settings.operatorAddedToast', { name: res.data?.display_name ?? displayName.value }), 'success');
    } catch (err) {
      if (errorEl) { errorEl.hidden = false; errorEl.textContent = errorSentence(err); }
    } finally {
      btn.disabled = false;
    }
  });

  list.addEventListener('change', async (event) => {
    const toggle = (event.target as Element).closest<HTMLInputElement>('[data-operator-admin]');
    if (!toggle) return;
    const id = toggle.dataset.operatorAdmin;
    const on = toggle.checked;
    toggle.disabled = true;
    try {
      await api.patch(`/operators/${id}`, { system_admin: on });
    } catch (err) {
      toggle.checked = !on;
      if (errorEl) { errorEl.hidden = false; errorEl.textContent = errorSentence(err); }
    } finally {
      toggle.disabled = false;
    }
  });

  list.addEventListener('click', async (event) => {
    const del = (event.target as Element).closest<HTMLButtonElement>('[data-operator-delete]');
    if (!del) return;
    const name = del.dataset.name ?? '';
    if (!await confirmModal(t('settings.operatorDeleteConfirm', { name }), {
      danger: true,
      confirmLabel: t('settings.displayDelete'),
      detail: t('settings.operatorDeleteDetail'),
    })) return;
    const id = del.dataset.operatorDelete;
    try {
      await api.delete(`/operators/${id}`);
      await reloadAfterSave(() => reload(container));
      // The dialog held focus, and reload() replaces the list under it - without this
      // the focus lands on document start once it closes (admin-displays.ts).
      refocusAfterRender();
      showToast(t('settings.operatorRemovedToast', { name }), 'success');
    } catch (err) {
      if (errorEl) { errorEl.hidden = false; errorEl.textContent = errorSentence(err); }
    }
  });
}

export async function render(container: HTMLElement) {
  draw(container, page());
  bindEvents(container);
  await load(container);
}
