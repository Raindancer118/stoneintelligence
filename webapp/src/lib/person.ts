/** Farbe und Kürzel je Person. Die Webapp nutzt eine exakte Kopie (webapp/src/lib/person.ts, per Test abgesichert). */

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
