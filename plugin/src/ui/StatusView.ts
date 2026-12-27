import { ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import { type ActivityEntry, type ActivityKind, formatRelativeTime, type SyncActivity } from "../sync/SyncActivity";
import { presentStatus, type StatusPresentation, STONE_WHOLE } from "./statusPresentation";
import { renderPerson, renderStone, setStoneGap } from "./stoneArt";

export const VIEW_TYPE_STATUS = "stoneintelligence-status";

export interface Collaborator {
  name: string;
  color: string;
}

export interface LiveNote {
  path: string;
  collaborators: Collaborator[];
}

/** Was die Seitenleiste vom Plugin braucht - haelt die View vom Plugin-Innenleben getrennt. */
export interface StatusViewHost {
  readonly activity: SyncActivity;
  accountName(): string | null;
  vaultId(): string | null;
  vaultName(): string | null;
  pendingCount(): number;
  linkedCount(): number;
  liveNotes(): LiveNote[];
  runStatusAction(action: StatusPresentation["action"]): void;
  syncNow(): void;
  setPaused(paused: boolean): void;
  isPaused(): boolean;
  openFile(path: string): void;
  openSettings(): void;
  canInvite(): boolean;
  openInvite(): void;
  /** Ob ein StoneIntelligence-Vault verbunden ist und man angemeldet ist. */
  canOpenVaultAdmin(): boolean;
  openVaultAdmin(): void;
}

const ACTIVITY_TEXT: Record<ActivityKind, { icon: string; text: string }> = {
  pulled: { icon: "download", text: "Änderungen übernommen" },
  pushed: { icon: "upload", text: "Änderungen hochgeladen" },
  merged: { icon: "git-merge", text: "Zusammengeführt" },
  conflict: { icon: "copy", text: "Konfliktkopie angelegt" },
  downloaded: { icon: "file-down", text: "Neu vom Server" },
  uploaded: { icon: "file-up", text: "Neu hochgeladen" },
  renamed: { icon: "pencil", text: "Umbenannt" },
  deleted: { icon: "trash-2", text: "Gelöscht" },
  kept: { icon: "shield", text: "Lokal behalten" },
  error: { icon: "alert-triangle", text: "Fehler" },
};

/**
 * Seitenleiste "StoneIntelligence": oben der Stein des Vaults - ganz, wenn alles abgeglichen ist,
 * sonst gespalten - mit der passenden Aktion. Darunter, was Aufmerksamkeit braucht, wer gerade in
 * welcher offenen Notiz mitarbeitet und was zuletzt passiert ist, jeweils mit Klick zur Notiz.
 */
export class StatusView extends ItemView {
  private unsubscribe: (() => void) | null = null;
  private renderQueued = false;
  private stone: { vaultId: string; el: HTMLElement } | null = null;
  private slabEl!: HTMLElement;
  private bodyEl!: HTMLElement;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly host: StatusViewHost,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_STATUS;
  }

  getDisplayText(): string {
    return "StoneIntelligence";
  }

  getIcon(): string {
    return STONE_WHOLE;
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("stoneintelligence-panel");
    this.slabEl = this.contentEl.createDiv({ cls: "stoneintelligence-slab" });
    this.bodyEl = this.contentEl.createDiv({ cls: "stoneintelligence-panel-body" });
    this.stone = null;
    this.unsubscribe = this.host.activity.subscribe(() => this.scheduleRender());
    // Relative Zeiten ("vor 2 Min.") und Anwesenheit anderer altern auch ohne Ereignis.
    this.registerInterval(window.setInterval(() => this.scheduleRender(), 15_000));
    this.render();
  }

  async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** Buendelt Ereignis-Schauer (z. B. 200 Notizen in einem Durchlauf) zu einem Neuzeichnen je Frame. */
  scheduleRender(): void {
    if (this.renderQueued) {
      return;
    }
    this.renderQueued = true;
    window.requestAnimationFrame(() => {
      this.renderQueued = false;
      this.render();
    });
  }

  private render(): void {
    const status = presentStatus(this.host.activity, { pending: this.host.pendingCount() });
    this.renderSlab(status);
    const body = this.bodyEl;
    body.empty();
    this.renderHeader(body, status);
    this.renderProblems(body);
    this.renderLiveNotes(body);
    this.renderActivity(body);
    this.renderFooter(body);
  }

  /** Der Stein bleibt über Neuzeichnungen stehen, damit sich der Spalt bewegt statt zu springen. */
  private renderSlab(status: StatusPresentation): void {
    const vaultId = this.host.vaultId() ?? "";
    if (this.stone?.vaultId !== vaultId) {
      this.slabEl.empty();
      this.stone = { vaultId, el: renderStone(this.slabEl, vaultId, status.gap) };
      return;
    }
    setStoneGap(this.stone.el, status.gap);
  }

  private renderHeader(container: HTMLElement, status: StatusPresentation): void {
    const header = container.createDiv({ cls: `stoneintelligence-state is-${status.tone}` });
    header.createDiv({ cls: "stoneintelligence-vault-name", text: this.host.vaultName() ?? "Kein Vault verbunden" });
    header.createDiv({ cls: "stoneintelligence-state-label", text: status.label });
    header.createDiv({ cls: "stoneintelligence-state-detail", text: status.tooltip });

    const actions = container.createDiv({ cls: "stoneintelligence-actions" });
    if (status.action === "settings") {
      this.button(actions, "Einrichten", () => this.host.openSettings(), true);
      return;
    }
    if (status.action === "login") {
      this.button(actions, "Anmelden", () => this.host.runStatusAction("login"), true);
      return;
    }
    if (this.host.isPaused()) {
      this.button(actions, "Fortsetzen", () => this.host.setPaused(false), true);
    } else {
      this.button(actions, "Jetzt synchronisieren", () => this.host.syncNow(), false, this.host.activity.phase() === "syncing");
      this.iconButton(actions, "Sync pausieren", "pause", () => this.host.setPaused(true));
    }
    if (this.host.canInvite()) {
      this.iconButton(actions, "Personen einladen", "user-plus", () => this.host.openInvite());
    }
    if (this.host.canOpenVaultAdmin()) {
      this.iconButton(actions, "Vault verwalten", "users", () => this.host.openVaultAdmin());
    }
  }

  private renderLiveNotes(container: HTMLElement): void {
    const notes = this.host.liveNotes();
    // Ohne Verbindung wäre nur bekannt, wer zuletzt da war.
    if (notes.length === 0 || this.host.activity.connection !== "online") {
      return;
    }
    const section = this.section(container, "Geöffnet");
    for (const note of notes) {
      const row = this.fileRow(section, note.path, "file-text");
      const people = row.createDiv({ cls: "stoneintelligence-people" });
      if (note.collaborators.length === 0) {
        people.createSpan({ cls: "stoneintelligence-muted", text: "nur du" });
      }
      for (const person of note.collaborators) {
        const chip = people.createSpan({ cls: "stoneintelligence-person" });
        renderPerson(chip, person.name, person.color);
        chip.createSpan({ text: person.name });
        chip.setAttr("aria-label", `${person.name} ist gerade in dieser Notiz`);
      }
    }
  }

  private renderProblems(container: HTMLElement): void {
    const problems = this.host.activity.problems();
    if (problems.length === 0) {
      return;
    }
    const section = this.section(container, "Braucht Aufmerksamkeit");
    for (const problem of problems) {
      const row = this.fileRow(section, problem.path, "alert-triangle");
      row.addClass("is-problem");
      row.createDiv({ cls: "stoneintelligence-row-detail", text: problem.message });
      if (problem.actions?.length) {
        const actions = row.createDiv({ cls: "stoneintelligence-row-actions" });
        for (const action of problem.actions) {
          const button = actions.createEl("button", { text: action.label });
          button.onclick = () => action.run();
        }
      }
    }
  }

  private renderActivity(container: HTMLElement): void {
    const entries = this.host.activity.recent().slice(0, 20);
    const section = this.section(container, "Letzte Aktivität");
    if (entries.length === 0) {
      section.createDiv({ cls: "stoneintelligence-muted", text: "Noch nichts passiert." });
      return;
    }
    for (const entry of entries) {
      this.activityRow(section, entry);
    }
  }

  private activityRow(section: HTMLElement, entry: ActivityEntry): void {
    const meta = ACTIVITY_TEXT[entry.kind];
    const row = this.fileRow(section, entry.path, meta.icon);
    row.createDiv({
      cls: "stoneintelligence-row-detail",
      text: entry.detail ?? meta.text,
    });
    row.querySelector(".stoneintelligence-row-head")?.createSpan({ cls: "stoneintelligence-row-when", text: formatRelativeTime(entry.at) });
  }

  private renderFooter(container: HTMLElement): void {
    const footer = container.createDiv({ cls: "stoneintelligence-footer" });
    const account = this.host.accountName();
    if (account) {
      footer.createDiv({ text: `Angemeldet als ${account}` });
    }
    if (this.host.vaultName()) {
      const count = this.host.linkedCount();
      footer.createDiv({ text: `${count.toLocaleString("de-DE")} ${count === 1 ? "Notiz" : "Notizen"} verknüpft` });
    }
    const settings = footer.createEl("a", { text: "Einstellungen", href: "#" });
    settings.onclick = (event) => {
      event.preventDefault();
      this.host.openSettings();
    };
  }

  private section(container: HTMLElement, title: string): HTMLElement {
    const section = container.createDiv();
    section.createDiv({ cls: "stoneintelligence-section-title", text: title });
    return section;
  }

  private fileRow(section: HTMLElement, path: string, icon: string): HTMLElement {
    const row = section.createDiv({ cls: "stoneintelligence-row" });
    const head = row.createDiv({ cls: "stoneintelligence-row-head" });
    setIcon(head.createSpan({ cls: "stoneintelligence-row-icon" }), icon);
    const name = head.createEl("a", { cls: "stoneintelligence-row-name", text: basename(path), href: "#" });
    name.setAttr("aria-label", path);
    name.onclick = (event) => {
      event.preventDefault();
      this.host.openFile(path);
    };
    return row;
  }

  private button(parent: HTMLElement, label: string, onClick: () => void, cta = false, disabled = false): void {
    const button = parent.createEl("button", { cls: cta ? "mod-cta" : "", text: label });
    button.disabled = disabled;
    button.onclick = onClick;
  }

  private iconButton(parent: HTMLElement, label: string, icon: string, onClick: () => void): void {
    const button = parent.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
    setIcon(button, icon);
    button.onclick = onClick;
  }
}

function basename(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.md$/i, "");
}
