import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import VaultMenu from "../src/lib/components/VaultMenu.svelte";
import type { Vault } from "../src/lib/api";

const vaults = [{ id: "v1", name: "Team-Wissen" }, { id: "v2", name: "Privat" }] as Vault[];
afterEach(cleanup);

describe("vault menu", () => {
  it("is the place to switch vaults and shows which one is open", async () => {
    const select = vi.fn();
    render(VaultMenu, { vaults, selected: vaults[0], onSelect: select, onCreated: vi.fn() });

    await fireEvent.click(screen.getByRole("button", { name: /Vault wechseln/ }));
    expect(screen.getByRole("button", { name: "Team-Wissen" }).getAttribute("aria-current")).toBe("true");
    await fireEvent.click(screen.getByRole("button", { name: "Privat" }));

    expect(select).toHaveBeenCalledWith(vaults[1]);
    expect(screen.queryByRole("button", { name: "Privat" })).toBeNull();
  });
});
