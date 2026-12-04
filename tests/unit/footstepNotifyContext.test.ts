import { describe, expect, it } from "vitest";
import {
  defaultPhysicsVolume, footstepBaseOfFloor, footstepContextGaps, footstepNotifyContextOfPawn, footstepPhysicsVolumeAt, inheritedStepSoundDataSource,
} from "../../src/runtime/footstepNotifyContext";
import { resolveFootstepNotify } from "../../src/audio/nativeFootstepNotifyRule";
import { fs3Fixture } from "../fixtures/audio/footstepNotifyFs3Fixture";
import { syntheticFootstepNotifyRow, terrainFootstepContext } from "../fixtures/footstepNotifyFixture";
import { physicsVolumeBaseShortcutSource, physicsVolumeQueryOf } from "../../src/runtime/physicsVolumeBaseShortcut";
import type { FootstepMeshStepSounds } from "../../src/audio/nativeFootstepNotifyRule";
import { fixtureTileId } from "../fixtures/movement/movementCollisionFixtures";
import { boxVolumeWorld, pawnRules, physicsBox, waterBox } from "../fixtures/movement/pawnWorldFixtures";

const woodSlots: FootstepMeshStepSounds = ["stepsound.Wood.wood_walk_01", "stepsound.Wood.wood_walk_02", "stepsound.Wood.Wood_Walk_03"];
const meshStepSounds = (placementId: string) => placementId === "interlude:20_20.StaticMeshActor1910" ? woodSlots : null;
const staticMesh = { kind: "static-mesh" as const, tileId: "20_20", cellId: "20_20/chunk-1-3", placementIndex: 4, exportIndex: 922 };

describe("footstep Base from the movement floor", () => {
  it("maps no floor to a null Base, BSP to LevelInfo without slots and terrain to TerrainInfo", () => {
    expect(footstepBaseOfFloor(null, meshStepSounds)).toEqual({ kind: "none" });
    expect(footstepBaseOfFloor({ primitive: { kind: "bsp-tree", tileId: "20_20" }, placementId: null }, meshStepSounds))
      .toEqual({ kind: "actor", actor: "LevelInfo", stepSounds: null });
    expect(footstepBaseOfFloor({ primitive: { kind: "terrain", tileId: "20_20", cellId: "c", quadIndex: 3 }, placementId: null }, meshStepSounds))
      .toEqual({ kind: "terrain", actor: "TerrainInfo" });
  });

  it("joins a static mesh to its served StepSound_1..3 slots, and to no slots when the placement lists none", () => {
    expect(footstepBaseOfFloor({ primitive: staticMesh, placementId: "interlude:20_20.StaticMeshActor1910" }, meshStepSounds))
      .toEqual({ kind: "actor", actor: "interlude:20_20.StaticMeshActor1910", stepSounds: woodSlots });
    expect(footstepBaseOfFloor({ primitive: { ...staticMesh, exportIndex: 7 }, placementId: "interlude:20_20.StaticMeshActor956" }, meshStepSounds))
      .toEqual({ kind: "actor", actor: "interlude:20_20.StaticMeshActor956", stepSounds: null });
  });

  it("names an unjoined static mesh and unavailable placement sounds", () => {
    expect(footstepBaseOfFloor({ primitive: staticMesh, placementId: null }, meshStepSounds))
      .toEqual({ kind: "unresolved", actor: "20_20 export 922", gap: footstepContextGaps.staticMeshPlacementUnresolved });
    expect(footstepBaseOfFloor({ primitive: staticMesh, placementId: "interlude:20_20.StaticMeshActor1910" }, null))
      .toMatchObject({ kind: "unresolved", gap: footstepContextGaps.placementStepSoundsUnavailable });
  });

  it("gives a BlockingVolume, Mover or Pawn Base the inherited null AActor GetStepSoundData, so it falls through to DefaultActorWalkSound (FS-3 q3)", () => {
    const pinned = fs3Fixture.inheritedStepSoundData;
    expect(Object.keys(pinned.inheritedNullSlots)).toEqual(["LevelInfo", "Mover", "BlockingVolume", "Volume", "Pawn", "TerrainInfo"]);
    for (const pin of [pinned.staticMeshActorOverride, pinned.inheritedTarget, pinned.nullReturn, pinned.notifyCall, fs3Fixture.answers[pinned.answer]!.slice(0, 8)]) {
      expect(inheritedStepSoundDataSource).toContain(pin);
    }
    const bases = [{ kind: "volume" as const, tileId: "20_20", volumeIndex: 2, exportIndex: 417 },
      { kind: "mover" as const, tileId: "20_20", cellId: "c", moverIndex: 0, exportIndex: 733 }, { kind: "pawn" as const, pawnIndex: 1 }]
      .map(primitive => footstepBaseOfFloor({ primitive, placementId: null }, meshStepSounds));
    expect(bases).toEqual([{ kind: "actor", actor: "20_20 volume export 417", stepSounds: null },
      { kind: "actor", actor: "20_20 mover export 733", stepSounds: null }, { kind: "actor", actor: "pawn 1", stepSounds: null }]);
    for (const base of bases) {
      expect(resolveFootstepNotify(syntheticFootstepNotifyRow(), terrainFootstepContext({ base, moveByte: 1 }), () => 0))
        .toMatchObject({ branch: "actor-default", gaps: [], plays: [{ layer: "surface", name: "StepSound.DefaultActorWalkSound.0" }] });
    }
  });
});

describe("footstep physics volumes", () => {
  const water = waterBox([0, 0, -100], [512, 512, 100]);

  it("reads the default physics volume outside every physics volume and the water flag of the highest-priority one inside", () => {
    const world = boxVolumeWorld([water]);
    expect(footstepPhysicsVolumeAt(world, { x: 0, y: 0, z: 500 }, pawnRules)).toBe(defaultPhysicsVolume);
    expect(footstepPhysicsVolumeAt(world, { x: 0, y: 0, z: -100 }, pawnRules)).toEqual({ name: `${fixtureTileId} volume export 900`, water: true, stepVolume: null, stepSoundId: null });
    const unresolved = boxVolumeWorld([physicsBox([0, 0, -100], [512, 512, 100], { water: null, priority: 0 })]);
    expect(footstepPhysicsVolumeAt(unresolved, { x: 0, y: 0, z: -100 }, pawnRules).water).toBeNull();
  });

  it("puts the foot volume at Location.z - CollisionHeight and the body volume at Location", () => {
    const context = footstepNotifyContextOfPawn({ gait: "walk", floor: null, location: { x: 0, y: 0, z: 20 }, collisionHeight: 39, isLocalPawn: true, attachmentBoneName: null,
      meshStepSounds, world: boxVolumeWorld([water]), rules: pawnRules });
    expect(context).toMatchObject({ moveByte: 0, boots: null, base: { kind: "none" }, decoGrassCount: null, isLocalPawn: true,
      footVolume: { water: true }, bodyVolume: defaultPhysicsVolume });
    expect(context.stepSoundNames(1)).toBeNull();
    const running = footstepNotifyContextOfPawn({ gait: "run", floor: null, location: { x: 0, y: 0, z: 200 }, collisionHeight: 39, isLocalPawn: false, attachmentBoneName: null,
      meshStepSounds, world: boxVolumeWorld([water]), rules: pawnRules });
    expect(running).toMatchObject({ moveByte: 1, isLocalPawn: false, footVolume: defaultPhysicsVolume, bodyVolume: defaultPhysicsVolume });
  });
});

describe("GetPhysicsVolume Base shortcut (FS-3 q4)", () => {
  const pinned = fs3Fixture.physicsVolumeBaseShortcut;
  const water = waterBox([0, 0, -100], [512, 512, 100]);
  const staticMeshFloor = { primitive: staticMesh, placementId: "interlude:20_20.StaticMeshActor1910" };
  const pawnFloor = { primitive: { kind: "pawn" as const, pawnIndex: 0 }, placementId: null };

  it("cites the gate, the skeletal cast and the offsets of the pinned FS-3 answer", () => {
    for (const pin of [pinned.gate, pinned.skeletalCast, pinned.attachmentBoneOffset, pinned.basePhysicsVolumeOffset, fs3Fixture.engineDllSha256.slice(0, 8),
      fs3Fixture.answers[pinned.answer]!.slice(0, 8)]) {
      expect(physicsVolumeBaseShortcutSource).toContain(pin);
    }
  });

  it("samples points without a Base or an attachment bone, and on a static mesh Base even with a bone", () => {
    expect(physicsVolumeQueryOf(null, "Bip01")).toEqual({ kind: "point-sample", reason: "no-base" });
    expect(physicsVolumeQueryOf(pawnFloor, null)).toEqual({ kind: "point-sample", reason: "no-attachment-bone" });
    expect(physicsVolumeQueryOf(staticMeshFloor, null)).toEqual({ kind: "point-sample", reason: "no-attachment-bone" });
    expect(physicsVolumeQueryOf(staticMeshFloor, "Bip01")).toEqual({ kind: "point-sample", reason: "base-mesh-not-skeletal" });
    expect(physicsVolumeQueryOf(pawnFloor, "Bip01")).toEqual({ kind: "base-mesh-class-unresolved" });
  });

  it("keeps the foot volume wet on a static mesh standing in water, and names an attached pawn Base volume unresolved", () => {
    const inputs = { gait: "run" as const, location: { x: 0, y: 0, z: 20 }, collisionHeight: 39, isLocalPawn: true, meshStepSounds,
      world: boxVolumeWorld([water]), rules: pawnRules };
    expect(footstepNotifyContextOfPawn({ ...inputs, floor: staticMeshFloor, attachmentBoneName: null }))
      .toMatchObject({ footVolume: { water: true }, bodyVolume: defaultPhysicsVolume });
    expect(footstepNotifyContextOfPawn({ ...inputs, floor: pawnFloor, attachmentBoneName: "Bip01" }))
      .toMatchObject({ footVolume: { water: null }, bodyVolume: { water: null } });
  });
});
