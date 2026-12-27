<script lang="ts">
  import Skeleton from "./Skeleton.svelte";
  import { onMount } from "svelte";
  import { api, type Note, type Vault } from "../api";
  import { normalizeNotePath } from "../noteContent";
  import NoteEditor from "./NoteEditor.svelte";
  import CanvasNotice from "./CanvasNotice.svelte";
  import FileViewer from "./FileViewer.svelte";
  import { fileKindLabel } from "../fileKinds";
  import SharePanel from "./SharePanel.svelte";
  import Icon from "./Icon.svelte";
  import { withTransition } from "../motion";
  import SetupChecklist from "./SetupChecklist.svelte";
  import Excerpt from "./Excerpt.svelte";
  import RecentNotes from "./RecentNotes.svelte";
  import type { RecentNote } from "../recentNotes";
  import { setupDismissed, setupSteps } from "../setupSteps";
  let { vault, onDirtyChange, onPermissions = () => {}, requestedNote = null, collapsed = false, onToggleList = () => {}, onNavigate = () => {} }: { vault: Vault; onDirtyChange: (dirty: boolean) => void; onPermissions?: (permissions: string[]) => void; requestedNote?: Note | null; collapsed?: boolean; onToggleList?: () => void; onNavigate?: (area: "manage" | "obsidian") => void } = $props();
  let lastRequest: Note | null = null;
  $effect(() => { if (requestedNote && requestedNote !== lastRequest) { lastRequest = requestedNote; select(requestedNote); } });
  /** Eine geladene Ebene des Baums: Unterordner und die Einträge direkt darin (ADR 0013). */
  interface Level { folders: import("../api").FolderChild[]; entries: Note[]; cursor: string | null; loading: boolean }
  let levels = $state<Record<string, Level>>({});
  let open = $state<string[]>([]);
  async function loadLevel(path: string, more = false) {
    const current = levels[path];
    if (current?.loading || (current && !more)) return;
    levels[path] = { folders: current?.folders ?? [], entries: current?.entries ?? [], cursor: current?.cursor ?? null, loading: true };
    try {
      const [children, page] = await Promise.all([more ? Promise.resolve(current!.folders) : api.folderChildren(vault.id, path),
        api.listFolder(vault.id, path, more ? current!.cursor ?? undefined : undefined)]);
      if (!alive) return;
      levels[path] = { folders: children, entries: [...(more ? current!.entries : []), ...page.notes], cursor: page.complete ? null : page.nextCursor, loading: false };
    } catch (e) {
      if (!alive) return;
      error = e instanceof Error ? e.message : "Der Ordner konnte nicht geladen werden.";
      if (current) levels[path] = { ...current, loading: false }; else delete levels[path];
    }
  }
  function toggleFolder(path: string) {
    folder = path;
    if (open.includes(path)) { open = open.filter(p => p !== path); return; }
    open = [...open, path];
    void loadLevel(path);
  }
  /** Zeigt eine Notiz im Baum: lädt die Ebenen bis zu ihr neu und öffnet ihre Ordner (nach Anlegen oder Verschieben). */
  async function reveal(path: string) {
    const parts = path.split("/").slice(0, -1);
    const chain = ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))];
    open = [...new Set([...open, ...chain.slice(1)])];
    for (const level of chain) delete levels[level];
    await Promise.all(chain.map(level => loadLevel(level)));
  }
  function sorted(list: Note[]) { return [...list].sort((a, b) => sort === "recent" ? b.createdAt.localeCompare(a.createdAt) : a.path.localeCompare(b.path, "de", { numeric: true })); }
  const loaded = $derived(Object.values(levels).flatMap(level => level.entries));
  const notes = $derived(loaded);
  let permissions = $state<string[]>([]);
  let selected = $state<Note | null>(null);
  /** Ziel von "Ordner freigeben": der Ordner der offenen Notiz oder der zuletzt angeklickte. */
  let folder = $derived(selected ? selected.path.slice(0, Math.max(0, selected.path.lastIndexOf("/"))) : "");
  let search = $state("");
  let sort = $state("path");
  let loading = $state(true);
  let error = $state("");
  let complete = $state(false);
  /** Treffer der Serversuche; {@code null}, solange nicht gesucht wird. */
  let hits = $state<Note[] | null>(null);
  let excerpts = $state<Record<string, string>>({});
  let truncated = $state(false);
  let searching = $state(false);
  let searchRun = 0;
  let creating = $state(false);
  let newPath = $state("");
  let showCreate = $state(false);
  let dirty = $state(false);
  let similar = $state<import("../api").SimilarNote[] | null>(null);
  let similarLoading = $state(false);
  let sharing = $state<{ kind: "entry"; noteId: string; path: string } | { kind: "folder"; path: string } | null>(null);
  let alive = true;
  const visible = $derived(sorted(search.trim() ? hits ?? [] : notes));

  function setDirty(value: boolean) { dirty = value; onDirtyChange(value || creating); }
  function mayLeave() { return !dirty || window.confirm("Ungespeicherte Änderungen verwerfen? Du kannst die Notiz vorher speichern oder als Markdown exportieren."); }
  function select(note: Note | null) { if (selected?.id === note?.id || !mayLeave()) return; void withTransition(() => { selected = note; sharing = null; similar = null; setDirty(false); }); }
  function shareSelected() { if (selected) sharing = { kind: "entry", noteId: selected.id, path: selected.path }; }
  async function showSimilar() {
    if (!selected || similarLoading) return;
    if (similar) { similar = null; return; }
    similarLoading = true;
    try { similar = await api.similarNotes(vault.id, selected.id); }
    catch (e) { error = e instanceof Error ? e.message : "Ähnliche Notizen konnten nicht geladen werden."; }
    finally { similarLoading = false; }
  }
  function openSimilar(path: string) {
    const found = notes.find(n => n.path === path);
    const related = similar?.find(n => n.path === path);
    if (found) select(found);
    else if (related) select({ id: related.noteId, vaultId: vault.id, path: related.path, noteLevel: 1, createdBy: "", createdAt: new Date().toISOString() });
  }

  function openRecent(note: RecentNote) {
    select(notes.find(n => n.id === note.noteId) ?? { id: note.noteId, vaultId: vault.id, path: note.path, noteLevel: 1, createdBy: "", createdAt: note.at,
      kind: /\.canvas$/i.test(note.path) ? "CANVAS" : /\.md$/i.test(note.path) ? "NOTE" : "FILE" });
    void reveal(note.path);
  }

  /** Lädt die oberste Ebene neu und die geöffneten Ordner mit - nie den ganzen Vault. */
  async function load() {
    loading = true; error = ""; complete = false;
    try {
      const rights = api.permissions(vault.id);
      levels = {};
      await Promise.all(["", ...open].map(path => loadLevel(path)));
      permissions = await rights;
      if (!alive) return;
      onPermissions(permissions);
      complete = true;
      if (permissions.includes("MANAGE")) api.listMembers(vault.id).then(list => { if (alive) members = list.length; }).catch(() => { /* Checkliste zeigt den Schritt dann offen */ });
    } catch (e) { if (alive) error = e instanceof Error ? e.message : "Notizen konnten nicht geladen werden."; }
    finally { if (alive) loading = false; }
  }

  let members = $state<number | null>(null);
  // svelte-ignore state_referenced_locally
  let checklistHidden = $state(setupDismissed(vault.id));
  const steps = $derived(setupSteps({ vaultId: vault.id, hasNotes: !!levels[""] && (levels[""].folders.length > 0 || levels[""].entries.length > 0),
    members, canManage: permissions.includes("MANAGE") }));
  const showChecklist = $derived(complete && !checklistHidden && steps.some(step => !step.done));
  function setupStep(id: string) {
    if (id === "note") showCreate = true;
    else if (id === "invite") onNavigate("manage");
    else onNavigate("obsidian");
  }
  // Suche läuft auf dem Server (Titel und Pfad); nur die jeweils letzte Anfrage zählt.
  $effect(() => {
    const query = search.trim();
    const run = ++searchRun;
    if (!query) { hits = null; truncated = false; searching = false; return; }
    searching = true;
    const timer = setTimeout(async () => {
      try {
        const found = await api.searchNotes(vault.id, query);
        if (run === searchRun && alive) { hits = found.notes; truncated = found.truncated; excerpts = found.excerpts ?? {}; }
      } catch (e) { if (run === searchRun && alive) error = e instanceof Error ? e.message : "Die Suche ist gerade nicht erreichbar."; }
      finally { if (run === searchRun && alive) searching = false; }
    }, 250);
    return () => clearTimeout(timer);
  });

  async function create() {
    if (creating || !mayLeave()) return;
    creating = true; onDirtyChange(true); error = "";
    try {
      const path = normalizeNotePath(newPath);
      if (notes.some(n => n.path === path)) throw new Error("Eine Notiz mit diesem Pfad ist bereits vorhanden.");
      const note = await api.createNote(vault.id, path);
      if (!alive) return;
      selected = note; showCreate = false; newPath = ""; search = ""; dirty = false;
      void reveal(note.path);
    } catch (e) { if (alive) error = e instanceof Error ? e.message : "Die Notiz konnte nicht angelegt werden."; }
    finally { if (alive) { creating = false; onDirtyChange(dirty); } }
  }
  /** "3 Notizen" bzw. "1 Notiz, 2 Dateien" - Dateien nur erwähnen, wenn es welche gibt. */
  function changed(note: Note) {
    for (const [path, level] of Object.entries(levels)) levels[path] = { ...level, entries: level.entries.filter(n => n.id !== note.id) };
    selected = note;
    void reveal(note.path);
  }
  function deleted() {
    for (const [path, level] of Object.entries(levels)) levels[path] = { ...level, entries: level.entries.filter(n => n.id !== selected?.id) };
    selected = null; setDirty(false);
  }
  onMount(() => { void load(); return () => { alive = false; }; });
</script>


{#snippet row(note: Note, depth: number)}
  {@const isFile = note.kind === "FILE" || note.kind === "CANVAS"}
  <button class="note-row" style={`--depth:${depth}`} class:active={selected?.id === note.id} aria-current={selected?.id === note.id ? "true" : undefined} title={note.path} onclick={() => select(note)}><span class="note-row-text"><span class="note-name">{isFile ? note.path.split("/").pop() : note.path.split("/").pop()?.replace(/\.md$/i, "")}</span>{#if search.trim() && note.path.includes("/")}<span class="note-path">{note.path.slice(0, note.path.lastIndexOf("/"))}</span>{/if}{#if search.trim() && excerpts[note.id]}<span class="note-excerpt"><Excerpt text={excerpts[note.id]} /></span>{/if}</span>{#if isFile}<span class="file-kind">{fileKindLabel(note.path)}</span>{/if}{#if note.noteLevel === 101}<span class="file-kind">Verschlüsselt</span>{/if}</button>
{/snippet}

{#snippet tree(path: string, depth: number)}
  {@const level = levels[path]}
  {#if level}
    {#each level.folders as child (child.path)}
      <div class="folder-branch">
        <button class="folder-toggle" style={`--depth:${depth}`} aria-label={`Ordner ${child.path}`} aria-expanded={open.includes(child.path)} onclick={() => toggleFolder(child.path)}><span class="chevron"><Icon name="chevron" size={14} /></span><span class="note-name">{child.path.split("/").pop()}</span></button>
        {#if open.includes(child.path)}<div class="folder-children" style={`--depth:${depth}`}>{@render tree(child.path, depth + 1)}</div>{/if}
      </div>
    {/each}
    {#each sorted(level.entries) as note (note.id)}{@render row(note, depth)}{/each}
    {#if level.cursor}<button class="link load-more" style={`--depth:${depth}`} disabled={level.loading} onclick={() => loadLevel(path, true)}>Weitere laden</button>{/if}
    {#if level.loading}<div style={`--depth:${depth}`} class="tree-skeleton"><Skeleton kind="tree" rows={depth === 0 && !level.folders.length && !level.entries.length ? 5 : 2} label="Notizen werden geladen…" /></div>{/if}
  {/if}
{/snippet}

<div class="notes-layout" class:has-selection={selected !== null}>
  <section class="note-index" aria-label="Notizliste">
    <div class="index-head">
      <span class="search-field"><Icon name="search" size={16} /><label class="sr-only" for="note-search">Notizen finden</label><input id="note-search" type="search" bind:value={search} placeholder="Notizen finden" /></span>
      {#if permissions.includes("CREATE")}<button class="icon-button" aria-label="Neue Notiz" title="Neue Notiz" aria-expanded={showCreate} onclick={() => showCreate = !showCreate}><Icon name="plus" /></button>{/if}
    </div>
    {#if showCreate}<form class="create-form" onsubmit={e => { e.preventDefault(); void create(); }}><label for="create-path">Titel oder Pfad der neuen Notiz</label><!-- svelte-ignore a11y_autofocus --><input id="create-path" autofocus bind:value={newPath} placeholder={folder ? `${folder}/Titel` : "Projekte/Ideen"} required disabled={creating} /><div><button class="primary" disabled={creating}>{creating ? "Wird angelegt…" : "Notiz anlegen"}</button><button type="button" class="quiet" disabled={creating} onclick={() => showCreate = false}>Abbrechen</button></div></form>{/if}
    <div class="note-rows" aria-busy={loading}>
      {#if search.trim()}{#each visible as note (note.id)}{@render row(note, 0)}{/each}{:else}{@render tree("", 0)}{/if}
      {#if search.trim() && !visible.length && !searching}<p class="list-empty" role="status">Keine passenden Notizen.</p>{/if}
      {#if !search.trim() && !loading && levels[""] && !levels[""].folders.length && !levels[""].entries.length}<p class="list-empty">Noch keine Notizen vorhanden.</p>{/if}
      {#if search.trim() && truncated && !searching}<p class="list-empty">Weitere Treffer vorhanden. Gib mehr vom Titel oder Pfad ein.</p>{/if}
      {#if searching}<Skeleton kind="tree" rows={3} label="Suche läuft…" />{/if}
    </div>
    <div class="index-foot">
      <button class="index-share" title={folder ? `Ordner „${folder}“` : undefined} onclick={() => sharing = { kind: "folder", path: folder }}><Icon name="share" size={16} /><span>{folder ? "Ordner freigeben" : "Vault freigeben"}</span></button>
      <select bind:value={sort} aria-label="Sortierung"><option value="path">A–Z</option><option value="recent">Neueste</option></select>
      <button class="icon-button" aria-label="Aktualisieren" title="Aktualisieren" disabled={loading || creating} onclick={() => load()}><Icon name="refresh" size={16} /></button>
    </div>
  </section>
  <section class="note-content" aria-label="Ausgewählte Notiz">
    <button class="icon-button list-toggle" aria-label={collapsed ? "Navigation ausklappen" : "Navigation einklappen"} title={collapsed ? "Notizliste zeigen" : "Notizliste ausblenden"} aria-expanded={!collapsed} onclick={onToggleList}><Icon name="panel" size={18} /></button>
    {#if error}<div class="feedback error" role="alert"><p>{error}</p><button class="secondary" disabled={loading} onclick={() => load()}>Erneut versuchen</button></div>{/if}
    {#if sharing}{#key JSON.stringify(sharing)}<SharePanel {vault} target={sharing} onClose={() => sharing = null} />{/key}{/if}
    {#if selected}
      <button class="link back-to-list" onclick={() => select(null)}><Icon name="back" size={18} />Zur Notizliste</button>
      {#if similar}<section class="similar" aria-label="Ähnliche Notizen"><h3>Ähnliche Notizen</h3>{#if similar.length}<ul>{#each similar as other (other.noteId)}<li><button class="link" onclick={() => openSimilar(other.path)}>{other.path.split("/").pop()?.replace(/\.md$/i, "")}</button><span class="hint">{Math.round(other.similarity * 100)} % ähnlich{other.heading ? `, „${other.heading}“` : ""}</span></li>{/each}</ul>{:else}<p class="hint">Noch nichts gefunden. Ähnlichkeiten entstehen beim Verlinken unter „Dokumente & KI“.</p>{/if}</section>{/if}
      {#key selected.id}{#if selected.kind === "FILE"}<FileViewer note={selected} {permissions} onChanged={changed} onDeleted={deleted} onShare={shareSelected} />{:else if selected.kind === "CANVAS"}<CanvasNotice note={selected} onShare={shareSelected} />{:else}<NoteEditor note={selected} {permissions} onChanged={changed} onDeleted={deleted} onDirtyChange={setDirty} onShare={shareSelected} onSimilar={showSimilar} />{/if}{/key}
    {:else if showChecklist}<SetupChecklist vaultId={vault.id} {steps} onStep={setupStep} onDismiss={() => checklistHidden = true} />
    {:else if complete}<RecentNotes {vault} onOpen={openRecent} />{/if}
  </section>
</div>
