import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { MeleeAttackAnimationChoice } from "../../src/assets/native/meleeAttackAnimationSelection";
import type { MeleeAttackActionState } from "../../src/animation/meleeAttackAction";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";

const localPlayer: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const playChosenClip = (clip: string): MeleeAttackAnimationChoice =>
  ({ status: "play", process: "SwordAttackProcess", appRandDraw: 0, key: "Atk01AnimName[1]", clip, nextState: "attack-state-3" });
const throwKeepingCurrentSequence: MeleeAttackAnimationChoice =
  { status: "keep-current", process: "ThrowAttackProcess", appRandDraw: null, key: "Atk01AnimName[6]", nextState: "attack-state-4" };

describe("local player melee attack on the native character", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual;
  const choices: MeleeAttackAnimationChoice[] = [];
  const select = vi.fn((isLoadedClip: (clip: string) => boolean) => {
    const choice = choices.shift()!;
    return choice.status === "play" && !isLoadedClip(choice.clip) ? { status: "gap" as const, reason: `unlisted:${choice.clip}` } : choice;
  });
  const tickNativeActionProcess = vi.fn((): MeleeAttackActionState => ({ process: "untraced", reason: "fixture-action" }));
  const create = async (entity: WorldEntity) => {
    visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture(), clips: nativeVisualClips, localPlayerMeleeAttack: { select, tickNativeActionProcess } }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms)(scene, entity);
    await visual.ready;
  };
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); choices.length = 0; select.mockClear(); });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  it("plays the clip the selection draws on every attack once, then returns to idle", async () => {
    await create(localPlayer);
    choices.push(playChosenClip(nativeVisualClips.run), playChosenClip(nativeVisualClips.run));
    visual.animation.setState("attack");
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: 0, looping: false });
    visual.animation.update(10);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    visual.animation.setState("attack", true);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: 0, looping: false });
    expect(select).toHaveBeenCalledTimes(2);
  });

  it("keeps the current sequence playing when the selection keeps it or names a gap", async () => {
    await create(localPlayer);
    visual.animation.update(.5);
    choices.push(throwKeepingCurrentSequence, playChosenClip("Atk01_1HS_Missing"));
    visual.animation.setState("attack");
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, frame: 30, looping: true });
    visual.animation.setState("attack", true);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, frame: 30, looping: true });
  });

  it("leaves another pawn on its profile attack clip", async () => {
    await create({ ...localPlayer, id: "fixture-npc", kind: "npc" });
    visual.animation.setState("attack");
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: false });
    expect(select).not.toHaveBeenCalled();
  });
});
