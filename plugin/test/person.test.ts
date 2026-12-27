import { describe, expect, it } from "vitest";
import { personMark, pickUserColor } from "../src/sync/person";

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
