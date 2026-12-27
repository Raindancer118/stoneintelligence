import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import VaultDetail from "../src/lib/components/VaultDetail.svelte";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", async (original) => ({ ...(await original<typeof import("../src/lib/api")>()), api: {
  listRoles: vi.fn(), listGroups: vi.fn(), listMembers: vi.fn(), createGroup: vi.fn(), createRole: vi.fn(),
  listInvitations: vi.fn(), searchPeople: vi.fn(), removeFromVault: vi.fn(), deleteRole: vi.fn(), updateRole: vi.fn(),
  renameGroup: vi.fn(), deleteGroup: vi.fn(), vaultLog: vi.fn(), setSelectiveSync: vi.fn(), auditExport: vi.fn(), auditRetention: vi.fn(), setAuditRetention: vi.fn(),
} }));
const group = { id: "group", name: "Team", memberSubjects: [], roleIds: [] };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.listRoles).mockResolvedValue([]);
  vi.mocked(api.listGroups).mockResolvedValue([group]);
  vi.mocked(api.listMembers).mockResolvedValue([
    { subject: "tom", groups: [{ id: "group", name: "Team" }], permissions: ["READ", "MANAGE"] },
    { subject: "ben", groups: [], permissions: [] },
  ]);
  vi.mocked(api.listInvitations).mockResolvedValue([]);
  vi.mocked(api.auditRetention).mockResolvedValue({ days: null, minimumDays: 365 });
});
afterEach(cleanup);
describe("vault detail loading", () => {
  it.each([
    { placeholder: "Gruppenname", button: "Gruppe anlegen", refresh: "listGroups" },
    { placeholder: "Rollenname", button: "Rolle anlegen", refresh: "listRoles" },
  ] as const)("reloads only $refresh after $button", async ({ placeholder, button, refresh }) => {
    render(VaultDetail, { vault: { id: "vault", name: "Notes", createdAt: "" }, me: "tom" });
    await screen.findByText("tom (du)");
    await fireEvent.click(screen.getByRole("button", { name: refresh === "listGroups" ? "Gruppen" : "Rollen", exact: true }));
    await fireEvent.input(screen.getByPlaceholderText(placeholder), { target: { value: "New team" } });
    if (refresh === "listRoles") await fireEvent.click(screen.getByRole("checkbox", { name: "Lesen" }));
    await fireEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(api[refresh]).toHaveBeenCalledTimes(2));
    for (const resource of ["listRoles", "listGroups", "listMembers"] as const) {
      expect(api[resource]).toHaveBeenCalledTimes(resource === refresh ? 2 : 1);
    }
  });
});

describe("vault members and management", () => {
  const vault = { id: "vault", name: "Notes", createdAt: "" };

  it("lists members with their rights and lets you leave or remove others after asking", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(api.removeFromVault).mockResolvedValue(undefined);
    render(VaultDetail, { vault, me: "tom" });

    expect(await screen.findByText("tom (du)")).toBeTruthy();
    expect(screen.getByText("Lesen, Verwalten, in Team")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Entfernen" }));
    await waitFor(() => expect(api.removeFromVault).toHaveBeenCalledWith("vault", "ben"));
    expect(screen.getByRole("button", { name: "Vault verlassen" })).toBeTruthy();
  });

  it("explains in plain words why the server refused", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { ApiError } = await vi.importActual<typeof import("../src/lib/api")>("../src/lib/api");
    vi.mocked(api.deleteGroup).mockRejectedValue(new ApiError(409));
    render(VaultDetail, { vault, me: "tom" });

    await fireEvent.click(await screen.findByRole("button", { name: "Gruppen", exact: true }));
    await fireEvent.click(await screen.findByRole("button", { name: "Gruppe löschen" }));

    expect(await screen.findByText(/niemand mehr den Vault verwalten/)).toBeTruthy();
  });
  it("loads the vault log only when its tab opens, in plain words", async () => {
    vi.mocked(api.vaultLog).mockResolvedValue([{ actor: "tom", action: "MEMBER_REMOVED", payload: { subject: "ben" },
      occurredAt: "2026-09-26T10:00:00Z", noteId: null, path: null, paths: [] }]);
    render(VaultDetail, { vault, me: "tom" });

    const tab = await screen.findByRole("button", { name: "Protokoll", exact: true });
    expect(api.vaultLog).not.toHaveBeenCalled();
    await fireEvent.click(tab);

    expect(await screen.findByText("tom hat ben aus dem Vault genommen")).toBeTruthy();
  });
});

describe("audit retention", () => {
  const vault = { id: "vault", name: "Konzern", createdAt: "" };
  const open = async () => {
    render(VaultDetail, { vault, me: "tom" });
    await screen.findByText("tom (du)");
    await fireEvent.click(screen.getByRole("button", { name: "Allgemein" }));
    return screen.findByRole("combobox", { name: "Protokoll aufbewahren" });
  };

  it("keeps the log forever by default and says that AI entries always stay", async () => {
    vi.mocked(api.auditRetention).mockResolvedValue({ days: null, minimumDays: 365 });

    const select = await open() as HTMLSelectElement;

    expect(select.value).toBe("");
    expect([...select.options].map(o => o.text)).toEqual(["Unbegrenzt", "1 Jahr", "2 Jahre", "3 Jahre", "5 Jahre", "10 Jahre"]);
    expect(screen.getByText(/Einträge der KI und ihrer Änderungssätze bleiben immer erhalten/)).toBeTruthy();
  });

  it("asks before it sets a period and saves it", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(api.auditRetention).mockResolvedValue({ days: null, minimumDays: 365 });
    vi.mocked(api.setAuditRetention).mockResolvedValue({ days: 1095, minimumDays: 365 });

    const select = await open();
    await fireEvent.change(select, { target: { value: "1095" } });

    await waitFor(() => expect(api.setAuditRetention).toHaveBeenCalledWith("vault", 1095));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("älter als 3 Jahre"));
    expect((select as HTMLSelectElement).value).toBe("1095");
  });

  it("keeps the old period when you decline", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.mocked(api.auditRetention).mockResolvedValue({ days: null, minimumDays: 365 });

    const select = await open() as HTMLSelectElement;
    await fireEvent.change(select, { target: { value: "365" } });

    expect(api.setAuditRetention).not.toHaveBeenCalled();
    expect(select.value).toBe("");
  });

  it("switches back to unlimited without asking", async () => {
    const confirm = vi.spyOn(window, "confirm");
    vi.mocked(api.auditRetention).mockResolvedValue({ days: 730, minimumDays: 365 });
    vi.mocked(api.setAuditRetention).mockResolvedValue({ days: null, minimumDays: 365 });

    await fireEvent.change(await open(), { target: { value: "" } });

    await waitFor(() => expect(api.setAuditRetention).toHaveBeenCalledWith("vault", null));
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("large vaults", () => {
  it("lets managers make every device sync only its work areas", async () => {
    const vault = { id: "vault", name: "Konzern", createdAt: "", selectiveSync: false };
    vi.mocked(api.setSelectiveSync).mockResolvedValue({ ...vault, selectiveSync: true });
    const renamed = vi.fn();
    render(VaultDetail, { vault, me: "tom", onRenamed: renamed });
    await screen.findByText("tom (du)");
    await fireEvent.click(screen.getByRole("button", { name: "Allgemein" }));

    await fireEvent.click(screen.getByRole("checkbox", { name: /Nur Arbeitsbereiche synchronisieren/ }));

    await waitFor(() => expect(api.setSelectiveSync).toHaveBeenCalledWith("vault", true));
    expect(renamed).toHaveBeenCalledWith({ ...vault, selectiveSync: true });
  });

  it("downloads the whole log as CSV from the log page", async () => {
    const vault = { id: "vault", name: "Konzern", createdAt: "" };
    vi.mocked(api.vaultLog).mockResolvedValue([]);
    vi.mocked(api.auditExport).mockResolvedValue(new Blob(["\"occurred_at\"\r\n"], { type: "text/csv" }));
    URL.createObjectURL = vi.fn(() => "blob:log");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(VaultDetail, { vault, me: "tom", pages: ["settings", "log"] });
    await fireEvent.click(await screen.findByRole("button", { name: "Protokoll" }));

    await fireEvent.click(screen.getByRole("button", { name: "Als CSV herunterladen" }));

    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(api.auditExport).toHaveBeenCalledWith(vault.id, "csv");
  });
});

