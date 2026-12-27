import { describe, expect, it } from "vitest";
import { type CoreVersion, coreLayers, cutPolygon, LAYER_LIFT, layerClip, personMark, pickUserColor, STONES, stoneFor } from "../src/sync/stone";

const version = (revision: number, updates: number, actor: string | null = "anna"): CoreVersion =>
  ({ revision, updates, actor, endedAt: "2026-12-01T10:00:00Z" });

describe("stoneFor", () => {
  it("gives a vault the same stone everywhere and every time", () => {
    const id = "a0000000-0000-4000-8000-000000000001";
    expect(stoneFor(id)).toBe(stoneFor(id));
    expect(STONES).toContain(stoneFor(id));
  });

  it("spreads vaults over all stones", () => {
    const used = new Set(Array.from({ length: 400 }, (_, i) => stoneFor(`vault-${i}`).id));
    expect(used.size).toBe(STONES.length);
  });
});

describe("cutPolygon", () => {
  const points = (css: string) => css.slice(8, -1).split(", ").map((pair) => pair.split(" ").map(parseFloat));

  it("splits the stone into two halves that share exactly one edge", () => {
    const left = points(cutPolygon("left"));
    const right = points(cutPolygon("right"));
    const edge = (list: number[][]) => list.filter(([x, y]) => !((x === 0 || x === 100) && (y === 0 || y === 100))).map(String).sort();
    expect(edge(left)).toEqual(edge(right));
  });

  it("stays inside the box", () => {
    for (const [x, y] of points(cutPolygon("left"))) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(100);
    }
  });
});

describe("personMark", () => {
  it("shows the first letter in the colour of the person's cursor", () => {
    expect(personMark("anna")).toEqual({ initial: "A", color: pickUserColor("anna") });
    expect(personMark("Anna")).toEqual(personMark("anna"));
    expect(personMark("élodie").initial).toBe("É");
  });

  it("keeps the AI and unknown authors apart from every person", () => {
    expect(personMark("ki:Gemini").initial).toBe("KI");
    expect(personMark(null).initial).toBe("?");
    expect(personMark("ki:Gemini").color).toBe(personMark(null).color);
  });
});

describe("coreLayers", () => {
  it("makes a layer thicker the more was written, without letting one swallow the core", () => {
    const [small, big, huge] = coreLayers([version(3, 1), version(2, 40), version(1, 100_000)]).layers;
    expect(big!.height).toBeGreaterThan(small!.height);
    expect(huge!.height).toBeGreaterThanOrEqual(big!.height);
    expect(huge!.height).toBeLessThanOrEqual(76);
    expect(small!.height).toBeGreaterThanOrEqual(26);
  });

  it("stacks layers without gaps, newest on top", () => {
    const { layers, height } = coreLayers([version(3, 4), version(2, 9), version(1, 2)]);
    expect(layers.map((l) => l.version.revision)).toEqual([3, 2, 1]);
    expect(layers[0]!.top).toBe(0);
    expect(layers[1]!.top).toBe(layers[0]!.height);
    expect(height).toBe(layers.reduce((sum, l) => sum + l.height, 0));
  });

  it("stops at the limit and says how many lie below", () => {
    const { layers, below } = coreLayers(Array.from({ length: 30 }, (_, i) => version(30 - i, 3)), 12, 40);
    expect(layers).toHaveLength(12);
    expect(below).toBe(28);
  });

  it("is empty for a note without versions", () => {
    expect(coreLayers([])).toEqual({ layers: [], height: 0, below: 0 });
  });
});

describe("layerClip", () => {
  const ys = (css: string) => css.slice(8, -1).split(/, (?!-)/).map((point) => point.slice(point.indexOf(" ") + 1));
  const lifts = (list: string[]) => list.map((y) => Number(/([\d.]+)px/.exec(y)?.[1] ?? 0));

  it("leaves the same narrow cut along the whole width between two layers", () => {
    const lower = layerClip(8, 7);
    const upper = layerClip(9, 8);
    const count = ys(upper).length / 2;
    const bottomOfUpper = lifts(ys(upper).slice(count)).reverse(); // Abstand von der Unterkante nach oben
    const topOfLower = lifts(ys(lower).slice(0, count)); // Abstand von der Oberkante der um LAYER_LIFT höheren Box
    topOfLower.forEach((y, i) => expect(y - LAYER_LIFT + bottomOfUpper[i]!).toBeCloseTo(2, 1));
  });

  it("starts the newest layer with a straight edge", () => {
    expect(new Set(lifts(ys(layerClip(null, 3)).slice(0, 8))).size).toBe(1);
  });
});
