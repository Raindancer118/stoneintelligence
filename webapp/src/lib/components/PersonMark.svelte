<script lang="ts">
  import { personMark } from "../stone";
  /** Gesteinssignatur einer Person: dieselbe wie ihre Schichten im Bohrkern. */
  let { actor }: { actor: string | null } = $props();
  const mark = $derived(personMark(actor));
</script>
<i class={`rock rock-${mark.pattern}`} style={`--rock:${mark.color}`} aria-hidden="true"></i>
