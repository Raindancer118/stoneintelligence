import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import App from "../src/App.svelte";
import { completeLogin, getUser, login } from "../src/lib/auth";
import { api } from "../src/lib/api";
vi.mock("../src/lib/auth", () => ({
  getUser: vi.fn(), completeLogin: vi.fn(), login: vi.fn(), logout: vi.fn(),
  preferredUsername: () => "Tom",
}));
vi.mock("../src/lib/api", async (original) => ({ ...(await original<typeof import("../src/lib/api")>()), api: {
  listVaults: vi.fn(), permissions: vi.fn(), listNotes: vi.fn(), searchNotes: vi.fn(), describeInvitation: vi.fn(), acceptInvitation: vi.fn(),
  aiServices: vi.fn(), listAiJobs: vi.fn(), listChangeSets: vi.fn(),
} }));
beforeEach(() => { vi.resetAllMocks(); vi.mocked(api.permissions).mockResolvedValue([]); window.history.replaceState({}, "", "/"); });
afterEach(cleanup);
describe("dashboard startup", () => {
  it("shows login without querying vaults when no valid session exists", async () => {
    vi.mocked(getUser).mockResolvedValue(null);
    render(App);
    await screen.findByRole("button", { name: "Mit Authentik anmelden" });
    expect(api.listVaults).not.toHaveBeenCalled();
  });
  it("mounts the dashboard and loads the vault list", async () => {
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "tom" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.listVaults).mockResolvedValue([{ id: "vault", name: "My notes", createdAt: "" }]);
    vi.mocked(api.permissions).mockResolvedValue(["READ"]);
    vi.mocked(api.listNotes).mockResolvedValue({ epochId: "epoch", notes: [], complete: true, nextCursor: null });
    render(App);
    await screen.findByRole("heading", { name: "My notes", level: 1 });
    expect(api.listVaults).toHaveBeenCalledTimes(1);
  });
});

// Pflichtangaben (DSGVO Art. 13, § 5 DDG): von jeder Seite erreichbar, ohne Anmeldung lesbar.
describe("Rechtliches", () => {
  it("shows the privacy policy without login, and links it and the imprint from the login page", async () => {
    vi.mocked(getUser).mockResolvedValue(null);
    render(App);

    const privacy = await screen.findByRole("link", { name: "Datenschutz" });
    expect(screen.getByRole("link", { name: "Impressum" }).getAttribute("href")).toBe("https://tstieh.de/impressum");
    await fireEvent.click(privacy);

    await screen.findByRole("heading", { name: "Datenschutzerklärung", level: 1 });
    expect(screen.getByText("Groq, Inc.")).toBeTruthy();
    expect(window.location.pathname).toBe("/datenschutz");
  });

  it("opens the privacy policy directly by its address", async () => {
    window.history.replaceState({}, "", "/datenschutz");
    vi.mocked(getUser).mockResolvedValue(null);
    render(App);

    await screen.findByRole("heading", { name: "Datenschutzerklärung", level: 1 });
  });

  it("links both from the signed-in workspace", async () => {
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "tom" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.listVaults).mockResolvedValue([]);
    render(App);

    await screen.findByRole("link", { name: "Datenschutz" });
    expect(screen.getByRole("link", { name: "Impressum" })).toBeTruthy();
  });
});

describe("KI-Bereich", () => {
  it("opens the AI area of the selected vault", async () => {
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "tom" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.listVaults).mockResolvedValue([{ id: "vault", name: "My notes", createdAt: "" }]);
    vi.mocked(api.permissions).mockResolvedValue(["READ", "CREATE"]);
    vi.mocked(api.listNotes).mockResolvedValue({ epochId: "epoch", notes: [], complete: true, nextCursor: null });
    vi.mocked(api.aiServices).mockResolvedValue([{ id: "gemini", name: "Gemini", levels: [1] }]);
    vi.mocked(api.listAiJobs).mockResolvedValue([]);
    vi.mocked(api.listChangeSets).mockResolvedValue([]);
    render(App);

    await fireEvent.click(await screen.findByRole("button", { name: "Dokumente & KI" }));

    await screen.findByRole("heading", { name: "Dokumente einlesen" }, { timeout: 5000 });
    expect(screen.getByRole("button", { name: "Dokumente & KI" }).getAttribute("aria-pressed")).toBe("true");
    expect(api.listAiJobs).toHaveBeenCalledWith("vault");
  });
});

describe("Verwaltung", () => {
  it("shows management areas from the vault's own permissions, without opening the notes first", async () => {
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "tom" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.listVaults).mockResolvedValue([{ id: "vault", name: "My notes", createdAt: "" }]);
    vi.mocked(api.permissions).mockResolvedValue(["READ", "MANAGE"]);
    vi.mocked(api.aiServices).mockResolvedValue([]);
    vi.mocked(api.listAiJobs).mockResolvedValue([]);
    vi.mocked(api.listChangeSets).mockResolvedValue([]);
    render(App);
    // Sofort weiter, bevor der Notizbereich ueberhaupt geladen ist.
    await fireEvent.click(await screen.findByRole("button", { name: "Dokumente & KI" }));

    expect(await screen.findByRole("button", { name: "Mitglieder & Rechte" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Einstellungen" })).toBeTruthy();
    expect(api.permissions).toHaveBeenCalledWith("vault");
  });
});

describe("invitation links", () => {
  const invitation = {
    state: "PENDING", vaultName: "Team-Notizen", invitedBy: "tom", maskedEmail: "n***@example.org", access: "EDIT",
    expiresAt: "2026-10-07T10:00:00Z", enrollmentUrl: null,
  } as const;

  it("shows the invitation without requiring a login, and signs in back to it", async () => {
    window.history.replaceState({}, "", "/invite/tok123");
    vi.mocked(getUser).mockResolvedValue(null);
    vi.mocked(api.describeInvitation).mockResolvedValue(invitation);
    render(App);

    await screen.findByRole("heading", { name: "tom lädt dich zu „Team-Notizen“ ein" });
    await fireEvent.click(screen.getByRole("button", { name: "Ich habe schon ein Konto – anmelden" }));
    expect(login).toHaveBeenCalledWith("/invite/tok123");
  });

  it("opens the joined vault after accepting", async () => {
    window.history.replaceState({}, "", "/invite/tok123");
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "neu" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.describeInvitation).mockResolvedValue(invitation);
    vi.mocked(api.acceptInvitation).mockResolvedValue({ vaultId: "v1", vaultName: "Team-Notizen" });
    vi.mocked(api.listVaults).mockResolvedValue([{ id: "v1", name: "Team-Notizen", createdAt: "" }]);
    vi.mocked(api.permissions).mockResolvedValue(["READ"]);
    vi.mocked(api.listNotes).mockResolvedValue({ epochId: "e", notes: [], complete: true, nextCursor: null });
    render(App);

    await fireEvent.click(await screen.findByRole("button", { name: "Einladung annehmen" }));

    await screen.findByRole("heading", { name: "Team-Notizen", level: 1 });
    expect(window.location.pathname).toBe("/");
    expect(screen.getByRole("button", { name: "Obsidian verbinden" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("returns to the invitation after the login callback", async () => {
    window.history.replaceState({}, "", "/callback?code=x");
    vi.mocked(completeLogin).mockResolvedValue({ state: { returnTo: "/invite/tok123" } } as Awaited<ReturnType<typeof completeLogin>>);
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "neu" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.describeInvitation).mockResolvedValue(invitation);
    render(App);

    await screen.findByRole("button", { name: "Einladung annehmen" });
    await waitFor(() => expect(window.location.pathname).toBe("/invite/tok123"));
  });
});

describe("setup page", () => {
  it("is reachable without login", async () => {
    window.history.replaceState({}, "", "/setup");
    vi.mocked(getUser).mockResolvedValue(null);
    render(App);

    await screen.findByRole("heading", { name: "Obsidian einrichten", level: 1 });
    expect(api.listVaults).not.toHaveBeenCalled();
  });

  it("shows the connect links for the signed-in person's vaults", async () => {
    window.history.replaceState({}, "", "/setup");
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "tom" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.listVaults).mockResolvedValue([{ id: "2f719285-2483-4e59-89e0-334af2813a70", name: "Team", createdAt: "" }]);
    render(App);

    await screen.findByRole("link", { name: "Mit „Team“ verbinden" });
  });

  // Mit Vault fuehrt der Bereich "Obsidian verbinden" durch die Einrichtung; der Link gilt fuer den Start ohne Vault.
  it("links to the setup from the dashboard", async () => {
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "tom" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.listVaults).mockResolvedValue([]);
    vi.mocked(api.permissions).mockResolvedValue(["READ"]);
    vi.mocked(api.listNotes).mockResolvedValue({ epochId: "e", notes: [], complete: true, nextCursor: null });
    render(App);

    await fireEvent.click(await screen.findByRole("link", { name: "Obsidian einrichten" }));

    await screen.findByRole("heading", { name: "Obsidian einrichten", level: 1 });
    expect(window.location.pathname).toBe("/setup");
  });

  it("sets up Obsidian for the selected vault right from the vault", async () => {
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "tom" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.listVaults).mockResolvedValue([
      { id: "2f719285-2483-4e59-89e0-334af2813a70", name: "My notes", createdAt: "" },
      { id: "11111111-2222-4333-8444-555555555555", name: "Other", createdAt: "" },
    ]);
    vi.mocked(api.permissions).mockResolvedValue(["READ"]);
    vi.mocked(api.listNotes).mockResolvedValue({ epochId: "e", notes: [], complete: true, nextCursor: null });
    render(App);

    await fireEvent.click(await screen.findByRole("button", { name: "Obsidian verbinden" }));

    const links = await screen.findAllByRole("link", { name: "Mit „My notes“ verbinden" });
    expect(links[0].getAttribute("href")).toContain("stoneVault=2f719285-2483-4e59-89e0-334af2813a70");
    expect(screen.queryByRole("link", { name: "Mit „Other“ verbinden" })).toBeNull();
  });
});


describe("new workspace navigation", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(getUser).mockResolvedValue({ profile: { sub: "tom" } } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(api.listVaults).mockResolvedValue([{ id: "vault", name: "Team", createdAt: "" }]);
    vi.mocked(api.permissions).mockResolvedValue(["READ"]);
    vi.mocked(api.listNotes).mockResolvedValue({ epochId: "epoch", notes: [], complete: true, nextCursor: null });
  });
  it("remembers collapsed navigation and lets you restore it", async () => {
    render(App);
    await fireEvent.click(await screen.findByRole("button", { name: "Navigation einklappen" }, { timeout: 4000 }));
    expect(localStorage.getItem("stone.navigation.collapsed")).toBe("true");
    await fireEvent.click(screen.getByRole("button", { name: "Navigation ausklappen" }));
    expect(localStorage.getItem("stone.navigation.collapsed")).toBe("false");
  });
  it("opens quick jump by keyboard with only permitted areas", async () => {
    render(App);
    await screen.findByRole("heading", { name: "Team", level: 1 });
    await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Schnellsprung" });
    expect(dialog).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "Ziel suchen" })).toBeTruthy();
    expect(dialog.textContent).not.toContain("Mitglieder & Rechte");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("provides legal links on invitation screens too", async () => {
    window.history.replaceState({}, "", "/invite/unknown");
    vi.mocked(api.describeInvitation).mockRejectedValue(new Error("Unbekannt"));
    render(App);
    await screen.findByRole("heading", { name: "Einladung nicht gefunden" });
    expect(screen.getByRole("link", { name: "Datenschutz" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Impressum" })).toBeTruthy();
  });
});
