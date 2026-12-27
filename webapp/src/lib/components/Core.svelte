<script lang="ts">
  import type { NoteVersion, VersionList } from "../versionText";
  import { describeVersion } from "../versionText";
  import { coreLayers, layerClip } from "../stone";
  import { shortWhen } from "../when";
  /** Bohrkern einer Notiz: je Version eine Schicht, neueste oben, dicker bei mehr Änderungen. */
  let { list, open, limit = 14, onOpen, onMore }: {
    list: VersionList; open: number | null; limit?: number; onOpen: (version: NoteVersion) => void; onMore?: () => void;
  } = $props();
  const core = $derived(coreLayers(list.versions, limit, list.total));
</script>
<div class="core">
  <ol style={`height:${core.height}px`}>
    {#each core.layers as layer, index (layer.version.revision)}
      {@const label = describeVersion(layer.version)}
      <li style={`top:${layer.top}px;height:${layer.height}px;z-index:${core.layers.length - index}`}>
        <button class="layer" class:open={open === layer.version.revision} aria-expanded={open === layer.version.revision} title={`${label.who}, ${label.when}`} onclick={() => onOpen(layer.version)}>
          <i class={`rock rock-${layer.mark.pattern}`} style={`--rock:${layer.mark.color};clip-path:${layerClip(layer.version.revision)}`} aria-hidden="true"></i>
          <span class="layer-who">{label.who}{#if index === 0}<span class="sr-only">, aktueller Stand</span>{/if}</span>
          <time datetime={layer.version.endedAt}>{shortWhen(layer.version.endedAt)}</time>
        </button>
      </li>
    {/each}
  </ol>
  {#if core.below}<button class="link core-more" onclick={onMore}>{core.below} ältere {core.below === 1 ? "Version" : "Versionen"}</button>{/if}
</div>
