<script lang="ts">
  import type { NoteVersion, VersionList } from "../versionText";
  import { describeVersion } from "../versionText";
  import { coreLayers, layerClip, stoneFor } from "../stone";
  import { shortWhen } from "../when";
  /** Bohrkern einer Notiz aus dem Stein ihres Vaults: je Version ein Stück, neueste oben, dicker bei mehr Änderungen. */
  let { vaultId, list, open, limit = 14, onOpen, onMore }: {
    vaultId: string;
    list: VersionList; open: number | null; limit?: number; onOpen: (version: NoteVersion) => void; onMore?: () => void;
  } = $props();
  const core = $derived(coreLayers(list.versions, limit, list.total));
</script>
<div class="core" style={`--rock-image:url("/stones/${stoneFor(vaultId).id}.webp")`}>
  <ol style={`height:${core.height}px`}>
    {#each core.layers as layer, index (layer.version.revision)}
      {@const label = describeVersion(layer.version)}
      <li style={`top:${layer.top}px;height:${layer.height}px`}>
        <button class="layer" class:open={open === layer.version.revision} aria-expanded={open === layer.version.revision} title={`${label.who}, ${label.when}`} onclick={() => onOpen(layer.version)}>
          <i class="slice" style={`--depth:${layer.top}px;clip-path:${layerClip(core.layers[index - 1]?.version.revision ?? null, layer.version.revision)}`} aria-hidden="true"></i>
          <span class="layer-who">{label.who}{#if index === 0}<span class="sr-only">, aktueller Stand</span>{/if}</span>
          <time datetime={layer.version.endedAt}>{shortWhen(layer.version.endedAt)}</time>
        </button>
      </li>
    {/each}
  </ol>
  {#if core.below}<button class="link core-more" onclick={onMore}>{core.below} ältere {core.below === 1 ? "Version" : "Versionen"}</button>{/if}
</div>
