<script lang="ts">
  import { onMount } from "svelte";
  import { api, type Vault } from "../api";
  import { describeActor } from "../historyText";
  import { recentNotes, type RecentNote } from "../recentNotes";
  import { layerClip, stoneFor } from "../stone";
  import { shortWhen } from "../when";
  /** Startansicht eines Vaults: seine jüngsten Schichten, je Notiz eine. Die oberen sind höher. */
  const HEIGHTS = [88, 70], REST = 58;
  const height = (i: number) => HEIGHTS[i] ?? REST;
  const top = (i: number) => Array.from({ length: i }, (_, k) => height(k)).reduce((sum, h) => sum + h, 0);
  let { vault, onOpen }: { vault: Vault; onOpen: (note: RecentNote) => void } = $props();
  let notes = $state<RecentNote[] | null>(null);
  const name = (path: string) => path.split("/").pop()!.replace(/\.md$/i, "");
  const folder = (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  onMount(async () => {
    try { notes = recentNotes(await api.vaultLog(vault.id, "", 100)); }
    catch { notes = []; } // Ohne Protokoll bleibt der Hinweis, links eine Notiz zu wählen.
  });
</script>
{#if notes?.length}
  <section class="recent" aria-labelledby="recent-title" style={`--rock-image:url("/stones/${stoneFor(vault.id).id}.webp")`}>
    <h2 id="recent-title">Zuletzt geändert</h2>
    <ol>
      {#each notes as note, i (note.noteId)}
        <li><button style={`min-height:${height(i)}px`} onclick={() => onOpen(note)}>
          <i class="slice" style={`--depth:${top(i)}px;clip-path:${layerClip(i ? i - 1 : null, i)}`} aria-hidden="true"></i>
          <span class="recent-name">{name(note.path)}</span>{#if folder(note.path)}<span class="recent-folder">{folder(note.path)}</span>{/if}
          <span class="recent-by">{describeActor(note.actor)}, {shortWhen(note.at)}</span>
        </button></li>
      {/each}
    </ol>
  </section>
{:else if notes}
  <p class="pick-note">Wähle links eine Notiz.</p>
{/if}
