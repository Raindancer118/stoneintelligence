<script lang="ts">
  import Skeleton from "./lib/components/Skeleton.svelte";
  import { onMount } from "svelte";
  import type { User } from "oidc-client-ts";
  import { completeLogin, getUser, login as startLogin, logout as startLogout, preferredUsername } from "./lib/auth";
  import { api, type CommentNotification, type Note, type Vault } from "./lib/api";
  import VaultMenu from "./lib/components/VaultMenu.svelte";
  import Stone from "./lib/components/Stone.svelte";
  import { stoneFor } from "./lib/stone";
  import InviteLanding from "./lib/components/InviteLanding.svelte";
  import ObsidianSetup from "./lib/components/ObsidianSetup.svelte";
  import PrivacyPolicy from "./lib/components/PrivacyPolicy.svelte";

  import Icon from "./lib/components/Icon.svelte";
  import QuickJump from "./lib/components/QuickJump.svelte";
  import ThemeToggle from "./lib/components/ThemeToggle.svelte";
  import NotificationBell from "./lib/components/NotificationBell.svelte";
  import { requestCommentFocus } from "./lib/commentFocus";
  import { connectionConfigJson } from "./lib/connectionConfig";
  import { withTransition } from "./lib/motion";
  import { onSessionExpired } from "./lib/session";
  let collapsed = $state(false);
  let mobileOpen = $state(false);
  let jumping = $state(false);
  let jumpNote = $state<Note | null>(null);
  let copied = $state(false);
  let vaultMenu = $state(false);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");
  let online = $state(typeof navigator === "undefined" || navigator.onLine !== false);
  let accountMenu = $state<HTMLDetailsElement | null>(null);
  let canManage = $state(false);
  const areas = $derived([
    { id: "notes", label: "Notizen" }, { id: "ask", label: "Frag den Vault" }, { id: "ai", label: "Dokumente & KI" },
    ...(canManage ? [{ id: "manage", label: "Mitglieder & Rechte" }, { id: "settings", label: "Einstellungen" }] : []),
    { id: "obsidian", label: "Obsidian verbinden" },
  ]);
  type Section = "notes" | "manage" | "settings" | "obsidian" | "ai" | "ask";
  function toggleNavigation() {
    collapsed = !collapsed;
    try { localStorage.setItem("stone.navigation.collapsed", String(collapsed)); } catch { /* Private browsing can disable storage. */ }
  }
  function closeMenus(event: PointerEvent) {
    if (accountMenu?.open && !accountMenu.contains(event.target as Node)) accountMenu.open = false;
  }
  function keyboard(event: KeyboardEvent) {
    if (user && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); jumping = !jumping; }
  }
  function jumpToNote(note: Note) {
    // Ein offener Entwurf lebt im Notizbereich, der beim Wechsel selbst nachfragt - hier nicht doppelt.
    section = "notes"; setupPage = false; jumpNote = note; jumping = false; mobileOpen = false;
  }
  /** Vom Hinweis zur Notiz, auch in einem anderen Vault; das Kommentar-Panel öffnet der Editor. */
  function openNotification(item: CommentNotification) {
    const vault = vaults.find(v => v.id === item.vaultId);
    if (!vault) return;
    if (selected?.id !== vault.id) {
      if (!mayLeave()) return;
      selected = vault; dirty = false; canManage = false;
    }
    requestCommentFocus(item.noteId, item.threadId);
    jumpToNote({ id: item.noteId, vaultId: item.vaultId, path: item.notePath, noteLevel: 1, createdBy: "", createdAt: "" });
  }
  /** Ein Zitat in einer Antwort öffnet die Notiz im Notizbereich. */
  function openCited(noteId: string, path: string) {
    if (selected) jumpToNote({ id: noteId, vaultId: selected.id, path, noteLevel: 1, createdBy: "", createdAt: "", kind: "NOTE" });
  }
  async function copyConfig() {
    if (!selected) return;
    try { await navigator.clipboard.writeText(connectionConfigJson(selected.id)); copied = true; }
    catch { error = "Die Zwischenablage ist nicht erreichbar. Bitte erlaube den Zugriff und versuche es erneut."; }
  }
  /** Nur relative App-Pfade als Rücksprungziel - nie eine fremde Adresse aus dem Login-State. */
  function safeReturnPath(value: unknown): string | null {
    return typeof value === "string" && (/^\/invite\/[A-Za-z0-9_-]+$/.test(value) || value === "/setup") ? value : null;
  }
  function inviteTokenFrom(pathname: string): string | null {
    return pathname.match(/^\/invite\/([A-Za-z0-9_-]+)$/)?.[1] ?? null;
  }

  let user = $state<User | null>(null);
  let loading = $state(true);
  let error = $state("");
  let vaults = $state<Vault[]>([]);
  let selected = $state<Vault | null>(null);
  let section = $state<Section>("notes");
  let dirty = $state(false);
  // Rechte je Vault selbst holen: sonst sah die Verwaltung nur, wer zuerst den Notizbereich geladen hatte.
  $effect(() => {
    const vaultId = selected?.id;
    if (!vaultId) return;
    let current = true;
    api.permissions(vaultId).then(p => { if (current && selected?.id === vaultId) canManage = p.includes("MANAGE"); }).catch(() => { /* Bereiche bleiben, wie sie sind */ });
    return () => { current = false; };
  });

  let authBusy = $state(false);
  /** Die API hat 401 gemeldet; ein Entwurf bleibt bis zur bewussten erneuten Anmeldung erhalten. */
  let sessionExpired = $state(false);
  /** Gespalten: der Browser kennt gerade nicht den Stand der anderen. */
  const split = $derived(!online || sessionExpired);
  let stratumHint = $state<{ name: string; top: number } | null>(null);
  /** Name neben dem Stein; der offene Vault steht schon in der Kopfzeile. */
  function hint(vault: Vault, event: Event) {
    if (vault.id === selected?.id) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    stratumHint = { name: vault.name, top: box.top + box.height / 2 };
  }
  const stone = $derived(selected ? stoneFor(selected.id) : null);

  function relogin() {
    if (mayLeave()) void authenticate();
  }
  let inviteToken = $state<string | null>(null);
  let setupPage = $state(false);
  /** Datenschutzerklaerung - ohne Anmeldung erreichbar (DSGVO Art. 13). */
  let privacyPage = $state(false);
  const IMPRINT_URL = "https://tstieh.de/impressum";
  function openPrivacy(event?: MouseEvent) {
    event?.preventDefault();
    if (!privacyPage && !mayLeave()) return;
    window.history.pushState({}, "", "/datenschutz");
    privacyPage = true;
  }
  function leavePrivacy(event?: MouseEvent) {
    event?.preventDefault();
    window.history.pushState({}, "", "/");
    privacyPage = false;
  }

  /** Einrichtungsseite ohne Neuladen öffnen/verlassen - der Zurück-Knopf des Browsers funktioniert trotzdem. */
  function openSetup(event?: MouseEvent) {
    event?.preventDefault();
    if (!setupPage && !mayLeave()) return;
    window.history.pushState({}, "", "/setup");
    setupPage = true;
  }
  function leaveSetup(event?: MouseEvent) {
    event?.preventDefault();
    window.history.pushState({}, "", "/");
    setupPage = false;
  }
  let alive = true;

  function mayLeave() { return !dirty || window.confirm("Ungespeicherte Änderungen verwerfen? Speichere oder exportiere deinen Entwurf, wenn du ihn behalten möchtest."); }
  function choose(vault: Vault) {
    if (selected?.id === vault.id || !mayLeave()) return;
    void withTransition(() => { selected = vault; jumpNote = null; mobileOpen = false; section = "notes"; dirty = false; canManage = false; });
  }
  function navigate(next: Section) { if ((next !== section || setupPage) && mayLeave()) void withTransition(() => { section = next; setupPage = false; dirty = false; jumpNote = null; }); mobileOpen = false; jumping = false; }
  async function refreshVaults(created?: Vault) {
    const loaded = await api.listVaults();
    if (!alive) return;
    vaults = loaded;
    if (created) { selected = created; section = "notes"; dirty = false; canManage = false; }
    else selected = loaded.find(v => v.id === selected?.id) ?? loaded[0] ?? null;
  }
  async function joined(vaultId: string) {
    inviteToken = null;
    window.history.replaceState({}, "", "/");
    await refreshVaults();
    selected = vaults.find(v => v.id === vaultId) ?? selected;
    // Wer gerade eingeladen wurde, will als Nächstes meist in Obsidian mitarbeiten.
    section = "obsidian";
  }
  async function authenticate(logout = false) {
    if (authBusy || (logout && !mayLeave())) return;
    authBusy = true; error = "";
    try { if (logout) await startLogout(); else await startLogin(inviteToken ? `/invite/${inviteToken}` : setupPage ? "/setup" : undefined); }
    catch (e) { error = e instanceof Error ? e.message : "Die Anmeldung ist gerade nicht erreichbar."; }
    finally { authBusy = false; }
  }
  onMount(() => {
    try { collapsed = localStorage.getItem("stone.navigation.collapsed") === "true"; } catch { /* Storage is optional. */ }
    void (async () => {
      try {
        if (window.location.pathname === "/callback") {
          let returnTo: string | null = null;
          try {
            const completed = await completeLogin();
            returnTo = safeReturnPath((completed?.state as { returnTo?: unknown } | undefined)?.returnTo);
          } catch {
            // Ein verbrauchter oder abgelaufener Code würde beim Neuladen von /callback erneut scheitern.
            error = "Die Anmeldung konnte nicht abgeschlossen werden. Bitte melde dich erneut an.";
          }
          window.history.replaceState({}, "", returnTo ?? "/");
        }
        inviteToken = inviteTokenFrom(window.location.pathname);
        setupPage = window.location.pathname === "/setup";
        privacyPage = window.location.pathname === "/datenschutz";
        const signedIn = await getUser();
        if (!alive) return;
        user = signedIn;
        if (user && !inviteToken) await refreshVaults();
      } catch (e) { if (alive) error = e instanceof Error ? e.message : "Das Dashboard konnte nicht geladen werden."; }
      finally { if (alive) loading = false; }
    })();
    const onPopState = () => { if (!mayLeave()) { window.history.pushState({}, "", setupPage ? "/setup" : privacyPage ? "/datenschutz" : "/"); return; } inviteToken = inviteTokenFrom(window.location.pathname); setupPage = window.location.pathname === "/setup"; privacyPage = window.location.pathname === "/datenschutz"; };
    window.addEventListener("popstate", onPopState);
    const offExpired = onSessionExpired(() => { if (user) sessionExpired = true; });
    return () => { alive = false; offExpired(); window.removeEventListener("popstate", onPopState); };
  });
</script>

<svelte:head><title>{selected ? `${selected.name} · ` : ""}StoneIntelligence</title><meta name="description" content="Deine Notizen lesen, bearbeiten und gemeinsam organisieren." /></svelte:head>
<svelte:window onkeydown={keyboard} onpointerdown={closeMenus} ononline={() => online = true} onoffline={() => online = false} />
<a class="skip-link" href="#workspace">Zum Inhalt</a>
{#snippet brand(leave: (event: MouseEvent) => void)}<a class="gate-brand" href="/" onclick={leave}><img src="/logo.png" alt="" width="28" height="28" /><span>StoneIntelligence</span></a>{/snippet}
{#snippet loadFailed(what: string)}<p class="feedback error" role="alert">{what} konnte nicht geladen werden. <button onclick={() => window.location.reload()}>Erneut versuchen</button></p>{/snippet}
{#if loading}
  <main id="workspace" class="boot" role="status"><p class="sr-only">Dein Arbeitsplatz wird geladen…</p></main>
{:else if privacyPage}
  <main id="workspace" class="standalone"><header class="gate-top">{@render brand(leavePrivacy)}<ThemeToggle /></header><PrivacyPolicy onBack={leavePrivacy} /></main>
{:else if inviteToken}
  <InviteLanding token={inviteToken} signedIn={user !== null} onLogin={() => authenticate()} onJoined={joined} />
{:else if setupPage && !user}
  <main id="workspace" class="standalone"><header class="gate-top">{@render brand(leaveSetup)}<ThemeToggle /></header><ObsidianSetup vaults={[]} signedIn={false} onLogin={() => authenticate()} /></main>
{:else if !user}
  <main id="workspace" class="door" class:opening={authBusy}>
    <div class="door-stone" aria-hidden="true"><img class="door-left" src="/stones/door-left.webp" alt="" /><img class="door-right" src="/stones/door-right.webp" alt="" /></div>
    <header class="gate-top"><span class="gate-brand"><img src="/logo.png" alt="" width="28" height="28" /><span>StoneIntelligence</span></span><ThemeToggle /></header>
    <section class="door-login">
      <h1>Eure Notizen, in Obsidian und im Browser</h1>
      {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
      <button class="primary" disabled={authBusy} onclick={() => authenticate()}>{authBusy ? "Anmeldung wird geöffnet…" : "Mit Authentik anmelden"}</button>
      <a href="/setup" onclick={openSetup}>Obsidian einrichten</a>
    </section>
  </main>
{:else}
  <div class="shell" class:nav-collapsed={collapsed} class:in-notes={section === "notes" && !setupPage && selected !== null} style={stone ? `--stone-light:${stone.onLight};--stone-dark:${stone.onDark}` : undefined}>
    <aside class="strata" aria-label="Vaults">
      {#each vaults as vault (vault.id)}<button class="stratum" class:active={vault.id === selected?.id} aria-label={vault.name} onpointerenter={e => hint(vault, e)} onpointerleave={() => stratumHint = null} onfocus={e => hint(vault, e)} onblur={() => stratumHint = null} aria-current={vault.id === selected?.id ? "true" : undefined} onclick={() => choose(vault)}><Stone vaultId={vault.id} large={vault.id === selected?.id} split={split && vault.id === selected?.id} /></button>{/each}
    </aside>
    {#if stratumHint}<span class="stratum-hint" style={`top:${stratumHint.top}px`} aria-hidden="true">{stratumHint.name}</span>{/if}
    <header class="app-header">
      <button class="icon-button mobile-toggle" aria-label={mobileOpen ? "Menü schließen" : "Menü öffnen"} aria-expanded={mobileOpen} onclick={() => mobileOpen = !mobileOpen}><Icon name={mobileOpen ? "close" : "menu"} /></button>
      <VaultMenu {vaults} {selected} bind:open={vaultMenu} onSelect={choose} onCreated={refreshVaults} canCreate={() => mayLeave()} />
      {#if selected}<nav class="area-nav" class:mobile-open={mobileOpen} aria-label="Vault-Bereiche">{#each areas as area}<button class:active={section === area.id && !setupPage} aria-pressed={section === area.id && !setupPage} onclick={() => navigate(area.id as typeof section)}>{area.label}</button>{/each}</nav>{/if}
      <div class="header-tools">
        <button class="quick-trigger" aria-label="Schnellsprung" onclick={() => jumping = true}><Icon name="search" size={18} /><span>Suchen</span><kbd>{isMac ? "⌘" : "Strg"} K</kbd></button>
        <NotificationBell onOpen={openNotification} />
        <ThemeToggle />
        <details class="account" bind:this={accountMenu}><summary class="icon-button" aria-label="Dein Konto" title={preferredUsername(user)}><span class="initial">{preferredUsername(user).slice(0, 1).toUpperCase()}</span></summary>
          <div class="popover"><p>{preferredUsername(user)}</p>{#if !selected}<a href="/setup" onclick={openSetup}>Obsidian einrichten</a>{/if}<button class="menu-item" disabled={authBusy} onclick={() => authenticate(true)}><Icon name="logout" size={18} />Abmelden</button></div>
        </details>
      </div>
    </header>
    <main id="workspace" class="main-column">
      {#if sessionExpired}<div class="app-error feedback error" role="alert"><p>Deine Anmeldung ist abgelaufen. Ein offener Entwurf bleibt bis zur erneuten Anmeldung erhalten; exportiere ihn vorher, wenn er wichtig ist.</p><button class="secondary" disabled={authBusy} onclick={relogin}>Erneut anmelden</button></div>
      {:else if !online}<div class="app-error feedback" role="status"><p>Keine Verbindung. Was du schreibst, lässt sich erst wieder speichern, wenn du online bist.</p></div>{/if}
      {#if error}<div class="app-error feedback error" role="alert"><p>{error}</p><button class="secondary" onclick={() => { error = ""; void refreshVaults().catch(e => error = e.message); }}>Erneut versuchen</button></div>{/if}
      {#if setupPage}<div class="page"><ObsidianSetup {vaults} signedIn={true} onLogin={() => authenticate()} /></div>
      {:else if selected}
        {#key selected.id}
          {#if section === "notes"}
            <h1 class="sr-only">{selected.name}</h1>
            {#await import("./lib/components/NotesWorkspace.svelte")}<Skeleton kind="notes" label="Notizbereich wird geladen…" />{:then module}<module.default vault={selected} requestedNote={jumpNote} {collapsed} onToggleList={toggleNavigation} onDirtyChange={value => dirty = value} onPermissions={permissions => canManage = permissions.includes("MANAGE")} onNavigate={area => navigate(area)} />{:catch}{@render loadFailed("Der Notizbereich")}{/await}
          {:else}
            <div class="page">
              <h1>{areas.find(a => a.id === section)?.label}</h1>
              {#if section === "obsidian"}<ObsidianSetup vaults={[selected]} signedIn={true} scopedVault={true} onLogin={() => authenticate()} onCopyConfig={copyConfig} {copied} />
              {:else if section === "ask"}{#await import("./lib/components/AskVault.svelte")}<Skeleton kind="panel" label="Frag den Vault wird geladen…" />{:then module}<module.default vault={selected} onOpenNote={openCited} />{:catch}{@render loadFailed("Frag den Vault")}{/await}
              {:else if section === "ai"}{#await import("./lib/components/AiWorkspace.svelte")}<Skeleton kind="panel" label="KI-Bereich wird geladen…" />{:then module}<module.default vault={selected} />{:catch}{@render loadFailed("Der KI-Bereich")}{/await}
              {:else}{#key section}{#await import("./lib/components/VaultDetail.svelte")}<Skeleton kind="list" label="Verwaltung wird geladen…" />{:then module}<module.default vault={selected} pages={section === "settings" ? ["settings", "devices", "log"] : ["members", "roles", "groups"]} me={preferredUsername(user)} onRenamed={v => { vaults = vaults.map(old => old.id === v.id ? v : old); selected = v; }} onLeft={() => refreshVaults()} />{:catch}{@render loadFailed("Die Verwaltung")}{/await}{/key}{/if}
            </div>
          {/if}
        {/key}
      {:else}<section class="first-vault"><h1>Lege deinen ersten Vault an</h1><p>Ein Vault bündelt Notizen und legt fest, mit wem du sie teilst.</p><button class="primary" onclick={() => vaultMenu = true}>Ersten Vault anlegen</button></section>{/if}
    </main>
  </div>
{/if}
<footer class="legal-links"><a href="/datenschutz" onclick={openPrivacy}>Datenschutz</a><a href={IMPRINT_URL} rel="noopener">Impressum</a></footer>
{#if jumping && user}<QuickJump vaultId={selected?.id ?? null} {areas} onNote={jumpToNote} onArea={area => navigate(area as typeof section)} onClose={() => jumping = false} />{/if}
