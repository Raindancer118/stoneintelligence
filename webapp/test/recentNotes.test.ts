import { describe, expect, it } from "vitest";
import { recentNotes } from "../src/lib/recentNotes";

const event = (noteId: string | null, action: string, occurredAt: string, path = `${noteId}.md`, payload = {}) =>
  ({ noteId, action, occurredAt, path, payload, actor: "anna", paths: [] });

describe("recentNotes", () => {
  it("lists each note once, by its latest change", () => {
    const found = recentNotes([event("a", "note.created", "2026-12-01"), event("a", "note.content-updated", "2026-12-03"), event("b", "note.created", "2026-12-02")]);
    expect(found.map(n => [n.noteId, n.at])).toEqual([["a", "2026-12-03"], ["b", "2026-12-02"]]);
  });
  it("leaves out deleted notes and events that change no note", () => {
    expect(recentNotes([event("a", "note.created", "2026-12-01"), event("a", "note.deleted", "2026-12-02"),
      event(null, "ROLE_CHANGED", "2026-12-03"), event("b", "comment.created", "2026-12-04")])).toEqual([]);
  });
  it("shows a renamed note under its new path and stops at the limit", () => {
    expect(recentNotes([event("a", "note.renamed", "2026-12-02", "alt.md", { from: "alt.md", to: "neu.md" }), event("b", "note.created", "2026-12-01")], 1))
      .toEqual([{ noteId: "a", path: "neu.md", actor: "anna", at: "2026-12-02" }]);
  });
});
