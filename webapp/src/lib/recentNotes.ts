import type { HistoryEvent } from "./historyText";

export interface RecentNote { noteId: string; path: string; actor: string; at: string; }

const TOUCHED = /^(note|file)\.(created|content-updated|version-restored|renamed)$/;

/** Zuletzt angefasste Notizen aus dem Protokoll (neueste zuerst); jede einmal, gelöschte gar nicht. */
export function recentNotes(events: HistoryEvent[], limit = 8): RecentNote[] {
  const seen = new Set<string>();
  const found: RecentNote[] = [];
  for (const event of [...events].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))) {
    if (!event.noteId || seen.has(event.noteId)) continue;
    if (event.action.endsWith(".deleted")) { seen.add(event.noteId); continue; }
    if (!TOUCHED.test(event.action)) continue;
    const renamedTo = event.action === "note.renamed" && typeof event.payload.to === "string" ? event.payload.to : null;
    const path = renamedTo ?? event.path;
    if (!path) continue;
    seen.add(event.noteId);
    found.push({ noteId: event.noteId, path, actor: event.actor, at: event.occurredAt });
    if (found.length === limit) break;
  }
  return found;
}
