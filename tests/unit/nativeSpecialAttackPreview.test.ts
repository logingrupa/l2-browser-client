import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { WorldCommand, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { resolveNativeSpecialAttackPreview } from "../../src/assets/native/nativeSpecialAttackPreview";
import type { NativeActionCueCoverage } from "../../src/audio/nativeActionCuePreview";
import { nativeVisualClips, nativeVisualFixture, nativeVisualFixtureFramesPerSecond, nativeVisualTweenZeroOneShotSecondsAfterOneUpdate,
  nativeVisualTweenZeroOneShotStartFrame } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { committedMoveTypes, sourcedHumanFighterSpeed } from "../fixtures/movement/pawnWorldFixtures";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { servedCharacterOnePlayerProfile, servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import { bareHandedLocalPlayerLocomotion, withNativeVisualHandFamilies, bareHandedLocalPlayerAnimationOwners } from "./support/nativeVisualPawnLocomotionFixture";

const releases: (() => void)[] = [];
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });
function createAdapter(supported = true) {
  const adapter = new NativeSliceAdapter({ x: 2, y: 3, z: 4 }, servedCharacterZeroPresentation,
    { walkSupported: true, specialAttackPreviewSupported: supported, speed: sourcedHumanFighterSpeed, collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes });
  releases.push(() => adapter.dispose()); return adapter;
}
const player = (adapter: NativeSliceAdapter) => adapter.getInitialState().find(entity => entity.id === "local-player")!;
const preview = { type: "preview-action", action: "special-attack" } as const;

describe("explicit special attack preview intent", () => {
  it("requires supported source data and rejects invalid or dead-player requests", () => {
    for (const supported of [false, true]) {
      const adapter = createAdapter(supported), events: WorldEvent[] = []; adapter.subscribe(event => events.push(event));
      const before = adapter.getInitialState();
      for (const action of ["skill-3", "", null, 1]) adapter.dispatch({ type: "preview-action", action } as unknown as WorldCommand);
      if (!supported) adapter.dispatch(preview);
      expect(adapter.getInitialState()).toEqual(before); expect(events).toEqual([]);
      adapter.dispatch({ type: "die", entityId: "local-player" });
      const dead = player(adapter); adapter.dispatch(preview); expect(player(adapter)).toEqual(dead);
    }
  });

  it("cancels travel and retriggers only the selected preview without changing gear, heading or another actor", () => {
    const adapter = createAdapter();
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 22 });
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    adapter.dispatch({ type: "move-local", position: { x: 3, y: 3, z: 6 } });
    const before = player(adapter), monster = adapter.getInitialState()[1]!, events: WorldEvent[] = [];
    adapter.subscribe(event => events.push(event));
    adapter.dispatch(preview);
    expect(events.filter(event => event.type === "stop")).toHaveLength(1);
    expect(player(adapter)).toMatchObject({ position: before.position, orientationRadians: before.orientationRadians,
      equipment: { "body-part:10": 22 }, animation: "attack", actionPreview: "special-attack", animationSequence: 1 });
    adapter.dispatch(preview); expect(player(adapter).animationSequence).toBe(2);
    expect(adapter.getInitialState()[1]).toEqual(monster);
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: null });
    expect(player(adapter)).toMatchObject({ actionPreview: "special-attack", animationSequence: 2, equipment: {} });
  });

  it("normal attack, idle and accepted movement leave the explicit preview", () => {
    const adapter = createAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    const gremlin = adapter.getInitialState().find(entity => entity.npcId === 20001)!;
    const commands: readonly WorldCommand[] = [{ type: "attack", targetId: gremlin.id, flags: 0, soulshot: false },
      { type: "set-animation", animation: "idle" }, { type: "set-animation", animation: "run" }];
    for (const [command, animation] of commands.map((command, index) => [command, (["attack", "idle", "run"] as const)[index]] as const)) {
      adapter.dispatch(preview); const sequence = player(adapter).animationSequence!;
      adapter.dispatch(command);
      expect(player(adapter)).toMatchObject({ animation, animationSequence: sequence + 1 });
      expect(player(adapter).actionPreview).toBeUndefined();
    }
    adapter.dispatch(preview); adapter.dispatch({ type: "move-local", position: { x: 2, y: 3, z: 5.4 } });
    expect(player(adapter)).toMatchObject({ animation: "idle", position: { x: 2, y: 3, z: 4 } });
    expect(player(adapter).actionPreview).toBeUndefined();
  });

  it("preserves pause and does not recreate travel after a preview", () => {
    const adapter = createAdapter(), events: WorldEvent[] = [];
    adapter.dispatch({ type: "move-local", position: { x: 2, y: 3, z: 6 } });
    adapter.dispatch({ type: "set-paused", isPaused: true }); adapter.dispatch(preview);
    const selected = player(adapter);
    adapter.subscribe(event => events.push(event));
    adapter.dispatch({ type: "set-paused", isPaused: false });
    expect(player(adapter)).toEqual(selected); expect(events).toEqual([]);
    adapter.dispose(); adapter.dispatch(preview); expect(adapter.getInitialState()).toEqual([]);
  });
});

describe("source preview selection", () => {
  const servedProfileCases = [
    { profile: servedCharacterZeroPlayerProfile, specialAttackClip: "SpAtk01_1HS_MFighter", otherProfile: servedCharacterOnePlayerProfile },
    { profile: servedCharacterOnePlayerProfile, specialAttackClip: "SpAtk01_1HS_FFighter", otherProfile: servedCharacterZeroPlayerProfile },
  ];
  function selected(servedCase = servedProfileCases[0]!) {
    const coverage: NativeActionCueCoverage[] = [{ assetId: servedCase.profile.assetId, clip: servedCase.specialAttackClip, admitted: 4, uncovered: [] }];
    return { profile: servedCase.profile, coverage, otherProfile: servedCase.otherProfile };
  }
  it.each(servedProfileCases)("keys $specialAttackClip on the served $profile.id source and fully admitted direct cues of its asset", servedCase => {
    const { profile, coverage, otherProfile } = selected(servedCase);
    expect(resolveNativeSpecialAttackPreview(profile, coverage)).toEqual({ clip: servedCase.specialAttackClip, reason: null });
    expect(resolveNativeSpecialAttackPreview(profile, []).clip).toBeNull();
    expect(resolveNativeSpecialAttackPreview(profile, [...coverage, ...coverage]).clip).toBeNull();
    expect(resolveNativeSpecialAttackPreview(profile, [{ ...coverage[0]!, admitted: 3 }]).clip).toBeNull();
    expect(resolveNativeSpecialAttackPreview(profile, [{ ...coverage[0]!, clip: profile.clips.attack }]).clip).toBeNull();
    expect(resolveNativeSpecialAttackPreview(profile, [{ ...coverage[0]!, assetId: otherProfile.assetId }]).clip).toBeNull();
  });
  it("rejects another profile source without substituting an animation", () => {
    for (const field of ["sourceSha256", "sourceObject"] as const) {
      const { profile, coverage } = selected();
      expect(resolveNativeSpecialAttackPreview({ ...profile, [field]: "changed" }, coverage))
        .toEqual({ clip: null, reason: "No verified special-attack preview for this character." });
    }
  });
});

describe("native visual source-action selection and lifetime", () => {
  const specialAttackClip = "Native_SpecialAttack";
  async function create() {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    releases.push(() => { scene.dispose(); engine.dispose(); });
    const asset = withNativeVisualHandFamilies(await nativeVisualFixture({ skinned: true, additionalClipNames: [specialAttackClip] }));
    const entity: WorldEntity = { id: "fixture", kind: "local-player", appearanceId: "fixture", displayName: "Fixture",
      health: 100, maximumHealth: 100, animation: "idle", position: { x: 2, y: 3, z: 4 }, orientationRadians: .2 };
    const locomotion = bareHandedLocalPlayerLocomotion(asset);
    const visual = nativeCharacterFactory(new Map([["fixture", { asset, localPlayerAnimationOwners: bareHandedLocalPlayerAnimationOwners(asset, locomotion),
      specialAttackClip }]]), itemlessEquippedItemSource, unlistedActorMaterialPrograms)(scene, entity);
    releases.push(() => visual.dispose()); await visual.ready;
    function update(next: WorldEntity, retrigger = false) { visual.setEntity(next); visual.animation.setState(next.animation, retrigger); }
    return { visual, entity, update, scene, locomotion };
  }
  it("plays the selected source once, returns to idle and retains normal attack mapping", async () => {
    const { visual, entity, update, scene } = await create();
    const keys = () => scene.animationGroups.map(group => group.targetedAnimations.map(channel => channel.animation.serialize()));
    const beforeKeys = keys();
    const action = { ...entity, animation: "attack", actionPreview: "special-attack" } as const;
    const frameAfterHalfSecond = nativeVisualTweenZeroOneShotSecondsAfterOneUpdate(.5) * nativeVisualFixtureFramesPerSecond;
    update(action, true); visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: specialAttackClip, looping: false, frame: frameAfterHalfSecond });
    update(action); expect(visual.animation.playback?.frame).toBe(frameAfterHalfSecond);
    visual.animation.update(2); visual.animation.update(0); expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.idle);
    update({ ...action, equipment: {} });
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.idle);
    update(action, true); expect(visual.animation.playback).toMatchObject({ activeClip: specialAttackClip, frame: nativeVisualTweenZeroOneShotStartFrame });
    update({ ...entity, animation: "attack" }, true); visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: false });
    expect(keys()).toEqual(beforeKeys);
  });
  it("interrupts with locomotion/death and does not replay the action on revival", async () => {
    const { visual, entity, update, locomotion } = await create();
    const action = { ...entity, animation: "attack", actionPreview: "special-attack" } as const;
    update(action, true); visual.animation.update(.25); update({ ...entity, animation: "run" }); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, looping: true });
    update(action, true); locomotion.die(); visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.death, looping: false });
    visual.animation.update(3); update(action); locomotion.revive(); visual.animation.update(0);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.idle);
    update(action, true); expect(visual.animation.playback).toMatchObject({ activeClip: specialAttackClip, frame: nativeVisualTweenZeroOneShotStartFrame });
    visual.dispose(); expect(visual.root.isDisposed()).toBe(true);
  });
});
