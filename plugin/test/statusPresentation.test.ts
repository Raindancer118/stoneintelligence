import { describe, expect, it } from "vitest";
import { SyncActivity } from "../src/sync/SyncActivity";
import { presentStatus } from "../src/ui/statusPresentation";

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
    expect(status.icon).toBe("refresh-cw");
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

  it("should_showTheCheckmark_onlyWhenEverythingIsSynced", () => {
    expect(presentStatus(activity(() => {}), { pending: 0 }).icon).toBe("check");
    expect(presentStatus(activity(() => {}), { pending: 2 }).icon).toBe("refresh-cw");
  });

  it("should_giveEveryStateItsOwnIcon", () => {
    const icon = (state: Parameters<SyncActivity["update"]>[0]) => presentStatus(activity((a) => a.update(state)), { pending: 0 }).icon;

    expect(icon({ configured: false })).toBe("settings");
    expect(icon({ signedIn: false })).toBe("log-in");
    expect(icon({ paused: true })).toBe("pause");
    expect(icon({ connection: "connecting" })).toBe("refresh-cw");
    expect(icon({ connection: "offline" })).toBe("cloud-off");
    expect(icon({ blocked: "Grund" })).toBe("shield-off");
    expect(presentStatus(activity((a) => a.reportProblem("a.md", "x")), { pending: 0 }).icon).toBe("alert-triangle");
  });

  it("should_showWhyTheDeviceIsBlocked_whenThePluginPolicyRefusesIt", () => {
    const status = presentStatus(activity((a) => a.update({ blocked: "Nicht erlaubte Plugins sind aktiv: kanban." })), { pending: 0 });

    expect(status.label).toBe("Gesperrt");
    expect(status.tone).toBe("error");
    expect(status.tooltip).toContain("kanban");
  });
});
