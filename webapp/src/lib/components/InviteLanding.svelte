<script lang="ts">
  import ThemeToggle from "./ThemeToggle.svelte";
  import Skeleton from "./Skeleton.svelte";
  import { onMount } from "svelte";
  import { api, type InvitationInfo } from "../api";

  let { token, signedIn, onLogin, onJoined }: {
    token: string; signedIn: boolean; onLogin: () => void; onJoined: (vaultId: string) => void;
  } = $props();

  let info = $state<InvitationInfo | null>(null);
  let error = $state("");
  let accepting = $state(false);

  const closedText: Record<string, string> = {
    EXPIRED: "Diese Einladung ist abgelaufen. Bitte die Person, die dich eingeladen hat, um eine neue.",
    ACCEPTED: "Diese Einladung wurde bereits angenommen. Melde dich an, um den Vault zu öffnen.",
    REVOKED: "Diese Einladung wurde zurückgezogen.",
  };
  const dateFormat = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", year: "numeric" });

  function load() { error = ""; void api.describeInvitation(token).then(loaded => info = loaded, (e: Error) => error = e.message); }
  onMount(load);

  async function accept() {
    accepting = true; error = "";
    try { await onJoined((await api.acceptInvitation(token)).vaultId); }
    catch (e) { error = (e as Error).message; }
    finally { accepting = false; }
  }
</script>

<main id="workspace" class="door invite-landing">
  <div class="door-stone" aria-hidden="true"><img class="door-left" src="/stones/door-left.webp" alt="" /><img class="door-right" src="/stones/door-right.webp" alt="" /></div>
  <header class="gate-top"><span class="gate-brand"><img src="/logo.png" alt="" width="28" height="28" /><span>StoneIntelligence</span></span><ThemeToggle /></header>
  <section class="door-login">
  {#if error && !info}
    <h1>Einladung nicht gefunden</h1>
    <p class="error" role="alert">{error}</p><button class="secondary" onclick={load}>Erneut versuchen</button>
  {:else if !info}
    <Skeleton kind="panel" rows={3} label="Einladung wird geladen…" />
  {:else}
    <h1>{info.invitedBy} lädt dich zu „{info.vaultName}“ ein</h1>
    {#if info.state !== "PENDING"}
      <p class="lead">{closedText[info.state]}</p>
      {#if !signedIn && info.state === "ACCEPTED"}<button class="primary" onclick={onLogin}>Anmelden</button>{/if}
    {:else}
      <p class="lead">Du kannst die Notizen dort {info.access === "READ" ? "lesen" : "lesen und bearbeiten"}. Die Einladung ging an {info.maskedEmail} und gilt bis zum {dateFormat.format(new Date(info.expiresAt)).replaceAll(" ", "\u00a0")}.</p>
      {#if signedIn}
        <button class="primary" disabled={accepting} onclick={accept}>{accepting ? "Wird angenommen…" : "Einladung annehmen"}</button>
      {:else}
        <div class="invite-choices">
          {#if info.enrollmentUrl}
            <div>
              <a class="primary button-link" href={info.enrollmentUrl} target="_blank" rel="noopener noreferrer">Neues Konto erstellen</a>
              <p class="hint">Öffnet sich in einem neuen Tab. Danach hier anmelden und die Einladung annehmen.</p>
            </div>
          {/if}
          <div>
            <button class={info.enrollmentUrl ? "secondary" : "primary"} onclick={onLogin}>Ich habe schon ein Konto – anmelden</button>
          </div>
        </div>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    {/if}
  {/if}
  </section>
</main>
