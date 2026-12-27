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

/** Gesteinssignaturen aus der geologischen Karte; "crystal" gehört der KI. */
export type Pattern = "sand" | "shale" | "lime" | "dolomite" | "marl" | "gravel" | "crystal" | "plain";
const PEOPLE_PATTERNS: readonly Pattern[] = ["sand", "shale", "lime", "dolomite", "marl", "gravel"];

/** Pigmente statt Bildschirmfarben: lesbar auf hell und dunkel, und weiße Schrift hält darauf. */
const PERSON_COLORS: readonly string[] = [
  "#c0523c", "#2f7ba6", "#577f35", "#a8700f", "#86589b", "#23857a", "#b14a72", "#866449",
];

/**
 * Stabile Farbe je Name, ohne Server-Zuweisung: dieselbe für den Cursor im Editor und die Schichten
 * im Bohrkern. Groß- und Kleinschreibung zählt nicht, weil Anzeigename und Kontoname sich oft nur
 * darin unterscheiden.
 */
export function pickUserColor(name: string): string {
  let value = 0;
  for (const char of name.toLocaleLowerCase("de")) {
    value = (value * 31 + char.charCodeAt(0)) >>> 0;
  }
  return PERSON_COLORS[value % PERSON_COLORS.length]!;
}

export interface PersonMark { pattern: Pattern; color: string; }

export function personMark(actor: string | null): PersonMark {
  if (actor === null) {
    return { pattern: "plain", color: "#8a8a8a" };
  }
  if (actor.startsWith("ki:")) {
    return { pattern: "crystal", color: "#8a8a8a" };
  }
  return {
    pattern: PEOPLE_PATTERNS[hash(actor.toLocaleLowerCase("de")) % PEOPLE_PATTERNS.length]!,
    color: pickUserColor(actor),
  };
}

export interface CoreVersion { revision: number; actor: string | null; endedAt: string; updates: number; }
export interface CoreLayer<V extends CoreVersion = CoreVersion> { version: V; top: number; height: number; mark: PersonMark; }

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
    const layer = { version, top, height, mark: personMark(version.actor) };
    top += height;
    return layer;
  });
  return { layers, height: top, below: Math.max(0, total - layers.length) };
}

/**
 * Unterkante einer Schicht: leicht wellig, je Version immer gleich. `depth` Pixel stehen unten für
 * die Welle bereit; die nächste Schicht liegt um denselben Betrag darunter.
 */
export function layerClip(seed: number, depth = 4): string {
  const steps = 7;
  const points = ["0 0", "100% 0"];
  for (let i = steps; i >= 0; i--) {
    const lift = ((Math.imul(seed + 7, 2654435761) >>> (i * 3)) & 7) / 7 * depth;
    points.push(`${Math.round((i / steps) * 1000) / 10}% calc(100% - ${Math.round(lift * 10) / 10}px)`);
  }
  return `polygon(${points.join(", ")})`;
}
