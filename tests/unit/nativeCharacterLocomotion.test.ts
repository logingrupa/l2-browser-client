import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import type { WeaponAnimTypeRead } from "../../src/assets/native/skillAnimationSelection";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterRunAndWaitReferences } from "./support/nativeAnimationFamiliesFixture";

const servedLocomotionClips = ["Run_Hand_MFighter", "Wait_Hand_MFighter", "Run_1HS_MFighter", "Wait_1HS_MFighter"];
const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterRunAndWaitReferences));
const localPlayer: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const resolved = (weaponType: number): WeaponAnimTypeRead => ({ status: "resolved", weaponType });

describe("local player run and standing wait on the native character", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation, weaponTypeRead: WeaponAnimTypeRead | null;
  const readWeaponType = (read: WeaponAnimTypeRead) => { weaponTypeRead = read; locomotion.weaponTypeChanged(); };
  const create = async (entity: WorldEntity) => {
    visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture({ additionalClipNames: servedLocomotionClips }), clips: nativeVisualClips,
      localPlayerLocomotion: locomotion }]]), itemlessEquippedItemSource, unlistedActorMaterialPrograms)(scene, entity);
    await visual.ready;
  };
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); weaponTypeRead = null;
    locomotion = createPawnLocomotionAnimation({ pawnPackage: servedFamiliesPackage, weaponType: () => weaponTypeRead });
  });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  it("shows the profile wait before the first CurWeaponType read, then Wait_Hand and Run_Hand bare-handed", async () => {
    await create(localPlayer);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(locomotion.inspection().standingWait).toEqual({ status: "gap", reason: "wait-anim-weapon-type-unread" });
    readWeaponType(resolved(0));
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", frame: 0, looping: true });
    visual.animation.setState("run");
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", frame: 0, looping: true });
  });

  it("plays Run_1HS and Wait_1HS after equipping a WT_1HS weapon, switching the run clip mid-run and never restarting the same Run[w]", async () => {
    await create(localPlayer);
    readWeaponType(resolved(0));
    visual.animation.setState("run");
    visual.animation.update(.5);
    visual.animation.setState("run", true);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", frame: 30 });
    readWeaponType(resolved(1));
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_1HS_MFighter", frame: 0, looping: true });
    visual.animation.update(.5);
    readWeaponType(resolved(1));
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_1HS_MFighter", frame: 30 });
    visual.animation.setState("idle");
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_1HS_MFighter", frame: 0, looping: true });
    readWeaponType(resolved(0));
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", frame: 0, looping: true });
  });

  it("keeps the current sequence for the WT_THROW None names, and shows the profile clips while the weapon type is a gap", async () => {
    await create(localPlayer);
    readWeaponType(resolved(0));
    visual.animation.setState("run");
    visual.animation.update(.5);
    readWeaponType(resolved(6));
    visual.animation.setState("idle");
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", frame: 30 });
    readWeaponType({ status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" });
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, frame: 0 });
    visual.animation.setState("run");
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: 0 });
    expect(locomotion.inspection().run).toEqual({ status: "gap", reason: "skill-anim-hand-slot-undecoded:8" });
  });

  it("leaves another pawn on its profile clips and stops following CurWeaponType once disposed", async () => {
    const followWeaponTypeChange = locomotion.onWeaponTypeChange.bind(locomotion), stopFollowing = vi.fn();
    const onWeaponTypeChange = vi.spyOn(locomotion, "onWeaponTypeChange").mockImplementation(listener => {
      const stop = followWeaponTypeChange(listener);
      return () => { stopFollowing(); stop(); };
    });
    await create({ ...localPlayer, id: "fixture-npc", kind: "npc" });
    readWeaponType(resolved(1));
    visual.animation.setState("run");
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run });
    expect(onWeaponTypeChange).not.toHaveBeenCalled();
    visual.dispose();
    await create(localPlayer);
    expect(onWeaponTypeChange).toHaveBeenCalledOnce();
    visual.dispose();
    expect(stopFollowing).toHaveBeenCalledOnce();
  });
});
