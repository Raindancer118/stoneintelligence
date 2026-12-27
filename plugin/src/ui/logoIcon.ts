import { addIcon } from "obsidian";

export const LOGO_ICON = "stoneintelligence-logo";

/** Das Logo als Linien-Icon (Raster 100 x 100). */
export function registerLogoIcon(): void {
  addIcon(LOGO_ICON, '<g fill="none" stroke="currentColor" stroke-width="8.33" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M50 9 86 29v42L50 91 14 71V29Z"/><path d="M14 43c14-9 22 9 36 0s22-9 36 0"/><path d="M14 62c14-9 22 9 36 0s22-9 36 0"/></g>');
}
