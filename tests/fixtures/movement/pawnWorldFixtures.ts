import type { Vector3 } from "../../../src/shared/math/vector3";
import type { CollisionWorld } from "../../../src/scene/world/movement/core/collisionWorld";
import type { PawnBody, PawnPhysicsContext } from "../../../src/scene/world/movement/core/pawnBody";
import type { MovementNativeRules } from "../../../src/scene/world/movement/core/movementRules";
import type { PawnValidateLocationGate } from "../../../src/scene/world/movement/core/pawnValidateLocation";
import { nativeSliceSpeedProfile } from "../../../src/world/nativeSliceSpeedProfile";
import { boxHalfExtent } from "../../support/nativeTileCollisionFixture";
import {
  collisionWorldFromFixtures, committedMovementRules, emptyChunkArrays, flatTerrainChunkArrays, floorTreeArrays, terrainWorldPoint,
  type BoxVolumeDeclaration,
} from "./movementCollisionFixtures";

type SourceTriple = readonly [number, number, number];

export const syntheticPawnRadius = 9;
export const syntheticPawnHalfHeight = 23;
export const pawnRules: MovementNativeRules = committedMovementRules();
export const committedMoveTypes = { walk: pawnRules.pawn.walkMoveType, run: pawnRules.pawn.runMoveType };
export const sourcedHumanFighterSpeed = nativeSliceSpeedProfile("LineageWarrior.MFighter", 100);
export const standingPawnValidateLocationGate = (): PawnValidateLocationGate => ({ waitTypeIsStanding: true, holdsNativeAction: false });

interface BoxPhysicsFields {
  readonly water: boolean | null;
  readonly priority: number | null;
}

const unresolvedPhysicsFields: BoxPhysicsFields = { water: null, priority: null };

const boxDeclaration = (
  kindCode: number, decisionCode: number, centre: SourceTriple, halfSize: SourceTriple, rotation: SourceTriple, physicsFields: BoxPhysicsFields,
): BoxVolumeDeclaration => ({
  kindCode, decisionCode, location: centre, rotation, drawScale3D: [halfSize[0] / boxHalfExtent, halfSize[1] / boxHalfExtent, halfSize[2] / boxHalfExtent],
  ...physicsFields,
});

export const blockingBox = (centre: SourceTriple, halfSize: SourceTriple, rotation: SourceTriple = [0, 0, 0]) =>
  boxDeclaration(0, 1, centre, halfSize, rotation, unresolvedPhysicsFields);

export const physicsBox = (centre: SourceTriple, halfSize: SourceTriple, physicsFields: BoxPhysicsFields) =>
  boxDeclaration(1, 0, centre, halfSize, [0, 0, 0], physicsFields);

export const waterBox = (centre: SourceTriple, halfSize: SourceTriple) => physicsBox(centre, halfSize, { water: true, priority: 0 });

export const floorSlab = (topZ: number, minimumX = -2048, maximumX = 2048) =>
  blockingBox([(minimumX + maximumX) / 2, 0, topZ - 64], [(maximumX - minimumX) / 2, 2048, 64]);

export function boxVolumeWorld(boxes: readonly BoxVolumeDeclaration[]): CollisionWorld {
  return collisionWorldFromFixtures(emptyChunkArrays(), null, boxes);
}

export const flatTerrainWorld = (floorZ: number) => collisionWorldFromFixtures(flatTerrainChunkArrays(floorZ), null);

export const bspFloorWorld = (floorZ: number) => collisionWorldFromFixtures(emptyChunkArrays(), floorTreeArrays(floorZ));

export const terrainQuadCentre = terrainWorldPoint(1.5, 1.5);

export function pawnContext(world: CollisionWorld): PawnPhysicsContext {
  return { world, rules: pawnRules, surroundings: {} };
}

export function standingPawn(location: Vector3, mode: PawnBody["mode"] = "walking"): PawnBody {
  return {
    location, velocity: { x: 0, y: 0, z: 0 }, collisionRadius: syntheticPawnRadius, collisionHeight: syntheticPawnHalfHeight,
    mode, floor: null, restsInFloorBand: false,
  };
}

export const centreAboveFloor = (x: number, y: number, floorZ: number): Vector3 =>
  ({ x, y, z: Math.fround(floorZ + syntheticPawnHalfHeight + pawnRules.pawn.floorBand.target) });
