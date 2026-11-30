import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { wireSkillCastAnimation, type SkillCastAnimationWiring } from "../../src/animation/skillCastAnimationWiring";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createNativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";

const initial: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle", equipment: { "body-part:7": 7826 } };
const fixtureAttackShotClipSeconds = 1;
const fixtureAttackShot = { animationSet: "Fixture.Fixture_anim", clip: nativeVisualClips.attack, function: "None", normalizedTime: .5,
  object: "Fixture.AnimNotify_AttackShotFixture", properties: {}, sound: null, sourceFrames: 60, sourceRate: 30, timeSeconds: fixtureAttackShotClipSeconds,
  timingBasis: "source normalized notification time * (NumFrames / Rate)", type: "AnimNotify_AttackShot" };
const untargetedFixtureCast = { type: "skill-cast", casterId: initial.id, skillId: 3, level: 1, hitTimeMilliseconds: 1200 } as const satisfies WorldEvent;
const fixtureCast = { ...untargetedFixtureCast, targetId: "fixture-target" } as const satisfies WorldEvent;
const fixtureFamilyReferences = [
  { key: "SpAtk01AnimName[1]", reference: nativeVisualClips.attack, status: "exact", matchingExportedClips: [{ name: nativeVisualClips.attack }] },
  { key: "WaitAnimName[1]", reference: nativeVisualClips.idle, status: "exact", matchingExportedClips: [{ name: nativeVisualClips.idle }] },
];
const frameSeconds = 1 / 30;
const servedPowerStrikeMagicType = 3;

async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

describe("skill cast stages driven by a native character", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, wiring: SkillCastAnimationWiring, magicType = servedPowerStrikeMagicType;
  const listeners: ((event: WorldEvent) => void)[] = [];
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const hub = createNativeClipPreviewHub(), asset = await nativeVisualFixture();
    const assetWithAttackShot = { ...asset, manifest: { ...asset.manifest, animationEvents: [fixtureAttackShot] } };
    visual = nativeCharacterFactory(new Map([["fixture", { asset: assetWithAttackShot, clips: nativeVisualClips }]]), itemlessEquippedItemSource,
      unlistedActorMaterialPrograms, undefined, undefined, hub)(scene, initial);
    await visual.ready;
    wiring = wireSkillCastAnimation({ adapter: { subscribe: listener => { listeners.push(listener); return () => undefined; } }, casterId: initial.id,
      casterPackage: packageWithAnimationFamilies(animationFamiliesDocument(fixtureFamilyReferences)), casterEquipment: () => initial.equipment,
      tables: { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token: "S" }), magicTypeOfSkill: () => Promise.resolve({ status: "resolved", magicType }),
        handnessOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1 } }) }, clips: hub });
  });
  afterEach(() => { wiring.release(); listeners.length = 0; magicType = servedPowerStrikeMagicType; visual.dispose(); scene.dispose(); engine.dispose(); });

  async function castAndRunFrames(cast: WorldEvent) {
    for (const listener of listeners) listener(cast);
    await settle();
    for (let frame = 0; frame < 120; frame += 1) { visual.animation.update(frameSeconds); wiring.update(); }
    const schedule = wiring.inspection().schedule;
    if (schedule?.status !== "scheduled") throw new Error(`Fixture cast was not scheduled: ${JSON.stringify(schedule)}`);
    return schedule.transitions;
  }

  it("records init, the AttackShot Finalize and the slice end before the follower wait clip replaces the skill clip", async () => {
    const transitions = await castAndRunFrames(fixtureCast);
    expect(transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind)).toEqual(["init", "shot", "slice-end"]);
    expect(transitions[1]).toMatchObject({ kind: "shot", pending: 2 });
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
  });

  it("runs init and the slice end without a shot for an untargeted MagicType 11 cast, whose AttackShot set LastShotName", async () => {
    magicType = 11;
    const transitions = await castAndRunFrames(untargetedFixtureCast);
    expect(transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind)).toEqual(["init", "slice-end"]);
  });

  it("ends the cast as clip-replaced when another state cuts the skill clip short", async () => {
    for (const listener of listeners) listener(fixtureCast);
    await settle();
    visual.animation.update(frameSeconds); wiring.update();
    visual.animation.setState("run");
    visual.animation.update(frameSeconds); wiring.update();
    const schedule = wiring.inspection().schedule;
    expect(schedule?.status === "scheduled" && schedule.transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind))
      .toEqual(["init", "clip-replaced"]);
  });
});
