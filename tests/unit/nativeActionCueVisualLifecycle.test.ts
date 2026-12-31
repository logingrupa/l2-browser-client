import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import type { NativeActionCuePreview } from "../../src/audio/nativeActionCuePreview";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture, nativeVisualOneShotEndSeconds, nativeVisualTweenZeroOneShotStartSeconds } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { pawnStateChangeTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import { bareHandedLocalPlayerLocomotion, bareHandedSpawnedPawns, withNativeVisualHandFamilies, bareHandedLocalPlayerAnimationOwners } from "./support/nativeVisualPawnLocomotionFixture";
import { armorCharacterFixture, armorChestPartFixture, armorEquippedItemSource, chestCell, chestItemLookup, fixtureChestCatalogId, maleFighterArmorProfile }
  from "../fixtures/nativeArmorVisualFixture";

describe("native visual audio lifecycle (original synthetic geometry)", () => {
  it("forwards attack retriggers and the existing completion-to-idle interruption to one base audio owner", async () => {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const cues = { start: vi.fn(), advance: vi.fn(), dispose: vi.fn() };
    const preview = { bindActor: vi.fn(() => cues) } as unknown as NativeActionCuePreview;
    const entity: WorldEntity = { id: "attack-fixture", kind: "monster", displayName: "Fixture", appearanceId: "fixture",
      health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
    const visual = nativeCharacterFactory(new Map([["fixture", { asset: withNativeVisualHandFamilies(await nativeVisualFixture()) }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms, preview, undefined, undefined, bareHandedSpawnedPawns().inputs)(scene, entity);
    try {
      await visual.ready; cues.start.mockClear();
      visual.animation.setState("attack"); visual.animation.update(.5);
      expect(cues.start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clip: nativeVisualClips.attack, elapsedSeconds: nativeVisualTweenZeroOneShotStartSeconds, mode: "once" }));
      visual.animation.setState("attack", true); visual.animation.update(2);
      expect(cues.advance.mock.calls.at(-1)).toEqual([
        expect.objectContaining({ clip: nativeVisualClips.attack, elapsedSeconds: nativeVisualTweenZeroOneShotStartSeconds, playing: true }),
        expect.objectContaining({ clip: nativeVisualClips.attack, elapsedSeconds: nativeVisualOneShotEndSeconds, completed: true }),
      ]);
      visual.animation.update(2); visual.animation.update(0);
      expect(cues.start.mock.calls.map(([state]) => state.clip)).toEqual([nativeVisualClips.attack, nativeVisualClips.attack, nativeVisualClips.idle]);
      expect(preview.bindActor).toHaveBeenCalledTimes(1);
    } finally { visual.dispose(); scene.dispose(); engine.dispose(); }
    expect(cues.dispose).toHaveBeenCalledTimes(1);
  });

  it("binds once, advances the base clock after pose update, preserves natural death, and disposes", async () => {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const cues = { start: vi.fn(), advance: vi.fn(), dispose: vi.fn() };
    const preview = { bindActor: vi.fn(() => cues) } as unknown as NativeActionCuePreview;
    const entity: WorldEntity = { id: "audio-fixture", kind: "local-player", displayName: "Fixture", appearanceId: "fixture",
      health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
    const asset = withNativeVisualHandFamilies(await armorCharacterFixture()), item = await armorChestPartFixture("replacement");
    const armorSource = armorEquippedItemSource(new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))]]), new Map([[fixtureChestCatalogId(22), item]]));
    const locomotion = bareHandedLocalPlayerLocomotion(asset);
    const visual = nativeCharacterFactory(new Map([["fixture", { asset, armorProfile: maleFighterArmorProfile,
      localPlayerAnimationOwners: bareHandedLocalPlayerAnimationOwners(asset, locomotion) }]]), armorSource, unlistedActorMaterialPrograms, preview)(scene, entity);
    try {
      await visual.ready;
      locomotion.die(); visual.animation.update(0);
      expect(cues.start.mock.calls.at(-1)?.[0]).toMatchObject({ clip: nativeVisualClips.death, elapsedSeconds: 0, mode: "once" });
      visual.animation.update(2 + pawnStateChangeTweenSeconds);
      expect(cues.advance.mock.calls.at(-1)).toEqual([
        expect.objectContaining({ elapsedSeconds: 0, playing: true }), expect.objectContaining({ elapsedSeconds: nativeVisualOneShotEndSeconds, completed: true, playing: false }),
      ]);
      expect(cues.start.mock.calls.at(-1)?.[0].clip).toBe(nativeVisualClips.death);
      visual.setEntity({ ...entity, equipment: { "body-part:10": 22 } });
      await vi.waitFor(() => expect(scene.materials.some(material => material.name === "replacement:Upper")).toBe(true));
      expect(preview.bindActor).toHaveBeenCalledTimes(1);
      visual.setEntity(entity); locomotion.revive(); visual.animation.update(0); expect(cues.start.mock.calls.at(-1)?.[0].clip).toBe(nativeVisualClips.idle);
      visual.dispose(); expect(cues.dispose).toHaveBeenCalled();
    } finally { visual.dispose(); scene.dispose(); engine.dispose(); }
  });
});
