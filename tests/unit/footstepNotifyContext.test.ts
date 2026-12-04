import { describe, expect, it } from "vitest";
import {
  defaultPhysicsVolume, footstepBaseOfFloor, footstepContextGaps, footstepNotifyContextOfPawn, footstepPhysicsVolumeAt,
} from "../../src/runtime/footstepNotifyContext";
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

  it("names an unjoined static mesh, unavailable placement sounds and every Base class whose getter is unresolved", () => {
    expect(footstepBaseOfFloor({ primitive: staticMesh, placementId: null }, meshStepSounds))
      .toEqual({ kind: "unresolved", actor: "20_20 export 922", gap: footstepContextGaps.staticMeshPlacementUnresolved });
    expect(footstepBaseOfFloor({ primitive: staticMesh, placementId: "interlude:20_20.StaticMeshActor1910" }, null))
      .toMatchObject({ kind: "unresolved", gap: footstepContextGaps.placementStepSoundsUnavailable });
    for (const primitive of [{ kind: "volume" as const, tileId: "20_20", volumeIndex: 2, exportIndex: 417 },
      { kind: "mover" as const, tileId: "20_20", cellId: "c", moverIndex: 0, exportIndex: 733 }, { kind: "pawn" as const, pawnIndex: 1 }]) {
      expect(footstepBaseOfFloor({ primitive, placementId: null }, meshStepSounds)).toMatchObject({ kind: "unresolved", gap: "base-class-step-sound-unresolved" });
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
    const context = footstepNotifyContextOfPawn({ gait: "walk", floor: null, location: { x: 0, y: 0, z: 20 }, collisionHeight: 39, isLocalPawn: true,
      meshStepSounds, world: boxVolumeWorld([water]), rules: pawnRules });
    expect(context).toMatchObject({ moveByte: 0, boots: null, base: { kind: "none" }, decoGrassCount: null, isLocalPawn: true,
      footVolume: { water: true }, bodyVolume: defaultPhysicsVolume });
    expect(context.stepSoundNames(1)).toBeNull();
    const running = footstepNotifyContextOfPawn({ gait: "run", floor: null, location: { x: 0, y: 0, z: 200 }, collisionHeight: 39, isLocalPawn: false,
      meshStepSounds, world: boxVolumeWorld([water]), rules: pawnRules });
    expect(running).toMatchObject({ moveByte: 1, isLocalPawn: false, footVolume: defaultPhysicsVolume, bodyVolume: defaultPhysicsVolume });
  });
});
