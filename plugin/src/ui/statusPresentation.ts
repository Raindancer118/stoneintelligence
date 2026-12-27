import { formatRelativeTime, type SyncActivity } from "../sync/SyncActivity";

export const STONE_WHOLE = "stoneintelligence-whole";
export const STONE_SPLIT = "stoneintelligence-split";

export interface StatusPresentation {
  /** Icon-ID für Obsidians `setIcon`, registriert in stoneIcons.ts. */
  icon: typeof STONE_WHOLE | typeof STONE_SPLIT;
  /** Wie weit der Stein auseinanderklafft: 0 = alle haben denselben Stand, 1 = gespalten. */
  gap: number;
  label: string;
  tooltip: string;
  tone: "ok" | "muted" | "warning" | "error";
  /** Was ein Klick auf die Statusanzeige sinnvollerweise tun soll. */
  action: "settings" | "login" | "panel";
}

const SPLIT = { icon: STONE_SPLIT, gap: 1 } as const;
/** Bis der Durchlauf wirklich vorbei ist, bleibt ein Spalt. */
const MIN_GAP = 0.15;

/**
 * EINE Stelle, die aus dem Sync-Zustand Text und Stein macht - Statusleiste, Seitenleiste und
 * Einstellungen sagen dadurch dasselbe mit denselben Worten.
 */
export function presentStatus(
  activity: SyncActivity,
  counts: { pending: number },
  now: number = Date.now(),
): StatusPresentation {
  const last = activity.lastSyncedAt();
  const lastText = last ? `Zuletzt synchronisiert ${formatRelativeTime(last, now)}.` : "Noch nicht synchronisiert.";
  const pendingText = counts.pending > 0 ? `, ${counts.pending} ausstehend` : "";

  const blocked = activity.blockedReason();
  if (blocked) {
    return { ...SPLIT, label: "Gesperrt", tone: "error", action: "panel", tooltip: blocked };
  }

  switch (activity.phase()) {
    case "notConfigured":
      return {
        ...SPLIT, label: "Sync einrichten", tone: "muted", action: "settings",
        tooltip: "Anmeldung und Vault fehlen noch.",
      };
    case "signedOut":
      return {
        ...SPLIT, label: "Nicht angemeldet", tone: "warning", action: "login",
        tooltip: "Bis du dich anmeldest, ist der Sync angehalten.",
      };
    case "paused":
      return {
        ...SPLIT, label: `Pausiert${pendingText}`, tone: "muted", action: "panel",
        tooltip: lastText,
      };
    case "syncing": {
      const progress = activity.progress();
      const label = progress && progress.total > 0 ? `Synchronisiere ${progress.done}/${progress.total}` : "Synchronisiere…";
      const gap = progress && progress.total > 0 ? Math.max(MIN_GAP, 1 - progress.done / progress.total) : 1;
      return { icon: STONE_SPLIT, gap, label, tone: "ok", action: "panel", tooltip: lastText };
    }
    case "connecting":
      return {
        ...SPLIT, label: `Verbinde…${pendingText}`, tone: "muted", action: "panel",
        tooltip: `Verbindung zum Server wird aufgebaut. ${lastText}`,
      };
    case "offline":
      return {
        ...SPLIT, label: `Offline${pendingText}`, tone: "muted", action: "panel",
        tooltip: `Keine Verbindung zum Server. Änderungen werden lokal gesammelt und nachgereicht. ${lastText}`,
      };
    case "attention": {
      const count = activity.problems().length;
      return {
        ...SPLIT, label: count === 1 ? "1 Problem" : `${count} Probleme`, tone: "warning",
        action: "panel", tooltip: `Einige Notizen brauchen Aufmerksamkeit. ${lastText}`,
      };
    }
    case "synced":
    default:
      return {
        ...(counts.pending > 0 ? SPLIT : { icon: STONE_WHOLE, gap: 0 }), label: `Synchron${pendingText}`, tone: "ok", action: "panel",
        tooltip: lastText,
      };
  }
}
