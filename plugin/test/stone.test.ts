import { describe, expect, it } from "vitest";
import { type CoreVersion, coreLayers, cutPolygon, layerClip, personMark, pickUserColor, STONES, stoneFor } from "../src/sync/stone";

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
  it("draws the same person the same way, whatever the case", () => {
    expect(personMark("Anna")).toEqual(personMark("anna"));
  });

  it("uses the colour of the person's cursor", () => {
    expect(personMark("Anna").color).toBe(pickUserColor("anna"));
  });

  it("keeps the AI apart from every person", () => {
    expect(personMark("ki:Gemini").pattern).toBe("crystal");
    for (const name of ["Anna", "Tom", "Ben", "Clara", "Deniz", "Elif", "Fynn"]) {
      expect(personMark(name).pattern).not.toBe("crystal");
    }
  });

  it("has a mark for versions from before authors were recorded", () => {
    expect(personMark(null).pattern).toBe("plain");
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
  it("draws the same layer the same way and different ones differently", () => {
    expect(layerClip(12)).toBe(layerClip(12));
    expect(new Set([1, 2, 3, 4, 5].map((seed) => layerClip(seed))).size).toBe(5);
  });
});
