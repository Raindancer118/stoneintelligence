// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { applyTextChange, textChanges, type TextChange } from "../src/sync/textDiff";

function syncedPair(initial: string): [Y.Doc, Y.Doc] {
  const a = new Y.Doc();
  a.getText("content").insert(0, initial);
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  return [a, b];
}

function exchange(a: Y.Doc, b: Y.Doc): void {
  const toB = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
  const toA = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
  Y.applyUpdate(b, toB);
  Y.applyUpdate(a, toA);
}

describe("applyTextChange", () => {
  it("should_produceTheTargetText", () => {
    const doc = new Y.Doc();
    const text = doc.getText("content");
    text.insert(0, "Hallo Welt\nZeile zwei\n");

    applyTextChange(text, "Hallo schöne Welt\nZeile 2\nneu\n");

    expect(text.toString()).toBe("Hallo schöne Welt\nZeile 2\nneu\n");
  });

  it("should_beANoOp_when_textIsUnchanged", () => {
    const doc = new Y.Doc();
    const text = doc.getText("content");
    text.insert(0, "gleich");
    let updates = 0;
    doc.on("update", () => updates++);

    applyTextChange(text, "gleich");

    expect(updates).toBe(0);
  });

  // Der eigentliche Grund fuer ein Diff statt "alles loeschen, alles neu einfuegen": zwei Geraete
  // aendern verschiedene Stellen derselben Notiz. Ein Komplett-Ersatz wuerde beim Mergen einen
  // der beiden Staende verdoppeln oder die Aenderung des anderen verwerfen.
  it("should_keepBothEdits_when_twoDevicesChangeDifferentParts", () => {
    const [a, b] = syncedPair("# Titel\n\nAbsatz eins.\n\nAbsatz zwei.\n");

    applyTextChange(a.getText("content"), "# Neuer Titel\n\nAbsatz eins.\n\nAbsatz zwei.\n");
    applyTextChange(b.getText("content"), "# Titel\n\nAbsatz eins.\n\nAbsatz zwei, ergaenzt.\n");
    exchange(a, b);

    expect(a.getText("content").toString()).toBe("# Neuer Titel\n\nAbsatz eins.\n\nAbsatz zwei, ergaenzt.\n");
    expect(b.getText("content").toString()).toBe(a.getText("content").toString());
  });

  it("should_handleSurrogatePairs_withoutSplittingThem", () => {
    const doc = new Y.Doc();
    const text = doc.getText("content");
    text.insert(0, "Emoji 😀 hier");

    applyTextChange(text, "Emoji 😃 hier");

    expect(text.toString()).toBe("Emoji 😃 hier");
  });
});

function applied(current: string, next: string): string {
  return applyAll(current, textChanges(current, next));
}

function applyAll(current: string, changes: TextChange[]): string {
  let result = current;
  for (const change of [...changes].reverse()) {
    result = result.slice(0, change.from) + change.insert + result.slice(change.to);
  }
  return result;
}

/** Rechenzeit statt Uhrzeit, damit parallele Testlaeufe das Ergebnis nicht verfaelschen. */
function cpuSeconds(start: NodeJS.CpuUsage): number {
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1_000_000;
}

function withLines(lines: string[], edits: Record<number, string>): string {
  return lines.map((line, index) => edits[index] ?? line).join("\n");
}

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** Wiederholbarer Zufall, damit ein Fehlschlag nachstellbar bleibt. */
function randomText(seed: number, lines: number): string {
  let state = seed;
  const next = (max: number): number => (state = (state * 48271) % 2147483647) % max;
  const words = ["Drache", "Ei", "Höhle", "und", "der", "ich", "nehme", "Würfel", "😀", "Tom", "nicht", "Säule"];
  return Array.from({ length: lines }, () =>
    Array.from({ length: next(14) }, () => words[next(words.length)]).join(" ")).join("\n");
}

describe("textChanges on large notes", { timeout: 60_000 }, () => {
  // Ein Skript schrieb ein 150-kB-Transkript komplett neu: der Zeichenvergleich ist quadratisch und
  // hielt Obsidians Fenster minutenlang an.
  it("should_stayFast_when_aLargeNoteIsCompletelyRewritten", () => {
    const before = randomText(1, 4000);
    const after = randomText(2, 5000);
    expect(before.length).toBeGreaterThan(130_000);
    const text = new Y.Doc().getText("content");
    text.insert(0, before);

    const start = process.cpuUsage();
    applyTextChange(text, after);

    expect(cpuSeconds(start)).toBeLessThan(10);
    expect(text.toString()).toBe(after);
  });

  it("should_stayFast_when_theNoteIsOneHugeLine", () => {
    const before = randomText(3, 4000).replaceAll("\n", " ");
    const after = randomText(4, 4000).replaceAll("\n", " ");

    const start = process.cpuUsage();
    const changes = textChanges(before, after);

    expect(cpuSeconds(start)).toBeLessThan(10);
    expect(applyAll(before, changes)).toBe(after);
  });

  it("should_touchOnlyTheEditedPlaces_when_aLargeNoteHasScatteredEdits", () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `Zeile ${i} mit etwas Inhalt`);
    const edited = [...lines];
    edited[10] = "Zeile 10 mit etwas mehr Inhalt";
    edited.splice(2000, 1);
    edited.push("Schluss");

    const changes = textChanges(lines.join("\n"), edited.join("\n"));

    expect(applied(lines.join("\n"), edited.join("\n"))).toBe(edited.join("\n"));
    const touched = changes.reduce((sum, change) => sum + change.to - change.from + change.insert.length, 0);
    expect(touched).toBeLessThan(100);
  });

  it("should_keepBothEdits_when_twoDevicesChangeALargeNote", () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `Zeile ${i} mit etwas Inhalt`);
    const [a, b] = syncedPair(lines.join("\n"));

    applyTextChange(a.getText("content"), withLines(lines, { 5: "A war hier", 3000: "und hier" }));
    applyTextChange(b.getText("content"), withLines(lines, { 1500: "B war hier" }));
    exchange(a, b);

    const merged = withLines(lines, { 5: "A war hier", 1500: "B war hier", 3000: "und hier" });
    expect(a.getText("content").toString()).toBe(merged);
    expect(b.getText("content").toString()).toBe(merged);
  });

  it("should_notSplitSurrogatePairs_when_aHugeLineIsReplaced", () => {
    const before = "a".repeat(9000) + "😀" + "b".repeat(9000);
    const after = "c".repeat(9000) + "😀" + "d".repeat(9000);
    const pair = [before + "😀", after + "😃"] as const;

    const changes = textChanges(...pair);

    expect(applied(...pair)).toBe(pair[1]);
    for (const change of changes) {
      expect(change.insert).not.toMatch(LONE_SURROGATE);
      expect(pair[0].slice(change.from, change.to)).not.toMatch(LONE_SURROGATE);
    }
  });
});

describe("textChanges", () => {
  it("should_describeMinimalEditorChanges_inOriginalCoordinates", () => {
    const changes = textChanges("abc def ghi", "abc XYZ ghi!");

    let result = "abc def ghi";
    for (const change of [...changes].reverse()) {
      result = result.slice(0, change.from) + change.insert + result.slice(change.to);
    }
    expect(result).toBe("abc XYZ ghi!");
    expect(changes.every((change) => change.to - change.from < "abc def ghi".length)).toBe(true);
  });

  it("should_returnNoChanges_forIdenticalText", () => {
    expect(textChanges("same", "same")).toEqual([]);
  });
});
