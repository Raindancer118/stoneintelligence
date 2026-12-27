<script lang="ts">
  import Skeleton from "./Skeleton.svelte";
  import PersonMark from "./PersonMark.svelte";
  import VersionDetail from "./VersionDetail.svelte";
  import { api, ApiError } from "../api";
  import { describeVersion, explainVersionError, type NoteVersion, type VersionList } from "../versionText";

  let { note, writable, dirty, onRestored }: {
    note: { id: string; vaultId: string }; writable: boolean; dirty: boolean; onRestored: () => void;
  } = $props();
  let list = $state<VersionList | null>(null);
  let error = $state("");
  let notice = $state("");
  let open = $state<number | null>(null);
  let shown = $state(20);

  async function load(limit = 100) {
    try { list = await api.noteVersions(note.vaultId, note.id, limit); }
    catch (e) { error = e instanceof ApiError ? explainVersionError(e.status) : e instanceof Error ? e.message : String(e); }
  }
  function toggle(version: NoteVersion) { open = open === version.revision ? null : version.revision; error = ""; notice = ""; }
  async function restored(changed: boolean) {
    notice = changed ? "Version wiederhergestellt." : "Die Notiz hatte diesen Text schon.";
    open = null;
    onRestored();
    await load();
  }
  async function showMore() {
    if (list && shown >= list.versions.length && list.versions.length < list.total) await load(500);
    shown = list ? list.versions.length : shown;
  }
  $effect(() => { void load(); });
</script>

<section class="versions" aria-label="Versionen">
  <h4>Versionen</h4>
  {#if notice}<p class="feedback" role="status">{notice}</p>{/if}
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if !list}
    {#if !error}<Skeleton kind="list" rows={4} label="Versionen werden geladen…" />{/if}
  {:else if list.versions.length === 0}
    <p class="hint">Noch keine Versionen.</p>
  {:else}
    <ol>
      {#each list.versions.slice(0, shown) as version, index (version.revision)}
        {@const label = describeVersion(version)}
        <li>
          <button class="version" aria-expanded={open === version.revision} onclick={() => toggle(version)}>
            <PersonMark actor={version.actor} /><strong>{label.who}{index === 0 ? ", aktueller Stand" : ""}</strong><span>{label.when}</span>
          </button>
          {#if open === version.revision}<VersionDetail {note} {version} current={index === 0} {writable} {dirty} onRestored={restored} />{/if}
        </li>
      {/each}
    </ol>
    {#if list.total > shown && shown < 500}
      <button class="quiet" onclick={() => void showMore()}>{list.total - Math.min(shown, list.versions.length)} ältere Versionen zeigen</button>
    {/if}
  {/if}
</section>
