<script lang="ts">
  import Skeleton from "./Skeleton.svelte";
  import Core from "./Core.svelte";
  import VersionDetail from "./VersionDetail.svelte";
  import { api, ApiError } from "../api";
  import { reveal } from "../reveal";
  import { describeVersion, explainVersionError, type NoteVersion, type VersionList } from "../versionText";

  let { note, writable, dirty, onRestored }: {
    note: { id: string; vaultId: string }; writable: boolean; dirty: boolean; onRestored: () => void;
  } = $props();
  let list = $state<VersionList | null>(null);
  let error = $state("");
  let notice = $state("");
  let open = $state<NoteVersion | null>(null);
  let shown = $state(20);

  async function load(limit = 100) {
    try { list = await api.noteVersions(note.vaultId, note.id, limit); }
    catch (e) { error = e instanceof ApiError ? explainVersionError(e.status) : e instanceof Error ? e.message : String(e); }
  }
  function toggle(version: NoteVersion) { open = open?.revision === version.revision ? null : version; error = ""; notice = ""; }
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
  const label = $derived(open && describeVersion(open));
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
    <Core vaultId={note.vaultId} {list} open={open?.revision ?? null} limit={shown} onOpen={toggle} onMore={() => void showMore()} />
    {#if open && label}
      {#key open.revision}
        <div class="opened-version" {@attach reveal("start")}>
          <header><h5>{label.who}, {label.when}</h5><button class="link" onclick={() => open = null}>Schließen</button></header>
          <VersionDetail {note} version={open} current={open.revision === list.versions[0]?.revision} {writable} {dirty} onRestored={restored} />
        </div>
      {/key}
    {/if}
  {/if}
</section>
