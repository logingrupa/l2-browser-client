import { describe, expect, it } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import type { SpawnedPawnLocomotionInspection } from "../../src/runtime/spawnedPawnLocomotion";
import { createSandboxWaitPoseActors } from "../../src/runtime/sandboxWaitPoseActors";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { waitPoseScopeText } from "../../src/ui/devSheet/waitPosePicker";
import { fire } from "./support/miniDom";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";
import { createPickerHarness, type MountedPicker } from "./support/sandboxPickerHarness";

const harness = createPickerHarness();
const servedWaitPosePackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences]));

function standingLocomotion(): PawnLocomotionAnimation {
  return createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedWaitPosePackage),
    weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick });
}

type WaitPosePickerMount = MountedPicker & { setSpawned(next: readonly SpawnedPawnLocomotionInspection[]): void };

function mountWithPlayers(localPlayer: PawnLocomotionAnimation, spawned: readonly SpawnedPawnLocomotionInspection[] = []): WaitPosePickerMount {
  let spawnedNow = spawned;
  const picker = harness.mountPicker("wait-pose", { waitPoseActors: createSandboxWaitPoseActors({ entityId: "local-player", locomotion: localPlayer },
    { inspection: () => spawnedNow }) });
  return Object.assign(picker, { setSpawned: (next: readonly SpawnedPawnLocomotionInspection[]) => { spawnedNow = next; } });
}

function choosePlayer(picker: MountedPicker, entityId: string): void {
  const select = picker.byTestId("sandbox-wait-pose-player")!.querySelector("select")!;
  select.value = entityId;
  fire(select, "change");
}

const valueOf = (picker: MountedPicker, testId: string, name: string) => picker.variables(testId).find(variable => variable.name === name)?.value();

const remotePlayerLoading: SpawnedPawnLocomotionInspection = { entityId: "character-0-1", pawn: "character", weaponType: null, gait: "run",
  npcSpeed: { status: "player-pawn" }, locomotion: null, namedGaps: [] };
const spawnedNpc: SpawnedPawnLocomotionInspection = { entityId: "npc-20101-2", pawn: "npc", weaponType: null, gait: "run",
  npcSpeed: { status: "unread" }, locomotion: null, namedGaps: [] };

describe("wait pose picker", () => {
  it("dispatches set-wait-type, die and revive for the local player from its six buttons", () => {
    const picker = mountWithPlayers(standingLocomotion());
    for (const suffix of ["sit", "stand", "fake-death", "fake-death-end", "die", "revive"]) picker.byTestId(`sandbox-wait-pose-${suffix}`)!.click();
    expect(picker.fakeHost.dispatched).toEqual([
      { type: "set-wait-type", entityId: "local-player", waitType: "sit" }, { type: "set-wait-type", entityId: "local-player", waitType: "stand" },
      { type: "set-wait-type", entityId: "local-player", waitType: "fake-death" },
      { type: "set-wait-type", entityId: "local-player", waitType: "fake-death-end" },
      { type: "die", entityId: "local-player" }, { type: "revive", entityId: "local-player" },
    ]);
    expect(picker.note("sandbox-wait-pose-note")).toBe("revive sent for local-player");
  });

  it("offers the local player and remote players only, never an NPC, and dispatches for the chosen player", () => {
    const picker = mountWithPlayers(standingLocomotion(), [remotePlayerLoading, spawnedNpc]);
    expect(picker.optionTexts("sandbox-wait-pose-player")).toEqual(["local-player", "character-0-1"]);
    choosePlayer(picker, "character-0-1");
    picker.byTestId("sandbox-wait-pose-die")!.click();
    expect(picker.fakeHost.dispatched).toEqual([{ type: "die", entityId: "character-0-1" }]);
    expect(valueOf(picker, "sandbox-wait-pose-die", "waitPose.waitType")).toBe("model loading");
  });

  it("names the event and the handler address on each hover card and states that NPC wait poses are out of scope", () => {
    const picker = mountWithPlayers(standingLocomotion());
    const handlerOf = (suffix: string) => valueOf(picker, `sandbox-wait-pose-${suffix}`, "waitPose.handler");
    expect(["sit", "stand", "fake-death", "fake-death-end", "die", "revive"].map(handlerOf)).toEqual(["OnChangeWaitType 0x1049bbc0 type 0",
      "OnChangeWaitType 0x1049bbc0 type 1", "OnChangeWaitType 0x1049bbc0 type 2", "OnChangeWaitType 0x1049bbc0 type 3", "OnDie 0x10490b50",
      "OnRevive 0x10491260"]);
    expect(valueOf(picker, "sandbox-wait-pose-sit", "waitPose.event")).toBe("set-wait-type sit emits change-wait-type sit with the player's position");
    expect(valueOf(picker, "sandbox-wait-pose-die", "waitPose.event")).toBe("die emits die");
    expect(picker.variables("sandbox-wait-pose-sit").map(variable => variable.name)).toEqual(["waitPose.event", "waitPose.handler", "waitPose.waitType",
      "waitPose.dead", "waitPose.updateMovementAnimGate", "waitPose.waitClip", "waitPose.scope"]);
    expect(valueOf(picker, "sandbox-wait-pose-revive", "waitPose.scope")).toBe(waitPoseScopeText);
    expect(waitPoseScopeText).toBe("Local player and remote players only: NPC wait poses are out of scope.");
  });

  it("reads the live wait type, dead flag, gate and clip of the chosen player on every card read", () => {
    const localPlayer = standingLocomotion();
    const picker = mountWithPlayers(localPlayer);
    const liveValues = () => ["waitPose.waitType", "waitPose.dead", "waitPose.updateMovementAnimGate"]
      .map(name => valueOf(picker, "sandbox-wait-pose-sit", name));
    expect(liveValues()).toEqual(["1 (standing)", "false", "0 (clear: UpdateMovementAnimation runs)"]);
    localPlayer.die();
    localPlayer.tickStationary({ deltaSeconds: .1, yawRadians: 0, channel: { clip: "Wait_Hand_MFighter", rate: 1, elapsedSeconds: 0, completed: false, isLoadedClip: () => true } });
    expect(liveValues()).toEqual(["1 (standing)", "true", "1 (set by a play-once clip: a standing pawn skips UpdateMovementAnimation until AnimEnd)"]);
    expect(valueOf(picker, "sandbox-wait-pose-sit", "waitPose.waitClip")).toBe("transition Death_MFighter (DeathAnimName[0]) after die; "
      + "PlayWaiting no selection yet; wait no selection yet");
  });

  it("rereads the players when the reread button is pressed and keeps the chosen player while it stays", () => {
    const picker = mountWithPlayers(standingLocomotion());
    expect(picker.optionTexts("sandbox-wait-pose-player")).toEqual(["local-player"]);
    picker.setSpawned([remotePlayerLoading]);
    picker.byTestId("sandbox-wait-pose-reread")!.click();
    expect(picker.optionTexts("sandbox-wait-pose-player")).toEqual(["local-player", "character-0-1"]);
    choosePlayer(picker, "character-0-1");
    picker.byTestId("sandbox-wait-pose-reread")!.click();
    picker.byTestId("sandbox-wait-pose-sit")!.click();
    expect(picker.fakeHost.dispatched).toEqual([{ type: "set-wait-type", entityId: "character-0-1", waitType: "sit" }]);
  });

  it("disables every button and names the missing player when no player is loaded", () => {
    const picker = harness.mountPicker("wait-pose");
    expect(picker.byTestId("sandbox-wait-pose-sit")!.disabled).toBe(true);
    expect(picker.note("sandbox-wait-pose-note")).toBe("No local or remote player is loaded.");
    picker.byTestId("sandbox-wait-pose-sit")!.click();
    expect(picker.fakeHost.dispatched).toEqual([]);
  });
});
