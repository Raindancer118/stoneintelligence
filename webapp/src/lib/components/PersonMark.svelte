<script lang="ts">
  import { personMark } from "../stone";
  /** Kürzel einer Person in der Farbe ihres Cursors. Der Name steht immer daneben. */
  let { actor }: { actor: string | null } = $props();
  const mark = $derived(personMark(actor));
</script>
<i class="person" style={`--person:${mark.color}`} aria-hidden="true">{mark.initial}</i>
