import type { Setting } from "obsidian";
import { personMark } from "../sync/person";

/** Kürzel einer Person in der Farbe ihres Cursors. */
export function renderPerson(parent: HTMLElement, actor: string | null, color?: string): HTMLElement {
  const mark = personMark(actor);
  const el = parent.createSpan({ cls: "stoneintelligence-initial", text: mark.initial, attr: { "aria-hidden": "true" } });
  el.style.backgroundColor = color ?? mark.color;
  return el;
}

/** Setzt das Kürzel einer Person vor den Namen einer Zeile. */
export function markPerson(row: Setting, actor: string): Setting {
  row.nameEl.prepend(renderPerson(row.nameEl, actor));
  row.nameEl.addClass("stoneintelligence-person-name");
  return row;
}
