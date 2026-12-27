import { addIcon } from "obsidian";
import { STONE_SPLIT, STONE_WHOLE } from "./statusPresentation";

const outline = (paths: string) =>
  `<g fill="none" stroke="currentColor" stroke-width="8.33" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;

/** Das Logo als Zustandszeichen: ganz oder entlang der Schnittkurve gespalten (Raster 100 x 100). */
export function registerStoneIcons(): void {
  addIcon(STONE_WHOLE, outline(
    '<path d="M50 9 86 29v42L50 91 14 71V29Z"/><path d="M14 43c14-9 22 9 36 0s22-9 36 0"/><path d="M14 62c14-9 22 9 36 0s22-9 36 0"/>'));
  addIcon(STONE_SPLIT, outline(
    '<path d="M41 11 9 29v42l27 15c17-22-11-46 5-75Z"/><path d="M64 14 91 29v42L59 89c17-22-11-46 5-75Z"/>'));
}
