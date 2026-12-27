import { afterEach, describe, expect, it } from "vitest";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { WorldEntity } from "../../src/world/worldTypes";
import { servedFootstepGaitOf, servedMoveTypeSource } from "../../src/runtime/servedFootstepGait";
import { moveTypeSetupWritersSourceGap } from "../../src/runtime/sandboxWorldSourceGaps";
import { footstepNotifyContextOfPawn } from "../../src/runtime/footstepNotifyContext";
import { committedMoveTypes, sourcedHumanFighterSpeed, boxVolumeWorld, pawnRules } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { fs3Fixture } from "../fixtures/audio/footstepNotifyFs3Fixture";
import { liveCaptureCitation, liveCaptureManifestPrefix, liveCaptures } from "../fixtures/liveCaptures20261227Fixture";

const pinned = fs3Fixture.servedMoveType;
const adapters: NativeSliceAdapter[] = [];
afterEach(() => { for (const adapter of adapters.splice(0)) adapter.dispose(); });

function servedWorld(walkSupported = true) {
  const adapter = new NativeSliceAdapter({ x: 2, y: 3, z: 4 }, servedCharacterZeroPresentation,
    { walkSupported, speed: sourcedHumanFighterSpeed, collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes });
  adapters.push(adapter);
  const entities = new Map<string, WorldEntity>(adapter.getInitialState().map(entity => [entity.id, entity]));
  const updates: WorldEntity[] = [];
  adapter.subscribe(event => { if (event.type === "update") { entities.set(event.entity.id, event.entity); updates.push(event.entity); } });
  return { adapter, updates, gait: servedFootstepGaitOf(entityId => entities.get(entityId) ?? null) };
}

describe("footstep gait from the served move type (FS-3 q7)", () => {
  it("cites OnChangeMoveType, its packet caller, the FS-3 answer and the live capture in which only OnChangeMoveType wrote the byte", () => {
    const { moveByteWriters } = liveCaptures;
    for (const pin of [pinned.onChangeMoveType, pinned.engineSlot, pinned.packetCaller, pinned.moveByte, fs3Fixture.answers[pinned.answer]!.slice(0, 8),
      liveCaptureCitation(moveByteWriters), liveCaptureManifestPrefix, liveCaptures.limit, `only ${moveByteWriters.writer} changed the byte`,
      ...moveByteWriters.unchanged]) {
      expect(servedMoveTypeSource).toContain(pin);
    }
    expect(pinned.speedTripletTypes).toEqual([committedMoveTypes.walk, committedMoveTypes.run]);
  });

  it("keeps the setup-time +0x434 writers the live capture did not run as a named gap with the clip gait fallback", () => {
    const { moveByteWriters } = liveCaptures;
    for (const pin of [...pinned.otherWriters, "with unverified receivers", liveCaptureCitation(moveByteWriters), liveCaptureManifestPrefix, liveCaptures.limit,
      moveByteWriters.writer, ...moveByteWriters.unchanged, "directly with fixture arguments", "a pawn with no served move type keeps the clip gait"]) {
      expect(moveTypeSetupWritersSourceGap.reason).toContain(pin);
    }
  });

  it("follows the locomotion the GameWorldAdapter update events serve, not local moves, and publishes no update for an unchanged type", () => {
    const { adapter, updates, gait } = servedWorld();
    expect(gait("local-player")).toBeNull();
    expect(gait("absent-pawn")).toBeNull();
    adapter.dispatch({ type: "set-locomotion", mode: "run" });
    expect(gait("local-player")).toBe("run");
    adapter.dispatch({ type: "move-local", position: { x: 2, y: 3, z: 6.8 } });
    expect(gait("local-player")).toBe("run");
    const published = updates.length;
    adapter.dispatch({ type: "set-locomotion", mode: "run" });
    expect(updates).toHaveLength(published);
    adapter.dispatch({ type: "set-locomotion", mode: "walk" });
    expect(gait("local-player")).toBe("walk");
  });

  it("serves a first run for a profile without a walk gait and never serves it a walk", () => {
    const { adapter, gait } = servedWorld(false);
    adapter.dispatch({ type: "set-locomotion", mode: "walk" });
    expect(gait("local-player")).toBeNull();
    adapter.dispatch({ type: "set-locomotion", mode: "run" });
    expect(gait("local-player")).toBe("run");
  });

  it("keeps a pawn whose served entity carries no move type without a served gait instead of defaulting it to run", () => {
    const gait = servedFootstepGaitOf(entityId => entityId === "remote-pawn" ? {} : null);
    expect(gait("remote-pawn")).toBeNull();
  });

  it("turns the served gait into the notify move byte 0 walk and 1 run", () => {
    const { adapter, gait } = servedWorld();
    const moveByteOf = () => footstepNotifyContextOfPawn({ gait: gait("local-player")!, floor: null, location: { x: 0, y: 0, z: 0 }, collisionHeight: 39,
      isLocalPawn: true, meshStepSounds: null, world: boxVolumeWorld([]), rules: pawnRules }).moveByte;
    adapter.dispatch({ type: "set-locomotion", mode: "walk" });
    expect(moveByteOf()).toBe(committedMoveTypes.walk);
    adapter.dispatch({ type: "set-locomotion", mode: "run" });
    expect(moveByteOf()).toBe(committedMoveTypes.run);
  });
});
