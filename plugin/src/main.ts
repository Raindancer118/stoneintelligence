import { Compartment } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { apiVersion, FileSystemAdapter, MarkdownView, Notice, Platform, Plugin, setIcon, TAbstractFile, TFile, TFolder } from "obsidian";
import * as Y from "yjs";
import {
  type FolderOp, isExcluded, isExcludedFolder, isNoteOp, migrateSettings, queueDelete, queueFolderOp, queueRename,
  type StoneIntelligenceSettings, type VaultSyncState, applyServer, emptyVaultState, sameServer, wsUrlFor,
} from "./settings";
import { isInsideFolder, isSyncableFolderPath, planFolders } from "./sync/folderPlan";
import { isSyncableFilePath } from "./sync/filePlan";
import { contentTypeFor, FileSync, type FileVaultPort } from "./sync/fileSync";
import { actorDisplayNameFromAccessToken, displayNameFromClaims, pickUserColor } from "./sync/actorIdentity";
import { AuthentikAuthClient, TokenRefreshRejectedError, type StoredTokens } from "./sync/AuthentikAuthClient";
import { dedupeInFlight } from "./sync/dedupeInFlight";
import { awaitDesktopRedirectCode, cancelDesktopRedirect, DESKTOP_REDIRECT_URI, openAuthorizationUrlDesktop } from "./sync/desktopAuthRedirect";
import { awaitCatchupComplete, awaitConnected, connectForCatchup } from "./sync/catchupConnection";
import { applyReadOnly, bindEditorToText, unbindEditor } from "./sync/editorBinding";
import { type Badge, badgeFor, isReadOnly, type Permission } from "./sync/accessPlan";
import { planEditorBindings } from "./sync/editorBindingPlan";
import {
  awaitMobileRedirect, handleMobileRedirectCallback, MOBILE_REDIRECT_ACTION, MOBILE_REDIRECT_URI,
  openAuthorizationUrlMobile, type PendingAuthCallback,
} from "./sync/mobileAuthRedirect";
import {
  MultiplexedTransport, VAULT_ACCESS_CHANGED, VAULT_FOLDERS_CHANGED, VAULT_NOTE_CREATED, VAULT_NOTE_DELETED, VAULT_NOTE_RENAMED, VAULT_NOTE_UPDATED,
} from "./sync/multiplexedTransport";
import { type CommentNotification, type EntryKinds, type FileLimits, HttpError, kindsParam, NoteApiClient, type NoteListItem, type VaultSummary } from "./sync/NoteApiClient";
import {
  type ContentSyncPorts, type ContentSyncResult, conflictCopyPath, hasUnsyncedLocalEdits, prepareNoteDoc, resolveFirstContact,
  revertReadOnlyEdit, syncNoteContent, textOfState,
} from "./sync/noteContentSync";
import { NoteStateStore } from "./sync/NoteStateStore";
import { OperationJournal } from "./sync/OperationJournal";
import { isCanvasPath, isSyncablePath, planReconciliation, type ReconcileAction } from "./sync/reconcilePlan";
import { canvasOfState, revertReadOnlyCanvasEdit, syncCanvasContent } from "./sync/canvasSync";
import { type CanvasLiveHost, CanvasLiveManager } from "./sync/canvasLiveManager";
import { parseCanvas, serializeCanvas } from "./sync/canvasDoc";
import { SyncActivity } from "./sync/SyncActivity";
import { SyncClient } from "./sync/SyncClient";
import { TicketClient } from "./sync/TicketClient";
import { DeviceGateError } from "./sync/deviceGate";
import { type DeviceReportResult, prepareConnection } from "./sync/deviceSession";
import { PluginGovernor, type ObsidianPlugins } from "./sync/PluginGovernor";
import { parsePolicy, type PluginPolicy } from "./sync/pluginPolicy";
import { CONNECT_ACTION, type ConnectLink, parseConnectLink } from "./sync/connectLink";
import { desktopVaults } from "./sync/desktopVaults";
import { findLinkedVault, newVaultFiles, suggestVaultPath, vaultPathForPickedFolder } from "./sync/localVaultPlan";
import { ConnectVaultModal } from "./ui/ConnectVaultModal";
import { serverSwitchWarning } from "./ui/connectText";
import { type PropertiesInDocument, propertiesDefault } from "./ui/propertiesDisplay";
import { DeletionConflictModal } from "./ui/DeletionConflictModal";
import { AiChangesModal } from "./ui/AiChangesModal";
import { InviteModal } from "./ui/InviteModal";
import { ShareModal, type ShareTarget } from "./ui/ShareModal";
import { HistoryModal } from "./ui/HistoryModal";
import { AskVaultModal } from "./ui/AskVaultModal";
import { SimilarNotesModal } from "./ui/SimilarNotesModal";
import { type Tab as VaultAdminTab, VaultAdminView, VIEW_TYPE_VAULT_ADMIN } from "./ui/VaultAdminView";
import { type CommentTarget, CommentsView, VIEW_TYPE_COMMENTS } from "./ui/CommentsView";
import { CommentModal } from "./ui/CommentModal";
import { NotificationsModal } from "./ui/NotificationsModal";
import { noticeText, summaryText, unseenMentions } from "./ui/mentionNotice";
import { makeAnchor } from "./sync/commentAnchor";
import type { Member } from "./sync/commentText";
import { AiReadModal, type AiReadTarget } from "./ui/AiReadModal";
import { canReadWithAi } from "./sync/aiJobText";
import { StoneIntelligenceSettingTab } from "./ui/SettingsTab";
import { FolderPickerModal } from "./ui/FolderPickerModal";
import { FetchFromVaultModal } from "./ui/FetchFromVaultModal";
import { confirmAction } from "./ui/ConfirmModal";
import { ServerMirror } from "./sync/serverMirror";
import { effectiveScope, inScope, isAreasMode, outOfScope, scopeKey } from "./sync/workAreas";
import { presentStatus, type StatusPresentation, STONE_WHOLE } from "./ui/statusPresentation";
import { registerStoneIcons } from "./ui/stoneIcons";
import { type Collaborator, type LiveNote, StatusView, VIEW_TYPE_STATUS } from "./ui/StatusView";
import { debugLog } from "./debugLog";

/**
 * Sicherheitsnetz-Takt fuer den Abgleich. Anlage/Umbenennung/Loeschung UND Inhaltsaenderungen
 * geschlossener Notizen kommen sofort per Vault-Ankuendigung; dieser Takt faengt nur ab, was
 * trotzdem durchrutscht (z. B. aeltere Server ohne Inhalts-Ankuendigung). Dank Server-Revisionen
 * kostet ein Durchlauf ohne Aenderungen genau eine Listen-Anfrage - frueher wurde alle 90s JEDE
 * Notiz einzeln gejoint.
 */
const RECONCILE_INTERVAL_MS = 30_000;
/** Plugin-Richtlinie durchsetzen (ADR 0019): jede Minute; gemeldet wird alle zehn Minuten. */
const GOVERNANCE_INTERVAL_MS = 60_000;
const GOVERNANCE_REPORT_EVERY = 10;
const GATE_NOTICE_INTERVAL_MS = 5 * 60_000;
/** Erwähnungen (ADR 0016): so oft fragt das Plugin nach neuen Hinweisen. */
const MENTION_POLL_MS = 60_000;
/** So viele neue Erwähnungen zeigt das Plugin einzeln, mehr fasst es zusammen. */
const MENTION_NOTICES_MAX = 3;
/**
 * Wartezeit nach einer Inhalts-Ankuendigung. Der Server kuendigt hoechstens einmal pro Sekunde
 * und Notiz an; laenger zu warten stellt sicher, dass auch das letzte Update eines Tipp-Schwalls
 * dabei ist - und buendelt den Schwall zu einem einzigen Abgleich.
 */
const REMOTE_CHANGE_DEBOUNCE_MS = 2_500;
/** Nach einer angekuendigten Neuanlage: der Inhalt folgt beim anlegenden Geraet kurz danach. */
const CREATED_FOLLOW_UP_MS = 3_000;
/**
 * Nach einer Ordner- oder Loesch-Ankuendigung kurz warten: die einzelnen Notiz-Loeschungen eines
 * geloeschten Ordners kommen nacheinander an, erst danach ist der Ordner hier leer.
 */
const FOLDER_PASS_DEBOUNCE_MS = 600;
/** Grosse Dateien schreibt ein Programm oft in mehreren Schritten - erst nach einer Pause hochladen. */
const FILE_CHANGE_DEBOUNCE_MS = 1_500;
/** Grenzen des Servers fuer Dateien nur gelegentlich neu abfragen. */
const FILE_LIMITS_TTL_MS = 60 * 60_000;
/**
 * Aeltere Server liefern keine Revisionen - dann liesse sich ohne Join nicht erkennen, ob sich
 * eine Notiz geaendert hat. Damit nicht alle 30s JEDE Notiz gejoint wird, laeuft der volle
 * Inhaltsabgleich in dem Fall nur in diesem (dem frueheren) Takt.
 */
const LEGACY_FULL_CONTENT_INTERVAL_MS = 90_000;
/**
 * Markierung in `blockedPaths`: anderswo geloescht, hier noch unuebertragene Aenderungen - bis
 * zur Entscheidung weder hochladen noch loeschen. Persistiert, damit die Frage einen Neustart
 * uebersteht.
 */
const DELETION_DECISION_PENDING = "deletion-decision-pending";
/** Frist fuer Verbindung + Catchup einer einzelnen Notiz im Hintergrund. */
const CONTENT_SYNC_TIMEOUT_MS = 10_000;
/** Wie lange eine geoeffnete Notiz auf den Server-Stand wartet, bevor sie offline weiterarbeitet. */
const LIVE_CATCHUP_WAIT_MS = 6_000;
/** Lokale Aenderungen (Tippen ohne Live-Bindung, externe Tools) werden gebuendelt uebertragen. */
const LOCAL_CHANGE_DEBOUNCE_MS = 2_000;
const STATE_SAVE_DEBOUNCE_MS = 1_500;
const SETTINGS_SAVE_DEBOUNCE_MS = 1_000;
/** Parallel abgeglichene Notizen je Durchlauf - genug fuer Tempo, wenig genug fuer Mobile. */
const PASS_CONCURRENCY = 3;
const BINDING_RETRY_DELAY_MS = 300;
const BINDING_RETRY_LIMIT = 20;

/**
 * Deterministischer djb2-Hash - reicht als Content-Fingerprint fuer das {@link OperationJournal}
 * (Fehlerklasse 1), muss kryptografisch nicht stark sein.
 */
function hashContent(content: string): string {
  let hash = 5381;
  for (let i = 0; i < content.length; i++) {
    hash = ((hash << 5) + hash + content.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(16);
}

function basename(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.md$/i, "");
}

function parentFolder(path: string): string {
  return path.split("/").slice(0, -1).join("/");
}

/** Eine im Editor geoeffnete Notiz: dauerhaft gejoint, zeichengenau per yCollab gebunden. */
interface LiveSession {
  path: string;
  noteId: string;
  client: SyncClient;
  view: EditorView;
  saveTimer: number | null;
  stopStateSaves: () => void;
}

async function runWithConcurrency<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++];
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * StoneIntelligence-Sync fuer Obsidian.
 *
 * <p>Zwei Pfade teilen sich EINE WebSocket-Verbindung (Toms Vorgabe, s. `multiplexedTransport.ts`):
 * <ul>
 *   <li><b>Geoeffnete Notizen</b> sind dauerhaft gejoint und zeichengenau an ihren Editor gebunden
 *   (yCollab, inkl. Cursor anderer Personen).</li>
 *   <li><b>Alle anderen</b> gleicht ein Abgleich-Durchlauf ab ({@link planReconciliation}): eine
 *   Server-Liste mit Revisionen bestimmt, was sich geaendert hat; nur diese Notizen werden kurz
 *   gejoint. Jede Notiz hat einen lokal gespeicherten Yjs-Zustand ({@link NoteStateStore}) - damit
 *   lassen sich auch Aenderungen, die offline oder bei beendetem Obsidian passiert sind, sauber
 *   mergen statt "Server gewinnt".</li>
 * </ul>
 * Lokale Loeschungen/Umbenennungen landen zuerst in einer dauerhaften Warteschlange und werden
 * uebertragen, sobald der Server erreichbar ist - frueher gingen sie offline schlicht verloren und
 * der naechste Abgleich machte sie rueckgaengig.
 */
export default class StoneIntelligencePlugin extends Plugin {
  settings: StoneIntelligenceSettings = migrateSettings(null);
  readonly activity = new SyncActivity();
  private readonly journal = new OperationJournal();
  private stateStore!: NoteStateStore;
  private noteApiClient!: NoteApiClient;
  private readonly seenMentions = new Set<string>();
  private unreadMentions: CommentNotification[] = [];
  private commentMembersCache: { vaultId: string; at: number; members: Member[] } | null = null;
  private authClient!: AuthentikAuthClient;
  private tokenEndpoint: string | null = null;
  /**
   * Dedupliziert gleichzeitige Refresh-Versuche: Authentik rotiert Refresh-Tokens, ein zweiter,
   * quasi zeitgleicher Versuch mit demselben Token scheitert garantiert mit HTTP 400 (live
   * beobachtet: WS blieb dauerhaft auf "verbindet").
   */
  private readonly dedupeTokenRefresh = dedupeInFlight<StoredTokens>();
  private transport: MultiplexedTransport | null = null;
  private pendingAuthCallback: PendingAuthCallback | null = null;

  private readonly live = new Map<string, LiveSession>();
  private readonly liveStarting = new Set<string>();
  /** Geoeffnete Canvas (ADR 0018) - getrennt von den Editor-Bindungen der Notizen. */
  private readonly canvasLive = new CanvasLiveManager(this.canvasHost());
  private readonly liveBindingCompartment = new Compartment();
  /** Schreibschutz fuer Notizen, die man nur lesen darf (ADR 0011) - getrennt von der Live-Bindung. */
  private readonly readOnlyCompartment = new Compartment();
  private readonly readOnlyViews = new WeakMap<EditorView, boolean>();
  /** Rechte je Eintrag (NoteId) aus der letzten Server-Liste. */
  private readonly entryAccess = new Map<string, { permissions?: Permission[] | null; shared?: boolean | null; level?: number }>();
  /** Ordner mit Freigaben, die ich verwalten darf (fuer das "geteilt"-Kennzeichen). */
  private sharedFolders = new Set<string>();
  private liveBindGeneration = 0;
  private editorViewPending = false;
  private bindingRetries = 0;
  private bindingRetryTimer: number | null = null;

  /**
   * Pfade, an denen gerade eine vom SERVER angestossene Aenderung ausgefuehrt wird. Obsidian feuert
   * dafuer dieselben Vault-Events wie fuer eine Nutzeraktion - ohne diesen Guard wuerde sie
   * postwendend als eigene Aenderung zurueckgemeldet.
   */
  private readonly serverDrivenPaths = new Set<string>();
  /** Pfade, deren Notiz gerade auf dem Server angelegt wird - deren eigene Anlage-Ankuendigung ist kein fremdes Ereignis. */
  private readonly uploadingPaths = new Set<string>();
  private readonly localChangeTimers = new Map<string, number>();
  private readonly remoteChangeTimers = new Map<string, number>();
  private readonly noteLocks = new Map<string, Promise<unknown>>();
  private lastLegacyContentPass = 0;
  private passRunning = false;
  private passRequested = false;
  private flushingOps = false;
  private folderPassRunning = false;
  private folderPassRequested = false;
  private folderPassTimer: number | null = null;
  /** Server ohne Ordner-Synchronisation (Endpunkt fehlt) - dann gar nicht erst versuchen. */
  private folderSyncUnsupported = false;
  /** Server-Bestand im Speicher, nachgefuehrt ueber den Aenderungs-Feed (ADR 0013). */
  private readonly mirror = new ServerMirror();
  /** Server ohne Feed: weiter bei jedem Durchlauf die volle Liste. */
  private feedUnsupported = false;
  private readonly dedupeServerRefresh = dedupeInFlight<void>();
  private areaChangeRunning = false;
  /** Waehrend eines Bereichswechsels ruhen die Abgleiche; angefragte laufen danach (scopeChanged). */
  private passesPaused = false;
  /** Datei-Synchronisation (ADR 0009): Grenzen des Servers; `null` = Server kennt keine Dateien. */
  private fileLimits: FileLimits | null | undefined;
  private fileLimitsAt = 0;
  private readonly fileChangeTimers = new Map<string, number>();
  private readonly fileSync = new FileSync({
    vaultId: () => this.settings.vaultId,
    vault: this.fileVaultPort(),
    api: {
      createFile: (vaultId, path) => this.noteApiClient.createFile(vaultId, path),
      uploadFile: (vaultId, id, base, bytes, type) => this.noteApiClient.uploadFile(vaultId, id, base, bytes, type),
      downloadFile: (vaultId, id) => this.noteApiClient.downloadFile(vaultId, id),
      noteStatus: (vaultId, id) => this.noteApiClient.noteStatus(vaultId, id),
    },
    state: () => this.vaultState(),
    save: () => this.requestSettingsSave(),
    report: (path, message) => this.activity.reportProblem(path, message),
    clearProblem: (path) => this.activity.clearProblem(path),
    log: (kind, path, detail) => this.activity.log(kind, path, detail),
    now: () => new Date(),
    askDeletionDecision: (path) => {
      this.vaultState().blockedPaths[path] = DELETION_DECISION_PENDING;
      this.requestSettingsSave();
      this.askDeletionDecision(path);
    },
    contentType: contentTypeFor,
    stillThere: (path) => this.pinIfOutsideAreas(path),
  });
  private settingsSaveTimer: number | null = null;
  /** Loeschkonflikte werden nacheinander gefragt, nie mehrere Dialoge uebereinander. */
  private decisionQueue: Promise<void> = Promise.resolve();
  /** Darf diese Person im aktuellen Vault Mitglieder verwalten (MANAGE)? Steuert, wo "Einladen" erscheint. */
  private manageAllowed = false;
  private readonly decisionsAsked = new Set<string>();
  /** Setzt die Plugin-Richtlinie des Vaults im Plugin durch (ADR 0019). */
  private readonly governor = new PluginGovernor(
    () => (this.app as unknown as { plugins?: ObsidianPlugins }).plugins,
    (message) => new Notice(message, 12_000),
    (message, error) => debugLog(message, error),
  );
  private gateNoticeAt = 0;

  private statusBarEl!: HTMLElement;
  private presenceBarEl!: HTMLElement;

  // ---------------------------------------------------------------------------------------------
  // Lebenszyklus

  async onload(): Promise<void> {
    this.settings = migrateSettings(await this.loadData());
    this.applyPropertiesDefault();
    if (!this.settings.deviceId) {
      this.settings.deviceId = crypto.randomUUID();
    }
    await this.saveData(this.settings);
    this.stateStore = new NoteStateStore(this.app.vault.adapter, `${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/sync-state`);
    this.rebuildClients();
    this.refreshActivityFlags();

    this.registerObsidianProtocolHandler(MOBILE_REDIRECT_ACTION, (params) => {
      const pending = this.pendingAuthCallback;
      this.pendingAuthCallback = null;
      handleMobileRedirectCallback(pending, params as unknown as Record<string, string>);
    });
    this.registerObsidianProtocolHandler(CONNECT_ACTION, (params) => {
      const link = parseConnectLink(params as unknown as Record<string, string | undefined>);
      if (!link) {
        new Notice("StoneIntelligence: Dieser Verbinden-Link ist ungültig.");
        return;
      }
      this.handleConnectLink(link);
    });
    // Link in jeder KI-Quellnotiz: obsidian://stoneintelligence-ai-changes
    this.registerObsidianProtocolHandler("stoneintelligence-ai-changes", () => {
      if (!this.isReady()) {
        new Notice("StoneIntelligence: Erst anmelden und einen Vault verbinden.");
        return;
      }
      this.openAiChanges();
    });
    this.addSettingTab(new StoneIntelligenceSettingTab(this.app, this, this));
    registerStoneIcons();
    this.registerView(VIEW_TYPE_STATUS, (leaf) => new StatusView(leaf, this));
    this.registerView(VIEW_TYPE_VAULT_ADMIN, (leaf) => new VaultAdminView(leaf, {
      api: () => this.noteApiClient,
      currentVaultId: () => this.settings.vaultId || null,
      vaultName: () => this.vaultName(),
      accountName: () => this.accountName(),
      openInvite: () => this.openInvite(),
      selectiveSync: () => this.settings.vaultId ? this.vaultState().vaultSelectiveSync ?? false : false,
      selectiveSyncChanged: (enabled) => {
        void this.applyAreas((state) => ({ ...state, vaultSelectiveSync: enabled }));
      },
      vaultRenamed: (name) => {
        this.settings.vaultName = name;
        void this.saveSettings();
        this.refreshActivityFlags();
      },
    }));
    this.registerView(VIEW_TYPE_COMMENTS, (leaf) => new CommentsView(leaf, {
      api: () => this.noteApiClient,
      vaultId: () => this.settings.vaultId || null,
      activeTarget: () => this.commentTarget(),
      canModerate: (path) => {
        const id = this.vaultState().noteIds[path];
        return Boolean(id && this.entryAccess.get(id)?.permissions?.includes("MANAGE"));
      },
      members: () => this.commentMembers(),
      commentsViewed: (noteId) => void this.markMentionsRead(noteId),
    }));
    this.registerInterval(window.setInterval(() => void this.checkMentions(), MENTION_POLL_MS));
    window.setTimeout(() => void this.checkMentions(), 8_000);
    this.addRibbonIcon(STONE_WHOLE, "StoneIntelligence-Sync", () => void this.activateStatusView());
    this.setupStatusBar();
    this.registerCommands();
    this.registerFileMenu();

    this.registerEditorExtension([this.liveBindingCompartment.of([]), this.readOnlyCompartment.of([])]);
    // `file-open` allein feuert zu frueh (Ziel-View existiert teils noch nicht), `active-leaf-change`
    // deckt Pane-/Tab-Wechsel ab, `layout-change` Oeffnen/Schliessen/Teilen - alle drei muenden in
    // denselben idempotenten Abgleich.
    this.registerEvent(this.app.workspace.on("file-open", () => {
      void this.syncOpenEditorBindings();
      this.applyAccessMarkers();
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
      void this.syncOpenEditorBindings();
      this.updatePresenceBar();
    }));
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      void this.syncOpenEditorBindings();
      this.applyAccessMarkers();
    }));

    this.registerEvent(this.app.vault.on("create", (file) => this.handleLocalCreate(file)));
    this.registerEvent(this.app.vault.on("modify", (file) => void this.handleLocalModify(file)));
    this.registerEvent(this.app.vault.on("delete", (file) => void this.handleLocalDelete(file)));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => void this.handleLocalRename(file, oldPath)));

    this.registerInterval(window.setInterval(() => this.journal.evictOlderThan(5 * 60_000), 60_000));
    this.registerInterval(window.setInterval(() => this.requestPass(), RECONCILE_INTERVAL_MS));
    this.registerInterval(window.setInterval(() => void this.governanceTick(), GOVERNANCE_INTERVAL_MS));
    // Das Betriebssystem meldet, dass das Netz wieder da ist - nicht erst den Backoff abwarten.
    this.registerDomEvent(window, "online", () => this.transport?.reconnectNow());

    this.app.workspace.onLayoutReady(() => {
      // Zuerst aus dem Gedächtnis durchsetzen: auch ohne Netz darf kein verbotenes Plugin laufen (ADR 0019).
      this.governor.setPolicy(this.settings.pluginPolicies[this.settings.vaultId] ?? null);
      void this.governor.enforce();
      if (this.isLoggedIn() && !this.settings.displayName) {
        void this.refreshDisplayName();
      }
      this.startSyncEngine();
      void this.completePendingConnect();
    });
  }

  onunload(): void {
    this.governor.dispose();
    window.clearTimeout(this.bindingRetryTimer ?? undefined);
    for (const timer of [...this.localChangeTimers.values(), ...this.remoteChangeTimers.values(), ...this.fileChangeTimers.values()]) {
      window.clearTimeout(timer);
    }
    window.clearTimeout(this.folderPassTimer ?? undefined);
    if (Platform.isDesktopApp) {
      cancelDesktopRedirect();
    }
    this.stopSyncEngine();
    if (this.settingsSaveTimer !== null) {
      window.clearTimeout(this.settingsSaveTimer);
      void this.saveData(this.settings);
    }
  }

  private isReady(): boolean {
    return Boolean(this.settings.vaultId) && this.isLoggedIn() && !this.settings.paused;
  }

  private refreshActivityFlags(): void {
    this.activity.update({
      configured: Boolean(this.settings.vaultId),
      signedIn: this.isLoggedIn(),
      paused: this.settings.paused,
    });
  }

  /** Verbindung aufbauen und halten, ersten Abgleich anstossen, offene Notizen binden. */
  private startSyncEngine(): void {
    this.refreshActivityFlags();
    if (!this.isReady()) {
      return;
    }
    this.ensureTransport().start();
    this.canvasLive.startPolling();
    this.askPendingDeletionDecisions();
    this.requestPass();
    void this.syncOpenEditorBindings();
    void this.refreshVaultName();
    void this.refreshPermissions();
  }

  private stopSyncEngine(): void {
    for (const path of [...this.live.keys()]) {
      this.detachLive(path);
    }
    void this.canvasLive.detachAll();
    this.transport?.destroy();
    this.transport = null;
    this.activity.update({ connection: "offline" });
    this.refreshActivityFlags();
  }

  private rebuildClients(): void {
    this.authClient = new AuthentikAuthClient({
      issuerUrl: this.settings.oidcIssuerUrl, clientId: this.settings.oidcClientId,
    });
    this.tokenEndpoint = null;
    this.noteApiClient = new NoteApiClient(this.settings.platformApiUrl.replace(/\/+$/, ""), this.getAccessToken);
  }

  private vaultState(): VaultSyncState {
    const vaultId = this.settings.vaultId;
    this.settings.vaults[vaultId] ??= emptyVaultState();
    return this.settings.vaults[vaultId];
  }

  async saveSettings(): Promise<void> {
    if (this.settingsSaveTimer !== null) {
      window.clearTimeout(this.settingsSaveTimer);
      this.settingsSaveTimer = null;
    }
    await this.saveData(this.settings);
  }

  /** Viele kleine Meta-Aenderungen in einem Durchlauf -> ein Schreibvorgang. */
  private requestSettingsSave(): void {
    if (this.settingsSaveTimer !== null) {
      return;
    }
    this.settingsSaveTimer = window.setTimeout(() => {
      this.settingsSaveTimer = null;
      void this.saveData(this.settings);
    }, SETTINGS_SAVE_DEBOUNCE_MS);
  }

  // ---------------------------------------------------------------------------------------------
  // Anmeldung

  /**
   * Liefert ein gueltiges Access-Token, refresht bei Bedarf still im Hintergrund. Arrow-Function,
   * damit `this` beim Durchreichen an NoteApiClient/TicketClient erhalten bleibt.
   */
  private getAccessToken = async (): Promise<string> => {
    const tokens = this.settings.tokens;
    if (!tokens) {
      throw new Error("Nicht angemeldet.");
    }
    if (Date.now() < tokens.expiresAt) {
      return tokens.accessToken;
    }
    const refreshed = await this.dedupeTokenRefresh(() => this.refreshTokens(tokens.refreshToken));
    return refreshed.accessToken;
  };

  /**
   * Loescht die Tokens NUR, wenn Authentik den Refresh-Token definitiv ablehnt
   * (`TokenRefreshRejectedError`). Netzwerkfehler beim Obsidian-Start (noch kein Netz) lassen die
   * Anmeldung unangetastet - sonst war man nach jedem Neustart ohne Netz abgemeldet.
   */
  private async refreshTokens(refreshToken: string): Promise<StoredTokens> {
    try {
      if (!this.tokenEndpoint) {
        this.tokenEndpoint = (await this.authClient.discover()).token_endpoint;
      }
      const refreshed = await this.authClient.refreshAccessToken(this.tokenEndpoint, refreshToken);
      this.settings.tokens = refreshed;
      await this.saveSettings();
      return refreshed;
    } catch (error) {
      if (error instanceof TokenRefreshRejectedError) {
        this.settings.tokens = null;
        await this.saveSettings();
        this.stopSyncEngine();
        // Bleibt stehen, bis sie weggeklickt wird - der Sync steht ab hier still.
        new Notice("StoneIntelligence: Anmeldung abgelaufen, Sync angehalten. Bitte erneut anmelden (Statusleiste anklicken).", 0);
      }
      throw error;
    }
  }

  isLoggedIn(): boolean {
    return this.settings.tokens !== null;
  }

  accountName(): string | null {
    if (!this.isLoggedIn()) {
      return null;
    }
    return this.settings.displayName ?? actorDisplayNameFromAccessToken(this.settings.tokens?.accessToken);
  }

  private actorDisplayName(): string {
    return this.settings.displayName ?? actorDisplayNameFromAccessToken(this.settings.tokens?.accessToken);
  }

  /** Voller Name aus Authentiks `userinfo`; scheitert bewusst leise (Fallback: Token-Claim). */
  private async refreshDisplayName(): Promise<void> {
    try {
      const discovery = await this.authClient.discover();
      if (!discovery.userinfo_endpoint) {
        return;
      }
      const claims = await this.authClient.fetchUserInfo(discovery.userinfo_endpoint, await this.getAccessToken());
      const name = displayNameFromClaims(claims);
      if (name === "Unbekannt") {
        return;
      }
      this.settings.displayName = name;
      await this.saveSettings();
      for (const session of this.live.values()) {
        session.client.awareness.setLocalStateField("user", { name, color: pickUserColor(name) });
      }
      this.activity.touch();
    } catch (error) {
      debugLog("StoneIntelligence: Anzeigename konnte nicht aufgeloest werden", error);
    }
  }

  async login(): Promise<void> {
    const redirect = Platform.isDesktopApp
      ? { redirectUri: DESKTOP_REDIRECT_URI, openAuthorizationUrl: openAuthorizationUrlDesktop, awaitCode: awaitDesktopRedirectCode }
      : {
          redirectUri: MOBILE_REDIRECT_URI,
          openAuthorizationUrl: openAuthorizationUrlMobile,
          awaitCode: (state: string) => this.awaitMobileRedirectCode(state),
        };
    const tokens = await this.authClient.login(redirect);
    this.settings.tokens = tokens;
    await this.saveSettings();
    await this.refreshDisplayName();
    new Notice(this.settings.vaultId
      ? "StoneIntelligence: Angemeldet, Sync läuft."
      : "StoneIntelligence: Angemeldet. Wähle jetzt in den Einstellungen deinen Vault.");
    this.startSyncEngine();
  }

  async logout(): Promise<void> {
    this.settings.tokens = null;
    this.settings.displayName = null;
    await this.saveSettings();
    this.stopSyncEngine();
  }

  private awaitMobileRedirectCode(expectedState: string): Promise<string> {
    const holder = { pending: this.pendingAuthCallback };
    const code = awaitMobileRedirect(expectedState, holder);
    this.pendingAuthCallback = holder.pending;
    return code;
  }

  // ---------------------------------------------------------------------------------------------
  // Vault-Auswahl & Verbindungsdaten (fuer die Einstellungen)

  listVaults(): Promise<VaultSummary[]> {
    return this.noteApiClient.listVaults();
  }

  async selectVault(vault: VaultSummary): Promise<void> {
    if (vault.id === this.settings.vaultId) {
      return;
    }
    this.stopSyncEngine();
    this.settings.vaultId = vault.id;
    this.settings.vaultName = vault.name;
    this.manageAllowed = false;
    this.vaultState();
    await this.saveSettings();
    this.startSyncEngine();
  }

  async createVault(name: string): Promise<void> {
    const vaultId = await this.noteApiClient.createVault(name);
    await this.selectVault({ id: vaultId, name, createdAt: new Date().toISOString() });
  }

  private async refreshPermissions(): Promise<void> {
    try {
      const allowed = (await this.noteApiClient.permissions(this.settings.vaultId)).includes("MANAGE");
      if (allowed !== this.manageAllowed) {
        this.manageAllowed = allowed;
        this.activity.touch();
      }
    } catch {
      // Nur fuer die Anzeige des Einladen-Knopfs - der Server prueft ohnehin selbst.
    }
  }

  canInvite(): boolean {
    return this.isReady() && this.manageAllowed;
  }

  openInvite(): void {
    if (!this.settings.vaultId) {
      return;
    }
    new InviteModal(this.app, this.noteApiClient, this.settings.vaultId, this.vaultName() ?? "Vault").open();
  }

  canOpenVaultAdmin(): boolean {
    return this.isReady();
  }

  openVaultAdmin(): void {
    void this.activateVaultAdminView();
  }

  openAiChanges(): void {
    if (!this.settings.vaultId) {
      return;
    }
    const active = this.app.workspace.getActiveFile();
    new AiChangesModal(this.app, this.noteApiClient, this.settings.vaultId, active?.path ?? null).open();
  }

  /**
   * Obsidians Vault-Einstellung "Eigenschaften im Dokument". `getConfig`/`setConfig` sind nicht Teil
   * der oeffentlichen Plugin-API, aber seit Jahren stabil (geprueft gegen 1.13) - fehlen sie, bleibt
   * alles, wie es ist.
   */
  private vaultConfig(): { getConfig(key: string): unknown; setConfig(key: string, value: unknown): void } | null {
    const vault = this.app.vault as unknown as { getConfig?: unknown; setConfig?: unknown };
    return typeof vault.getConfig === "function" && typeof vault.setConfig === "function"
      ? (vault as unknown as { getConfig(key: string): unknown; setConfig(key: string, value: unknown): void })
      : null;
  }

  private applyPropertiesDefault(): void {
    const config = this.vaultConfig();
    if (!config || this.settings.propertiesDefaultApplied) {
      return;
    }
    const target = propertiesDefault(false, config.getConfig("propertiesInDocument") as string | undefined);
    if (target) {
      config.setConfig("propertiesInDocument", target);
    }
    this.settings.propertiesDefaultApplied = true;
  }

  propertiesHidden(): boolean | null {
    const config = this.vaultConfig();
    return config ? config.getConfig("propertiesInDocument") === "hidden" : null;
  }

  setPropertiesHidden(hidden: boolean): void {
    const value: PropertiesInDocument = hidden ? "hidden" : "visible";
    this.vaultConfig()?.setConfig("propertiesInDocument", value);
  }

  /**
   * Verbinden-Link der Einrichtungsseite: bestaetigen lassen, bei Bedarf anmelden, dann pruefen,
   * dass der Vault fuer dieses Konto wirklich zugaenglich ist, und ihn waehlen.
   */
  private handleConnectLink(link: ConnectLink): void {
    const displayName = link.vaultName ?? "gemeinsamer Vault";
    const otherServer = link.server && !sameServer(this.settings, link.server) ? link.server : null;
    if (!otherServer && link.vaultId === this.settings.vaultId && this.isLoggedIn()) {
      new Notice(`StoneIntelligence: Dieser Obsidian-Vault ist bereits mit „${this.settings.vaultName || displayName}“ verbunden.`);
      void this.activateStatusView();
      return;
    }
    const basePath = this.app.vault.adapter instanceof FileSystemAdapter ? this.app.vault.adapter.getBasePath() : null;
    const vaults = basePath !== null ? desktopVaults() : null;
    let newVaultPath: string | null = null;
    if (vaults && basePath !== null) {
      try {
        // Gibt es auf diesem Geraet schon einen Obsidian-Vault fuer den gemeinsamen Vault, dorthin.
        const linked = findLinkedVault(vaults.list(), basePath, link.vaultId,
          (path) => vaults.readPluginData(path, this.manifest.id));
        if (linked) {
          vaults.open(linked.path, false);
          new Notice(`StoneIntelligence: „${displayName}“ liegt schon im Obsidian-Vault ${linked.path} – er wurde geöffnet.`, 8_000);
          return;
        }
        newVaultPath = suggestVaultPath(basePath, link.vaultName, (path) => vaults.exists(path));
      } catch (error) {
        debugLog("StoneIntelligence: Obsidian-Vaults nicht lesbar - nur Verbinden dieses Vaults", error);
      }
    }
    const knownState = this.settings.vaults[link.vaultId];
    const localNoteCount = this.app.vault.getMarkdownFiles()
      .filter((file) => isSyncablePath(file.path) && !isExcluded(file.path, this.settings.excludedFolders))
      .filter((file) => !knownState?.noteIds[file.path]).length;
    new ConnectVaultModal(this.app, {
      vaultId: link.vaultId,
      vaultName: displayName,
      thisVaultName: this.app.vault.getName(),
      localNoteCount,
      currentVaultName: this.settings.vaultId && this.settings.vaultId !== link.vaultId
        ? (this.settings.vaultName || "einem anderen Vault") : null,
      signedIn: this.isLoggedIn() && !otherServer,
      newVaultPath,
      serverWarning: otherServer ? serverSwitchWarning(otherServer, this.settings) : null,
    }, {
      connectHere: () => void this.connectToVault(link),
      pickFolder: (currentPath) => {
        try {
          const location = vaults?.pickFolder("Ordner für den neuen Vault", currentPath.replace(/[\\/][^\\/]*$/, ""));
          return location && vaults
            ? vaultPathForPickedFolder(location, vaults.isEmptyFolder(location), link.vaultName, (path) => vaults.exists(path))
            : null;
        } catch (error) {
          new Notice(`StoneIntelligence: Ordner-Dialog nicht verfügbar – ${(error as Error).message}. Trag den Pfad direkt ein.`);
          return null;
        }
      },
      createNewVault: (path) => this.createObsidianVault(path, link, basePath as string),
    }).open();
  }

  /**
   * Neuer Obsidian-Vault fuer den gemeinsamen Vault: Plugin samt Server-Einstellungen hinein, in
   * eigenem Fenster oeffnen. Dort verbindet `completePendingConnect` beim ersten Start.
   */
  private createObsidianVault(path: string, link: ConnectLink, basePath: string): void {
    const vaults = desktopVaults();
    try {
      if (!vaults) {
        throw new Error("auf diesem Gerät nicht möglich");
      }
      const pluginDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
      const files = newVaultFiles({
        pluginId: this.manifest.id,
        pluginFiles: vaults.readPluginFiles(`${basePath}/${pluginDir}`),
        settings: this.settings,
        link,
      });
      vaults.createFolder(path, files);
      vaults.open(path, true);
      new Notice(`StoneIntelligence: Neuer Obsidian-Vault angelegt (${path}). Melde dich im neuen Fenster an, dann kommen die Notizen.`, 10_000);
    } catch (error) {
      new Notice(`StoneIntelligence: Neuen Vault anlegen fehlgeschlagen – ${(error as Error).message}`, 10_000);
    }
  }

  /** Erster Start eines von einem anderen Vault angelegten Obsidian-Vaults: jetzt verbinden. */
  private async completePendingConnect(): Promise<void> {
    const link = this.settings.pendingConnect;
    if (!link) {
      return;
    }
    // Vorher loeschen: ein abgebrochenes Anmelden soll nicht bei jedem Start erneut aufgehen.
    this.settings.pendingConnect = null;
    await this.saveSettings();
    await this.connectToVault(link);
  }

  private async connectToVault(link: ConnectLink): Promise<void> {
    try {
      // Im Verbinden-Dialog bestaetigt (bzw. vom anlegenden Vault schon eingetragen).
      if (link.server && applyServer(this.settings, link.server)) {
        await this.saveConnectionSettings();
      }
      if (!this.isLoggedIn()) {
        await this.login();
      }
      const vault = (await this.listVaults()).find((candidate) => candidate.id === link.vaultId);
      if (!vault) {
        new Notice("StoneIntelligence: Du hast (noch) keinen Zugriff auf diesen Vault. Nimm zuerst die Einladung an "
          + "oder bitte die Person, die den Vault verwaltet, dich hinzuzufügen.", 10_000);
        return;
      }
      if (this.settings.paused) {
        this.settings.paused = false;
      }
      await this.selectVault(vault);
      this.startSyncEngine();
      new Notice(`StoneIntelligence: Verbunden mit „${vault.name}“ – die Notizen werden jetzt synchronisiert.`);
      void this.activateStatusView();
    } catch (error) {
      new Notice(`StoneIntelligence: Verbinden fehlgeschlagen – ${(error as Error).message}`);
    }
  }

  private async refreshVaultName(): Promise<void> {
    try {
      const vault = (await this.listVaults()).find((candidate) => candidate.id === this.settings.vaultId);
      if (vault && vault.name !== this.settings.vaultName) {
        this.settings.vaultName = vault.name;
        await this.saveSettings();
        this.activity.touch();
      }
      if (vault && (vault.selectiveSync ?? false) !== (this.vaultState().vaultSelectiveSync ?? false)) {
        await this.applyAreas((state) => ({ ...state, vaultSelectiveSync: vault.selectiveSync ?? false }));
      }
    } catch {
      // Nur Anzeige - der Sync haengt nicht davon ab.
    }
  }

  async saveConnectionSettings(): Promise<void> {
    await this.saveSettings();
    this.stopSyncEngine();
    this.rebuildClients();
    this.startSyncEngine();
  }

  setPaused(paused: boolean): void {
    this.settings.paused = paused;
    void this.saveSettings();
    if (paused) {
      this.stopSyncEngine();
    } else {
      this.startSyncEngine();
    }
  }

  isPaused(): boolean {
    return this.settings.paused;
  }

  /** Serialisiert die reine Verbindungskonfiguration (KEINE Tokens) als JSON. */
  connectionConfigJson(): string {
    const { platformApiUrl, platformWsUrl, vaultId, vaultName, oidcIssuerUrl, oidcClientId } = this.settings;
    return JSON.stringify({ platformApiUrl, platformWsUrl, vaultId, vaultName, oidcIssuerUrl, oidcClientId }, null, 2);
  }

  async applyConnectionConfig(json: string): Promise<void> {
    const parsed = JSON.parse(json) as Partial<StoneIntelligenceSettings>;
    const text = (value: unknown, fallback: string): string => (typeof value === "string" ? value : fallback);
    applyServer(this.settings, {
      platformApiUrl: text(parsed.platformApiUrl, this.settings.platformApiUrl),
      platformWsUrl: text(parsed.platformWsUrl, this.settings.platformWsUrl),
      oidcIssuerUrl: text(parsed.oidcIssuerUrl, this.settings.oidcIssuerUrl),
      oidcClientId: text(parsed.oidcClientId, this.settings.oidcClientId),
    });
    for (const key of ["vaultId", "vaultName"] as const) {
      if (typeof parsed[key] === "string") {
        this.settings[key] = parsed[key] as string;
      }
    }
    if (this.settings.vaultId) {
      this.vaultState();
    }
    await this.saveConnectionSettings();
  }

  // ---------------------------------------------------------------------------------------------
  // UI: Statusleiste, Seitenleiste, Befehle

  private setupStatusBar(): void {
    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("stoneintelligence-status-bar", "mod-clickable");
    this.statusBarEl.onclick = () => this.runStatusAction(presentStatus(this.activity, { pending: this.pendingCount() }).action);
    this.presenceBarEl = this.addStatusBarItem();
    this.presenceBarEl.addClass("stoneintelligence-presence-bar", "mod-clickable");
    this.presenceBarEl.onclick = () => void this.activateStatusView();
    this.register(this.activity.subscribe(() => this.updateStatusBar()));
    this.registerInterval(window.setInterval(() => this.updateStatusBar(), 30_000));
    this.updateStatusBar();
    this.updatePresenceBar();
  }

  private updateStatusBar(): void {
    const status = presentStatus(this.activity, { pending: this.pendingCount() });
    this.statusBarEl.empty();
    this.statusBarEl.className = `status-bar-item plugin-stoneintelligence stoneintelligence-status-bar mod-clickable is-${status.tone}`;
    const icon = this.statusBarEl.createSpan({ cls: "stoneintelligence-status-icon" });
    setIcon(icon, status.icon);
    this.statusBarEl.createSpan({ text: status.label });
    this.statusBarEl.setAttr("aria-label", `StoneIntelligence: ${status.label}. ${status.tooltip}`);
    this.statusBarEl.setAttr("data-tooltip-position", "top");
  }

  /** Wer gerade in der aktiven Notiz mitarbeitet - direkt sichtbar, ohne die Seitenleiste zu oeffnen. */
  private updatePresenceBar(): void {
    const path = this.app.workspace.getActiveFile()?.path;
    const session = path ? this.live.get(path) : undefined;
    const others = session ? this.collaboratorsOf(session) : [];
    this.presenceBarEl.empty();
    this.presenceBarEl.toggle(others.length > 0);
    if (others.length === 0) {
      return;
    }
    setIcon(this.presenceBarEl.createSpan({ cls: "stoneintelligence-status-icon" }), "users");
    this.presenceBarEl.createSpan({ text: others.length === 1 ? others[0].name : `${others.length} Personen` });
    this.presenceBarEl.setAttr("aria-label", `Gerade in dieser Notiz: ${others.map((person) => person.name).join(", ")}`);
    this.presenceBarEl.setAttr("data-tooltip-position", "top");
  }

  runStatusAction(action: StatusPresentation["action"]): void {
    if (action === "settings") {
      this.openSettings();
    } else if (action === "login") {
      this.login().catch((error: Error) => new Notice(`StoneIntelligence: Anmeldung fehlgeschlagen – ${error.message}`));
    } else {
      void this.activateStatusView();
    }
  }

  openSettings(): void {
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    setting?.open();
    setting?.openTabById(this.manifest.id);
  }

  openFile(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      void this.app.workspace.getLeaf(false).openFile(file);
    }
  }

  async activateStatusView(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_STATUS)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_STATUS, active: true });
    }
    void workspace.revealLeaf(leaf);
  }

  pendingCount(): number {
    return this.settings.vaultId ? this.vaultState().pendingOps.length : 0;
  }

  vaultId(): string | null {
    return this.settings.vaultId || null;
  }

  linkedCount(): number {
    return this.settings.vaultId ? Object.keys(this.vaultState().noteIds).length : 0;
  }

  vaultName(): string | null {
    return this.settings.vaultId ? (this.settings.vaultName || this.settings.vaultId) : null;
  }

  liveNotes(): LiveNote[] {
    return [...this.live.values()]
      .map((session) => ({ path: session.path, collaborators: this.collaboratorsOf(session) }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  private collaboratorsOf(session: LiveSession): Collaborator[] {
    const people: Collaborator[] = [];
    const seen = new Set<string>();
    session.client.awareness.getStates().forEach((state, clientId) => {
      const user = (state as { user?: { name?: string; color?: string } }).user;
      if (clientId === session.client.doc.clientID || !user?.name || seen.has(user.name)) {
        return;
      }
      seen.add(user.name);
      people.push({ name: user.name, color: user.color ?? "var(--interactive-accent)" });
    });
    return people;
  }

  syncNow(): void {
    if (!this.isReady()) {
      this.runStatusAction(presentStatus(this.activity, { pending: this.pendingCount() }).action);
      return;
    }
    if (this.transport?.state !== "online") {
      this.transport?.reconnectNow();
    }
    this.requestPass();
  }

  private registerCommands(): void {
    // Befehls-IDs der Vorversion beibehalten - sonst verlieren Nutzer ihre Tastenkuerzel.
    this.addCommand({ id: "resync-all", name: "Jetzt synchronisieren", callback: () => this.syncNow() });
    this.addCommand({ id: "show-status", name: "Sync-Übersicht öffnen", callback: () => void this.activateStatusView() });
    this.addCommand({ id: "fetch-from-vault", name: "Aus dem Vault holen…", callback: () => this.openFetchFromVault() });
    this.addCommand({ id: "add-area", name: "Arbeitsbereich hinzufügen…", callback: () => this.openAreaPicker() });
    this.addCommand({
      id: "login",
      name: "Anmelden",
      checkCallback: (checking) => {
        if (checking) {
          return !this.isLoggedIn();
        }
        this.runStatusAction("login");
        return true;
      },
    });
    this.addCommand({
      id: "logout",
      name: "Abmelden",
      checkCallback: (checking) => {
        if (checking) {
          return this.isLoggedIn();
        }
        void this.logout();
        return true;
      },
    });
    this.addCommand({
      id: "invite",
      name: "Mitbearbeiter einladen",
      checkCallback: (checking) => {
        if (checking) {
          return this.canInvite();
        }
        this.openInvite();
        return true;
      },
    });
    this.addCommand({
      id: "share-active",
      name: "Freigabe der aktuellen Datei",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const target = file && this.isReady() ? this.shareTargetFor(file) : null;
        if (checking || !target) {
          return target !== null;
        }
        this.openShare([target]);
        return true;
      },
    });
    this.addCommand({
      id: "share-vault",
      name: "Freigaben für den ganzen Vault",
      checkCallback: (checking) => {
        if (checking) {
          return this.isReady();
        }
        this.openShare([{ kind: "folder", path: "" }]);
        return true;
      },
    });
    this.addCommand({
      id: "vault-admin",
      name: "Vault-Verwaltung öffnen (Mitglieder, Gruppen, Rollen)",
      checkCallback: (checking) => {
        if (checking) {
          return this.isReady();
        }
        void this.activateVaultAdminView();
        return true;
      },
    });
    this.addCommand({
      id: "history-active",
      name: "Verlauf der aktuellen Datei",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const target = file && this.isReady() ? this.shareTargetFor(file) : null;
        if (checking || !target) {
          return target !== null;
        }
        this.openHistory(target);
        return true;
      },
    });
    this.addCommand({
      id: "similar-active",
      name: "Ähnliche Notizen zur aktuellen Notiz",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const target = file && this.isReady() ? this.shareTargetFor(file) : null;
        const available = target?.kind === "entry" && target.path.toLowerCase().endsWith(".md");
        if (checking || !available || target?.kind !== "entry") {
          return Boolean(available);
        }
        this.openSimilar(target.noteId, target.path);
        return true;
      },
    });
    this.addCommand({
      id: "ask-vault",
      name: "Frag den Vault",
      checkCallback: (checking) => {
        if (checking) {
          return this.isReady();
        }
        this.openAskVault();
        return true;
      },
    });
    this.addCommand({
      id: "comments",
      name: "Kommentare der aktuellen Notiz anzeigen",
      checkCallback: (checking) => {
        const available = this.canComment();
        if (!checking && available) {
          void this.activateCommentsView();
        }
        return available;
      },
    });
    this.addCommand({
      id: "comment-selection",
      name: "Kommentar zur Auswahl",
      editorCheckCallback: (checking, editor) => {
        const target = this.commentTarget();
        const available = target !== null && editor.getSelection().trim() !== "";
        if (!checking && available) {
          this.commentOnSelection(target, editor.getSelection(), editor.getValue(), editor.posToOffset(editor.getCursor("from")));
        }
        return available;
      },
    });
    this.addCommand({
      id: "notifications",
      name: "Hinweise anzeigen",
      checkCallback: (checking) => {
        const available = this.canComment();
        if (!checking && available) {
          new NotificationsModal(this.app, this.noteApiClient, (item) => this.openMention(item)).open();
        }
        return available;
      },
    });
    this.addCommand({
      id: "ai-changes",
      name: "KI-Änderungen anzeigen und rückgängig machen",
      checkCallback: (checking) => {
        if (checking) {
          return this.isReady();
        }
        this.openAiChanges();
        return true;
      },
    });
    this.addCommand({
      id: "toggle-pause",
      name: "Sync pausieren oder fortsetzen",
      callback: () => {
        this.setPaused(!this.settings.paused);
        new Notice(this.settings.paused ? "StoneIntelligence: Sync pausiert." : "StoneIntelligence: Sync läuft wieder.");
      },
    });
    this.addCommand({
      id: "resync-active",
      name: "Aktuelle Notiz neu verbinden",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const available = file instanceof TFile && file.extension === "md" && this.isReady();
        if (checking || !file) {
          return available;
        }
        this.detachLive(file.path);
        void this.syncOpenEditorBindings();
        new Notice(`StoneIntelligence: „${basename(file.path)}“ wird neu verbunden.`);
        return true;
      },
    });
  }

  private registerFileMenu(): void {
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!this.isReady()) {
        return;
      }
      const target = this.shareTargetFor(file);
      if (target) {
        menu.addItem((item) => item.setTitle("StoneIntelligence: Freigabe…").setIcon("users")
          .onClick(() => this.openShare([target])));
        menu.addItem((item) => item.setTitle("StoneIntelligence: Verlauf und Protokoll…").setIcon("history")
          .onClick(() => this.openHistory(target)));
        if (target.kind === "entry" && target.path.toLowerCase().endsWith(".md")) {
          menu.addItem((item) => item.setTitle("StoneIntelligence: Ähnliche Notizen…").setIcon("waypoints")
            .onClick(() => this.openSimilar(target.noteId, target.path)));
        }
      }
      const aiTarget = this.aiTargetFor(file);
      if (aiTarget) {
        menu.addItem((item) => item.setTitle("StoneIntelligence: Mit KI einlesen…").setIcon("sparkles")
          .onClick(() => this.openAiRead([aiTarget])));
      }
      if (!(file instanceof TFile) || file.extension !== "md") {
        return;
      }
      const blocked = this.vaultState().blockedPaths[file.path];
      if (blocked === DELETION_DECISION_PENDING) {
        return;
      }
      menu.addItem((item) =>
        item.setTitle(blocked ? "StoneIntelligence: Erneut versuchen" : "StoneIntelligence: Jetzt synchronisieren")
          .setIcon("refresh-cw")
          .onClick(() => {
            delete this.vaultState().blockedPaths[file.path];
            this.activity.clearProblem(file.path);
            void this.runLocalChange(file.path);
          }),
      );
    }));
    // Mehrfachauswahl im Dateibaum: dieselbe Freigabe fuer alle ausgewaehlten Eintraege.
    this.registerEvent(this.app.workspace.on("files-menu", (menu, files) => {
      if (!this.isReady()) {
        return;
      }
      const targets = files.map((file) => this.shareTargetFor(file)).filter((target): target is ShareTarget => target !== null);
      if (targets.length > 0) {
        menu.addItem((item) => item.setTitle(`StoneIntelligence: Freigabe für ${targets.length} Einträge…`).setIcon("users")
          .onClick(() => this.openShare(targets)));
      }
      const aiTargets = files.map((file) => this.aiTargetFor(file)).filter((target): target is AiReadTarget => target !== null);
      if (aiTargets.length > 0) {
        menu.addItem((item) => item.setTitle(`StoneIntelligence: ${aiTargets.length} Dateien mit KI einlesen…`).setIcon("sparkles")
          .onClick(() => this.openAiRead(aiTargets)));
      }
    }));
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, info) => {
      const commentable = this.commentTarget();
      if (commentable && editor.getSelection().trim() !== "") {
        menu.addItem((item) => item.setTitle("StoneIntelligence: Kommentar zur Auswahl").setIcon("message-square")
          .onClick(() => this.commentOnSelection(commentable, editor.getSelection(), editor.getValue(), editor.posToOffset(editor.getCursor("from")))));
      }
      const target = this.isReady() && info.file ? this.shareTargetFor(info.file) : null;
      if (target) {
        menu.addItem((item) => item.setTitle("StoneIntelligence: Freigabe…").setIcon("users")
          .onClick(() => this.openShare([target])));
      }
    }));
  }

  /** Ordner immer (der Wurzelordner = der ganze Vault), Dateien nur, wenn sie synchronisiert sind. */
  private shareTargetFor(file: TAbstractFile): ShareTarget | null {
    if (file instanceof TFolder) {
      const path = file.isRoot() ? "" : file.path;
      return path === "" || this.isTrackableFolder(path) ? { kind: "folder", path } : null;
    }
    const state = this.vaultState();
    const noteId = state.noteIds[file.path] ?? state.fileIds?.[file.path];
    return noteId ? { kind: "entry", noteId, path: file.path } : null;
  }

  /** Nur synchronisierte PDFs/Textdateien, die ich lesen darf - das Level kommt aus der Server-Liste. */
  private aiTargetFor(file: TAbstractFile): AiReadTarget | null {
    if (!(file instanceof TFile) || !canReadWithAi(file.path)) {
      return null;
    }
    const fileId = this.vaultState().fileIds?.[file.path];
    const level = fileId ? this.entryAccess.get(fileId)?.level : undefined;
    return fileId && level !== undefined ? { fileId, path: file.path, level } : null;
  }

  private openAiRead(targets: AiReadTarget[]): void {
    new AiReadModal(this.app, this.noteApiClient, this.settings.vaultId, targets, () => void this.activateVaultAdminView("ai")).open();
  }

  // ---------------------------------------------------------------------------------------------
  // Kommentare und Erwähnungen (ADR 0016)

  /** Kommentare brauchen nur Anmeldung und Vault - auch bei pausiertem Sync. */
  private canComment(): boolean {
    return Boolean(this.settings.vaultId) && this.isLoggedIn();
  }

  private commentTarget(): CommentTarget | null {
    const file = this.app.workspace.getActiveFile();
    if (!this.canComment() || !(file instanceof TFile) || file.extension !== "md") {
      return null;
    }
    const noteId = this.vaultState().noteIds[file.path];
    return noteId ? { noteId, path: file.path, file } : null;
  }

  private async commentMembers(): Promise<Member[]> {
    const vaultId = this.settings.vaultId;
    if (this.commentMembersCache?.vaultId === vaultId && Date.now() - this.commentMembersCache.at < 5 * 60_000) {
      return this.commentMembersCache.members;
    }
    const members = (await this.noteApiClient.listMembers(vaultId)).map((m) => ({ subject: m.subject, displayName: m.displayName ?? null }));
    this.commentMembersCache = { vaultId, at: Date.now(), members };
    return members;
  }

  async activateCommentsView(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_COMMENTS)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_COMMENTS, active: true });
    }
    void workspace.revealLeaf(leaf);
    if (leaf.view instanceof CommentsView) {
      await leaf.view.reload();
    }
  }

  private commentOnSelection(target: CommentTarget, selected: string, text: string, offset: number): void {
    const anchor = makeAnchor(text, selected, offset);
    if (!anchor) {
      return;
    }
    const title = basename(target.path).replace(/\.md$/i, "");
    new CommentModal(this.app, title, anchor, () => this.commentMembers(), async (body, passage) => {
      await this.noteApiClient.startThread(this.settings.vaultId, target.noteId, body, passage);
      await this.activateCommentsView();
    }).open();
  }

  /** Ein Klick auf einen Hinweis: Notiz öffnen und ihre Kommentare zeigen. */
  private openMention(item: { noteId: string; notePath: string; id: string }): void {
    this.openFile(item.notePath);
    void this.noteApiClient.markNotificationsRead([item.id]).catch(() => undefined);
    window.setTimeout(() => void this.activateCommentsView(), 300);
  }

  /** Neue Erwähnungen als Hinweis zeigen; offline oder ohne Server still bleiben. */
  private async checkMentions(): Promise<void> {
    if (!this.canComment()) {
      return;
    }
    try {
      const { items } = await this.noteApiClient.notifications();
      this.unreadMentions = items.filter((item) => !item.read);
      const fresh = unseenMentions(items, this.seenMentions);
      fresh.forEach((item) => this.seenMentions.add(item.id));
      if (fresh.length > MENTION_NOTICES_MAX) {
        new Notice(`StoneIntelligence: ${summaryText(fresh)}`, 10_000);
        return;
      }
      for (const item of fresh) {
        const notice = new Notice(`StoneIntelligence: ${noticeText(item)}`, 10_000);
        notice.messageEl.addEventListener("click", () => this.openMention(item));
      }
    } catch (error) {
      debugLog("StoneIntelligence: Hinweise nicht abrufbar", error);
    }
  }

  /** Wer die Kommentare einer Notiz ansieht, hat ihre Hinweise gelesen; gefragt wird nur, wenn der letzte Abruf welche hatte. */
  private async markMentionsRead(noteId: string): Promise<void> {
    const ids = this.unreadMentions.filter((item) => item.noteId === noteId && item.vaultId === this.settings.vaultId).map((item) => item.id);
    if (ids.length === 0) {
      return;
    }
    this.unreadMentions = this.unreadMentions.filter((item) => !ids.includes(item.id));
    try {
      await this.noteApiClient.markNotificationsRead(ids);
    } catch (error) {
      debugLog("StoneIntelligence: Hinweise nicht als gelesen markiert", error);
    }
  }

  private openAskVault(): void {
    new AskVaultModal(this.app, this.noteApiClient, this.settings.vaultId, (path) => this.openFile(path)).open();
  }

  private openSimilar(noteId: string, path: string): void {
    new SimilarNotesModal(this.app, this.noteApiClient, this.settings.vaultId, noteId, path, (other) => this.openFile(other)).open();
  }

  private openHistory(target: ShareTarget): void {
    new HistoryModal(this.app, this.noteApiClient, this.settings.vaultId, target).open();
  }

  async activateVaultAdminView(tab?: VaultAdminTab): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_VAULT_ADMIN)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_VAULT_ADMIN, active: true });
    }
    void workspace.revealLeaf(leaf);
    if (tab && leaf.view instanceof VaultAdminView) {
      await leaf.view.showTab(tab);
    }
  }

  /** Offene Verwaltungsansichten nach Rechte-Aenderungen neu laden. */
  private refreshVaultAdminViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_VAULT_ADMIN)) {
      if (leaf.view instanceof VaultAdminView) {
        void leaf.view.reload();
      }
    }
  }

  private openShare(targets: ShareTarget[]): void {
    new ShareModal(this.app, this.noteApiClient, this.settings.vaultId, targets, () => {
      this.requestPass();
      void this.refreshSharedFolders();
    }).open();
  }

  // ---------------------------------------------------------------------------------------------
  // Rechte je Eintrag (ADR 0011): Schreibschutz im Editor, Kennzeichen im Dateibaum

  private rememberAccess(entries: Array<{ id: string; permissions?: Permission[] | null; shared?: boolean | null; noteLevel?: number }>): void {
    this.entryAccess.clear();
    for (const entry of entries) {
      this.entryAccess.set(entry.id, { permissions: entry.permissions, shared: entry.shared, level: entry.noteLevel });
    }
    this.applyAccessMarkers();
  }

  private async refreshSharedFolders(): Promise<void> {
    try {
      const grants = await this.noteApiClient.listGrants(this.settings.vaultId);
      this.sharedFolders = new Set(grants.filter((grant) => grant.target.kind === "folder").map((grant) => grant.target.path));
    } catch (error) {
      // Aeltere Server kennen den Endpunkt nicht - dann eben ohne Ordner-Kennzeichen.
      this.sharedFolders = new Set();
      debugLog("StoneIntelligence: Freigaben nicht abrufbar", error);
    }
    this.applyAccessMarkers();
  }

  private applyAccessMarkers(): void {
    if (!this.isReady()) {
      return;
    }
    const state = this.vaultState();
    for (const { file, view } of this.openMarkdownEditors()) {
      const noteId = state.noteIds[file.path];
      const readOnly = noteId ? isReadOnly(this.entryAccess.get(noteId)?.permissions) : false;
      if (this.readOnlyViews.get(view) !== readOnly) {
        try {
          applyReadOnly(view, this.readOnlyCompartment, readOnly);
          this.readOnlyViews.set(view, readOnly);
        } catch (error) {
          debugLog("StoneIntelligence: Schreibschutz nicht anwendbar", file.path, error);
        }
      }
    }
    this.decorateFileExplorer();
  }

  /**
   * Kennzeichen im Dateibaum. Obsidian bietet dafuer keine API; der Dateibaum fuehrt seine Eintraege
   * aber in `view.fileItems` (von vielen Plugins so genutzt). Fehlt das, gibt es eben keine Kennzeichen.
   */
  private decorateFileExplorer(): void {
    const state = this.vaultState();
    const badges = new Map<string, Badge>();
    for (const [path, id] of [...Object.entries(state.noteIds), ...Object.entries(state.fileIds ?? {})]) {
      const access = this.entryAccess.get(id);
      const badge = access ? badgeFor(access) : null;
      if (badge) {
        badges.set(path, badge);
      }
    }
    for (const folder of this.sharedFolders) {
      if (folder !== "") {
        badges.set(folder, "shared");
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType("file-explorer")) {
      const items = (leaf.view as unknown as { fileItems?: Record<string, { selfEl?: HTMLElement }> }).fileItems;
      if (!items) {
        continue;
      }
      for (const [path, item] of Object.entries(items)) {
        const badge = badges.get(path);
        if (!item.selfEl) {
          continue;
        }
        if (badge) {
          item.selfEl.setAttribute("data-stoneintelligence-access", badge);
          item.selfEl.setAttribute("aria-description", badge === "readonly" ? "Nur lesbar" : "Mit Freigaben");
        } else if (item.selfEl.hasAttribute("data-stoneintelligence-access")) {
          item.selfEl.removeAttribute("data-stoneintelligence-access");
          item.selfEl.removeAttribute("aria-description");
        }
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Verbindung

  /**
   * Die EINE geteilte Sync-Verbindung. Holt bei JEDEM (Re-)Connect ein frisches Single-Use-Ticket
   * (ein Reconnect mit altem Ticket scheiterte garantiert mit 403). Nach jedem Connect wird ein
   * Abgleich angestossen - er holt nach, was an Vault-Ankuendigungen verpasst wurde.
   */
  private ensureTransport(): MultiplexedTransport {
    if (!this.transport) {
      this.transport = new MultiplexedTransport(() => this.issueFreshWsUrl(), (url) => new WebSocket(url), {
        onVaultEvent: (type, noteId, path) => void this.handleVaultEvent(type, noteId, path),
        onStateChange: (state) => {
          this.activity.update({ connection: state });
          if (state === "online") {
            // Notizen, die offline ohne gemeinsame Basis nicht gebunden werden konnten.
            void this.syncOpenEditorBindings();
          }
        },
        onConnected: () => {
          this.requestPass();
          void this.refreshSharedFolders();
        },
        subscribeContentUpdates: true,
        subscribeFolderEvents: true,
        subscribeFileEvents: true,
        subscribeAccessEvents: true,
      });
      this.transport.setScope(this.currentScope());
    }
    return this.transport;
  }

  private async issueFreshWsUrl(): Promise<string> {
    try {
      await this.prepareDevice();
      const ticketClient = new TicketClient(this.settings.platformApiUrl.replace(/\/+$/, ""), this.getAccessToken);
      const ticket = await ticketClient.issueTicket(this.settings.vaultId, this.settings.deviceId);
      this.setDeviceBlock(null);
      return `${wsUrlFor(this.settings)}/ws/sync?ticket=${encodeURIComponent(ticket.token)}`;
    } catch (error) {
      if (error instanceof DeviceGateError) {
        this.setDeviceBlock(error);
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Plugin-Richtlinie und Geräteregister (ADR 0019)

  /** Vor jedem Verbindungsaufbau: melden, Richtlinie durchsetzen, ggf. löschen - sonst gibt es kein Ticket. */
  private async prepareDevice(): Promise<void> {
    const vaultId = this.settings.vaultId;
    await prepareConnection({
      report: (wiped) => this.reportDevice(vaultId, wiped),
      rememberPolicy: (policy) => this.rememberPolicy(vaultId, policy),
      enforce: () => this.governor.enforce(),
      wipe: () => this.wipeLocalCopy(),
    });
  }

  private reportDevice(vaultId: string, wiped: boolean): Promise<DeviceReportResult> {
    return this.noteApiClient.reportDevice(vaultId, this.settings.deviceId, {
      name: this.deviceName(),
      platform: Platform.isMacOS ? "macos" : Platform.isWin ? "windows" : Platform.isLinux ? "linux" : Platform.isIosApp ? "ios" : Platform.isAndroidApp ? "android" : "unbekannt",
      obsidianVersion: apiVersion,
      pluginVersion: this.manifest.version,
      restrictedMode: this.governor.restrictedMode(),
      plugins: this.governor.enabled(),
      wiped,
    });
  }

  private deviceName(): string {
    const os = Platform.isDesktopApp ? (window as unknown as { require?: (id: string) => { hostname?: () => string } }).require?.("os") : undefined;
    return os?.hostname?.() || (Platform.isMobile ? "Mobilgerät" : "Obsidian");
  }

  private rememberPolicy(vaultId: string, policy: PluginPolicy): void {
    const known = this.settings.pluginPolicies[vaultId];
    if (JSON.stringify(known) !== JSON.stringify(policy)) {
      this.settings.pluginPolicies[vaultId] = policy;
      this.requestSettingsSave();
    }
    if (vaultId === this.settings.vaultId) {
      this.governor.setPolicy(parsePolicy(policy));
    }
  }

  /** Statusleiste und einmalige Meldung, wenn der Server dem Gerät die Synchronisation verweigert. */
  private setDeviceBlock(error: DeviceGateError | null): void {
    this.activity.update({ blocked: error?.message ?? null });
    if (error && Date.now() - this.gateNoticeAt > GATE_NOTICE_INTERVAL_MS) {
      this.gateNoticeAt = Date.now();
      new Notice(`StoneIntelligence: ${error.message}`, 15_000);
    }
    this.updateStatusBar();
  }

  /** Jede Minute: Richtlinie durchsetzen; alle zehn Minuten melden, solange verbunden. */
  private governanceCount = 0;
  private async governanceTick(): Promise<void> {
    await this.governor.enforce();
    if (++this.governanceCount % GOVERNANCE_REPORT_EVERY === 0 && this.isReady() && this.activity.connection === "online") {
      try {
        await this.prepareDevice();
      } catch (error) {
        debugLog("StoneIntelligence: Geräte-Meldung fehlgeschlagen", error);
        this.transport?.reconnectNow();
      }
    }
  }

  /**
   * Löschauftrag der Verwaltung: die lokale Kopie des Vaults endgültig löschen (nicht in den Papierkorb, nichts davon
   * an den Server melden), den Sync-Stand vergessen und abmelden.
   */
  private async wipeLocalCopy(): Promise<void> {
    const vaultId = this.settings.vaultId;
    if (!vaultId) {
      return;
    }
    const state = this.vaultState();
    const noteIds = Object.values(state.noteIds);
    const folders = [...(state.knownFolders ?? [])].sort((a, b) => b.length - a.length);
    const paths = [...Object.keys(state.noteIds), ...Object.keys(state.fileIds ?? {})];
    this.stopSyncEngine();
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      this.detachLive(path);
      if (file instanceof TFile) {
        this.serverDrivenPaths.add(path);
        try {
          await this.app.vault.delete(file, true);
        } catch (error) {
          debugLog(`StoneIntelligence: ${path} ließ sich nicht löschen`, error);
        } finally {
          this.serverDrivenPaths.delete(path);
        }
      }
    }
    for (const path of folders) {
      const folder = this.app.vault.getAbstractFileByPath(path);
      if (folder instanceof TFolder && folder.children.length === 0) {
        this.serverDrivenPaths.add(path);
        try {
          await this.app.vault.delete(folder, true);
        } catch (error) {
          debugLog(`StoneIntelligence: Ordner ${path} ließ sich nicht löschen`, error);
        } finally {
          this.serverDrivenPaths.delete(path);
        }
      }
    }
    await Promise.all(noteIds.map((id) => this.stateStore.remove(vaultId, id)));
    this.settings.vaults[vaultId] = emptyVaultState();
    this.settings.tokens = null;
    this.settings.displayName = null;
    await this.saveSettings();
    new Notice("StoneIntelligence: Die Verwaltung hat dieses Gerät gesperrt, die Daten des Vaults wurden hier gelöscht.", 0);
  }

  // ---------------------------------------------------------------------------------------------
  // Abgleich-Durchlauf

  /** Stoesst einen Durchlauf an; laeuft schon einer, folgt genau ein weiterer direkt danach. */
  requestPass(): void {
    if (!this.isReady() || this.passesPaused) {
      return;
    }
    if (this.passRunning) {
      this.passRequested = true;
      return;
    }
    void this.runPasses();
  }

  private async runPasses(): Promise<void> {
    this.passRunning = true;
    try {
      do {
        this.passRequested = false;
        await this.reconcileOnce();
      } while (this.passRequested && this.isReady() && !this.passesPaused);
    } finally {
      this.passRunning = false;
    }
  }

  private async reconcileOnce(): Promise<void> {
    const vaultId = this.settings.vaultId;
    const state = this.vaultState();
    await this.flushPendingOps();

    let serverNotes;
    let serverFiles: import("./sync/filePlan").ServerFile[] = [];
    const limits = await this.currentFileLimits();
    try {
      const entries = await this.serverEntries(vaultId, entryKinds(limits));
      this.rememberAccess(entries);
      serverNotes = entries.filter((entry) => entry.kind !== "FILE");
      serverFiles = entries.filter((entry) => entry.kind === "FILE")
        .map((entry) => ({ id: entry.id, path: entry.path, revision: entry.revision ?? 0, sha256: entry.sha256 ?? null }));
      if (limits?.canvas) {
        // Aeltere Plugins haben Canvas als Datei hochgeladen: in einen gemeinsamen Canvas umwandeln (ADR 0018).
        const legacy = serverFiles.filter((file) => isCanvasPath(file.path));
        if (legacy.length > 0) {
          const converted = await this.convertLegacyCanvases(vaultId, legacy);
          serverFiles = serverFiles.filter((file) => !converted.has(file.id));
          serverNotes = serverNotes.filter((note) => !converted.has(note.id));
        }
        for (const [path, id] of Object.entries(state.fileIds)) {
          if (isCanvasPath(path) && !serverFiles.some((file) => file.id === id)) {
            this.fileSync.localDeleted(path);
          }
        }
      }
    } catch (error) {
      debugLog("StoneIntelligence: Notizliste nicht abrufbar", error);
      return;
    }
    if (vaultId !== this.settings.vaultId || !this.isReady()) {
      return;
    }

    const excluded = this.settings.excludedFolders;
    const fullPlan = planReconciliation({
      serverNotes: serverNotes.filter((note) => !isExcluded(note.path, excluded)),
      localFiles: this.app.vault.getFiles()
        .filter((file) => file.extension === "md" || (file.extension === "canvas" && limits?.canvas === true))
        .filter((file) => !isExcluded(file.path, excluded))
        .map((file) => ({ path: file.path, mtime: file.stat.mtime, size: file.stat.size })),
      noteIds: Object.fromEntries(Object.entries(state.noteIds).filter(([path]) => !isExcluded(path, excluded))),
      meta: state.noteMeta,
      pendingNoteIds: new Set(state.pendingOps.filter(isNoteOp).map((op) => op.noteId)),
      livePaths: new Set([...this.live.keys(), ...this.liveStarting, ...this.canvasLive.paths()]),
      blockedPaths: state.blockedPaths,
    });
    const legacyServer = serverNotes.some((note) => note.revision === undefined);
    const legacyContentDue = Date.now() - this.lastLegacyContentPass >= LEGACY_FULL_CONTENT_INTERVAL_MS;
    const plan = legacyServer && !legacyContentDue
      ? fullPlan.filter((action) => !(action.kind === "sync" && action.serverRevision === null))
      : fullPlan;
    if (legacyServer && legacyContentDue) {
      this.lastLegacyContentPass = Date.now();
    }

    this.activity.beginPass(plan.length);
    try {
      await runWithConcurrency(plan, PASS_CONCURRENCY, async (action) => {
        if (vaultId === this.settings.vaultId && this.isReady()) {
          await this.executeAction(action);
        }
        this.activity.advancePass();
      });
    } finally {
      await this.saveSettings();
      this.activity.endPass(vaultId === this.settings.vaultId);
    }
    await this.reconcileFolders();
    if (limits && vaultId === this.settings.vaultId && this.isReady()) {
      await this.fileSync.reconcile(serverFiles.filter((file) => !isExcluded(file.path, this.settings.excludedFolders)),
        limits.maxFileBytes);
    }
  }

  /**
   * Server-Eintraege fuer den Abgleich. Mit Feed (ADR 0013) aus dem Spiegel: nur die Aenderungen seit dem
   * letzten Mal, voll geladen wird beim ersten Mal und wenn sich meine Sicht geaendert hat.
   */
  private async serverEntries(vaultId: string, includeFiles: EntryKinds): Promise<NoteListItem[]> {
    if (!this.feedUnsupported) {
      await this.dedupeServerRefresh(() => this.refreshServer(vaultId, includeFiles));
      if (!this.feedUnsupported && this.mirror.isReadyFor(vaultId, this.mirrorKey(includeFiles))) {
        return this.mirror.entries();
      }
    }
    const scope = this.currentScope();
    return includeFiles ? this.noteApiClient.listAllEntries(vaultId, scope, includeFiles) : this.noteApiClient.listAllNotes(vaultId, scope);
  }

  /** Fuer den Einstellungs-Tab: `null` ohne verbundenen Vault. */
  areaSummary(): { enabled: boolean; vaultDefault: boolean; areas: string[]; pinned: number } | null {
    if (!this.settings.vaultId) {
      return null;
    }
    const state = this.vaultState();
    return {
      enabled: isAreasMode(state, state.vaultSelectiveSync ?? false),
      vaultDefault: state.vaultSelectiveSync ?? false,
      areas: [...(state.areas ?? [])].sort(),
      pinned: (state.pinned ?? []).length,
    };
  }

  async setAreasMode(enabled: boolean): Promise<void> {
    await this.applyAreas((state) => ({ ...state, areasMode: enabled }));
  }

  openAreaPicker(): void {
    if (!this.isReady()) {
      new Notice("StoneIntelligence: Erst anmelden und einen Vault verbinden.");
      return;
    }
    const state = this.vaultState();
    new FolderPickerModal(this.app, (path) => this.noteApiClient.folderChildren(this.settings.vaultId, path),
      (path) => {
        void this.applyAreas((current) => ({
          ...current,
          areas: [...new Set([...(current.areas ?? []), path])],
          areasMode: isAreasMode(current, current.vaultSelectiveSync ?? false) ? current.areasMode : true,
        }));
        new Notice(`StoneIntelligence: „${path}“ wird jetzt auf diesem Gerät synchronisiert.`);
      },
      (path) => (state.areas ?? []).some((area) => path === area || path.startsWith(`${area}/`)),
    ).open();
  }

  async removeArea(path: string): Promise<void> {
    await this.applyAreas((state) => ({ ...state, areas: (state.areas ?? []).filter((area) => area !== path) }));
  }

  async releasePinned(): Promise<void> {
    await this.applyAreas((state) => ({ ...state, pinned: [] }));
  }

  /**
   * Bereiche aendern. Die neuen gelten erst nach der Entscheidung, was mit Kopien ausserhalb passiert -
   * vorher haette ein Abgleich sie als "fehlt" gesehen und angeheftet (live gefunden). Entfernt wird erst,
   * wenn die neuen Bereiche gelten und kein Durchlauf mit den alten mehr laeuft, sonst kaemen sie wieder.
   */
  private async applyAreas(change: (state: VaultSyncState) => VaultSyncState): Promise<void> {
    if (this.areaChangeRunning) {
      return;
    }
    this.areaChangeRunning = true;
    // Ab hier kein Abgleich, bis Zuordnungen, Bereiche und Dateien zusammenpassen - ein Durchlauf
    // dazwischen hielte die Kopien fuer "fehlt auf dem Server" (anheften) oder holte sie zurueck.
    // Erst pausieren, dann zaehlen: sonst laedt ein laufender Durchlauf waehrenddessen noch Notizen.
    this.passesPaused = true;
    try {
      await this.whenNoPassRuns();
      const state = this.vaultState();
      const next = change({ ...state });
      const nextScope = effectiveScope(next, next.vaultSelectiveSync ?? false);
      const outside = nextScope === null ? [] : outOfScope([...Object.keys(state.noteIds), ...Object.keys(state.fileIds)], nextScope);
      let remove = false;
      if (outside.length > 0) {
        remove = await confirmAction(this.app, "Außerhalb der Arbeitsbereiche",
          `${outside.length} Notizen und Dateien auf diesem Gerät liegen außerhalb deiner Arbeitsbereiche. `
          + "Sollen diese Kopien hier entfernt werden (in den Papierkorb)? Auf dem Server und bei allen anderen bleibt alles, "
          + "und was du hier geändert und noch nicht übertragen hast, bleibt ebenfalls. Ohne Entfernen bleiben sie angeheftet und aktuell.",
          "Vom Gerät entfernen");
      }
      const removable = remove ? await this.cleanCopies(outside) : [];
      const keep = outside.filter((path) => !removable.includes(path));
      this.forgetLocalCopies(removable);
      state.areasMode = next.areasMode;
      state.areas = next.areas;
      state.vaultSelectiveSync = next.vaultSelectiveSync;
      state.pinned = [...new Set([...(next.pinned ?? []), ...keep])].filter((path) => !removable.includes(path));
      await this.trashLocalCopies(removable);
    } finally {
      this.passesPaused = false;
      this.areaChangeRunning = false;
    }
    this.scopeChanged();
  }

  /** Welche dieser Kopien gefahrlos weg koennen: unveraendert seit dem letzten Abgleich, nichts offen. */
  private async cleanCopies(paths: string[]): Promise<string[]> {
    const state = this.vaultState();
    const clean: string[] = [];
    for (const path of paths) {
      const noteId = state.noteIds[path];
      if (noteId) {
        if (!await this.hasUnsyncedEdits(noteId, path) && !state.pendingOps.some((op) => "noteId" in op && op.noteId === noteId)) {
          clean.push(path);
        }
        continue;
      }
      const id = state.fileIds[path];
      const meta = id ? state.fileMeta[id] : undefined;
      const file = this.app.vault.getAbstractFileByPath(path);
      if (id && meta && file instanceof TFile && file.stat.mtime === meta.mtime && file.stat.size === meta.size) {
        clean.push(path);
      }
    }
    return clean;
  }

  private forgetLocalCopies(paths: string[]): void {
    const state = this.vaultState();
    for (const path of paths) {
      const noteId = state.noteIds[path];
      if (noteId) {
        this.detachLive(path);
        this.unmapNote(noteId);
        continue;
      }
      const id = state.fileIds[path];
      if (id) {
        delete state.fileIds[path];
        delete state.fileMeta[id];
      }
    }
    this.requestSettingsSave();
  }

  private async trashLocalCopies(paths: string[]): Promise<void> {
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) {
        continue;
      }
      this.serverDrivenPaths.add(path);
      try {
        await this.app.fileManager.trashFile(file);
        this.activity.log("deleted", path, "Außerhalb der Arbeitsbereiche, vom Gerät entfernt");
      } finally {
        this.serverDrivenPaths.delete(path);
      }
    }
  }

  private async whenNoPassRuns(): Promise<void> {
    for (let attempt = 0; attempt < 600 && (this.passRunning || this.folderPassRunning); attempt++) {
      await new Promise((resolve) => window.setTimeout(resolve, 100));
    }
  }

  /** „Aus dem Vault holen…": Notiz suchen, anheften, holen und oeffnen, sobald sie da ist. */
  openFetchFromVault(): void {
    if (!this.isReady()) {
      new Notice("StoneIntelligence: Erst anmelden und einen Vault verbinden.");
      return;
    }
    new FetchFromVaultModal(this.app, (query) => this.noteApiClient.searchNotes(this.settings.vaultId, query),
      (item) => void this.fetchFromVault(item.path)).open();
  }

  private async fetchFromVault(path: string): Promise<void> {
    const state = this.vaultState();
    if (!inScope(path, this.currentScope())) {
      state.pinned = [...new Set([...(state.pinned ?? []), path])];
      this.scopeChanged();
    } else {
      this.requestPass();
    }
    for (let attempt = 0; attempt < 60; attempt++) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) {
        await this.app.workspace.getLeaf(false).openFile(file);
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 500));
    }
    new Notice(`StoneIntelligence: „${path}“ wird geholt – das dauert gerade länger.`);
  }

  /** Arbeitsbereiche dieses Geraets (ADR 0013); `null` = der ganze Vault. */
  currentScope(): string[] | null {
    if (!this.settings.vaultId) {
      return null;
    }
    const state = this.vaultState();
    return effectiveScope(state, state.vaultSelectiveSync ?? false);
  }

  private mirrorKey(includeFiles: EntryKinds): string {
    return `${kindsFor(includeFiles)}|${scopeKey(this.currentScope())}`;
  }

  /** Bereiche geaendert: Server erfaehrt es sofort, die Liste wird fuer die neuen Bereiche neu geladen. */
  private scopeChanged(): void {
    this.transport?.setScope(this.currentScope());
    this.requestSettingsSave();
    this.requestPass();
  }

  /**
   * Eine Notiz oder Datei ausserhalb der Bereiche ist hier vorhanden (selbst angelegt, geholt, von
   * frueher): sie bleibt aktuell, statt stillschweigend nicht mehr abgeglichen zu werden.
   */
  private pinIfOutsideAreas(path: string): void {
    const scope = this.currentScope();
    if (scope === null || inScope(path, scope)) {
      return;
    }
    const state = this.vaultState();
    state.pinned = [...new Set([...(state.pinned ?? []), path])];
    this.scopeChanged();
  }

  private async refreshServer(vaultId: string, includeFiles: EntryKinds): Promise<void> {
    const kinds = this.mirrorKey(includeFiles);
    const scope = this.currentScope();
    if (this.mirror.isReadyFor(vaultId, kinds) && this.mirror.cursor !== null) {
      try {
        let page;
        do {
          page = await this.noteApiClient.changes(vaultId, this.mirror.cursor, includeFiles, scope);
          if (page === null) {
            this.feedUnsupported = true;
            this.mirror.reset();
            return;
          }
          if (vaultId !== this.settings.vaultId) {
            return;
          }
          this.mirror.apply(page);
        } while (page.more && this.mirror.isReadyFor(vaultId, kinds));
        if (this.mirror.isReadyFor(vaultId, kinds)) {
          return;
        }
      } catch (error) {
        // Unbrauchbarer Cursor (etwa nach einem Server-Umbau): neu anfangen statt haengenzubleiben.
        if (!(error instanceof HttpError && error.status === 400)) {
          throw error;
        }
        this.mirror.reset();
      }
    }
    const start = await this.noteApiClient.changes(vaultId, null, includeFiles, scope);
    if (start === null) {
      this.feedUnsupported = true;
      this.mirror.reset();
      return;
    }
    const entries = includeFiles ? await this.noteApiClient.listAllEntries(vaultId, scope, includeFiles) : await this.noteApiClient.listAllNotes(vaultId, scope);
    const folders = this.folderSyncUnsupported ? null : await this.noteApiClient.listFolders(vaultId);
    if (vaultId === this.settings.vaultId) {
      this.mirror.load(vaultId, kinds, start.cursor, entries, folders);
    }
  }

  /** Ordner des Servers - aus dem Spiegel, wenn er sie kennt; `null`: der Server kennt keine Ordner. */
  private async serverFolders(vaultId: string): Promise<string[] | null> {
    if (!this.feedUnsupported) {
      const includeFiles = entryKinds(await this.currentFileLimits());
      await this.dedupeServerRefresh(() => this.refreshServer(vaultId, includeFiles));
      const folders = this.mirror.isReadyFor(vaultId, this.mirrorKey(includeFiles)) ? this.mirror.folders() : null;
      if (folders !== null) {
        return folders;
      }
    }
    return this.noteApiClient.listFolders(vaultId);
  }

  // ---------------------------------------------------------------------------------------------
  // Dateien (PDFs, Bilder, Anhaenge - ADR 0009)

  /** Grenzen des Servers; `null`, wenn er keine Dateien kennt (dann bleibt alles wie vorher). */
  private async currentFileLimits(): Promise<FileLimits | null> {
    if (this.fileLimits !== undefined && Date.now() - this.fileLimitsAt < FILE_LIMITS_TTL_MS) {
      return this.fileLimits;
    }
    try {
      this.fileLimits = await this.noteApiClient.fileLimits();
      this.fileLimitsAt = Date.now();
    } catch (error) {
      debugLog("StoneIntelligence: Datei-Grenzen nicht abrufbar", error);
      return this.fileLimits ?? null;
    }
    return this.fileLimits;
  }

  private isTrackableFile(path: string): boolean {
    // Ein Canvas ist erst eine Datei, wenn feststeht, dass der Server ihn nicht selbst synchronisiert.
    return this.isReady() && this.fileLimits !== null && isSyncableFilePath(path)
      && (!isCanvasPath(path) || (this.fileLimits !== undefined && !this.fileLimits.canvas))
      && !isExcluded(path, this.settings.excludedFolders);
  }

  /** Lokal angelegt/geaendert: nach einer Pause hochladen (grosse Dateien entstehen schrittweise). */
  private scheduleLocalFileChange(path: string): void {
    const pending = this.fileChangeTimers.get(path);
    if (pending !== undefined) {
      window.clearTimeout(pending);
    }
    this.fileChangeTimers.set(path, window.setTimeout(() => {
      this.fileChangeTimers.delete(path);
      if (this.isTrackableFile(path) && !this.serverDrivenPaths.has(path)) {
        void this.currentFileLimits().then((limits) => limits && this.fileSync.localChanged(path, limits.maxFileBytes));
      }
    }, FILE_CHANGE_DEBOUNCE_MS));
  }

  /** Der Vault aus Sicht der Datei-Synchronisation; alles, was vom Server kommt, meldet sich nicht zurueck. */
  private fileVaultPort(): FileVaultPort {
    const fileAt = (path: string): TFile | null => {
      const file = this.app.vault.getAbstractFileByPath(path);
      return file instanceof TFile ? file : null;
    };
    const serverDriven = async (paths: string[], work: () => Promise<unknown>) => {
      paths.forEach((path) => this.serverDrivenPaths.add(path));
      try {
        await work();
      } finally {
        paths.forEach((path) => this.serverDrivenPaths.delete(path));
      }
    };
    return {
      list: () => this.app.vault.getFiles()
        .filter((file) => file.extension !== "md" && isSyncableFilePath(file.path) && !this.isCanvasNote(file.path)
          && !isExcluded(file.path, this.settings.excludedFolders))
        .map((file) => ({ path: file.path, mtime: file.stat.mtime, size: file.stat.size })),
      stat: (path) => {
        const file = fileAt(path);
        return file ? { mtime: file.stat.mtime, size: file.stat.size } : null;
      },
      read: async (path) => {
        const file = fileAt(path);
        if (!file) {
          throw new Error(`Datei ${path} fehlt`);
        }
        return this.app.vault.readBinary(file);
      },
      write: (path, bytes) => serverDriven([path], async () => {
        const existing = fileAt(path);
        if (existing) {
          await this.app.vault.modifyBinary(existing, bytes);
        } else {
          await this.ensureFolder(path);
          await this.app.vault.createBinary(path, bytes);
        }
      }),
      rename: (from, to) => serverDriven([from, to], async () => {
        const file = fileAt(from);
        if (file && !this.app.vault.getAbstractFileByPath(to)) {
          await this.ensureFolder(to);
          // Wie bei Notizen: ohne Links umzuschreiben und ohne Rueckfrage (s. applyRemoteRename).
          await this.app.vault.rename(file, to);
        }
      }),
      trash: (path) => serverDriven([path], async () => {
        const file = fileAt(path);
        if (file) {
          await this.app.fileManager.trashFile(file);
        }
      }),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Canvas (ADR 0018)

  /** Dieser Pfad ist ein gemeinsamer Canvas (und keine Datei), sobald der Server sie kennt. */
  private isCanvasNote(path: string): boolean {
    return isCanvasPath(path) && this.fileLimits?.canvas === true;
  }

  private isNoteFile(file: TFile): boolean {
    return file.extension === "md" || this.isCanvasNote(file.path);
  }

  /** Geoeffnete Canvas-Ansichten; `readView` liefert den Stand samt Ungespeichertem, solange die Ansicht geladen ist. */
  private openCanvasViews(): Array<{ path: string; readView: () => string | null }> {
    const views = new Map<string, { path: string; readView: () => string | null }>();
    for (const leaf of this.app.workspace.getLeavesOfType("canvas")) {
      const view = leaf.view as unknown as { file?: TFile | null; data?: unknown; getViewData?: () => string };
      const file = view.file;
      if (!(file instanceof TFile) || file.extension !== "canvas" || views.has(file.path)
        || !(this.app.vault.getAbstractFileByPath(file.path) instanceof TFile)) {
        continue;
      }
      views.set(file.path, {
        path: file.path,
        readView: () => {
          // Noch nicht geladene Ansicht: kein Stand - ein leerer Inhalt waere sonst eine Loeschung aller Karten.
          if (typeof view.data !== "string" || view.data === "" || typeof view.getViewData !== "function") {
            return null;
          }
          try {
            return view.getViewData();
          } catch {
            return null;
          }
        },
      });
    }
    return [...views.values()];
  }

  private canvasHost(): CanvasLiveHost {
    const vaultId = () => this.settings.vaultId;
    return {
      openCanvases: () => this.openCanvasViews(),
      noteIdOf: (path) => this.vaultState().noteIds[path],
      ensureNoteId: (path) => this.uploadNote(path),
      isTrackable: (path) => {
        const noteId = this.vaultState().noteIds[path];
        return isCanvasPath(path) && this.isTrackable(path) && !isReadOnly(noteId ? this.entryAccess.get(noteId)?.permissions : undefined);
      },
      readFile: async (path) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? this.app.vault.read(file) : null;
      },
      writeFile: (path, content) => this.writeRemoteContent(path, content),
      loadState: (noteId) => this.stateStore.load(vaultId(), noteId),
      saveState: (noteId, state) => this.stateStore.save(vaultId(), noteId, state),
      createClient: (noteId, doc) => {
        const transport = this.transport;
        if (!transport) {
          throw new Error("Keine Sync-Verbindung");
        }
        return new SyncClient("", () => transport.createVirtualSocket(noteId, { priority: true }), doc);
      },
      onProblem: (path, error) => this.reportFailure(path, error),
      onDetached: (_path, noteId) => {
        // Gespeichert hat Obsidian ohne unser Wissen: einmal nachziehen.
        const meta = this.vaultState().noteMeta[noteId];
        if (meta) {
          meta.revision = -1;
        }
      },
    };
  }

  /**
   * Von aelteren Plugins als Datei hochgeladene Canvas werden zu gemeinsamen Canvas: Inhalt lokal sichern,
   * den Dateieintrag auf dem Server entfernen, der naechste Schritt legt den Canvas unter demselben Pfad an.
   */
  private async convertLegacyCanvases(vaultId: string, files: Array<{ id: string; path: string; revision: number }>): Promise<Set<string>> {
    const converted = new Set<string>();
    const pending = new Set(this.vaultState().pendingOps.flatMap((op) => ("noteId" in op ? [op.noteId] : [])));
    for (const file of files) {
      if (pending.has(file.id) || isExcluded(file.path, this.settings.excludedFolders)) {
        continue;
      }
      try {
        if (!this.app.vault.getAbstractFileByPath(file.path) && file.revision > 0) {
          const downloaded = await this.noteApiClient.downloadFile(vaultId, file.id);
          await this.ensureFolder(file.path);
          this.serverDrivenPaths.add(file.path);
          try {
            await this.app.vault.createBinary(file.path, downloaded.bytes);
          } finally {
            this.serverDrivenPaths.delete(file.path);
          }
        }
        await this.noteApiClient.deleteNote(vaultId, file.id, crypto.randomUUID());
        this.fileSync.localDeleted(file.path);
        converted.add(file.id);
      } catch (error) {
        this.reportFailure(file.path, error);
      }
    }
    if (converted.size > 0) {
      this.requestSettingsSave();
    }
    return converted;
  }

  private async executeAction(action: ReconcileAction): Promise<void> {
    const path = action.kind === "renameLocal" ? action.from : action.path;
    try {
      switch (action.kind) {
        case "download":
          await this.downloadNote(action.noteId, action.path);
          break;
        case "adopt":
          this.mapNote(action.path, action.noteId);
          await this.syncContent(action.noteId, action.path, null, "adopt");
          break;
        case "upload":
          await this.uploadNote(action.path);
          break;
        case "sync":
          await this.syncContent(action.noteId, action.path, action.serverRevision, "sync");
          break;
        case "renameLocal":
          await this.applyRemoteRename(action.noteId, action.from, action.to);
          break;
        case "checkMissing":
          await this.resolveMissingNote(action.noteId, action.path);
          break;
      }
    } catch (error) {
      this.reportFailure(path, error);
    }
  }

  private reportFailure(path: string, error: unknown): void {
    if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
      this.activity.reportProblem(path, "Keine Berechtigung für diese Notiz.");
    } else if (error instanceof HttpError) {
      this.activity.reportProblem(path, `Server lehnte ab (HTTP ${error.status}).`);
    } else {
      // Netzwerkfehler: kein "Problem" der Notiz, der naechste Durchlauf versucht es erneut.
      debugLog(`StoneIntelligence: Abgleich von "${path}" fehlgeschlagen`, error);
    }
  }

  private mapNote(path: string, noteId: string): void {
    const state = this.vaultState();
    for (const [mappedPath, mappedId] of Object.entries(state.noteIds)) {
      if (mappedId === noteId && mappedPath !== path) {
        delete state.noteIds[mappedPath];
      }
    }
    state.noteIds[path] = noteId;
    this.requestSettingsSave();
    this.pinIfOutsideAreas(path);
  }

  private unmapNote(noteId: string): void {
    const state = this.vaultState();
    for (const [path, id] of Object.entries(state.noteIds)) {
      if (id === noteId) {
        delete state.noteIds[path];
      }
    }
    delete state.noteMeta[noteId];
    void this.stateStore.remove(this.settings.vaultId, noteId);
    this.requestSettingsSave();
  }

  private pathForNoteId(noteId: string): string | null {
    for (const [path, id] of Object.entries(this.vaultState().noteIds)) {
      if (id === noteId) {
        return path;
      }
    }
    return null;
  }

  private async ensureFolder(path: string): Promise<void> {
    const folder = parentFolder(path);
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
      await this.createFolderFromServer(folder);
    }
  }

  /** Legt einen Ordner (samt Eltern) an, ohne dass der `create`-Event ihn zurueckmeldet. */
  private async createFolderFromServer(folder: string): Promise<void> {
    const chain = folder.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/"));
    chain.forEach((path) => this.serverDrivenPaths.add(path));
    try {
      await this.app.vault.createFolder(folder).catch(() => undefined);
    } finally {
      chain.forEach((path) => this.serverDrivenPaths.delete(path));
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Ordner

  private isTrackableFolder(path: string): boolean {
    return this.isReady() && !this.folderSyncUnsupported && isSyncableFolderPath(path)
      && !isExcludedFolder(path, this.settings.excludedFolders);
  }

  /** Nach Ordner- oder Loesch-Ankuendigungen: gebuendelt einen Ordnerabgleich anstossen. */
  private scheduleFolderPass(): void {
    if (this.folderPassTimer !== null) {
      window.clearTimeout(this.folderPassTimer);
    }
    this.folderPassTimer = window.setTimeout(() => {
      this.folderPassTimer = null;
      void this.reconcileFolders();
    }, FOLDER_PASS_DEBOUNCE_MS);
  }

  private hasFilesInside(folder: TFolder): boolean {
    return folder.children.some((child) => child instanceof TFile || (child instanceof TFolder && this.hasFilesInside(child)));
  }

  private localFolders(): TFolder[] {
    return this.app.vault.getAllLoadedFiles()
      .filter((file): file is TFolder => file instanceof TFolder && this.isTrackableFolder(file.path));
  }

  /**
   * Ordner mit der Server-Liste abgleichen (s. {@link planFolders}): fehlende anlegen, hier neue
   * hochladen, anderswo geloeschte entfernen, sobald sie leer sind. Laeuft nie parallel zu sich selbst.
   */
  private async reconcileFolders(): Promise<void> {
    if (this.passesPaused) {
      return;
    }
    if (this.folderPassRunning) {
      this.folderPassRequested = true;
      return;
    }
    this.folderPassRunning = true;
    try {
      do {
        this.folderPassRequested = false;
        await this.reconcileFoldersOnce();
      } while (this.folderPassRequested && this.isReady());
    } finally {
      this.folderPassRunning = false;
    }
  }

  private async reconcileFoldersOnce(): Promise<void> {
    if (!this.isReady() || this.folderSyncUnsupported) {
      return;
    }
    const vaultId = this.settings.vaultId;
    await this.flushPendingOps();
    let serverFolders: string[] | null;
    try {
      serverFolders = await this.serverFolders(vaultId);
    } catch (error) {
      debugLog("StoneIntelligence: Ordnerliste nicht abrufbar", error);
      return;
    }
    if (serverFolders === null) {
      this.folderSyncUnsupported = true;
      return;
    }
    if (vaultId !== this.settings.vaultId || !this.isReady()) {
      return;
    }
    const state = this.vaultState();
    // Mit Arbeitsbereichen: Ordner ausserhalb gehoeren nicht diesem Geraet - weder anlegen noch entfernen.
    const scope = this.currentScope();
    const managed = (path: string): boolean => scope === null || touchesFolder(path, scope);
    const plan = planFolders({
      serverFolders: serverFolders.filter((path) => this.isTrackableFolder(path) && managed(path)),
      knownFolders: state.knownFolders === null ? null : state.knownFolders.filter(managed),
      localFolders: this.localFolders().filter((folder) => managed(folder.path))
        .map((folder) => ({ path: folder.path, hasFiles: this.hasFilesInside(folder) })),
      busyPaths: state.pendingOps.flatMap((op) => op.kind === "folderRename" ? [op.path, op.to]
        : op.kind === "folderCreate" || op.kind === "folderDelete" ? [op.path] : []),
    });

    for (const path of plan.createLocal) {
      if (!this.app.vault.getAbstractFileByPath(path)) {
        await this.createFolderFromServer(path);
      }
    }
    const failedUploads: string[] = [];
    for (const path of plan.upload) {
      try {
        await this.noteApiClient.createFolder(vaultId, path);
      } catch (error) {
        failedUploads.push(path);
        this.reportFailure(path, error);
      }
    }
    for (const path of plan.removeLocal) {
      const folder = this.app.vault.getAbstractFileByPath(path);
      // Zwischen Plan und jetzt kann etwas hineingekommen sein - dann bleibt der Ordner.
      if (!(folder instanceof TFolder) || this.hasFilesInside(folder)) {
        continue;
      }
      this.serverDrivenPaths.add(path);
      try {
        await this.app.fileManager.trashFile(folder);
        this.activity.log("deleted", path, "Ordner auf einem anderen Gerät gelöscht");
      } catch (error) {
        debugLog(`StoneIntelligence: Ordner "${path}" nicht entfernbar`, error);
      } finally {
        this.serverDrivenPaths.delete(path);
      }
    }
    // Nicht hochgeladene Ordner nicht als "bekannt" merken - sonst hielte der naechste Abgleich
    // sie fuer anderswo geloescht und raeumte sie weg.
    state.knownFolders = plan.known.filter((path) => !failedUploads.some((failed) => isInsideFolder(path, failed)));
    await this.saveSettings();
  }

  private queueLocalFolderOp(op: FolderOp): void {
    queueFolderOp(this.vaultState(), op);
    void this.saveSettings().then(() => this.flushPendingOps());
  }

  /** Auf dem Server vorhanden, lokal nicht: leere Datei anlegen, Inhalt abgleichen. */
  private async downloadNote(noteId: string, path: string): Promise<void> {
    if (this.app.vault.getAbstractFileByPath(path)) {
      return;
    }
    // Zuordnung VOR dem Anlegen: der `create`-Event sieht sie und laesst die Datei in Ruhe.
    this.mapNote(path, noteId);
    await this.ensureFolder(path);
    this.serverDrivenPaths.add(path);
    try {
      await this.app.vault.create(path, "");
    } finally {
      this.serverDrivenPaths.delete(path);
    }
    const result = await this.syncContent(noteId, path, null, "download");
    if (result && result.outcome !== "offline") {
      this.activity.log("downloaded", path);
    }
  }

  /**
   * Lokal vorhanden, auf dem Server nicht: anlegen und hochladen. Existiert der Pfad auf dem
   * Server doch schon (409, z. B. zeitgleich von einem anderen Geraet angelegt), wird DIESE Note
   * uebernommen statt eine zweite anzulegen.
   */
  private async uploadNote(path: string): Promise<string | null> {
    const state = this.vaultState();
    const existing = state.noteIds[path];
    if (existing) {
      return existing;
    }
    let noteId: string;
    let adopted = false;
    this.uploadingPaths.add(path);
    try {
      noteId = await this.noteApiClient.createNote(this.settings.vaultId, path, 1);
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) {
        const match = this.mirror.byPath(path) ?? await this.noteApiClient.findByPath(this.settings.vaultId, path);
        if (!match || match.kind === "FILE") {
          // Unter dem Pfad liegt eine Datei (aelteres Plugin) - der naechste Durchlauf wandelt sie um.
          throw error;
        }
        noteId = match.id;
        adopted = true;
      } else if (error instanceof HttpError && [400, 403].includes(error.status)) {
        const reason = error.status === 403 ? "Keine Berechtigung, hier Notizen anzulegen." : "Pfad vom Server abgelehnt.";
        state.blockedPaths[path] = reason;
        this.activity.reportProblem(path, reason);
        this.requestSettingsSave();
        return null;
      } else {
        throw error;
      }
    } finally {
      this.uploadingPaths.delete(path);
    }
    this.mapNote(path, noteId);
    const result = await this.syncContent(noteId, path, null, adopted ? "adopt" : "upload");
    if (!adopted && result && result.outcome !== "offline") {
      this.activity.log("uploaded", path);
    }
    return noteId;
  }

  /** Ein-Notiz-Abgleich im Hintergrund; offene Notizen erledigt die Live-Bindung. */
  private async syncContent(
    noteId: string,
    path: string,
    serverRevision: number | null,
    reason: "sync" | "adopt" | "download" | "upload" | "local",
  ): Promise<ContentSyncResult | null> {
    return this.withNoteLock(noteId, async () => {
      const liveSession = this.live.get(path);
      if (liveSession && liveSession.noteId !== noteId) {
        // Veraltete Live-Bindung (z. B. an eine anderswo geloeschte Notiz) - weg damit, sie darf den
        // Abgleich der aktuellen Zuordnung nicht verhindern. Die Neubindung folgt unten.
        this.detachLive(path);
      }
      if (this.live.has(path) || this.liveStarting.has(path) || this.canvasLive.busy(path) || this.pathForNoteId(noteId) !== path) {
        return null;
      }
      const canvas = isCanvasPath(path);
      if (isReadOnly(this.entryAccess.get(noteId)?.permissions) && (reason === "local" || reason === "sync")) {
        const copy = await (canvas ? revertReadOnlyCanvasEdit : revertReadOnlyEdit)(this.contentPorts(), noteId, path);
        if (copy) {
          this.activity.log("conflict", path, `Nur lesbar – deine Änderung liegt in „${copy}“`);
          new Notice(`StoneIntelligence: „${basename(path)}“ darfst du nur lesen. Deine Änderung liegt in „${basename(copy)}“.`);
        }
      }
      const result = await (canvas ? syncCanvasContent : syncNoteContent)(this.contentPorts(), noteId, path);
      if (result.outcome === "invalid") {
        this.activity.reportProblem(path, "Kein gültiges Canvas – nicht abgeglichen.");
        return result;
      }
      if (result.outcome === "offline") {
        if (result.pendingLocalChanges) {
          this.markDirty(noteId, path);
        }
        return result;
      }
      this.recordMeta(noteId, path, serverRevision);
      this.activity.clearProblem(path);
      if (result.outcome === "conflict" && result.conflictPath) {
        this.reportConflict(path, result.conflictPath);
      } else if (reason === "sync" || reason === "local") {
        if (result.outcome === "pulled" || result.outcome === "merged" || result.outcome === "pushed") {
          this.activity.log(result.outcome, path);
        }
      }
      return result;
    });
  }

  private reportConflict(path: string, conflictPath: string): void {
    this.activity.log("conflict", path, `Lokale Fassung gesichert als „${basename(conflictPath)}“`);
    new Notice(
      `StoneIntelligence: „${basename(path)}“ war hier und auf dem Server unterschiedlich. `
        + `Die Server-Fassung ist jetzt aktiv, deine lokale liegt in „${basename(conflictPath)}“.`,
      10_000,
    );
  }

  /** Offline erfasste Aenderung merken - eine Loeschung von anderswo darf sie nicht wegraeumen. */
  private markDirty(noteId: string, path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    const state = this.vaultState();
    const meta = state.noteMeta[noteId];
    state.noteMeta[noteId] = meta
      ? { ...meta, dirty: true }
      : { revision: -1, mtime: file instanceof TFile ? file.stat.mtime : 0, size: file instanceof TFile ? file.stat.size : 0, dirty: true };
    this.requestSettingsSave();
  }

  private recordMeta(noteId: string, path: string, serverRevision: number | null): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      return;
    }
    // Ohne bekannte Revision (-1) gleicht der naechste Durchlauf einmal ab und merkt sie sich dann.
    this.vaultState().noteMeta[noteId] = { revision: serverRevision ?? -1, mtime: file.stat.mtime, size: file.stat.size };
    this.requestSettingsSave();
  }

  private withNoteLock<T>(noteId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.noteLocks.get(noteId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    const tail = run.catch(() => undefined);
    this.noteLocks.set(noteId, tail);
    void tail.then(() => {
      if (this.noteLocks.get(noteId) === tail) {
        this.noteLocks.delete(noteId);
      }
    });
    return run;
  }

  private contentPorts(): ContentSyncPorts {
    const vaultId = this.settings.vaultId;
    return {
      loadState: (noteId) => this.stateStore.load(vaultId, noteId),
      saveState: (noteId, state) => this.stateStore.save(vaultId, noteId, state),
      readFile: async (path) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) {
          throw new Error(`Datei fehlt: ${path}`);
        }
        return this.app.vault.read(file);
      },
      writeFile: (path, content) => this.writeRemoteContent(path, content),
      writeConflictCopy: (path, content) => this.writeConflictCopy(path, content),
      connect: (noteId, doc) => this.connectBackground(noteId, doc),
    };
  }

  private async connectBackground(noteId: string, doc: Y.Doc): Promise<{ disconnect(): void } | null> {
    return this.transport ? connectForCatchup(this.transport, noteId, doc, CONTENT_SYNC_TIMEOUT_MS) : null;
  }

  /** Schreibt vom Server kommenden Inhalt - als eigene Aenderung markiert, damit sie nicht zurueckgemeldet wird. */
  private async writeRemoteContent(path: string, content: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      return;
    }
    this.journal.registerSelfInitiated(crypto.randomUUID(), [`modify:${path}:${hashContent(content)}`]);
    await this.app.vault.modify(file, content);
  }

  private async writeConflictCopy(path: string, content: string): Promise<string> {
    const copyPath = conflictCopyPath(path, new Date(), (candidate) => this.app.vault.getAbstractFileByPath(candidate) !== null);
    // Die Kopie ist eine ganz normale neue Notiz - der `create`-Event laedt sie hoch.
    await this.app.vault.create(copyPath, content);
    return copyPath;
  }

  /** Auf einem anderen Geraet (oder waehrend dieses offline war) umbenannt: lokal nachziehen. */
  private async applyRemoteRename(noteId: string, from: string, to: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(from);
    if (!(file instanceof TFile) || this.app.vault.getAbstractFileByPath(to)) {
      return;
    }
    this.detachLive(from);
    await this.canvasLive.detach(from);
    await this.ensureFolder(to);
    this.serverDrivenPaths.add(from);
    this.serverDrivenPaths.add(to);
    try {
      // vault.rename statt fileManager.renameFile: das andere Geraet hat die Links schon angepasst (sie
      // kommen mit den Notizen). renameFile wuerde sie erneut umschreiben und dabei auf die Rueckfrage
      // "Links aktualisieren?" warten - der Abgleich hing dann, bis jemand den Dialog wegklickte.
      await this.app.vault.rename(file, to);
      this.mapNote(to, noteId);
    } finally {
      this.serverDrivenPaths.delete(from);
      this.serverDrivenPaths.delete(to);
    }
    this.activity.log("renamed", to, `Umbenannt von „${basename(from)}“`);
    void this.syncOpenEditorBindings();
  }

  /** Zugeordnete Notiz fehlt in der Server-Liste: geloescht oder nur nicht mehr sichtbar? */
  private async resolveMissingNote(noteId: string, path: string): Promise<void> {
    const status = await this.noteApiClient.noteStatus(this.settings.vaultId, noteId);
    if (status === "deleted") {
      await this.applyRemoteDeletion(noteId, path, await this.hasUnsyncedEdits(noteId, path));
    } else if (status === "forbidden") {
      // ADR 0011: wer das Leserecht verliert, verliert die Notiz wie bei einer Loeschung anderswo -
      // eigene, nie uebertragene Aenderungen fuehren zur bekannten Rueckfrage statt verloren zu gehen.
      await this.applyRemoteDeletion(noteId, path, await this.hasUnsyncedEdits(noteId, path), "Kein Zugriff mehr, im Papierkorb");
    } else {
      this.pinIfOutsideAreas(path);
    }
  }

  /**
   * Anderswo geloescht: in den Papierkorb (Obsidians Einstellung "Geloeschte Dateien" gilt) -
   * aber NUR, wenn die Datei hier seit dem letzten Abgleich unveraendert ist. Sonst bleibt sie
   * und wird als neue Notiz wieder hochgeladen; eine Loeschung darf keine ungesicherte Arbeit fressen.
   */
  private async applyRemoteDeletion(noteId: string, path: string, locallyChanged: boolean,
                                    reason = "Auf einem anderen Gerät gelöscht, im Papierkorb"): Promise<void> {
    this.detachLive(path);
    this.unmapNote(noteId);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      return;
    }
    if (locallyChanged) {
      this.vaultState().blockedPaths[path] = DELETION_DECISION_PENDING;
      this.requestSettingsSave();
      this.askDeletionDecision(path);
      return;
    }
    this.serverDrivenPaths.add(path);
    try {
      await this.app.fileManager.trashFile(file);
    } finally {
      this.serverDrivenPaths.delete(path);
    }
    this.activity.log("deleted", path, reason);
  }

  /** Offene Loeschentscheidungen (z. B. von vor einem Neustart) erneut stellen. */
  private askPendingDeletionDecisions(): void {
    for (const [path, reason] of Object.entries(this.vaultState().blockedPaths)) {
      if (reason === DELETION_DECISION_PENDING) {
        this.askDeletionDecision(path);
      }
    }
  }

  /**
   * Fragt per Dialog (15s-Countdown, Standard Loeschen) und bietet dieselbe Wahl in der
   * Seitenleiste an. Die zuerst getroffene Wahl gilt, jede weitere ist wirkungslos.
   */
  private askDeletionDecision(path: string): void {
    if (this.decisionsAsked.has(path)) {
      return;
    }
    this.decisionsAsked.add(path);
    let settled = false;
    const decide = (keep: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      void this.resolveDeletionDecision(path, keep);
    };
    this.activity.reportProblem(path, "Anderswo gelöscht, hier aber noch nicht übertragene Änderungen.", [
      { label: "Behalten", run: () => decide(true) },
      { label: "Löschen", run: () => decide(false) },
    ]);
    this.decisionQueue = this.decisionQueue.then(() => new Promise<void>((done) => {
      if (settled || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) {
        done();
        return;
      }
      const modal = new DeletionConflictModal(this.app, path, () => decide(true), () => decide(false));
      const originalOnClose = modal.onClose.bind(modal);
      modal.onClose = () => {
        originalOnClose();
        done();
      };
      modal.open();
    }));
  }

  private async resolveDeletionDecision(path: string, keep: boolean): Promise<void> {
    this.decisionsAsked.delete(path);
    this.activity.clearProblem(path);
    const state = this.vaultState();
    if (state.blockedPaths[path] === DELETION_DECISION_PENDING) {
      delete state.blockedPaths[path];
    }
    await this.saveSettings();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      return;
    }
    if (keep && !this.isNoteFile(file)) {
      this.activity.log("kept", path, "Behalten – wird als neue Datei hochgeladen");
      await this.fileSync.keepAfterDeletion(path);
      return;
    }
    if (keep) {
      this.activity.log("kept", path, "Behalten – wird als neue Notiz hochgeladen");
      // Eine noch an die geloeschte Notiz gebundene Editor-Sitzung zuerst loesen, sonst wird der
      // Inhalt nicht hochgeladen; danach den offenen Editor an die neue Notiz binden.
      this.detachLive(path);
      await this.canvasLive.detach(path);
      await this.runLocalChange(path);
      void this.syncOpenEditorBindings();
      return;
    }
    this.serverDrivenPaths.add(path);
    try {
      await this.app.fileManager.trashFile(file);
    } finally {
      this.serverDrivenPaths.delete(path);
    }
    this.activity.log("deleted", path, "Auf einem anderen Gerät gelöscht, im Papierkorb");
  }

  /**
   * Belegte, nie uebertragene lokale Aenderungen? (s. {@link hasUnsyncedLocalEdits}). Eine
   * geoeffnete, live gebundene Notiz ist per Definition synchron - jede Eingabe ging sofort raus.
   */
  private async hasUnsyncedEdits(noteId: string, path: string): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || (this.live.has(path) && this.transport?.state === "online")) {
      return false;
    }
    const meta = this.vaultState().noteMeta[noteId];
    const state = await this.stateStore.load(this.settings.vaultId, noteId);
    const current = await this.app.vault.read(file);
    const canvas = isCanvasPath(path);
    return hasUnsyncedLocalEdits({
      dirty: meta?.dirty === true,
      statUnchanged: meta !== undefined && meta.mtime === file.stat.mtime && meta.size === file.stat.size,
      lastSyncedText: canvas ? canvasText(canvasOfState(state)) : textOfState(state),
      currentText: canvas ? (canvasText(parseCanvas(current)) ?? current) : current,
    });
  }


  /**
   * Uebertraegt offline gemerkte Loeschungen/Umbenennungen in Reihenfolge. Netzwerkfehler: Rest
   * bleibt fuer den naechsten Versuch liegen. Endgueltige Ablehnung (4xx): verworfen und gemeldet;
   * der naechste Abgleich stellt dann den Server-Stand wieder her.
   */
  private async flushPendingOps(): Promise<void> {
    if (this.flushingOps || !this.isReady()) {
      return;
    }
    this.flushingOps = true;
    const vaultId = this.settings.vaultId;
    const state = this.vaultState();
    try {
      while (state.pendingOps.length > 0 && vaultId === this.settings.vaultId) {
        const op = state.pendingOps[0];
        try {
          if (op.kind === "delete") {
            await this.noteApiClient.deleteNote(vaultId, op.noteId, op.operationId);
          } else if (op.kind === "rename") {
            await this.noteApiClient.renameNote(vaultId, op.noteId, op.path);
          } else if (op.kind === "folderCreate") {
            await this.noteApiClient.createFolder(vaultId, op.path);
          } else if (op.kind === "folderRename") {
            await this.noteApiClient.renameFolder(vaultId, op.path, op.to);
          } else {
            await this.noteApiClient.deleteFolder(vaultId, op.path);
          }
        } catch (error) {
          const permanent = error instanceof HttpError && error.status >= 400 && error.status < 500
            && error.status !== 408 && error.status !== 429;
          if (!permanent) {
            break;
          }
          if (op.kind === "rename" && (error as HttpError).status === 404) {
            // Note inzwischen anderswo geloescht - der Abgleich erledigt den Rest.
          } else if (!isNoteOp(op)) {
            if ((error as HttpError).status === 404) {
              // Server ohne Ordner-Synchronisation.
              this.folderSyncUnsupported = true;
            } else {
              this.activity.reportProblem(op.path, "Ordneränderung vom Server abgelehnt – der Server-Stand wird wiederhergestellt.");
            }
          } else {
            this.activity.reportProblem(op.path, op.kind === "delete"
              ? "Löschen vom Server abgelehnt – die Notiz wird wiederhergestellt."
              : "Umbenennen vom Server abgelehnt – der Server-Name wird wiederhergestellt.");
          }
        }
        state.pendingOps.shift();
        await this.saveSettings();
        this.activity.touch();
      }
    } finally {
      this.flushingOps = false;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Vault-Ankuendigungen anderer Geraete (kommen ueber die Dauerverbindung sofort an)

  private async handleVaultEvent(messageType: number, noteId: string, path: string): Promise<void> {
    if (messageType === VAULT_ACCESS_CHANGED) {
      // Ohne Pfad (verriete sonst Fremdes): Liste, Rechte und Kennzeichen komplett neu holen.
      if (this.isReady()) {
        this.requestPass();
        void this.refreshSharedFolders();
        this.refreshVaultAdminViews();
      }
      return;
    }
    if (!this.isReady() || isExcluded(path, this.settings.excludedFolders)) {
      return;
    }
    if (messageType === VAULT_FOLDERS_CHANGED) {
      this.scheduleFolderPass();
      return;
    }
    const state = this.vaultState();
    if (state.pendingOps.some((op) => isNoteOp(op) && op.noteId === noteId)) {
      return;
    }
    // Dateien (ADR 0009) - an Id oder Endung erkennbar; nie als Notiz behandeln.
    if (this.fileSync.isFileId(noteId) || !(path.toLowerCase().endsWith(".md") || this.isCanvasNote(path))) {
      if (messageType === VAULT_NOTE_DELETED && this.isCanvasNote(path)) {
        // Ein anderes Geraet hat die alte Datei in einen gemeinsamen Canvas umgewandelt - die lokale Datei bleibt.
        this.fileSync.localDeleted(path);
        this.requestPass();
      } else if (messageType === VAULT_NOTE_DELETED) {
        await this.fileSync.remoteDeleted(noteId);
        this.scheduleFolderPass();
      } else {
        // Anlage, neue Fassung, Umbenennung: der Abgleich holt genau das Noetige.
        this.requestPass();
      }
      return;
    }
    try {
      const localPath = this.pathForNoteId(noteId);
      if (messageType === VAULT_NOTE_UPDATED) {
        if (localPath && !this.live.has(localPath) && !this.canvasLive.has(localPath)) {
          this.scheduleRemoteChange(noteId);
        }
        return;
      }
      if (messageType === VAULT_NOTE_CREATED) {
        if (localPath || this.uploadingPaths.has(path)) {
          return;
        }
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile && !state.noteIds[path]) {
          this.mapNote(path, noteId);
          await this.syncContent(noteId, path, null, "adopt");
        } else if (!existing) {
          await this.downloadNote(noteId, path);
        }
        // Die Ankuendigung kommt, sobald die Notiz existiert - ihr Inhalt wird vom anlegenden
        // Geraet erst danach hochgeladen. Kurz darauf noch einmal abgleichen.
        window.setTimeout(() => this.requestPass(), CREATED_FOLLOW_UP_MS);
      } else if (messageType === VAULT_NOTE_RENAMED) {
        if (localPath && localPath !== path) {
          await this.applyRemoteRename(noteId, localPath, path);
        }
        // Der alte Ordner kann jetzt leer und anderswo schon geloescht sein.
        this.scheduleFolderPass();
      } else if (messageType === VAULT_NOTE_DELETED) {
        if (localPath) {
          await this.applyRemoteDeletion(noteId, localPath, await this.hasUnsyncedEdits(noteId, localPath));
        }
        this.scheduleFolderPass();
      }
      await this.saveSettings();
    } catch (error) {
      this.reportFailure(path, error);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Lokale Aenderungen

  /**
   * Ob ein Pfad gerade synchronisiert werden darf. Nicht, solange zu ihm eine Loeschentscheidung
   * offen ist - sonst legte z. B. die Live-Bindung eines offenen Editors schon vor der Entscheidung
   * eine neue Notiz an.
   */
  private isTrackable(path: string): boolean {
    return this.isReady() && isSyncablePath(path) && (!isCanvasPath(path) || this.isCanvasNote(path))
      && !isExcluded(path, this.settings.excludedFolders)
      && this.vaultState().blockedPaths[path] !== DELETION_DECISION_PENDING;
  }

  private handleLocalCreate(file: TAbstractFile): void {
    if (file instanceof TFolder) {
      // Beim Laden des Vaults meldet Obsidian jeden vorhandenen Ordner als "angelegt" - das ist
      // Sache des Ordnerabgleichs, der zwischen neu und anderswo geloescht unterscheiden kann.
      const known = this.vaultState().knownFolders ?? [];
      if (this.app.workspace.layoutReady && !this.serverDrivenPaths.has(file.path) && this.isTrackableFolder(file.path) && !known.includes(file.path)) {
        this.queueLocalFolderOp({ kind: "folderCreate", path: file.path });
      }
      return;
    }
    if (file instanceof TFile && !this.isNoteFile(file)) {
      if (this.app.workspace.layoutReady && !this.serverDrivenPaths.has(file.path) && this.isTrackableFile(file.path)) {
        this.scheduleLocalFileChange(file.path);
      }
      return;
    }
    if (!(file instanceof TFile) || this.serverDrivenPaths.has(file.path)) {
      return;
    }
    if (!this.isTrackable(file.path) || this.vaultState().noteIds[file.path]) {
      return;
    }
    this.scheduleLocalChange(file.path);
  }

  private async handleLocalModify(file: TAbstractFile): Promise<void> {
    if (file instanceof TFile && !this.isNoteFile(file)) {
      if (!this.serverDrivenPaths.has(file.path) && this.isTrackableFile(file.path)) {
        this.scheduleLocalFileChange(file.path);
      }
      return;
    }
    if (!(file instanceof TFile) || !this.isTrackable(file.path)) {
      return;
    }
    if (this.live.has(file.path)) {
      // yCollab hat die Tastatureingaben laengst im Y.Text - das ist nur Obsidians Autosave.
      return;
    }
    if (this.canvasLive.has(file.path)) {
      void this.canvasLive.localChanged(file.path);
      return;
    }
    const content = await this.app.vault.cachedRead(file);
    if (this.journal.correlate(`modify:${file.path}:${hashContent(content)}`)) {
      return;
    }
    const state = this.vaultState();
    if (state.blockedPaths[file.path] === DELETION_DECISION_PENDING) {
      // Erst entscheiden, dann hochladen - weiteres Tippen aendert an der offenen Frage nichts.
      return;
    }
    if (state.blockedPaths[file.path]) {
      // Geaendert -> neuer Versuch (z. B. nachdem Rechte vergeben wurden).
      delete state.blockedPaths[file.path];
      this.activity.clearProblem(file.path);
    }
    this.scheduleLocalChange(file.path);
  }

  private scheduleLocalChange(path: string): void {
    window.clearTimeout(this.localChangeTimers.get(path));
    this.localChangeTimers.set(path, window.setTimeout(() => {
      this.localChangeTimers.delete(path);
      void this.runLocalChange(path);
    }, LOCAL_CHANGE_DEBOUNCE_MS));
  }

  private scheduleRemoteChange(noteId: string): void {
    window.clearTimeout(this.remoteChangeTimers.get(noteId));
    this.remoteChangeTimers.set(noteId, window.setTimeout(() => {
      this.remoteChangeTimers.delete(noteId);
      const path = this.pathForNoteId(noteId);
      if (path && this.isReady()) {
        void this.syncContent(noteId, path, null, "sync").catch((error) => this.reportFailure(path, error));
      }
    }, REMOTE_CHANGE_DEBOUNCE_MS));
  }

  private async runLocalChange(path: string): Promise<void> {
    if (!this.isTrackable(path) || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) {
      return;
    }
    try {
      const noteId = this.vaultState().noteIds[path];
      if (noteId) {
        await this.syncContent(noteId, path, null, "local");
      } else {
        await this.uploadNote(path);
      }
    } catch (error) {
      this.reportFailure(path, error);
    }
  }

  private async handleLocalDelete(file: TAbstractFile): Promise<void> {
    if (!this.settings.vaultId || this.serverDrivenPaths.has(file.path)) {
      return;
    }
    const state = this.vaultState();
    // War das der letzte Inhalt eines anderswo geloeschten Ordners (z. B. ein Anhang), kann der
    // Ordner jetzt weg.
    if (!(file instanceof TFolder) && parentFolder(file.path)
      && state.knownFolders?.includes(parentFolder(file.path))) {
      this.scheduleFolderPass();
    }
    if (state.blockedPaths[file.path] === DELETION_DECISION_PENDING) {
      // Die offene Frage hat sich erledigt - die Person hat selbst geloescht.
      delete state.blockedPaths[file.path];
      this.decisionsAsked.delete(file.path);
      this.activity.clearProblem(file.path);
      this.requestSettingsSave();
    }
    const affected = file instanceof TFolder
      ? Object.keys(state.noteIds).filter((path) => path.startsWith(`${file.path}/`))
      : [file.path];
    let changed = false;
    for (const path of affected) {
      const noteId = state.noteIds[path];
      if (!noteId) {
        continue;
      }
      this.detachLive(path);
      void this.canvasLive.detach(path);
      delete state.noteIds[path];
      delete state.noteMeta[noteId];
      void this.stateStore.remove(this.settings.vaultId, noteId);
      queueDelete(state, noteId, path, crypto.randomUUID());
      this.activity.log("deleted", path, "Gelöscht");
      changed = true;
    }
    // Dateien (ADR 0009): dieselbe Loeschung auf dem Server, eigene Zuordnung hier.
    const affectedFiles = file instanceof TFolder
      ? Object.keys(state.fileIds).filter((path) => path.startsWith(`${file.path}/`))
      : [file.path];
    for (const path of affectedFiles) {
      const fileId = this.fileSync.localDeleted(path);
      if (fileId) {
        queueDelete(state, fileId, path, crypto.randomUUID());
        this.activity.log("deleted", path, "Gelöscht");
        changed = true;
      }
    }
    if (file instanceof TFolder && this.isTrackableFolder(file.path)) {
      // Nach den Notiz-Loeschungen: der Server entfernt den Ordner samt allem darunter, die anderen
      // Geraete raeumen ihn weg, sobald ihre Notizen darin geloescht sind.
      queueFolderOp(state, { kind: "folderDelete", path: file.path });
      changed = true;
    }
    if (changed) {
      await this.saveSettings();
      void this.flushPendingOps();
    }
  }

  /**
   * Umbenennen/Verschieben: NoteId bleibt stabil (Fehlerklasse 5), nur die Zuordnung wandert mit.
   * Ordner-Umbenennungen tragen alle enthaltenen Notizen mit; kommen zusaetzlich Einzel-Events fuer
   * die Kinder, finden sie ihre Zuordnung schon am neuen Ort vor und tun nichts.
   */
  private async handleLocalRename(file: TAbstractFile, oldPath: string): Promise<void> {
    if (!this.settings.vaultId || this.serverDrivenPaths.has(oldPath) || this.serverDrivenPaths.has(file.path)) {
      return;
    }
    const state = this.vaultState();
    let folderChanged = false;
    if (file instanceof TFolder) {
      const from = this.isTrackableFolder(oldPath);
      const to = this.isTrackableFolder(file.path);
      if (from || to) {
        queueFolderOp(state, from && to ? { kind: "folderRename", path: oldPath, to: file.path }
          : to ? { kind: "folderCreate", path: file.path } : { kind: "folderDelete", path: oldPath });
        folderChanged = true;
      }
    }
    const moves: Array<[string, string]> = file instanceof TFolder
      ? Object.keys(state.noteIds)
        .filter((path) => path.startsWith(`${oldPath}/`))
        .map((path) => [path, `${file.path}/${path.slice(oldPath.length + 1)}`])
      : [[oldPath, file.path]];

    let changed = false;
    for (const [from, to] of moves) {
      const noteId = state.noteIds[from];
      if (!noteId) {
        if (file instanceof TFile && !state.noteIds[to] && this.isTrackable(to)) {
          this.scheduleLocalChange(to);
        }
        continue;
      }
      delete state.noteIds[from];
      state.noteIds[to] = noteId;
      queueRename(state, noteId, to);
      const session = this.live.get(from);
      if (session) {
        this.live.delete(from);
        session.path = to;
        this.live.set(to, session);
      }
      this.canvasLive.rename(from, to);
      changed = true;
    }
    const fileMoves: Array<[string, string]> = file instanceof TFolder
      ? Object.keys(state.fileIds)
        .filter((path) => path.startsWith(`${oldPath}/`))
        .map((path) => [path, `${file.path}/${path.slice(oldPath.length + 1)}`])
      : file instanceof TFile && !this.isNoteFile(file) ? [[oldPath, file.path]] : [];
    for (const [from, to] of fileMoves) {
      const fileId = this.fileSync.localRenamed(from, to);
      if (fileId) {
        queueRename(state, fileId, to);
        changed = true;
      } else if (this.isTrackableFile(to)) {
        this.scheduleLocalFileChange(to);
      }
    }
    if (changed || folderChanged) {
      await this.saveSettings();
      void this.flushPendingOps();
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Live-Bindung geoeffneter Notizen

  /**
   * Alle offenen Markdown-Panes samt CM6-`EditorView` (`editor.cm` ist der in der Community
   * etablierte, inoffizielle Zugriffspfad). Nicht nur "das aktive": `activeEditor` zeigt beim
   * `file-open` oft noch auf die vorige Datei - daran scheiterten frueher die Live-Cursor.
   */
  private openMarkdownEditors(): Array<{ file: TFile; view: EditorView }> {
    const result: Array<{ file: TFile; view: EditorView }> = [];
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const markdownView = leaf.view;
      if (!(markdownView instanceof MarkdownView)) {
        continue;
      }
      const file = markdownView.file;
      if (!file || file.extension !== "md") {
        continue;
      }
      // Nach dem Loeschen meldet das Leaf kurz noch eine Stale-TFile - nie binden (sonst schreibt
      // der Catchup den alten Inhalt zurueck und die geloeschte Datei ist wieder da).
      if (!(this.app.vault.getAbstractFileByPath(file.path) instanceof TFile)) {
        continue;
      }
      const view = (markdownView.editor as unknown as { cm?: EditorView }).cm;
      if (!view) {
        this.editorViewPending = true;
        continue;
      }
      result.push({ file, view });
    }
    return result;
  }

  private async syncOpenEditorBindings(): Promise<void> {
    const generation = ++this.liveBindGeneration;
    this.editorViewPending = false;
    const open = this.isReady()
      ? this.openMarkdownEditors().filter((entry) => this.isTrackable(entry.file.path))
      : [];
    if (this.editorViewPending) {
      this.scheduleBindingRetry();
    } else {
      this.bindingRetries = 0;
    }
    const bound = new Map([...this.live].map(([path, session]) => [path, session.view]));
    const plan = planEditorBindings(open.map((entry) => ({ path: entry.file.path, view: entry.view })), bound);

    for (const { path } of plan.unbind) {
      this.detachLive(path);
    }
    for (const { path } of plan.bind) {
      if (generation !== this.liveBindGeneration) {
        return;
      }
      const entry = open.find((candidate) => candidate.file.path === path);
      if (entry && !this.liveStarting.has(path)) {
        await this.startLive(entry.file, entry.view);
      }
    }
    await (this.isReady() ? this.canvasLive.refresh() : this.canvasLive.detachAll());
    this.updatePresenceBar();
    this.activity.touch();
  }

  private scheduleBindingRetry(): void {
    if (this.bindingRetries >= BINDING_RETRY_LIMIT) {
      return;
    }
    this.bindingRetries++;
    window.clearTimeout(this.bindingRetryTimer ?? undefined);
    this.bindingRetryTimer = window.setTimeout(() => void this.syncOpenEditorBindings(), BINDING_RETRY_DELAY_MS);
  }

  /**
   * Oeffnet die Live-Session einer Notiz: lokaler Zustand + seit dem letzten Abgleich geaenderte
   * Datei -> joinen -> Server-Catchup abwarten -> Editor angleichen -> binden.
   *
   * <p>Die Datei wird hier NIE per `vault.modify` beschrieben: der Editor bekommt den Stand per
   * Diff, Obsidians Autosave schreibt ihn. Ein paralleles Neuladen der offenen Datei von der
   * Platte haette sonst mit yCollab konkurriert.
   */
  private async startLive(file: TFile, view: EditorView): Promise<void> {
    const path = file.path;
    let remappedMeanwhile = false;
    this.liveStarting.add(path);
    try {
      const noteId = this.vaultState().noteIds[path] ?? (await this.uploadNote(path));
      if (!noteId || !this.transport) {
        return;
      }
      await this.withNoteLock(noteId, async () => {
        const transport = this.transport;
        if (!transport || this.live.has(path)) {
          return;
        }
        const ports = this.contentPorts();
        const { doc, hadBase, localContent } = await prepareNoteDoc(ports, noteId, path);
        const text = doc.getText("content");
        const client = new SyncClient("", () => transport.createVirtualSocket(noteId, { priority: true }), doc);
        const name = this.actorDisplayName();
        client.awareness.setLocalStateField("user", { name, color: pickUserColor(name) });
        client.connect();
        const caughtUp = (await awaitConnected(client, LIVE_CATCHUP_WAIT_MS))
          && (await awaitCatchupComplete(client, LIVE_CATCHUP_WAIT_MS));

        if (!hadBase) {
          if (!caughtUp) {
            // Noch nie abgeglichen UND Server-Stand unbekannt: nicht binden (kein sicherer Merge
            // moeglich). Sobald die Verbindung steht, wird es erneut versucht.
            client.disconnect();
            doc.destroy();
            return;
          }
          const result = await resolveFirstContact(
            { writeFile: async () => undefined, writeConflictCopy: (p, c) => this.writeConflictCopy(p, c) },
            text, path, localContent,
          );
          if (result.outcome === "conflict" && result.conflictPath) {
            this.reportConflict(path, result.conflictPath);
          }
        }

        // Waehrend der Awaits kann das Pane geschlossen oder auf eine andere Datei umgestellt
        // worden sein - dann zeigt diese View diesen Pfad nicht mehr und darf nicht gebunden werden.
        const stillShown = this.openMarkdownEditors().some((candidate) => candidate.file.path === path && candidate.view === view);
        // Ebenso kann die Notiz waehrend der Awaits anderswo geloescht und hier neu zugeordnet
        // worden sein. Eine Bindung an die alte Id liesse den Editor ins Leere schreiben - und
        // blockierte den Upload unter der neuen Id (behaltene Notiz kam bei anderen leer an).
        const stillMapped = this.vaultState().noteIds[path] === noteId && this.isTrackable(path);
        remappedMeanwhile = stillShown && !stillMapped;
        if (!stillShown || !stillMapped || this.live.has(path)) {
          client.disconnect();
          doc.destroy();
          return;
        }
        await this.stateStore.save(this.settings.vaultId, noteId, Y.encodeStateAsUpdate(doc));
        bindEditorToText(view, this.liveBindingCompartment, text, client.awareness, localContent);

        const session: LiveSession = { path, noteId, client, view, saveTimer: null, stopStateSaves: () => undefined };
        const onUpdate = (): void => this.scheduleLiveStateSave(session);
        doc.on("update", onUpdate);
        const onAwareness = (): void => {
          this.updatePresenceBar();
          this.activity.touch();
        };
        client.awareness.on("change", onAwareness);
        session.stopStateSaves = () => {
          doc.off("update", onUpdate);
          client.awareness.off("change", onAwareness);
        };
        client.onNoteDeleted = () => {
          // Der Notiz-Raum ist zu; Datei/Zuordnung erledigt die vault-weite Loeschmeldung.
          this.detachLive(session.path);
        };
        this.live.set(path, session);
        this.activity.clearProblem(path);
      });
    } catch (error) {
      this.reportFailure(path, error);
    } finally {
      this.liveStarting.delete(path);
      // Waehrend dieses Versuchs wurde die Notiz neu zugeordnet (z. B. nach "Behalten" in einem
      // Loeschkonflikt). Ein dabei angestossener Bindungsversuch wurde uebersprungen, weil dieser
      // hier noch lief - also jetzt neu binden, sonst bliebe der offene Editor ungebunden.
      if (remappedMeanwhile) {
        void this.syncOpenEditorBindings();
      }
    }
  }

  private scheduleLiveStateSave(session: LiveSession): void {
    if (session.saveTimer !== null) {
      return;
    }
    session.saveTimer = window.setTimeout(() => {
      session.saveTimer = null;
      void this.stateStore.save(this.settings.vaultId, session.noteId, Y.encodeStateAsUpdate(session.client.doc));
    }, STATE_SAVE_DEBOUNCE_MS);
  }

  /** Loest die Bindung, sichert den Zustand; die Notiz faellt zurueck in den Abgleich-Durchlauf. */
  private detachLive(path: string): void {
    const session = this.live.get(path);
    if (!session) {
      return;
    }
    this.live.delete(path);
    try {
      unbindEditor(session.view, this.liveBindingCompartment);
    } catch (error) {
      // View kann mit ihrem geschlossenen Leaf bereits zerstoert sein - harmlos.
      debugLog("StoneIntelligence: Editor-Bindung konnte nicht geloest werden", path, error);
    }
    window.clearTimeout(session.saveTimer ?? undefined);
    session.stopStateSaves();
    const state = Y.encodeStateAsUpdate(session.client.doc);
    session.client.disconnect();
    const vaultId = this.settings.vaultId;
    const vaultState = this.settings.vaults[vaultId];
    if (vaultState?.noteIds[session.path] === session.noteId) {
      void this.stateStore.save(vaultId, session.noteId, state);
      // Autosave hat die Datei beschrieben, ohne dass der Abgleich es mitbekam: einmal nachziehen.
      const meta = vaultState.noteMeta[session.noteId];
      if (meta) {
        meta.revision = -1;
      }
    }
    this.updatePresenceBar();
    this.activity.touch();
  }
}

/** Vergleichbarer Text eines Canvas, unabhaengig von Schluesselreihenfolge und Einrueckung. */
function canvasText(canvas: ReturnType<typeof parseCanvas>): string | null {
  return canvas ? serializeCanvas(canvas) : null;
}

function kindsFor(includeFiles: EntryKinds): string {
  return kindsParam(includeFiles);
}

/** Welche Arten der Server liefern soll: Dateien und Canvas nur, wenn er sie kennt. */
function entryKinds(limits: FileLimits | null | undefined): EntryKinds {
  return limits ? (limits.canvas ? "canvas" : true) : false;
}

/** Ordner in einem Bereich oder darueber (sonst fehlte lokal der Weg dorthin). */
function touchesFolder(folder: string, scope: string[]): boolean {
  return scope.some((area) => folder === area || folder.startsWith(`${area}/`) || area.startsWith(`${folder}/`));
}
