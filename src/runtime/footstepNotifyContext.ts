import type { Vector3 } from "../shared/math/vector3";
import type { CollisionWorld } from "../scene/world/movement/core/collisionWorld";
import type { MovementNativeRules } from "../scene/world/movement/core/movementRules";
import { governingPhysicsVolume, volumesContaining } from "../scene/world/movement/core/volumeContainment";
import type {
  FootstepBase, FootstepMeshStepSounds, FootstepNotifyContext, FootstepPhysicsVolume,
} from "../audio/nativeFootstepNotifyRule";
import type { FootstepGait } from "../audio/footstepSurfaces";
import type { MovementStandingFloor } from "./worldMovementWiring";
import { physicsVolumeQueryOf } from "./physicsVolumeBaseShortcut";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export const footstepContextGaps = {
  staticMeshPlacementUnresolved: "static-mesh-placement-unresolved",
  placementStepSoundsUnavailable: "placement-step-sounds-unavailable",
} as const;

export const inheritedStepSoundDataSource = "Only StaticMeshActor overrides GetStepSoundData (vtable +0x134 at 0x10865260); LevelInfo, Mover, "
  + "BlockingVolume, Volume, Pawn and TerrainInfo inherit AActor 0x1030fbaf -> 0x10327700 xor eax,eax, and the notify call at 0x106bec65 falls through on null "
  + "(Engine.dll 4dd2f63c; rea-in/20261204-footstep-fs3 q3 8feb3e76). Confirmed with natural Bases "
  + `${liveOfflineViewerCaptures} (fs3-q3 d34efd77): standing on Mover1, Mover24, BlockingVolume0 and BlockingVolume23 made that actor the Base, and `
  + "all 23 step notifies took the actor fallback and played Stone_Hard_Walk; the other Base classes stay static-only";

const levelInfoBaseActor = "LevelInfo";
const terrainBaseActor = "TerrainInfo";
export const defaultPhysicsVolume: FootstepPhysicsVolume = { name: "DefaultPhysicsVolume", water: false, stepVolume: false, stepSoundId: null };

const moveByteOfGait: Readonly<Record<FootstepGait, number>> = { walk: 0, run: 1 };

const inheritedNullStepSoundBase = (actor: string): FootstepBase => ({ kind: "actor", actor, stepSounds: null });

export type FootstepMeshStepSoundSource = ((placementId: string) => FootstepMeshStepSounds | null) | null;

export function footstepBaseOfFloor(floor: MovementStandingFloor | null, meshStepSounds: FootstepMeshStepSoundSource): FootstepBase {
  if (floor === null) return { kind: "none" };
  const primitive = floor.primitive;
  switch (primitive.kind) {
    case "bsp-tree": return inheritedNullStepSoundBase(levelInfoBaseActor);
    case "terrain": return { kind: "terrain", actor: terrainBaseActor };
    case "static-mesh":
    case "cross-tile-static": {
      const actor = floor.placementId ?? `${primitive.tileId} export ${primitive.exportIndex}`;
      if (floor.placementId === null) return { kind: "unresolved", actor, gap: footstepContextGaps.staticMeshPlacementUnresolved };
      if (meshStepSounds === null) return { kind: "unresolved", actor, gap: footstepContextGaps.placementStepSoundsUnavailable };
      return { kind: "actor", actor, stepSounds: meshStepSounds(floor.placementId) };
    }
    case "volume": return inheritedNullStepSoundBase(`${primitive.tileId} volume export ${primitive.exportIndex}`);
    case "mover": return inheritedNullStepSoundBase(`${primitive.tileId} mover export ${primitive.exportIndex}`);
    case "pawn": return inheritedNullStepSoundBase(`pawn ${primitive.pawnIndex}`);
  }
}

export function footstepPhysicsVolumeAt(world: CollisionWorld, point: Vector3, rules: MovementNativeRules): FootstepPhysicsVolume {
  const governing = governingPhysicsVolume(volumesContaining(world, point, rules));
  if (governing === null) return defaultPhysicsVolume;
  return { name: `${governing.tileId} volume export ${governing.volume.exportIndex}`, water: governing.volume.water, stepVolume: null, stepSoundId: null };
}

export interface FootstepPawnGroundInputs {
  readonly floor: MovementStandingFloor | null;
  readonly location: Vector3;
  readonly collisionHeight: number;
  readonly meshStepSounds: FootstepMeshStepSoundSource;
  readonly world: CollisionWorld;
  readonly rules: MovementNativeRules;
}

export interface FootstepPawnContextInputs extends FootstepPawnGroundInputs {
  readonly gait: FootstepGait;
  readonly isLocalPawn: boolean;
}

export type FootstepPawnGround = Pick<FootstepNotifyContext, "base" | "footVolume" | "bodyVolume">;

export interface LocalFootstepGroundReading extends FootstepPawnGround {
  readonly servedGait: FootstepGait | null;
}

const stepSoundNamesNotLoaded = () => null;
const unresolvedBasePhysicsVolume: FootstepPhysicsVolume = { name: "Base.PhysicsVolume (attachment bone and base mesh class unresolved)", water: null, stepVolume: null, stepSoundId: null };

export function footstepGroundOfPawn(inputs: FootstepPawnGroundInputs): FootstepPawnGround {
  const { location } = inputs;
  const samplesPoints = physicsVolumeQueryOf(inputs.floor).kind === "point-sample";
  return {
    base: footstepBaseOfFloor(inputs.floor, inputs.meshStepSounds),
    footVolume: samplesPoints
      ? footstepPhysicsVolumeAt(inputs.world, { x: location.x, y: location.y, z: location.z - inputs.collisionHeight }, inputs.rules) : unresolvedBasePhysicsVolume,
    bodyVolume: samplesPoints ? footstepPhysicsVolumeAt(inputs.world, location, inputs.rules) : unresolvedBasePhysicsVolume,
  };
}

export function footstepNotifyContextOfPawn(inputs: FootstepPawnContextInputs): FootstepNotifyContext {
  return {
    moveByte: moveByteOfGait[inputs.gait],
    boots: null,
    ...footstepGroundOfPawn(inputs),
    decoGrassCount: null,
    isLocalPawn: inputs.isLocalPawn,
    stepSoundNames: stepSoundNamesNotLoaded,
  };
}
