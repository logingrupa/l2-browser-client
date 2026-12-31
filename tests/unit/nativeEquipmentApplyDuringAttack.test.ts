import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { Scene } from "@babylonjs/core/scene";
import { ordinaryGroundWaitTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createNativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import type { WorldEntity } from "../../src/world/worldTypes";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { armorCharacterFixture, armorChestPartFixture, armorEquippedItemSource, chestCell, chestItemLookup, fixtureChestCatalogId,
  maleFighterArmorProfile } from "../fixtures/nativeArmorVisualFixture";
import { nativeVisualClips } from "../fixtures/nativeVisualFixture";
import { bareHandedLocalPlayerAnimationOwners, withNativeVisualHandFamilies } from "./support/nativeVisualPawnLocomotionFixture";

const initial: WorldEntity = { id: "armor-player", kind: "local-player", displayName: "Armor fixture", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const chestEquipped: WorldEntity = { ...initial, equipment: { "body-part:10": 22 } };

describe("equipment apply on the native character during a melee attack (RW15-1 case a)", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  async function attackingCharacter() {
    const leather = await armorChestPartFixture("leather"), asset = withNativeVisualHandFamilies(await armorCharacterFixture());
    const source = armorEquippedItemSource(new Map([[22, chestItemLookup(22, chestCell("Fixture.Upper"))]]), new Map([[fixtureChestCatalogId(22), leather]]));
    const clipPreview = createNativeClipPreviewHub();
    visual = nativeCharacterFactory(new Map([["fixture", { asset, armorProfile: maleFighterArmorProfile,
      localPlayerAnimationOwners: bareHandedLocalPlayerAnimationOwners(asset) }]]), source, unlistedActorMaterialPrograms, undefined, undefined,
    clipPreview)(scene, initial);
    await visual.ready;
    visual.animation.update(0); visual.animation.update(ordinaryGroundWaitTweenSeconds);
    visual.animation.setState("attack");
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: false });
    return { source, clipPreview };
  }
  const chestSlot = () => visual.armorRenderSlots().find(slot => slot.slot === 2)!;

  it("leaves the armor render slots unchanged while the sword action holds and binds the chest once the action clears", async () => {
    const { source } = await attackingCharacter();
    const slotsBeforeEquip = visual.armorRenderSlots();
    visual.setEntity(chestEquipped);
    visual.animation.update(.5);
    await Promise.resolve();
    expect(visual.armorRenderSlots()).toEqual(slotsBeforeEquip);
    expect(source.lookups).toEqual([]);
    visual.animation.update(10);
    expect(visual.sourceClock()).toMatchObject({ clip: nativeVisualClips.attack, completed: true });
    expect(visual.armorRenderSlots()).toEqual(slotsBeforeEquip);
    expect(source.lookups).toEqual([]);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    await vi.waitFor(() => expect(chestSlot()).toMatchObject({ status: "bound", itemId: 22 }));
    expect(source.lookups).toEqual([22]);
  });

  it("applies the waiting change at MagicCancel 0x10512b49, which ends the action", async () => {
    const { source, clipPreview } = await attackingCharacter();
    visual.setEntity(chestEquipped);
    expect(source.lookups).toEqual([]);
    clipPreview.magicCancel(initial.id);
    await vi.waitFor(() => expect(chestSlot()).toMatchObject({ status: "bound", itemId: 22 }));
  });

  it("applies the waiting change at the next attack's OnAttack NActionStop", async () => {
    const { source } = await attackingCharacter();
    visual.setEntity(chestEquipped);
    expect(source.lookups).toEqual([]);
    visual.animation.setState("attack", true);
    await vi.waitFor(() => expect(chestSlot()).toMatchObject({ status: "bound", itemId: 22 }));
  });
});
