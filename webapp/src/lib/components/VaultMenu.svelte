<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import Stone from "./Stone.svelte";
  import { api, type Vault } from "../api";
  /** Vault wechseln oder anlegen. `open` steuert auch der Knopf in der Startansicht ohne Vault. */
  let { vaults, selected, open = $bindable(false), onSelect, onCreated, canCreate = () => true }: {
    vaults: Vault[]; selected: Vault | null; open?: boolean; onSelect: (vault: Vault) => void;
    onCreated: (vault: Vault) => Promise<void>; canCreate?: () => boolean;
  } = $props();
  let newVaultName = $state("");
  let error = $state("");
  let creating = $state(false);
  let showCreate = $state(false);
  let root = $state<HTMLDivElement | null>(null);
  async function createVault() {
    if (!newVaultName.trim() || creating || !canCreate()) return;
    creating = true; error = "";
    try { const created = await api.createVault(newVaultName.trim()); await onCreated(created); newVaultName = ""; showCreate = false; open = false; }
    catch (e) { error = e instanceof Error ? e.message : "Der Vault konnte nicht angelegt werden."; }
    finally { creating = false; }
  }
  async function startCreate() { showCreate = true; await tick(); root?.querySelector<HTMLInputElement>("#vault-name")?.focus(); }
  function outside(event: PointerEvent) { if (open && root && !root.contains(event.target as Node)) open = false; }
  function key(event: KeyboardEvent) {
    if (event.key === "Escape" && open) { open = false; root?.querySelector<HTMLButtonElement>(".vault-trigger")?.focus(); }
  }
</script>
<svelte:window onpointerdown={outside} onkeydown={key} />
<div class="vault-menu" bind:this={root}>
  <button class="vault-trigger" aria-expanded={open} aria-haspopup="true" aria-label={selected ? `Vault wechseln, geöffnet: ${selected.name}` : "Vault anlegen"} onclick={() => open = !open}>
    <span class="vault-name">{selected?.name ?? "StoneIntelligence"}</span><Icon name="chevron" size={16} />
  </button>
  {#if open}
    <div class="popover vault-list">
      {#if vaults.length}<ul>{#each vaults as vault (vault.id)}<li><button class="vault-row" class:active={vault.id === selected?.id} aria-current={vault.id === selected?.id ? "true" : undefined} onclick={() => { open = false; onSelect(vault); }}><Stone vaultId={vault.id} /><span>{vault.name}</span></button></li>{/each}</ul>{/if}
      {#if showCreate || !vaults.length}
        <form onsubmit={e => { e.preventDefault(); void createVault(); }}><label for="vault-name">Name des neuen Vaults</label><input id="vault-name" type="text" maxlength="100" placeholder="z. B. Team-Wissen" bind:value={newVaultName} disabled={creating} required /><button class="primary" disabled={creating}>{creating ? "Wird angelegt…" : "Vault anlegen"}</button></form>
      {:else}<button class="vault-row new-vault" onclick={startCreate}><Icon name="plus" size={18} /><span>Neuer Vault</span></button>{/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    </div>
  {/if}
</div>
