<script lang="ts">
  import Icon from "./Icon.svelte";
  import Skeleton from "./Skeleton.svelte";
  import { onDestroy, onMount } from "svelte";
  import { api, type Note } from "../api";
  import { formatSize, previewKind } from "../fileKinds";

  let { note, permissions, onChanged, onDeleted, onShare }: {
    note: Note; permissions: string[]; onChanged: (note: Note) => void; onDeleted: () => void; onShare?: () => void;
  } = $props();

  /** Bis zu dieser Größe wird die Datei gleich geladen; darüber erst auf Wunsch. */
  const AUTO_LOAD_BYTES = 25 * 1024 * 1024;

  const name = $derived(note.path.split("/").pop() ?? note.path);
  const folder = $derived(note.path.includes("/") ? note.path.slice(0, note.path.lastIndexOf("/")) : "Ohne Ordner");
  const kind = $derived(previewKind(note.path));
  const size = $derived(note.size ?? 0);

  let url = $state<string | null>(null);
  let textPreview = $state<string | null>(null);
  const isText = $derived(/\.(txt|md|markdown|csv|json|log|yaml|yml)$/i.test(note.path));
  let loading = $state(false);
  let error = $state("");
  let busy = $state(false);
  let renaming = $state(false);
  let newPath = $state("");
  const deleteOperationId = crypto.randomUUID();
  let alive = true;

  async function load() {
    if (loading) return;
    loading = true; error = "";
    try {
      const blob = await api.fileBlob(note.vaultId, note.id);
      if (!alive) return;
      if (isText) textPreview = await blob.text();
      if (url) URL.revokeObjectURL(url);
      // blob: teilt den Ursprung des Dashboards; ein als HTML gelieferter "PDF"-Anhang dürfte dort nie gerendert werden.
      url = URL.createObjectURL(kind === "pdf" ? new Blob([blob], { type: "application/pdf" }) : blob);
    } catch (e) {
      if (alive) error = e instanceof Error ? e.message : "Die Datei konnte nicht geladen werden.";
    } finally {
      if (alive) loading = false;
    }
  }

  onMount(() => { if (note.revision !== 0 && size <= AUTO_LOAD_BYTES) void load(); });
  onDestroy(() => { alive = false; if (url) URL.revokeObjectURL(url); });

  async function rename() {
    if (busy || !newPath.trim()) return;
    busy = true; error = "";
    try {
      const renamed = await api.renameNote(note.vaultId, note.id, newPath.trim());
      if (alive) { onChanged({ ...note, ...renamed }); renaming = false; }
    } catch (e) {
      if (alive) error = e instanceof Error ? e.message : "Die Datei konnte nicht umbenannt werden.";
    } finally {
      if (alive) busy = false;
    }
  }

  async function remove() {
    if (busy || !window.confirm(`„${note.path}“ endgültig löschen? Die Datei wird auch auf verbundenen Geräten entfernt.`)) return;
    busy = true; error = "";
    try {
      await api.deleteNote(note.vaultId, note.id, deleteOperationId);
      if (alive) onDeleted();
    } catch (e) {
      if (alive) error = e instanceof Error ? e.message : "Die Datei konnte nicht gelöscht werden.";
    } finally {
      if (alive) busy = false;
    }
  }
</script>

<article class="document" aria-label="Datei">
  <header class="document-bar">
    <p class="path" title={note.path.includes("/") ? note.path : undefined}>{note.path.includes("/") ? folder : ""}</p>
    <div class="document-actions">
      {#if url}<a class="action secondary" href={url} download={name}><Icon name="download" size={18} />Herunterladen</a>{/if}
      {#if onShare}<button class="icon-button" aria-label="Freigeben" title="Freigeben" onclick={onShare}><Icon name="share" size={18} /></button>{/if}
      {#if permissions.includes("WRITE") || permissions.includes("DELETE")}<details class="more-menu"><summary class="icon-button" aria-label="Weitere Aktionen" title="Mehr"><Icon name="more" size={18} /></summary>
        <div class="popover menu" role="group" aria-label="Weitere Aktionen">
          {#if permissions.includes("WRITE")}<button class="menu-item" disabled={busy} onclick={() => { newPath = note.path; renaming = !renaming; }}>Umbenennen / verschieben</button>{/if}
          {#if permissions.includes("DELETE")}<button class="menu-item menu-danger" disabled={busy} onclick={remove}>Datei löschen</button>{/if}
        </div></details>{/if}
    </div>
  </header>
  <div class="document-main">
  <h2 class="note-title">{name}</h2>
  <p class="hint file-size">{formatSize(size)}</p>
  {#if renaming}<form class="rename-form" onsubmit={(e) => { e.preventDefault(); void rename(); }}><label for="new-file-path">Neuer Pfad</label><input id="new-file-path" bind:value={newPath} required disabled={busy} /><button class="primary" disabled={busy}>Pfad speichern</button><button type="button" class="quiet" onclick={() => renaming = false}>Abbrechen</button></form>{/if}

  {#if error}<div class="feedback error" role="alert"><p>{error}</p><button class="secondary" disabled={loading} onclick={load}>Erneut laden</button></div>{/if}

  <div class="preview">
    {#if note.revision === 0}
      <div class="empty"><h3>Noch kein Inhalt</h3><p>Das Gerät, das die Datei angelegt hat, lädt sie gerade hoch. Aktualisiere anschließend die Notizliste.</p></div>
    {:else if !url && !loading && size > AUTO_LOAD_BYTES}
      <div class="empty"><h3>Große Datei</h3><p>Sie wird erst geladen, wenn du sie ansehen oder herunterladen möchtest.</p>
        <button class="primary" onclick={load}>Datei laden ({formatSize(size)})</button></div>
    {:else if loading}
      <Skeleton kind="document" label="Datei wird geladen…" />
    {:else if url}
      {#if isText && textPreview !== null}
        <pre aria-label="Textvorschau">{textPreview}</pre>
      {:else if kind === "image"}
        <img src={url} alt={name} />
      {:else if kind === "pdf"}
        <iframe src={url} title={name}></iframe>
      {:else if kind === "video"}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video src={url} controls aria-label={name}></video>
      {:else if kind === "audio"}
        <audio src={url} controls aria-label={name}></audio>
      {:else}
        <div class="empty"><h3>Keine Vorschau</h3><p>Für diese Datei gibt es keine Vorschau im Browser. Lade sie herunter, um sie zu öffnen.</p></div>
      {/if}
    {/if}
  </div>

  </div>
</article>
