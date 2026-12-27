import { type App, Modal, Notice } from "obsidian";
import { explainAccessError } from "../sync/accessPlan";
import { activityLines, describeEvent, formatDate } from "../sync/historyText";
import { type HistoryEvent, HttpError, type NoteApiClient, type NoteHistory } from "../sync/NoteApiClient";
import { describeVersion, explainVersionError, lineDiff, type NoteVersion, type VersionList } from "../sync/versionText";
import { coreLayers, layerClip } from "../sync/stone";
import { shortWhen } from "../sync/when";
import { confirmAction } from "./ConfirmModal";
import type { ShareTarget } from "./ShareModal";
import { renderSlice, setStoneImage } from "./stoneArt";

const SHOWN_VERSIONS = 20;
/** Mehr liefert der Server nicht auf einmal. */
const MAX_VERSIONS = 500;

/**
 * "Verlauf und Protokoll…": bei einer Notiz ihre Versionen als Bohrkern (ansehen, vergleichen,
 * wiederherstellen), bei einer Datei, wer sie angelegt, zuletzt bearbeitet und zuletzt geoeffnet hat und was mit ihr geschah; bei einem Ordner (oder dem ganzen Vault) dessen Protokoll.
 * Der Server zeigt jeder Person nur, was sie sehen darf.
 */
export class HistoryModal extends Modal {
  /** Wer schnell durch die Schichten klickt, soll nicht die Antwort von vorhin sehen. */
  private detailRequest = 0;

  constructor(
    app: App,
    private readonly api: NoteApiClient,
    private readonly vaultId: string,
    private readonly target: ShareTarget,
  ) {
    super(app);
  }

  onOpen(): void {
    const label = this.target.path === "" ? "ganzer Vault" : this.target.path;
    this.setTitle(`Verlauf: ${label}`);
    this.modalEl.addClass("stoneintelligence-history-modal");
    this.contentEl.addClass("stoneintelligence-history");
    this.contentEl.createEl("p", { cls: "setting-item-description", text: "Wird geladen…" });
    void this.load();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async load(): Promise<void> {
    try {
      if (this.target.kind === "entry") {
        const noteId = this.target.noteId;
        const [history, versions] = await Promise.all([
          this.api.noteHistory(this.vaultId, noteId),
          isNote(this.target.path) ? this.api.noteVersions(this.vaultId, noteId).catch(() => null) : Promise.resolve(null),
        ]);
        this.renderNote(history, versions);
      } else {
        this.renderEvents(await this.api.vaultLog(this.vaultId, this.target.path), true);
      }
    } catch (error) {
      this.contentEl.empty();
      this.contentEl.createEl("p", {
        cls: "stoneintelligence-invite-error",
        text: error instanceof HttpError ? explainAccessError(error.status) : (error as Error).message,
      });
    }
  }

  private renderNote(history: NoteHistory, versions: VersionList | null): void {
    this.contentEl.empty();
    const summary = this.contentEl.createEl("ul", { cls: "stoneintelligence-history-summary" });
    for (const line of history.activity ? activityLines(history.activity) : ["Gelöscht – es bleibt das Protokoll."]) {
      summary.createEl("li", { text: line });
    }
    if (versions && versions.versions.length > 0 && this.target.kind === "entry") {
      this.renderVersions(this.contentEl.createDiv(), this.target.noteId, versions, SHOWN_VERSIONS);
    }
    // Neueste zuerst - der Server liefert die Ereignisse eines Eintrags chronologisch.
    this.renderEvents([...history.events].reverse(), false);
  }

  private renderEvents(events: HistoryEvent[], showPlace: boolean): void {
    if (showPlace) {
      this.contentEl.empty();
    }
    this.contentEl.createEl("h4", { text: "Protokoll" });
    if (events.length === 0) {
      this.contentEl.createEl("p", { cls: "setting-item-description", text: "Noch nichts, was du sehen darfst." });
      return;
    }
    const list = this.contentEl.createEl("ol", { cls: "stoneintelligence-history-events" });
    for (const event of events) {
      const item = list.createEl("li");
      item.createEl("span", { text: describeEvent(event) });
      item.createEl("span", { cls: "stoneintelligence-history-when", text: formatDate(event.occurredAt) });
    }
  }

  private renderVersions(section: HTMLElement, noteId: string, list: VersionList, shown: number): void {
    section.empty();
    section.addClass("stoneintelligence-versions");
    const side = section.createDiv();
    const detail = section.createDiv({ cls: "stoneintelligence-version-detail" });
    const core = coreLayers(list.versions, shown, list.total);
    const items = side.createEl("ol", { cls: "stoneintelligence-core" });
    items.style.height = `${core.height}px`;
    setStoneImage(items, this.vaultId);
    const buttons: HTMLElement[] = [];
    const show = (version: NoteVersion, index: number) => {
      buttons.forEach((button, at) => button.setAttribute("aria-pressed", String(at === index)));
      void this.renderVersionDetail(detail, noteId, version, index === 0, () => this.reloadVersions(section, noteId));
    };
    core.layers.forEach((layer, index) => {
      const item = items.createEl("li");
      item.style.cssText = `top:${layer.top}px;height:${layer.height}px`;
      const { who, when } = describeVersion(layer.version);
      const button = item.createEl("button", { cls: "stoneintelligence-layer", attr: { "aria-pressed": "false", title: `${who}, ${when}` } });
      renderSlice(button, layer.top, layerClip(core.layers[index - 1]?.version.revision ?? null, layer.version.revision));
      button.createSpan({ cls: "stoneintelligence-layer-who", text: who });
      button.createSpan({ cls: "stoneintelligence-history-when", text: shortWhen(layer.version.endedAt) });
      button.addEventListener("click", () => {
        show(layer.version, index);
        // Schmal liegt die Fassung unter dem Kern und wäre sonst außer Sicht.
        detail.scrollIntoView({ block: "nearest" });
      });
      buttons.push(button);
    });
    show(core.layers[0]!.version, 0);
    const more = list.total - Math.min(shown, list.versions.length);
    if (more > 0 && list.versions.length < MAX_VERSIONS) {
      side.createEl("button", { text: `${more} ältere Versionen zeigen` }).addEventListener("click", () => {
        if (shown < list.versions.length) {
          this.renderVersions(section, noteId, list, list.versions.length);
          return;
        }
        void this.api.noteVersions(this.vaultId, noteId, MAX_VERSIONS)
          .then((all) => this.renderVersions(section, noteId, all, all.versions.length))
          .catch((error) => new Notice(messageOf(error)));
      });
    } else if (more > 0) {
      side.createEl("p", { cls: "setting-item-description", text: `Die ältesten ${more} Versionen sind hier nicht aufgeführt.` });
    }
  }

  private async renderVersionDetail(detail: HTMLElement, noteId: string, version: NoteVersion, current: boolean,
                                    reload: () => void): Promise<void> {
    const request = ++this.detailRequest;
    detail.empty();
    const { who, when } = describeVersion(version);
    detail.createEl("h4", { text: `${who}, ${when}` });
    if (current) {
      detail.createEl("p", { cls: "setting-item-description", text: "Das ist der aktuelle Stand." });
      return;
    }
    const loading = detail.createEl("p", { cls: "setting-item-description", text: "Wird geladen…" });
    try {
      const shown = await this.api.noteVersion(this.vaultId, noteId, version.revision);
      if (request !== this.detailRequest) {
        return;
      }
      loading.remove();
      const rows = lineDiff(shown.current, shown.text);
      if (rows.length === 0) {
        detail.createEl("p", { cls: "setting-item-description", text: "So sieht die Notiz gerade aus." });
        return;
      }
      detail.createEl("p", { cls: "setting-item-description", text: "Was sich gegenüber jetzt ändern würde:" });
      const table = detail.createDiv({ cls: "stoneintelligence-diff" });
      for (const row of rows) {
        table.createDiv({ cls: `stoneintelligence-diff-${row.kind}`, text: row.text === "" ? " " : row.text });
      }
      const restore = detail.createEl("button", { cls: "mod-cta", text: "Diese Version wiederherstellen" });
      restore.addEventListener("click", () => void this.restore(noteId, version, restore, reload));
    } catch (error) {
      if (request !== this.detailRequest) {
        return;
      }
      loading.remove();
      detail.createEl("p", { cls: "stoneintelligence-invite-error", text: messageOf(error) });
    }
  }

  private async restore(noteId: string, version: NoteVersion, button: HTMLButtonElement, reload: () => void): Promise<void> {
    const { who, when } = describeVersion(version);
    const confirmed = await confirmAction(this.app, "Version wiederherstellen",
      `Die Notiz bekommt wieder den Text vom ${when} (${who}). Das ist eine neue Änderung: alle Versionen dazwischen bleiben erhalten und lassen sich ebenso zurückholen.`,
      "Wiederherstellen");
    if (!confirmed) {
      return;
    }
    button.disabled = true;
    try {
      const result = await this.api.restoreVersion(this.vaultId, noteId, version.revision);
      new Notice(result.changed ? "Version wiederhergestellt." : "Die Notiz hatte diesen Text schon.");
      reload();
    } catch (error) {
      button.disabled = false;
      new Notice(messageOf(error));
    }
  }

  private reloadVersions(section: HTMLElement, noteId: string): void {
    void this.api.noteVersions(this.vaultId, noteId)
      .then((list) => this.renderVersions(section, noteId, list, SHOWN_VERSIONS))
      .catch((error) => new Notice(messageOf(error)));
  }
}

function isNote(path: string): boolean {
  return path.toLowerCase().endsWith(".md");
}

function messageOf(error: unknown): string {
  return error instanceof HttpError ? explainVersionError(error.status) : (error as Error).message;
}
