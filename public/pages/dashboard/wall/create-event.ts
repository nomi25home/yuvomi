/**
 * Module: creating a calendar event on the wall (#4280)
 * Purpose: a paired wall tablet gets one entry to add a calendar event for a chosen
 *          household member, and only where an administrator has switched it on for
 *          this display. The same write the display's own `POST /calendar` takes.
 * Dependencies: /api.js, /utils/popover-menu.ts, ../markup.ts
 *
 * ONLY ON A PAIRED DISPLAY, AND ONLY WHEN THE SWITCH IS ON - the same two gates as
 * tick-off.ts. The list of people is the switch here too: it is empty unless the
 * server named at least one eligible person, and without it the button never shows.
 *
 * THE FORM IS KEPT TO WHAT THE SERVER ACCEPTS FROM A DISPLAY (#4280): title, a day,
 * a time or "all day", and the person. Nothing here asks for a description, a
 * location, a colour, a series or an attachment - the server would refuse all of
 * them anyway, and a form that offers a field it cannot keep is a worse form than
 * one that does not have it.
 */
import { t } from '/i18n.js';
import { api } from '/api.js';
import { html } from 'lit-html';
import { installPopoverMenus, showPopoverMenuAt } from '/utils/popover-menu.ts';
import { errorSentence } from '/utils/friendly-error.ts';
import { reportFieldError, reportFieldErrors, constraintErrors } from '/components/form-feedback.ts';
import { reloadAfterSave } from '/utils/reload-after-save.ts';
import { showToast } from '/utils/toast-show.ts';
import { draw } from '../markup.ts';
import { todayKey } from '/shared/date.ts';
import type { WallPerson } from './tick-off.ts';

const WALL_CREATE_EVENT_PANEL_ID = 'wall-create-event-panel';

/**
 * Who this display may create an event for; empty for everyone who is not a paired
 * display, or for a display whose administrator has not named anyone eligible.
 * `null` says the answer did not come - the caller keeps what it had.
 */
export async function loadWallEventPeople(user: { access_scope?: string | null } | null | undefined): Promise<WallPerson[] | null> {
  if (user?.access_scope !== 'display') return [];
  try {
    const { data } = await api.get('/displays/people');
    return (data ?? []).filter((p: WallPerson & { can_create_event?: boolean }) => p.can_create_event);
  } catch {
    return null;
  }
}

/** The footer button that opens the form - same row as the screensaver start. */
export function createEventButton() {
  return html`<button type="button" class="wall__foot-btn wall__foot-btn--icon" id="wall-create-event-start"
          aria-label=${t('dashboard.wallCreateEventStart')} title=${t('dashboard.wallCreateEventStart')}>
    <i data-lucide="calendar-plus" aria-hidden="true"></i>
  </button>`;
}

function readForm(panel: HTMLFormElement) {
  const title = panel.querySelector<HTMLInputElement>('[name=title]')!.value.trim();
  const dateField = panel.querySelector<HTMLElement & { value: string }>('[name=date]')!;
  const date = dateField.value;
  const allDay = panel.querySelector<HTMLInputElement>('[name=all_day]')!.checked;
  const time = panel.querySelector<HTMLInputElement>('[name=time]')!.value;
  const personId = Number(panel.querySelector<HTMLInputElement | HTMLSelectElement>('[name=person]')!.value);
  return { dateField, title, date, allDay, time, personId };
}

/**
 * Wires the "add event" button of one drawn wall.
 *
 * THE PANEL HANGS AT THE CONTAINER, not in the wall - same reason as the tick-off
 * menu: the wall is redrawn whenever the day moves on, and an open form must
 * survive that.
 */
export function wireWallCreateEvent(container: HTMLElement, wall: HTMLElement, { people, refresh, signal }: { people: WallPerson[]; refresh: () => Promise<void>; signal: AbortSignal }) {
  if (!people.length) return;

  const openForm = (point: { x: number; y: number }) => {
    document.getElementById(WALL_CREATE_EVENT_PANEL_ID)?.remove();
    const todayIso = todayKey();
    draw(container, html`
      <form class="popover-menu wall-popover wall-create-event" id=${WALL_CREATE_EVENT_PANEL_ID} popover novalidate
            aria-labelledby="wall-create-event-title">
        <div class="popover-menu__label" id="wall-create-event-title">${t('dashboard.wallCreateEventTitle')}</div>
        <label class="form-field">
          <span class="form-label">${t('dashboard.wallCreateEventFieldTitle')}</span>
          <input class="form-input" type="text" name="title" required maxlength="200" autocomplete="off">
        </label>
        <label class="form-field">
          <span class="form-label">${t('dashboard.wallCreateEventFieldDate')}</span>
          <yuvomi-datepicker class="form-input" type="date" name="date" value=${todayIso}></yuvomi-datepicker>
        </label>
        <label class="form-field form-field--inline">
          <input type="checkbox" name="all_day">
          <span class="form-label">${t('dashboard.wallCreateEventFieldAllDay')}</span>
        </label>
        <label class="form-field" data-wall-event-time>
          <span class="form-label">${t('dashboard.wallCreateEventFieldTime')}</span>
          <input class="form-input" type="time" name="time">
        </label>
        ${people.length > 1 ? html`
        <label class="form-field">
          <span class="form-label">${t('dashboard.wallCreateEventFieldPerson')}</span>
          <select class="form-input" name="person">
            ${people.map((person) => html`<option value=${String(person.id)}>${person.display_name}</option>`)}
          </select>
        </label>` : html`<input type="hidden" name="person" .value=${String(people[0].id)}>`}
        <div class="popover-menu__actions">
          <button type="button" class="btn btn--secondary btn--sm" data-wall-event-cancel>${t('common.cancel')}</button>
          <button type="submit" class="btn btn--primary btn--sm">${t('common.save')}</button>
        </div>
      </form>`, 'beforeend');
    installPopoverMenus(container);
    const panel = document.getElementById(WALL_CREATE_EVENT_PANEL_ID) as HTMLFormElement;
    const allDayInput = panel.querySelector<HTMLInputElement>('[name=all_day]')!;
    const timeField = panel.querySelector<HTMLElement>('[data-wall-event-time]')!;
    const syncTimeField = () => { timeField.hidden = allDayInput.checked; };
    allDayInput.addEventListener('change', syncTimeField, { signal });
    syncTimeField();
    panel.querySelector('[data-wall-event-cancel]')?.addEventListener('click', () => panel.remove(), { signal });
    panel.addEventListener('submit', async (event) => {
      event.preventDefault();
      // KEINE BROWSER-BLASEN (Critique R21): das Formular traegt `novalidate`,
      // die Regeln des Markups melden sich am Feld. Der Datumswaehler prueft
      // seine Eingabe nicht selbst mit (form-feedback.ts), deshalb von Hand.
      if (reportFieldErrors(constraintErrors(panel))) return;
      const { dateField, title, date, allDay, time, personId } = readForm(panel);
      if (!date) { reportFieldError(dateField, t('common.required')); return; }
      if (!allDay && !time) {
        reportFieldError(panel.querySelector<HTMLInputElement>('[name=time]'), t('common.required'));
        return;
      }
      const submitBtn = panel.querySelector<HTMLButtonElement>('[type=submit]')!;
      submitBtn.disabled = true;
      try {
        await api.post('/calendar', {
          title,
          start_datetime: allDay ? date : `${date}T${time}`,
          all_day: allDay,
          assigned_to: [personId],
        });
        panel.remove();
        showToast(t('dashboard.wallCreateEventSaved'), 'default');
        await reloadAfterSave(() => refresh());
      } catch (err) {
        showToast(errorSentence(err), 'danger');
      } finally {
        submitBtn.disabled = false;
      }
    }, { signal });
    showPopoverMenuAt(panel, point);
  };

  wall.querySelector<HTMLElement>('#wall-create-event-start')?.addEventListener('click', (event: MouseEvent) => {
    const button = event.currentTarget as HTMLElement;
    const rect = button.getBoundingClientRect();
    openForm({ x: rect.left, y: rect.bottom });
  }, { signal });
}
