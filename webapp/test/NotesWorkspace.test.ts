import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import NotesWorkspace from "../src/lib/components/NotesWorkspace.svelte";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", async (original) => ({ ...(await original<typeof import("../src/lib/api")>()), api: { listNotes: vi.fn(), listFolder: vi.fn(), folderChildren: vi.fn(), permissions: vi.fn(), createNote: vi.fn(), noteContent: vi.fn(), fileBlob: vi.fn(), similarNotes: vi.fn(), noteHistory: vi.fn(), searchNotes: vi.fn() } }));
const vault = { id: "vault", name: "Team", createdAt: "2026-09-19" };
const note = { id: "note", vaultId: "vault", path: "Projects/Plan.md", noteLevel: 1, createdBy: "Tom", createdAt: "2026-09-19T00:00:00Z" };
const page = (notes: object[], nextCursor: string | null = null) => ({ epochId: "e", notes, complete: nextCursor === null, nextCursor }) as never;
/** Ein kleiner Vault: Ordner und Einträge je Ebene, so wie der Server sie liefert. */
function serve(tree: Record<string, { folders?: string[]; notes?: object[] }>) {
  vi.mocked(api.folderChildren).mockImplementation(async (_vault, path) =>
    (tree[path]?.folders ?? []).map(child => ({ path: child, hasChildren: Object.keys(tree).some(key => key === child && (tree[key].folders?.length ?? 0) > 0) || !!tree[child] })));
  vi.mocked(api.listFolder).mockImplementation(async (_vault, folder) => page(tree[folder]?.notes ?? []));
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.permissions).mockResolvedValue(["READ", "CREATE"]);
  serve({ "": { folders: ["Projects"] }, Projects: { notes: [note] } });
});
afterEach(cleanup);
describe("notes workspace", () => {
  it("searches on the server and clearly explains empty search results", async () => {
    vi.mocked(api.searchNotes).mockResolvedValue({ notes: [], truncated: false });
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });
    await fireEvent.click(await screen.findByRole("button", { name: "Ordner Projects" }));
    await screen.findByRole("button", { name: /Plan/ });
    await fireEvent.input(screen.getByRole("searchbox"), { target: { value: "missing" } });
    await screen.findByText("Keine passenden Notizen.");
    expect(api.searchNotes).toHaveBeenCalledWith("vault", "missing");
    expect(screen.queryByRole("button", { name: /Plan/ })).toBeNull();
  });
  it("shows the server's hits and says when there are more than shown", async () => {
    const hit = { ...note, id: "hit", path: "Studium/Grenzwerte.md" };
    vi.mocked(api.searchNotes).mockResolvedValue({ notes: [hit], truncated: true });
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });
    await screen.findByRole("button", { name: "Ordner Projects" });
    await fireEvent.input(screen.getByRole("searchbox"), { target: { value: "grenz" } });
    await screen.findByRole("button", { name: /Grenzwerte/ });
    expect(screen.getByText(/Weitere Treffer/)).toBeTruthy();
  });
  it("shows where a note mentions the search words when the match is in its content", async () => {
    const hit = { ...note, id: "hit", path: "Logistik/Ablauf.md" };
    vi.mocked(api.searchNotes).mockResolvedValue({ notes: [hit], truncated: false, excerpts: { hit: "Erst die \u0002Bestellung\u0003 pruefen" } });
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });
    await screen.findByRole("button", { name: "Ordner Projects" });
    await fireEvent.input(screen.getByRole("searchbox"), { target: { value: "bestellung" } });

    const row = await screen.findByRole("button", { name: /Ablauf/ });
    expect(row.querySelector("mark")?.textContent).toBe("Bestellung");
    expect(row.textContent).toContain("Erst die Bestellung pruefen");
  });

  it("loads only the top level at first, and a folder when it is opened", async () => {
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });
    const folder = await screen.findByRole("button", { name: "Ordner Projects" });
    expect(folder.getAttribute("aria-expanded")).toBe("false");
    expect(api.listFolder).toHaveBeenCalledTimes(1);
    expect(api.listFolder).toHaveBeenCalledWith("vault", "", undefined);

    await fireEvent.click(folder);

    await screen.findByRole("button", { name: /Plan/ });
    expect(api.listFolder).toHaveBeenLastCalledWith("vault", "Projects", undefined);
    expect(api.listNotes).not.toHaveBeenCalled();
  });
  it("offers to share the folder of the open note", async () => {
    vi.mocked(api.searchNotes).mockResolvedValue({ notes: [note], truncated: false });
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });
    await screen.findByRole("button", { name: "Vault freigeben" });

    await fireEvent.input(screen.getByRole("searchbox"), { target: { value: "plan" } });
    await fireEvent.click(await screen.findByRole("button", { name: /Plan/ }));

    expect((await screen.findByRole("button", { name: "Ordner freigeben" })).title).toBe("Ordner „Projects“");
  });

  it("loads more of a long folder on request", async () => {
    vi.mocked(api.listFolder).mockImplementation(async (_vault, folder, cursor) => folder !== "" ? page([])
      : cursor ? page([{ ...note, id: "b", path: "B.md" }]) : page([{ ...note, id: "a", path: "A.md" }], "p:A.md"));
    vi.mocked(api.folderChildren).mockResolvedValue([]);
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });

    await fireEvent.click(await screen.findByRole("button", { name: "Weitere laden" }));

    await screen.findByRole("button", { name: /^B/ });
    expect(api.listFolder).toHaveBeenLastCalledWith("vault", "", "p:A.md");
  });
  // Dateien (ADR 0009) stehen mit in der Liste - mit Endung und Art, geoeffnet in der Dateiansicht.
  it("lists files next to notes and opens them in the file view", async () => {
    const pdf = { id: "f1", vaultId: "vault", path: "Anhänge/Skript.pdf", noteLevel: 1, createdBy: "Tom", createdAt: "2026-09-23T00:00:00Z",
      kind: "FILE" as const, sha256: "ab", size: 1024, revision: 1 };
    serve({ "": { notes: [note, pdf] } });
    vi.mocked(api.fileBlob).mockResolvedValue(new Blob(["%PDF"], { type: "application/pdf" }));
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });

    // Der Zaehler ist weg (er zaehlte nur geladene Ordner); Datei und Notiz stehen nebeneinander in der Liste.
    await screen.findByRole("button", { name: new RegExp(note.path.split("/").pop()!.replace(/\.md$/, "")) });
    await fireEvent.click(await screen.findByRole("button", { name: /Skript\.pdf.*PDF/ }));

    await screen.findByRole("link", { name: "Herunterladen" });
  });
  // Canvas (ADR 0018) werden in Obsidian bearbeitet - das Dashboard zeigt sie und sagt, wo man sie oeffnet.
  it("lists a canvas and points to Obsidian instead of opening an editor", async () => {
    const board = { id: "c1", vaultId: "vault", path: "Ideen/Board.canvas", noteLevel: 1, createdBy: "Tom", createdAt: "2026-11-25T00:00:00Z",
      kind: "CANVAS" as const, revision: 4 };
    serve({ "": { notes: [note, board] } });
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });

    await fireEvent.click(await screen.findByRole("button", { name: /Board\.canvas.*Canvas/ }));

    await screen.findByText("Dieses Canvas öffnest du in Obsidian");
    expect(api.noteContent).not.toHaveBeenCalled();
    expect(api.fileBlob).not.toHaveBeenCalled();
  });
  it("shows similar notes and opens one with a click", async () => {
    const other = { id: "other", vaultId: "vault", path: "Biologie/Photosynthese.md", noteLevel: 1, createdBy: "Tom", createdAt: "2026-09-20T00:00:00Z" };
    serve({ "": { notes: [note, other] } });
    vi.mocked(api.noteContent).mockResolvedValue({ revision: 0, updates: [] });
    vi.mocked(api.similarNotes).mockResolvedValue([{ noteId: "other", path: "Biologie/Photosynthese.md", heading: "Licht", similarity: 0.91 }]);
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });
    await fireEvent.click(await screen.findByRole("button", { name: /Plan/ }));

    await fireEvent.click(await screen.findByRole("button", { name: "Ähnliche Notizen" }));
    expect(await screen.findByText(/91 % ähnlich, „Licht“/)).toBeTruthy();
    await fireEvent.click(within(screen.getByRole("region", { name: "Ähnliche Notizen" })).getByRole("button", { name: "Photosynthese" }));

    expect(api.similarNotes).toHaveBeenCalledWith("vault", "note");
    expect(await screen.findByRole("heading", { name: "Photosynthese" })).toBeTruthy();
  });
});

describe("folder navigation", () => {
  it("opens and closes nested folders level by level, without downloading note content", async () => {
    serve({ "": { folders: ["Projects"] }, Projects: { folders: ["Projects/Research"], notes: [note] },
      "Projects/Research": { notes: [{ ...note, id: "nested", path: "Projects/Research/Outline.md" }] } });
    render(NotesWorkspace, { vault, onDirtyChange: vi.fn() });
    const folder = await screen.findByRole("button", { name: "Ordner Projects" });
    await fireEvent.click(folder);
    await fireEvent.click(await screen.findByRole("button", { name: "Ordner Projects/Research" }));
    await screen.findByRole("button", { name: /Outline/ });

    await fireEvent.click(folder);
    expect(screen.queryByRole("button", { name: /Outline/ })).toBeNull();
    await fireEvent.click(folder);
    await screen.findByRole("button", { name: /Outline/ });
    expect(vi.mocked(api.listFolder).mock.calls.filter(([, path]) => path === "Projects")).toHaveLength(1);
    expect(api.noteContent).not.toHaveBeenCalled();
  });
});
