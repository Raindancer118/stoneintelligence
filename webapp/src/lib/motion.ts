import { tick } from "svelte";

type Update = () => Promise<void>;
type ViewTransition = { finished: Promise<void>; ready?: Promise<void> };
type TransitionDocument = Document & { startViewTransition?: (update: Update) => ViewTransition };

/**
 * Wendet eine Zustandsänderung als View Transition an (Bereichs-/Notizwechsel blenden statt springen).
 * Ohne Browser-Unterstützung oder bei "Bewegung reduzieren" wird nur die Änderung ausgeführt.
 */
export async function withTransition(update: () => void): Promise<void> {
  const doc = document as TransitionDocument;
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!doc.startViewTransition || reduced) { update(); return; }
  const apply: Update = async () => { update(); await tick(); };
  const transition = doc.startViewTransition(apply);
  // Eine abgebrochene Transition (schneller Doppelklick, gedrehtes Handy) ist kein Fehler - der Zustand ist trotzdem gesetzt.
  transition.ready?.catch(() => {});
  await transition.finished.catch(() => {});
}
