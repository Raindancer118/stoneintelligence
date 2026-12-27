<script lang="ts">
  import { cutPolygon, stoneFor } from "../stone";
  /** Der Stein eines Vaults. `split`: gespalten, weil gerade nicht alle denselben Stand haben. */
  let { vaultId, split = false, large = false }: { vaultId: string; split?: boolean; large?: boolean } = $props();
  const stone = $derived(stoneFor(vaultId));
  const left = cutPolygon("left"), right = cutPolygon("right");
</script>
<span class="stone" class:split class:large style={`--rock-image:url("/stones/${stone.id}${large ? "" : "-s"}.webp")`} aria-hidden="true"><i class="whole"></i><i style={`clip-path:${left}`}></i><i style={`clip-path:${right}`}></i></span>
