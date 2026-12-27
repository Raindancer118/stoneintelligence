import diff from "fast-diff";
import type * as Y from "yjs";
import { LineCodes } from "./lineCodes";

/** Eine Aenderung in Koordinaten des AUSGANGStextes - direkt als CodeMirror-`ChangeSpec` verwendbar. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/**
 * fast-diff rechnet im schlimmsten Fall Laenge mal Laenge und blockiert dabei Obsidians Fenster.
 * Gemessen: 10.000 x 10.000 Zeichen brauchen rund 1,3 s, dieses Budget also hoechstens etwa 0,25 s.
 */
const CHAR_DIFF_BUDGET = 20_000_000;

/**
 * Aenderungen von `current` nach `next`, minimal auf Zeichenebene. Bei grossen Texten dienen gleiche
 * Zeilen als Anker, nur die Stuecke dazwischen werden zeichenweise verglichen; ist das Budget
 * aufgebraucht oder ein Stueck weitgehend neu, wird es als Ganzes ersetzt. Positionen beziehen sich auf `current` (so
 * erwartet CodeMirror ein Array von Changes in einer Transaktion).
 */
export function textChanges(current: string, next: string): TextChange[] {
  if (current === next) {
    return [];
  }
  if (current.length * next.length <= CHAR_DIFF_BUDGET) {
    return charChanges(current, next, 0);
  }
  const changes: TextChange[] = [];
  let budget = CHAR_DIFF_BUDGET;
  for (const block of changedBlocks(splitLines(current), splitLines(next))) {
    const cost = block.before.length * block.after.length;
    if (cost <= budget) {
      budget -= cost;
      changes.push(...blockChanges(block));
    } else {
      changes.push(replacement(block));
    }
  }
  return changes;
}

/**
 * In einem neu geschriebenen Absatz findet der Zeichenvergleich nur zufaellig gleiche Buchstaben.
 * Tausende solcher Schnipsel halten Yjs laenger auf als der Vergleich selbst.
 */
function blockChanges(block: Block): TextChange[] {
  const changes = charChanges(block.before, block.after, block.from);
  const deleted = changes.reduce((sum, change) => sum + change.to - change.from, 0);
  const kept = block.before.length - deleted;
  return kept * 2 < Math.max(block.before.length, block.after.length) ? [replacement(block)] : changes;
}

function charChanges(current: string, next: string, offset: number): TextChange[] {
  const changes: TextChange[] = [];
  let pos = offset;
  for (const [op, chunk] of diff(current, next)) {
    if (op === diff.EQUAL) {
      pos += chunk.length;
    } else if (op === diff.DELETE) {
      const last = changes[changes.length - 1];
      if (last && last.to === pos && last.insert === "") {
        last.to += chunk.length;
      } else {
        changes.push({ from: pos, to: pos + chunk.length, insert: "" });
      }
      pos += chunk.length;
    } else {
      const last = changes[changes.length - 1];
      if (last && last.to === pos) {
        last.insert += chunk;
      } else {
        changes.push({ from: pos, to: pos, insert: chunk });
      }
    }
  }
  return changes;
}

interface Block {
  from: number;
  before: string;
  after: string;
}

/** Zeilen samt Zeilenumbruch, aneinandergehaengt ergeben sie wieder den Text. */
function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** Die Stuecke zwischen den Zeilen, die beide Seiten in derselben Reihenfolge haben. */
function changedBlocks(a: string[], b: string[]): Block[] {
  const blocks: Block[] = [];
  let from = 0;
  let i = 0;
  let j = 0;
  for (const [matchA, matchB] of [...matchingLines(a, b), [a.length, b.length]]) {
    const before = a.slice(i, matchA).join("");
    const after = b.slice(j, matchB).join("");
    if (before !== after) {
      blocks.push({ from, before, after });
    }
    from += before.length + (a[matchA]?.length ?? 0);
    i = matchA + 1;
    j = matchB + 1;
  }
  return blocks;
}

function matchingLines(a: string[], b: string[]): [number, number][] {
  const inA = new Set(a);
  const inB = new Set(b);
  const codes = new LineCodes();
  // Zeilen, die nur eine Seite kennt, koennen kein Anker sein. Ohne sie bleibt der Vergleich auch
  // bei einer komplett umgeschriebenen Notiz klein.
  const encode = (lines: string[], other: Set<string>): { text: string; index: number[] } => {
    let text = "";
    const index: number[] = [];
    lines.forEach((line, position) => {
      const code = other.has(line) ? codes.encode(line) : null;
      if (code !== null) {
        text += code;
        index.push(position);
      }
    });
    return { text, index };
  };
  const left = encode(a, inB);
  const right = encode(b, inA);
  const matches: [number, number][] = [];
  let i = 0;
  let j = 0;
  for (const [op, chunk] of diff(left.text, right.text)) {
    if (op === diff.EQUAL) {
      for (let k = 0; k < chunk.length; k++) {
        matches.push([left.index[i + k], right.index[j + k]]);
      }
    }
    i += op === diff.INSERT ? 0 : chunk.length;
    j += op === diff.DELETE ? 0 : chunk.length;
  }
  return matches;
}

/** Ersetzt das Stueck am Block, laesst aber gleichen Anfang und gleiches Ende stehen. */
function replacement({ from, before, after }: Block): TextChange {
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head] === after[head]) {
    head++;
  }
  if (head > 0 && isHighSurrogate(before.charCodeAt(head - 1))) {
    head--;
  }
  let tail = 0;
  while (tail < shorter - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
    tail++;
  }
  if (tail > 0 && isLowSurrogate(before.charCodeAt(before.length - tail))) {
    tail--;
  }
  return { from: from + head, to: from + before.length - tail, insert: after.slice(head, after.length - tail) };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Bringt `text` per minimalem Diff auf den Stand `next`, statt alles zu loeschen und neu
 * einzufuegen. Nur so bleibt eine lokale Aenderung (anderes Plugin, externer Editor, Offline-Edit)
 * als echte Einfuegung/Loeschung an IHRER Stelle im CRDT stehen und merged sauber mit
 * gleichzeitigen Aenderungen anderer Geraete - ein Komplett-Ersatz ueberschrieb bisher jede
 * parallele fremde Aenderung bzw. verdoppelte Inhalte beim Zusammenfuehren.
 */
export function applyTextChange(text: Y.Text, next: string, origin?: unknown): void {
  const changes = textChanges(text.toString(), next);
  if (changes.length === 0) {
    return;
  }
  const apply = (): void => {
    // Rueckwaerts anwenden: Positionen beziehen sich auf den Ausgangstext, spaetere Stellen
    // zuerst zu aendern haelt die frueheren gueltig.
    for (let i = changes.length - 1; i >= 0; i--) {
      const change = changes[i];
      if (change.to > change.from) {
        text.delete(change.from, change.to - change.from);
      }
      if (change.insert.length > 0) {
        text.insert(change.from, change.insert);
      }
    }
  };
  if (text.doc) {
    text.doc.transact(apply, origin);
  } else {
    apply();
  }
}
