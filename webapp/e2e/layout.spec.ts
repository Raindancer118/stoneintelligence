import { test, expect } from "@playwright/test";
import { mockWorkspace } from "./fixtures";
test.beforeEach(async ({ page }) => { await mockWorkspace(page); });

const areas = ["Frag den Vault", "Dokumente & KI", "Mitglieder & Rechte", "Einstellungen", "Obsidian verbinden"];

for (const width of [1440, 1100, 800, 390, 320]) {
  test(`every area fits ${width} px`, async ({ page }) => {
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Ordner Projekte" })).toBeVisible();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(await fits(), "Notizen").toBe(true);
    for (const area of areas) {
      const burger = page.getByRole("button", { name: "Menü öffnen" });
      if (await burger.isVisible()) await burger.click();
      await page.getByRole("navigation", { name: "Vault-Bereiche" }).getByRole("button", { name: area }).click();
      await expect(page.getByRole("heading", { level: 1, name: area })).toBeVisible();
      expect(await fits(), area).toBe(true);
    }
    expect(errors).toEqual([]);
  });
}
