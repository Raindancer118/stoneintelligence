/**
 * Das Bild hinter der Oberfläche: ein Vault ist ein Stein. Er ist ganz, wenn alle denselben Stand
 * haben, und gespalten, wenn etwas fehlt; der Verlauf einer Notiz ist sein Bohrkern. Rein und
 * getestet - die Webapp nutzt eine exakte Kopie (webapp/src/lib/stone.ts, per Test abgesichert).
 */

export interface Stone {
  /** Dateiname des Fotos ohne Endung. */
  id: string;
  /** Akzent aus dem Stein, je mit mindestens 4,5:1 auf heller bzw. dunkler Fläche. */
  onLight: string; onDark: string;
}

export const STONES: readonly Stone[] = [
  { id: "azur", onLight: "#22617f", onDark: "#7fbad6" },
  { id: "karneol", onLight: "#96382b", onDark: "#e39a8c" },
  { id: "petrol", onLight: "#0f6469", onDark: "#6dbcc0" },
  { id: "bernstein", onLight: "#8a5410", onDark: "#e0a860" },
  { id: "basalt", onLight: "#46443f", onDark: "#c4c0b8" },
  { id: "serpentin", onLight: "#46604c", onDark: "#a3bfa8" },
  { id: "jaspis", onLight: "#7a5548", onDark: "#d3ab9b" },
  { id: "rost", onLight: "#a33f0c", onDark: "#ee9763" },
  { id: "jade", onLight: "#4c6a1c", onDark: "#aecb7c" },
  { id: "schiefer", onLight: "#50597c", onDark: "#aab3d6" },
  { id: "honig", onLight: "#7f5b08", onDark: "#dcb253" },
  { id: "nacht", onLight: "#3b4b66", onDark: "#a5b5d1" },
];

/** FNV-1a: verteilt auch fast gleiche IDs gut. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  }
  // Die unteren Bits von FNV sind schwach, modulo 12 sähe nur sie.
  value ^= value >>> 15;
  return value >>> 0;
}

/** Hängt nur an der ID, damit alle Mitglieder in Web und Obsidian denselben Stein sehen. */
export function stoneFor(vaultId: string): Stone {
  return STONES[hash(vaultId) % STONES.length]!;
}

/** Schnittkurve des Logos von oben nach unten, x und y in Prozent. */
const CUT_STEPS = 28;

export function cutPoints(): [number, number][] {
  return Array.from({ length: CUT_STEPS + 1 }, (_, i): [number, number] => {
    const t = i / CUT_STEPS;
    const x = 56 - 15 * Math.sin(t * Math.PI * 1.75) - 9 * t;
    return [Math.round(x * 100) / 100, Math.round(t * 10000) / 100];
  });
}

export function cutPolygon(side: "left" | "right"): string {
  const edge = side === "left" ? 0 : 100;
  const points: [number, number][] = [[edge, 0], ...cutPoints(), [edge, 100]];
  return `polygon(${points.map(([x, y]) => `${x}% ${y}%`).join(", ")})`;
}

/** Pigmente statt Bildschirmfarben: lesbar auf hell und dunkel, und weiße Schrift hält darauf. */
const PERSON_COLORS: readonly string[] = [
  "#c0523c", "#2f7ba6", "#577f35", "#a8700f", "#86589b", "#23857a", "#b14a72", "#866449",
];

/**
 * Stabile Farbe je Name, ohne Server-Zuweisung: dieselbe für den Cursor im Editor und das
 * Kürzel neben dem Namen. Groß- und Kleinschreibung zählt nicht, weil Anzeigename und Kontoname sich oft nur
 * darin unterscheiden.
 */
export function pickUserColor(name: string): string {
  let value = 0;
  for (const char of name.toLocaleLowerCase("de")) {
    value = (value * 31 + char.charCodeAt(0)) >>> 0;
  }
  return PERSON_COLORS[value % PERSON_COLORS.length]!;
}

export interface PersonMark { initial: string; color: string; }

const NOBODY = "#6e6e6e";

export function personMark(actor: string | null): PersonMark {
  if (actor === null) {
    return { initial: "?", color: NOBODY };
  }
  if (actor.startsWith("ki:")) {
    return { initial: "KI", color: NOBODY };
  }
  return { initial: [...actor][0]?.toLocaleUpperCase("de") ?? "?", color: pickUserColor(actor) };
}

export interface CoreVersion { revision: number; actor: string | null; endedAt: string; updates: number; }
export interface CoreLayer<V extends CoreVersion = CoreVersion> { version: V; top: number; height: number; }

/** Eine Schicht muss eine Zeile Beschriftung tragen und darf den Kern nicht füllen. */
const MIN_LAYER = 26;
const MAX_LAYER = 76;

/**
 * Schichten eines Bohrkerns, neueste oben. Die Dicke wächst mit dem Logarithmus der Änderungen:
 * sonst wäre ein langer Schreibtag alles, was man sieht.
 */
export function coreLayers<V extends CoreVersion>(versions: V[], limit = 14, total = versions.length): { layers: CoreLayer<V>[]; height: number; below: number } {
  let top = 0;
  const layers = versions.slice(0, limit).map((version) => {
    const height = Math.round(Math.min(MAX_LAYER, MIN_LAYER + 7 * Math.log2(Math.max(1, version.updates))));
    const layer = { version, top, height };
    top += height;
    return layer;
  });
  return { layers, height: top, below: Math.max(0, total - layers.length) };
}

/** So weit ragt die Box einer Schicht nach oben über ihren Platz, damit die Welle hineinpasst. */
export const LAYER_LIFT = 6;
const CUT = 2;
const WAVE_STEPS = 7;

function wave(seed: number, step: number): number {
  return ((Math.imul(seed + 7, 2654435761) >>> (step * 3)) & 7) / 7 * (LAYER_LIFT - CUT);
}

/**
 * Umriss einer Schicht: oben die Bruchkante der Schicht darüber, unten die eigene, dazwischen bleibt
 * ein schmaler Schnitt. `above` ist `null` für die neueste Schicht.
 */
export function layerClip(above: number | null, own: number): string {
  const x = (step: number) => `${Math.round((step / WAVE_STEPS) * 1000) / 10}%`;
  const px = (value: number) => Math.round(value * 10) / 10;
  const steps = Array.from({ length: WAVE_STEPS + 1 }, (_, i) => i);
  const top = steps.map((i) => `${x(i)} ${px(LAYER_LIFT + (above === null ? 0 : CUT - wave(above, i)))}px`);
  const bottom = steps.reverse().map((i) => `${x(i)} calc(100% - ${px(wave(own, i))}px)`);
  return `polygon(${[...top, ...bottom].join(", ")})`;
}
