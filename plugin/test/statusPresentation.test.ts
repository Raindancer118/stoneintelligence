import { describe, expect, it } from "vitest";
import { SyncActivity } from "../src/sync/SyncActivity";
import { presentStatus, STONE_SPLIT, STONE_WHOLE } from "../src/ui/statusPresentation";

function activity(setup: (a: SyncActivity) => void): SyncActivity {
  const a = new SyncActivity(() => 1_000_000);
  a.update({ configured: true, signedIn: true, connection: "online" });
  setup(a);
  return a;
}

describe("presentStatus", () => {
  it("should_inviteToSetUp_before_configuration", () => {
    const status = presentStatus(activity((a) => a.update({ configured: false })), { pending: 0 });

    expect(status.label).toBe("Sync einrichten");
    expect(status.action).toBe("settings");
  });

  it("should_offerSignIn_when_signedOut", () => {
    const status = presentStatus(activity((a) => a.update({ signedIn: false })), { pending: 0 });

    expect(status.label).toBe("Nicht angemeldet");
    expect(status.action).toBe("login");
  });

  it("should_showProgress_whileSyncing", () => {
    const status = presentStatus(activity((a) => {
      a.beginPass(10);
      a.advancePass();
      a.advancePass();
    }), { pending: 0 });

    expect(status.label).toBe("Synchronisiere 2/10");
    expect(status.gap).toBeCloseTo(0.8);
    expect(status.icon).toBe(STONE_SPLIT);
  });

  it("should_mentionWaitingChanges_whenOffline", () => {
    const status = presentStatus(activity((a) => a.update({ connection: "offline" })), { pending: 3 });

    expect(status.label).toBe("Offline, 3 ausstehend");
    expect(status.tone).toBe("muted");
  });

  it("should_countProblems", () => {
    const status = presentStatus(activity((a) => {
      a.reportProblem("a.md", "x");
      a.reportProblem("b.md", "y");
    }), { pending: 0 });

    expect(status.label).toBe("2 Probleme");
    expect(status.tone).toBe("warning");
  });

  it("should_sayWhenItLastSynced_inTheTooltip", () => {
    const status = presentStatus(activity((a) => {
      a.beginPass(0);
      a.endPass();
    }), { pending: 0 }, 1_000_000 + 120_000);

    expect(status.label).toBe("Synchron");
    expect(status.tooltip).toContain("vor 2 Min.");
  });

  it("should_beWhole_onlyWhenEverythingIsSynced", () => {
    const whole = presentStatus(activity(() => {}), { pending: 0 });
    expect(whole.gap).toBe(0);
    expect(whole.icon).toBe(STONE_WHOLE);
    expect(presentStatus(activity(() => {}), { pending: 2 }).icon).toBe(STONE_SPLIT);

    const states: Parameters<SyncActivity["update"]>[0][] = [
      { configured: false }, { signedIn: false }, { paused: true }, { connection: "offline" }, { connection: "connecting" }, { blocked: "Grund" },
    ];
    for (const state of states) {
      const split = presentStatus(activity((a) => a.update(state)), { pending: 0 });
      expect(split.gap, JSON.stringify(state)).toBe(1);
      expect(split.icon, JSON.stringify(state)).toBe(STONE_SPLIT);
    }
    expect(presentStatus(activity((a) => a.reportProblem("a.md", "x")), { pending: 0 }).gap).toBe(1);
  });

  it("should_keepAVisibleGap_untilThePassIsReallyOver", () => {
    const almost = presentStatus(activity((a) => { a.beginPass(1); a.advancePass(); }), { pending: 0 });
    expect(almost.gap).toBeGreaterThan(0);
    const unknown = presentStatus(activity((a) => a.beginPass(0)), { pending: 0 });
    expect(unknown.gap).toBe(1);
  });

  it("should_showWhyTheDeviceIsBlocked_whenThePluginPolicyRefusesIt", () => {
    const status = presentStatus(activity((a) => a.update({ blocked: "Nicht erlaubte Plugins sind aktiv: kanban." })), { pending: 0 });

    expect(status.label).toBe("Gesperrt");
    expect(status.tone).toBe("error");
    expect(status.tooltip).toContain("kanban");
  });
});
