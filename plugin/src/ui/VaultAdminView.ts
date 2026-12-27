import { ItemView, Notice, Setting, type WorkspaceLeaf } from "obsidian";
import { explainAccessError, type Permission, permissionsLabel } from "../sync/accessPlan";
import { canCancel, jobStatusText } from "../sync/aiJobText";
import { describeEvent, formatDate, retentionLabel } from "../sync/historyText";
import { deviceLine, deviceStatusText, formatAllowedLines, parseAllowedLines } from "../sync/devicesText";
import type { PluginPolicy, PolicyMode } from "../sync/pluginPolicy";
import {
  type AiJob, type DeviceView, type HistoryEvent, HttpError, type LinkingSettings, type NoteApiClient, type PendingInvitation, type VaultGroup, type VaultMember, type VaultRole,
} from "../sync/NoteApiClient";
import { confirmAction } from "./ConfirmModal";
import { idpLinkText, personLabel } from "./peopleText";
import { markPerson } from "./stoneArt";

export const VIEW_TYPE_VAULT_ADMIN = "stoneintelligence-vault-admin";

export interface VaultAdminHost {
  api(): NoteApiClient;
  currentVaultId(): string | null;
  vaultName(): string | null;
  accountName(): string | null;
  openInvite(): void;
  vaultRenamed(name: string): void;
  /** Vorgabe „nur Arbeitsbereiche" (ADR 0013), wie zuletzt vom Server gelesen. */
  selectiveSync(): boolean;
  selectiveSyncChanged(enabled: boolean): void;
}

export type Tab = "members" | "groups" | "roles" | "invitations" | "devices" | "ai" | "log" | "settings";
const TABS: { id: Tab; label: string }[] = [
  { id: "members", label: "Mitglieder" },
  { id: "groups", label: "Gruppen" },
  { id: "roles", label: "Rollen" },
  { id: "invitations", label: "Einladungen" },
  { id: "devices", label: "Geräte" },
  { id: "ai", label: "KI" },
  { id: "log", label: "Protokoll" },
  { id: "settings", label: "Einstellungen" },
];
const ALL: Permission[] = ["READ", "WRITE", "CREATE", "DELETE", "MANAGE"];
const WORD: Record<Permission, string> = { READ: "Lesen", WRITE: "Bearbeiten", CREATE: "Anlegen", DELETE: "Löschen", MANAGE: "Verwalten" };

/**
 * "Vault-Verwaltung" in Obsidian (ADR 0011): Mitglieder, Gruppen, Rollen, Einladungen und das
 * Protokoll - dasselbe wie im Web-Dashboard. Wer nicht verwaltet, sieht alles nur lesend und kann
 * den Vault verlassen.
 */
export class VaultAdminView extends ItemView {
  private tab: Tab = "members";
  private members: VaultMember[] = [];
  private groups: VaultGroup[] = [];
  private roles: VaultRole[] = [];
  private invitations: PendingInvitation[] = [];
  private log: HistoryEvent[] = [];
  private jobs: AiJob[] = [];
  /** `null`: ältere Server ohne Plugin-Steuerung (ADR 0019) - dann entfällt der Reiter. */
  private policy: PluginPolicy | null = null;
  private devices: DeviceView[] = [];
  private linking: LinkingSettings | null = null;
  /** `undefined`: ältere Server ohne Aufbewahrungsfrist - dann entfällt die Einstellung. */
  private retention: number | null | undefined;
  private canWrite = false;
  private jobTimer: number | null = null;
  private manage = false;
  private busy = false;
  private error = "";
  private message = "";

  constructor(leaf: WorkspaceLeaf, private readonly host: VaultAdminHost) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_VAULT_ADMIN;
  }

  getDisplayText(): string {
    return "Vault-Verwaltung";
  }

  getIcon(): string {
    return "users";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("stoneintelligence-admin", "stoneintelligence-list");
    await this.reload();
  }

  async onClose(): Promise<void> {
    window.clearTimeout(this.jobTimer ?? undefined);
    this.contentEl.empty();
  }

  /** Von aussen, z. B. nach "Mit KI einlesen". */
  async showTab(tab: Tab): Promise<void> {
    this.tab = tab;
    await this.reload();
  }

  /** Von aussen, z. B. nach einer Rechte-Ankuendigung. */
  async reload(): Promise<void> {
    const vaultId = this.host.currentVaultId();
    if (!vaultId) {
      this.error = "Dieser Obsidian-Vault ist mit keinem StoneIntelligence-Vault verbunden.";
      this.render();
      return;
    }
    try {
      const api = this.host.api();
      const [members, groups, roles, permissions] = await Promise.all([
        api.listMembers(vaultId), api.listGroups(vaultId), api.listRoles(vaultId), api.permissions(vaultId),
      ]);
      this.members = members;
      this.groups = groups;
      this.roles = roles;
      this.manage = permissions.includes("MANAGE");
      this.canWrite = permissions.includes("WRITE");
      this.invitations = this.manage ? await api.listInvitations(vaultId) : [];
      this.log = await api.vaultLog(vaultId, "", 100);
      this.jobs = await api.listAiJobs(vaultId).catch(() => []);
      // Aeltere Server kennen die Verlinkung noch nicht - dann entfaellt der Abschnitt.
      this.linking = await api.linkingSettings(vaultId).catch(() => null);
      this.policy = this.manage ? await api.pluginPolicy(vaultId).catch(() => null) : null;
      this.devices = this.policy ? await api.listDevices(vaultId).catch(() => []) : [];
      this.retention = this.manage ? await api.auditRetention(vaultId).then((loaded) => loaded.days, () => undefined) : undefined;
      this.error = "";
    } catch (error) {
      this.error = describe(error);
    }
    this.render();
  }

  private async run(action: (api: NoteApiClient, vaultId: string) => Promise<unknown>, done: string): Promise<void> {
    const vaultId = this.host.currentVaultId();
    if (this.busy || !vaultId) {
      return;
    }
    this.busy = true;
    this.error = "";
    this.message = "";
    this.render();
    try {
      await action(this.host.api(), vaultId);
      this.message = done;
    } catch (error) {
      this.error = describe(error);
    } finally {
      this.busy = false;
    }
    await this.reload();
  }

  private renderRetention(root: HTMLElement, current: number | null): void {
    const choices = [365, 730, 1095, 1825, 3650];
    const options = current !== null && !choices.includes(current) ? [...choices, current].sort((a, b) => a - b) : choices;
    new Setting(root).setName("Protokoll aufbewahren")
      .setDesc("Ältere Ereignisse werden jede Nacht gelöscht. Einträge der KI und ihrer Änderungssätze bleiben immer erhalten. Jede Änderung der Frist steht selbst im Protokoll.")
      .addDropdown((dropdown) => {
        dropdown.addOption("", "Unbegrenzt");
        for (const days of options) {
          dropdown.addOption(String(days), retentionLabel(days));
        }
        dropdown.setValue(current === null ? "" : String(current)).setDisabled(this.busy).onChange(async (value) => {
          const days = value === "" ? null : Number(value);
          if (days !== null && !(await confirmAction(this.app, "Frist setzen?",
            `Protokolleinträge, die älter als ${retentionLabel(days)} sind, werden bei der nächsten nächtlichen Bereinigung gelöscht. Einträge der KI bleiben.`, "Frist setzen"))) {
            dropdown.setValue(current === null ? "" : String(current));
            return;
          }
          await this.run((api, vaultId) => api.setAuditRetention(vaultId, days), days === null ? "Das Protokoll wird unbegrenzt aufbewahrt." : `Das Protokoll wird ${retentionLabel(days)} aufbewahrt.`);
        });
      });
  }

  private render(): void {
    const root = this.contentEl;
    root.empty();
    root.createDiv({ cls: "stoneintelligence-vault-name", text: this.host.vaultName() ?? "Vault" });
    const tabs = root.createDiv({ cls: "stoneintelligence-admin-tabs" });
    for (const tab of TABS) {
      if (((tab.id === "invitations" || tab.id === "settings") && !this.manage) || (tab.id === "devices" && !this.policy)) {
        continue;
      }
      const button = tabs.createEl("button", { text: tab.label, attr: { "aria-pressed": String(tab.id === this.tab) } });
      button.onclick = () => {
        this.tab = tab.id;
        this.message = "";
        this.render();
      };
    }
    if (this.message) {
      root.createEl("p", { cls: "stoneintelligence-invite-message", text: this.message });
    }
    if (this.error) {
      root.createEl("p", { cls: "stoneintelligence-invite-error", text: this.error });
    }
    const body = root.createDiv();
    switch (this.tab) {
      case "members":
        this.renderMembers(body);
        break;
      case "groups":
        this.renderGroups(body);
        break;
      case "roles":
        this.renderRoles(body);
        break;
      case "invitations":
        this.renderInvitations(body);
        break;
      case "devices":
        this.renderDevices(body);
        break;
      case "ai":
        this.renderJobs(body);
        break;
      case "log":
        this.renderLog(body);
        break;
      case "settings":
        this.renderSettings(body);
        break;
    }
    this.scheduleJobRefresh();
  }

  private renderSettings(root: HTMLElement): void {
    let name = this.host.vaultName() ?? "";
    new Setting(root).setName("Name des Vaults")
      .addText((text) => text.setValue(name).onChange((value) => (name = value)))
      .addButton((button) => button.setButtonText("Umbenennen").setDisabled(this.busy).onClick(() => {
        if (name.trim()) {
          void this.run(async (api, vaultId) => {
            const renamed = await api.renameVault(vaultId, name.trim());
            this.host.vaultRenamed(renamed.name);
          }, `Der Vault heißt jetzt „${name.trim()}“.`);
        }
      }));
    new Setting(root).setName("Nur Arbeitsbereiche synchronisieren")
      .setDesc("Für große Vaults: Jedes Gerät lädt nur die Ordner, die seine Person wählt, statt des ganzen Vaults. Einzelne Geräte können es trotzdem umstellen.")
      .addToggle((toggle) => toggle.setValue(this.host.selectiveSync()).setDisabled(this.busy).onChange((enabled) => {
        void this.run(async (api, vaultId) => {
          const updated = await api.setSelectiveSync(vaultId, enabled);
          this.host.selectiveSyncChanged(updated.selectiveSync ?? enabled);
        }, enabled ? "Geräte synchronisieren jetzt nur ihre Arbeitsbereiche." : "Geräte synchronisieren wieder den ganzen Vault.");
      }));
    if (this.retention !== undefined) {
      this.renderRetention(root, this.retention);
    }
  }

  private renderMembers(root: HTMLElement): void {
    if (this.manage) {
      new Setting(root).setClass("stoneintelligence-lead-action")
        .addButton((button) => button.setButtonText("Mitbearbeiter einladen").setCta().onClick(() => this.host.openInvite()));
    }
    const me = this.host.accountName();
    for (const member of this.members) {
      const label = personLabel(member.subject, member.displayName);
      const row = new Setting(root).setName(member.subject === me ? `${label} (du)` : label)
        .setDesc(`${permissionsLabel(member.permissions)}${member.groups.length ? `, in ${member.groups.map((g) => g.name).join(", ")}` : ""}`);
      markPerson(row, member.subject);
      if (member.subject === me) {
        row.addButton((button) => button.setButtonText("Vault verlassen").setWarning().setDisabled(this.busy).onClick(async () => {
          if (await confirmAction(this.app, "Vault verlassen?", "Du verlierst den Zugriff auf alle Notizen dieses Vaults, bis dich jemand wieder einlädt.", "Verlassen")) {
            await this.run((api, vaultId) => api.removeFromVault(vaultId, member.subject), "Du hast den Vault verlassen.");
          }
        }));
      } else if (this.manage) {
        row.addButton((button) => button.setButtonText("Entfernen").setDisabled(this.busy).onClick(async () => {
          if (await confirmAction(this.app, `${member.subject} entfernen?`, `${member.subject} verliert alle Gruppen und persönlichen Freigaben in diesem Vault.`, "Entfernen")) {
            await this.run((api, vaultId) => api.removeFromVault(vaultId, member.subject), `${member.subject} ist nicht mehr im Vault.`);
          }
        }));
      }
    }
  }

  private renderGroups(root: HTMLElement): void {
    if (this.manage) {
      let name = "";
      new Setting(root).setName("Neue Gruppe")
        .addText((text) => text.setPlaceholder("z. B. Lektorat").onChange((value) => (name = value)))
        .addButton((button) => button.setButtonText("Anlegen").setDisabled(this.busy).onClick(() => {
          if (name.trim()) {
            void this.run((api, vaultId) => api.createGroup(vaultId, name.trim()), `Gruppe „${name.trim()}“ angelegt.`);
          }
        }));
    }
    for (const group of this.groups) {
      root.createEl("h4", { text: group.name });
      const linkText = idpLinkText({ idpGroup: group.idpGroup ?? null, idpMemberCount: group.idpMemberCount ?? null });
      const nameOf = (subject: string) => personLabel(subject, group.memberNames?.[subject]);
      if (!this.manage) {
        const roleNames = this.roles.filter((role) => group.roleIds.includes(role.id)).map((role) => role.name);
        new Setting(root).setName("Rollen").setDesc(roleNames.length ? roleNames.join(", ") : "keine");
        if (linkText) {
          new Setting(root).setName("Identitätsanbieter").setDesc(linkText);
        }
        new Setting(root).setName(linkText ? "Außerdem direkt" : "Mitglieder")
          .setDesc(group.memberSubjects.map(nameOf).join(", ") || "niemand");
        continue;
      }
      this.renderIdpLink(root, group, linkText);
      for (const role of this.roles) {
        new Setting(root).setName(`Rolle „${role.name}“`).setDesc(permissionsLabel(role.permissions))
          .addToggle((toggle) => toggle.setValue(group.roleIds.includes(role.id)).setDisabled(this.busy).onChange((on) => {
            void this.run((api, vaultId) => on ? api.assignRole(vaultId, group.id, role.id) : api.unassignRole(vaultId, group.id, role.id),
              on ? `„${group.name}“ hat jetzt die Rolle „${role.name}“.` : `„${group.name}“ hat die Rolle „${role.name}“ nicht mehr.`);
          }));
      }
      for (const subject of group.memberSubjects) {
        markPerson(new Setting(root).setName(nameOf(subject)), subject)
          .addExtraButton((button) => button.setIcon("x").setTooltip("Aus der Gruppe nehmen").setDisabled(this.busy)
            .onClick(() => void this.run((api, vaultId) => api.removeGroupMember(vaultId, group.id, subject), `${subject} ist nicht mehr in „${group.name}“.`)));
      }
      const candidates = this.members.filter((member) => !group.memberSubjects.includes(member.subject));
      let chosen = candidates[0]?.subject ?? "";
      let newName = group.name;
      const actions = new Setting(root);
      if (candidates.length > 0) {
        actions.addDropdown((dropdown) => {
          for (const member of candidates) {
            dropdown.addOption(member.subject, member.subject);
          }
          dropdown.onChange((value) => (chosen = value));
        }).addButton((button) => button.setButtonText("Hinzufügen").setDisabled(this.busy)
          .onClick(() => void this.run((api, vaultId) => api.addGroupMember(vaultId, group.id, chosen), `${chosen} ist jetzt in „${group.name}“.`)));
      }
      new Setting(root).setName("Gruppe umbenennen oder löschen")
        .addText((text) => text.setValue(group.name).onChange((value) => (newName = value)))
        .addButton((button) => button.setButtonText("Umbenennen").setDisabled(this.busy).onClick(() => {
          if (newName.trim() && newName.trim() !== group.name) {
            void this.run((api, vaultId) => api.renameGroup(vaultId, group.id, newName.trim()), `Gruppe heißt jetzt „${newName.trim()}“.`);
          }
        }))
        .addButton((button) => button.setButtonText("Löschen").setWarning().setDisabled(this.busy).onClick(async () => {
          if (await confirmAction(this.app, `Gruppe „${group.name}“ löschen?`, "Ihre Mitglieder verlieren die Rechte, die sie über diese Gruppe hatten, und ihre Freigaben fallen weg.", "Löschen")) {
            await this.run((api, vaultId) => api.deleteGroup(vaultId, group.id), `Gruppe „${group.name}“ gelöscht.`);
          }
        }));
    }
  }

  /**
   * ADR 0013: statt jede Person einzuladen, eine Gruppe des Identitaetsanbieters verknuepfen - etwa
   * "alle Beschaeftigten" lesen, jede Abteilung schreibt ihren Ordner.
   */
  private renderIdpLink(root: HTMLElement, group: VaultGroup, linkText: string | null): void {
    let idpGroup = group.idpGroup ?? "";
    const setting = new Setting(root).setName("Identitätsanbieter")
      .setDesc(linkText ?? "Gruppe aus dem Firmen-Login verknüpfen: Wer dort Mitglied ist, ist es hier auch – ohne Einladung.")
      .addText((text) => text.setPlaceholder("Name wie im Login, z. B. alle-mitarbeitenden").setValue(idpGroup)
        .onChange((value) => (idpGroup = value)))
      .addButton((button) => button.setButtonText(group.idpGroup ? "Ändern" : "Verknüpfen").setDisabled(this.busy).onClick(() => {
        if (idpGroup.trim() && idpGroup.trim() !== group.idpGroup) {
          void this.run((api, vaultId) => api.linkIdpGroup(vaultId, group.id, idpGroup.trim()),
            `„${group.name}“ ist jetzt mit „${idpGroup.trim()}“ verknüpft.`);
        }
      }));
    if (group.idpGroup) {
      setting.addButton((button) => button.setButtonText("Lösen").setWarning().setDisabled(this.busy).onClick(async () => {
        if (await confirmAction(this.app, `Verknüpfung von „${group.name}“ lösen?`,
          `Wer nur über „${group.idpGroup}“ dazugehört, verliert die Rechte aus dieser Gruppe. Direkt eingetragene Mitglieder bleiben.`, "Lösen")) {
          await this.run((api, vaultId) => api.unlinkIdpGroup(vaultId, group.id), `„${group.name}“ ist nicht mehr verknüpft.`);
        }
      }));
    }
  }

  private renderRoles(root: HTMLElement): void {
    if (this.manage) {
      let name = "";
      const chosen = new Set<Permission>(["READ"]);
      const create = new Setting(root).setName("Neue Rolle").addText((text) => text.setPlaceholder("z. B. Redaktion").onChange((value) => (name = value)));
      create.addButton((button) => button.setButtonText("Anlegen").setDisabled(this.busy).onClick(() => {
        if (name.trim() && chosen.size > 0) {
          void this.run((api, vaultId) => api.createRole(vaultId, name.trim(), [...chosen]), `Rolle „${name.trim()}“ angelegt.`);
        }
      }));
      this.permissionBoxes(create, chosen, (permission, on) => (on ? chosen.add(permission) : chosen.delete(permission)));
    }
    for (const role of this.roles) {
      const row = new Setting(root).setName(role.name);
      if (!this.manage) {
        row.setDesc(permissionsLabel(role.permissions));
        continue;
      }
      this.permissionBoxes(row, new Set(role.permissions), (permission, on) => {
        const next = on ? [...role.permissions, permission] : role.permissions.filter((p) => p !== permission);
        void this.run((api, vaultId) => api.updateRole(vaultId, role.id, null, next), `Rolle „${role.name}“: ${permissionsLabel(next)}.`);
      });
      row.addExtraButton((button) => button.setIcon("trash").setTooltip("Rolle löschen").setDisabled(this.busy).onClick(async () => {
        if (await confirmAction(this.app, `Rolle „${role.name}“ löschen?`, "Gruppen mit dieser Rolle verlieren deren Rechte.", "Löschen")) {
          await this.run((api, vaultId) => api.deleteRole(vaultId, role.id), `Rolle „${role.name}“ gelöscht.`);
        }
      }));
    }
  }

  /** Fünf beschriftete Kästchen unter dem Rollennamen. */
  private permissionBoxes(row: Setting, checked: ReadonlySet<Permission>, onChange: (permission: Permission, on: boolean) => void): void {
    row.settingEl.addClass("stoneintelligence-role");
    const list = row.infoEl.createDiv({ cls: "stoneintelligence-permissions" });
    for (const permission of ALL) {
      const label = list.createEl("label");
      const box = label.createEl("input", { type: "checkbox" });
      box.checked = checked.has(permission);
      box.disabled = this.busy;
      box.addEventListener("change", () => onChange(permission, box.checked));
      label.appendText(WORD[permission]);
    }
  }

  private renderInvitations(root: HTMLElement): void {
    new Setting(root).setClass("stoneintelligence-lead-action")
      .addButton((button) => button.setButtonText("Mitbearbeiter einladen").setCta().onClick(() => this.host.openInvite()));
    if (this.invitations.length === 0) {
      root.createEl("p", { cls: "setting-item-description", text: "Keine offenen Einladungen." });
    }
    for (const invitation of this.invitations) {
      new Setting(root).setName(invitation.email)
        .setDesc(`${invitation.access === "READ" ? "lesen" : "bearbeiten"}, gültig bis ${formatDate(invitation.expiresAt)}`)
        .addButton((button) => button.setButtonText("Zurückziehen").setDisabled(this.busy)
          .onClick(() => void this.run((api, vaultId) => api.revokeInvitation(vaultId, invitation.id), `Einladung an ${invitation.email} zurückgezogen.`)));
    }
  }

  /** ADR 0012: naechtliche Verlinkung - woertliche Nennungen von Titeln und Aliasen werden zu Links. */
  private renderLinking(root: HTMLElement): void {
    const linking = this.linking;
    if (!linking) {
      return;
    }
    root.createEl("h4", { text: "Verlinkung" });
    root.createEl("p", {
      cls: "setting-item-description",
      text: "Nennt eine Notiz den Titel oder einen Alias einer anderen, wird die Stelle zum Link – "
        + "nur eingefügtes Markup, der Text bleibt wie er ist. Das geschieht auf dem Server, ohne externe KI. "
        + "Jeder Lauf lässt sich unter „KI-Änderungen“ rückgängig machen.",
    });
    const save = (change: Partial<LinkingSettings>): void => {
      const next = { ...linking, ...change };
      void this.run((api, vaultId) => api.updateLinking(vaultId, {
        enabled: next.enabled, linkHumanNotes: next.linkHumanNotes, maxLinksPerNote: next.maxLinksPerNote, service: next.service,
        mode: next.mode ?? null,
      }), next.enabled ? "Die Verlinkung läuft jetzt jede Nacht um 2 Uhr." : "Die nächtliche Verlinkung ist aus.");
    };
    new Setting(root).setName("Was verlinkt wird")
      .setDesc(linking.mode === "AI"
        ? "Eine KI entscheidet, ob ähnliche Notizen wirklich zusammengehören, und wählt die Stelle. Dafür gehen nachts Auszüge an den KI-Anbieter – nur von Notizen, deren Verfasser zugestimmt haben (unten)."
        : "Ähnliche Inhalte kommen unter „Verwandt“ – berechnet auf dem Server, ohne externe KI.")
      .addDropdown((dropdown) => dropdown
        .addOption("LITERAL", "Nur wörtliche Nennungen")
        .addOption("SEMANTIC", "Auch ähnliche Inhalte")
        .addOption("AI", "Ähnliche Inhalte, von einer KI geprüft")
        .setValue(linking.mode ?? "LITERAL")
        .setDisabled(!this.manage || this.busy)
        .onChange((value) => save({ mode: value as LinkingSettings["mode"] })));
    if (linking.mode === "AI") {
      new Setting(root).setName("Meine Notizen dürfen zur KI-Prüfung")
        .setDesc(`Auszüge deiner Notizen gehen dann nachts an den KI-Anbieter (auch in die USA, s. Datenschutzerklärung) und, wenn du „Frag den Vault“ mit einem externen Dienst nutzt, auch dorthin. `
          + `Jederzeit widerrufbar. Bisher zugestimmt: ${linking.aiConsentCount ?? 0} Mitglied(er).`)
        .addToggle((toggle) => toggle.setValue(Boolean(linking.aiConsent)).setDisabled(this.busy)
          .onChange((on) => void this.run((api, vaultId) => api.setLinkingConsent(vaultId, on),
            on ? "Deine Notizen dürfen jetzt zur KI-Prüfung." : "Deine Notizen gehen nicht mehr zur KI-Prüfung.")));
    }
    new Setting(root).setName("Jede Nacht um 2 Uhr verlinken")
      .setDesc(linking.enabled && linking.requestedBy ? `Läuft mit den Rechten von ${linking.requestedBy}.` : "Aus.")
      .addToggle((toggle) => toggle.setValue(linking.enabled).setDisabled(!this.manage || this.busy)
        .onChange((on) => save({ enabled: on })));
    new Setting(root).setName("Auch in Notizen von Menschen")
      .setDesc("Aus: Links nur in Notizen, die die KI geschrieben hat.")
      .addToggle((toggle) => toggle.setValue(linking.linkHumanNotes).setDisabled(!this.manage || this.busy)
        .onChange((on) => save({ linkHumanNotes: on })));
    let max = linking.maxLinksPerNote === null ? "" : String(linking.maxLinksPerNote);
    new Setting(root).setName("Höchstens neue Links je Notiz und Lauf").setDesc("Leer lassen für unbegrenzt.")
      .addText((text) => text.setPlaceholder("unbegrenzt").setValue(max).setDisabled(!this.manage || this.busy)
        .onChange((value) => (max = value.trim())))
      .addButton((button) => button.setButtonText("Speichern").setDisabled(!this.manage || this.busy).onClick(() => {
        const parsed = max === "" ? null : Number.parseInt(max, 10);
        if (parsed !== null && (!Number.isFinite(parsed) || parsed < 1)) {
          this.error = "Bitte eine Zahl ab 1 eintragen oder das Feld leer lassen.";
          this.render();
          return;
        }
        save({ maxLinksPerNote: parsed });
      }));
    new Setting(root).setName("Jetzt verlinken")
      .setDesc(linking.lastRunAt ? `Zuletzt: ${formatDate(linking.lastRunAt)}` : "Noch nie gelaufen.")
      .addButton((button) => button.setButtonText("Jetzt verlinken").setDisabled(!this.canWrite || this.busy)
        .onClick(() => void this.run((api, vaultId) => api.runLinking(vaultId), "Die Verlinkung läuft – den Fortschritt siehst du unten.")));
  }

  private renderDevices(root: HTMLElement): void {
    const policy = this.policy;
    if (!policy) {
      return;
    }
    root.createEl("p", {
      cls: "setting-item-description",
      text: "Mit „Durchsetzen“ dürfen sich nur noch Geräte verbinden, auf denen ausschließlich die freigegebenen Community-Plugins aktiv sind. "
        + "Das StoneIntelligence-Plugin ist immer erlaubt. Das ist eine Leitplanke im Plugin; ein hartes Schloss braucht die Geräteverwaltung deiner IT.",
    });
    let mode: PolicyMode = policy.mode;
    let list = formatAllowedLines(policy.allowed);
    new Setting(root).setName("Plugin-Richtlinie")
      .addDropdown((dropdown) => dropdown.addOption("OFF", "Aus").addOption("ENFORCE", "Durchsetzen").setValue(mode)
        .setDisabled(this.busy).onChange((value) => (mode = value as PolicyMode)));
    new Setting(root).setName("Freigegebene Plugins")
      .setDesc("Eine Zeile je Plugin: die Kennung aus dessen manifest.json, optional mit @Version, wenn nur diese Version erlaubt sein soll.")
      .addTextArea((text) => {
        text.setValue(list).setDisabled(this.busy).onChange((value) => (list = value));
        text.inputEl.rows = 6;
      });
    new Setting(root).addButton((button) => button.setButtonText("Richtlinie speichern").setCta().setDisabled(this.busy).onClick(() => {
      const parsed = parseAllowedLines(list);
      if (parsed.error) {
        this.error = parsed.error;
        this.render();
        return;
      }
      void this.run((api, vaultId) => api.setPluginPolicy(vaultId, { mode, allowed: parsed.rules }),
        mode === "ENFORCE" ? "Die Richtlinie wird durchgesetzt." : "Die Richtlinie ist aus.");
    }));

    root.createEl("h4", { text: "Geräte" });
    if (this.devices.length === 0) {
      root.createEl("p", { cls: "setting-item-description", text: "Noch kein Gerät hat sich gemeldet." });
    }
    for (const device of this.devices) {
      const row = new Setting(root).setName(`${device.name}: ${deviceStatusText(device)}`).setDesc(deviceLine(device));
      if (device.revoked || device.wipePending) {
        row.addButton((button) => button.setButtonText("Wieder zulassen").setDisabled(this.busy)
          .onClick(() => void this.run((api, vaultId) => api.reinstateDevice(vaultId, device.deviceId), `„${device.name}“ ist wieder zugelassen.`)));
        continue;
      }
      row.addButton((button) => button.setButtonText("Gerät sperren").setDisabled(this.busy).onClick(async () => {
        if (await confirmAction(this.app, "Gerät sperren?", `„${device.name}“ von ${device.person} kann danach nicht mehr synchronisieren.`, "Sperren")) {
          await this.run((api, vaultId) => api.revokeDevice(vaultId, device.deviceId), `„${device.name}“ ist gesperrt.`);
        }
      }));
      row.addButton((button) => button.setButtonText("Daten auf dem Gerät löschen").setWarning().setDisabled(this.busy).onClick(async () => {
        if (await confirmAction(this.app, "Daten auf dem Gerät löschen?",
          `Beim nächsten Verbinden löscht „${device.name}“ von ${device.person} seine lokale Kopie dieses Vaults endgültig und meldet sich ab. Das Gerät ist danach gesperrt.`, "Löschen")) {
          await this.run((api, vaultId) => api.wipeDevice(vaultId, device.deviceId), `„${device.name}“ löscht die Daten beim nächsten Verbinden.`);
        }
      }));
    }
  }

  private renderJobs(root: HTMLElement): void {
    this.renderLinking(root);
    root.createEl("h4", { text: "Aufträge" });
    root.createEl("p", {
      cls: "setting-item-description",
      text: "PDFs und Textdateien liest du per Rechtsklick → „Mit KI einlesen…“ ein. Was die KI geschrieben hat, lässt sich unter „KI-Änderungen“ rückgängig machen.",
    });
    if (this.jobs.length === 0) {
      root.createEl("p", { cls: "setting-item-description", text: "Noch keine KI-Aufträge." });
    }
    for (const job of this.jobs) {
      const row = new Setting(root).setName(job.fileName).setDesc(`${jobStatusText(job)}, ${job.requestedBy}, ${formatDate(job.createdAt)}`);
      if (canCancel(job)) {
        row.addButton((button) => button.setButtonText("Abbrechen").setDisabled(this.busy).onClick(async () => {
          const running = job.status === "RUNNING";
          if (!running || await confirmAction(this.app, "Laufendes Einlesen abbrechen?", "Was die KI schon geschrieben hat, wird rückgängig gemacht.", "Abbrechen")) {
            await this.run((api, vaultId) => api.cancelAiJob(vaultId, job.id), `„${job.fileName}“ abgebrochen.`);
          }
        }));
      }
    }
  }

  /** Solange etwas laeuft und der KI-Reiter offen ist, alle paar Sekunden den Fortschritt holen. */
  private scheduleJobRefresh(): void {
    window.clearTimeout(this.jobTimer ?? undefined);
    if (this.tab === "ai" && this.jobs.some(canCancel)) {
      this.jobTimer = window.setTimeout(() => void this.reload(), 5000);
    }
  }

  private renderLog(root: HTMLElement): void {
    if (this.log.length === 0) {
      root.createEl("p", { cls: "setting-item-description", text: "Noch nichts, was du sehen darfst." });
      return;
    }
    const list = root.createEl("ol", { cls: "stoneintelligence-history-events" });
    for (const event of this.log) {
      const item = list.createEl("li");
      item.createEl("span", { text: describeEvent(event) });
      item.createEl("span", { cls: "stoneintelligence-history-when", text: formatDate(event.occurredAt) });
    }
  }
}

function describe(error: unknown): string {
  if (error instanceof HttpError) {
    return explainAccessError(error.status);
  }
  const message = (error as Error).message ?? String(error);
  new Notice(`StoneIntelligence: ${message}`);
  return message;
}
