<script lang="ts">
  import type { Note } from "../api";
  import Icon from "./Icon.svelte";

  let { note, onShare }: { note: Note; onShare?: () => void } = $props();

  const name = $derived(note.path.split("/").pop() ?? note.path);
  const folder = $derived(note.path.includes("/") ? note.path.slice(0, note.path.lastIndexOf("/")) : "");
</script>

<article class="document" aria-label="Canvas">
  <header class="document-bar"><p class="path">{folder}</p><div class="document-actions">{#if onShare}<button class="icon-button" aria-label="Freigeben" title="Freigeben" onclick={onShare}><Icon name="share" size={18} /></button>{/if}</div></header>
  <div class="document-main">
    <h2 class="note-title">{name}</h2>
    <div class="empty"><h3>Dieses Canvas öffnest du in Obsidian</h3><p>Karten und Verbindungen werden dort gemeinsam bearbeitet. Im Browser gibt es dafür keine Ansicht.</p></div>
  </div>
</article>
