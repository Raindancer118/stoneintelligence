<script lang="ts">
  import PersonMark from "./PersonMark.svelte";
  import { describeVersion, type NoteVersion, type VersionList } from "../versionText";
  import { shortWhen } from "../when";
  /** Versionen einer Notiz, neueste oben. */
  let { list, open, limit = 14, onOpen, onMore }: {
    list: VersionList; open: number | null; limit?: number; onOpen: (version: NoteVersion) => void; onMore?: () => void;
  } = $props();
  const shown = $derived(list.versions.slice(0, limit));
  const older = $derived(list.total - shown.length);
</script>
<ol class="version-rows">
  {#each shown as version, index (version.revision)}
    {@const label = describeVersion(version)}
    <li><button class="version-row" class:open={open === version.revision} aria-expanded={open === version.revision} title={`${label.who}, ${label.when}`} onclick={() => onOpen(version)}>
      <PersonMark actor={version.actor} />
      <span class="version-who">{label.who}{#if index === 0}<span class="sr-only">, aktueller Stand</span>{/if}</span>
      <time datetime={version.endedAt}>{shortWhen(version.endedAt)}</time>
    </button></li>
  {/each}
</ol>
{#if older > 0}<button class="link versions-more" onclick={onMore}>{older} ältere {older === 1 ? "Version" : "Versionen"}</button>{/if}
