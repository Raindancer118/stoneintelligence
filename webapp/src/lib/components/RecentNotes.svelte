<script lang="ts">
  import { onMount } from "svelte";
  import { api, type Vault } from "../api";
  import { describeActor } from "../historyText";
  import { recentNotes, type RecentNote } from "../recentNotes";
  import { layerClip, personMark } from "../stone";
  import { shortWhen } from "../when";
  /** Startansicht eines Vaults: seine jüngsten Schichten, je Notiz eine. */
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
  <section class="recent" aria-labelledby="recent-title">
    <h2 id="recent-title">Zuletzt geändert</h2>
    <ol>
      {#each notes as note, i (note.noteId)}
        {@const mark = personMark(note.actor)}
        <li style={`z-index:${notes.length - i}`}><button onclick={() => onOpen(note)}>
          <i class={`rock rock-${mark.pattern}`} style={`--rock:${mark.color};clip-path:${layerClip(i * 5 + note.path.length)}`} aria-hidden="true"></i>
          <span class="recent-name">{name(note.path)}</span>{#if folder(note.path)}<span class="recent-folder">{folder(note.path)}</span>{/if}
          <span class="recent-by">{describeActor(note.actor)}, {shortWhen(note.at)}</span>
        </button></li>
      {/each}
    </ol>
  </section>
{:else if notes}
  <p class="pick-note">Wähle links eine Notiz.</p>
{/if}
