import { describe, expect, it } from "vitest";
import { shortWhen } from "../src/sync/when";

const now = new Date("2026-12-27T15:00:00+01:00");
const at = (iso: string) => shortWhen(iso, now, "Europe/Berlin");

describe("shortWhen", () => {
  it("names the time today and only the day before that", () => {
    expect(at("2026-12-27T09:05:00+01:00")).toBe("heute, 09:05");
    expect(at("2026-12-26T23:59:00+01:00")).toBe("gestern");
    expect(at("2026-12-24T10:00:00+01:00")).toBe("Donnerstag");
  });
  it("uses the date once a weekday would be ambiguous, and the year once it differs", () => {
    expect(at("2026-12-20T10:00:00+01:00")).toBe("20. Dez.");
    expect(at("2025-11-03T10:00:00+01:00")).toBe("3. Nov. 2025");
  });
  it("counts calendar days, not 24-hour steps", () => {
    expect(at("2026-12-26T16:00:00+01:00")).toBe("gestern");
  });
});
