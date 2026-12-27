import azur from "../assets/stones/azur.webp";
import basalt from "../assets/stones/basalt.webp";
import bernstein from "../assets/stones/bernstein.webp";
import honig from "../assets/stones/honig.webp";
import jade from "../assets/stones/jade.webp";
import jaspis from "../assets/stones/jaspis.webp";
import karneol from "../assets/stones/karneol.webp";
import nacht from "../assets/stones/nacht.webp";
import petrol from "../assets/stones/petrol.webp";
import rost from "../assets/stones/rost.webp";
import schiefer from "../assets/stones/schiefer.webp";
import serpentin from "../assets/stones/serpentin.webp";
import type { Setting } from "obsidian";
import { cutPolygon, LAYER_LIFT, personMark, stoneFor } from "../sync/stone";

/** Fotos von ambientCG (CC0), s. webapp/Design.md. */
const IMAGES: Record<string, string> = {
  azur, basalt, bernstein, honig, jade, jaspis, karneol, nacht, petrol, rost, schiefer, serpentin,
};

/** Der Stein eines Vaults. `gap` von 0 (ganz) bis 1 (gespalten). */
export function renderStone(parent: HTMLElement, vaultId: string, gap: number): HTMLElement {
  const stone = parent.createDiv({ cls: "stoneintelligence-stone", attr: { "aria-hidden": "true" } });
  setStoneImage(stone, vaultId);
  stone.createDiv();
  stone.createDiv().style.clipPath = cutPolygon("left");
  stone.createDiv().style.clipPath = cutPolygon("right");
  setStoneGap(stone, gap);
  return stone;
}

/** Bestehenden Stein ändern statt neu bauen - sonst gäbe es keinen Übergang. */
export function setStoneGap(stone: HTMLElement, gap: number): void {
  stone.style.setProperty("--si-gap", String(gap));
  stone.toggleClass("is-split", gap > 0);
}

/** Hinterlegt das Foto des Vault-Steins für Bohrkern-Stücke darunter. */
export function setStoneImage(el: HTMLElement, vaultId: string): void {
  el.style.setProperty("--si-stone-image", `url("${IMAGES[stoneFor(vaultId).id]}")`);
}

/** Ein Stück Bohrkern; `top` ist seine Tiefe im Kern, damit die Adern über die Schnitte weiterlaufen. */
export function renderSlice(parent: HTMLElement, top: number, clip: string): void {
  const slice = parent.createSpan({ cls: "stoneintelligence-slice", attr: { "aria-hidden": "true" } });
  slice.style.backgroundPositionY = `${LAYER_LIFT - top}px`;
  slice.style.clipPath = clip;
}

/** Kürzel einer Person in der Farbe ihres Cursors. */
export function renderPerson(parent: HTMLElement, actor: string, color?: string): HTMLElement {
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
