<script lang="ts">
  import { untrack } from "svelte";
  import Skeleton from "./Skeleton.svelte";
  import { api, ApiError } from "../api";
  import { describeVersion, explainVersionError, lineDiff, type DiffRow, type NoteVersion } from "../versionText";
  /** Eine frühere Fassung im Vergleich zur jetzigen, mit Wiederherstellen. */
  let { note, version, current, writable, dirty, onRestored }: {
    note: { id: string; vaultId: string }; version: NoteVersion; current: boolean; writable: boolean; dirty: boolean;
    onRestored: (changed: boolean) => void;
  } = $props();
  let rows = $state<DiffRow[] | null>(null);
  let error = $state("");
  let restoring = $state(false);
  const message = (e: unknown) => e instanceof ApiError ? explainVersionError(e.status) : e instanceof Error ? e.message : String(e);

  $effect(() => {
    const revision = version.revision;
    let alive = true;
    untrack(() => { rows = null; error = ""; });
    api.noteVersion(note.vaultId, note.id, revision)
      .then(shown => { if (alive) rows = lineDiff(shown.current, shown.text); })
      .catch(e => { if (alive) error = message(e); });
    return () => { alive = false; };
  });

  async function restore() {
    const { who, when } = describeVersion(version);
    if (restoring || !window.confirm(`Die Notiz bekommt wieder den Text vom ${when} (${who}). Das ist eine neue Änderung: alle Versionen dazwischen bleiben erhalten.`)) return;
    restoring = true; error = "";
    try { onRestored((await api.restoreVersion(note.vaultId, note.id, version.revision)).changed); }
    catch (e) { error = message(e); }
    finally { restoring = false; }
  }
</script>
<div class="version-detail">
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if !rows}{#if !error}<Skeleton kind="panel" rows={4} label="Wird geladen…" />{/if}
  {:else if current || rows.length === 0}<p class="hint">So sieht die Notiz gerade aus.</p>
  {:else}
    <p class="hint">Was sich gegenüber jetzt ändern würde:</p>
    <div class="diff">{#each rows as row}<div class={row.kind}>{row.text || " "}</div>{/each}</div>
    {#if writable}
      <button class="primary" disabled={dirty || restoring} onclick={() => void restore()}>Diese Version wiederherstellen</button>
      {#if dirty}<p class="hint">Speichere oder verwirf zuerst deine Änderungen.</p>{/if}
    {/if}
  {/if}
</div>
