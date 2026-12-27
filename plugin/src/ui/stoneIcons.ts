import { addIcon } from "obsidian";
import { STONE_SPLIT, STONE_WHOLE } from "./statusPresentation";

const outline = (paths: string) =>
  `<g fill="none" stroke="currentColor" stroke-width="8.33" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;

/** Das Logo als Zustandszeichen: ganz oder gespalten mit verrutschten Hälften (Raster 100 x 100). */
export function registerStoneIcons(): void {
  addIcon(STONE_WHOLE, outline(
    '<path d="M50 9 86 29v42L50 91 14 71V29Z"/><path d="M14 43c14-9 22 9 36 0s22-9 36 0"/><path d="M14 62c14-9 22 9 36 0s22-9 36 0"/>'));
  addIcon(STONE_SPLIT, outline(
    '<path d="M43 25 9 42v33l34 18Z"/><path d="M57 7 91 25v33L57 75Z"/>'));
}
