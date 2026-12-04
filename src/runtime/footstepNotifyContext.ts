import type { Vector3 } from "../shared/math/vector3";
import type { CollisionWorld } from "../scene/world/movement/core/collisionWorld";
import type { MovementNativeRules } from "../scene/world/movement/core/movementRules";
import { governingPhysicsVolume, volumesContaining } from "../scene/world/movement/core/volumeContainment";
import type {
  FootstepBase, FootstepMeshStepSounds, FootstepNotifyContext, FootstepPhysicsVolume,
} from "../audio/nativeFootstepNotifyRule";
import type { FootstepGait } from "../audio/footstepSurfaces";
import type { MovementStandingFloor } from "./worldMovementWiring";

export const footstepContextGaps = {
  baseClassStepSoundUnresolved: "base-class-step-sound-unresolved",
  staticMeshPlacementUnresolved: "static-mesh-placement-unresolved",
  placementStepSoundsUnavailable: "placement-step-sounds-unavailable",
} as const;

const levelInfoBaseActor = "LevelInfo";
const terrainBaseActor = "TerrainInfo";
export const defaultPhysicsVolume: FootstepPhysicsVolume = { name: "DefaultPhysicsVolume", water: false, stepVolume: false, stepSoundId: null };

const moveByteOfGait: Readonly<Record<FootstepGait, number>> = { walk: 0, run: 1 };

export type FootstepMeshStepSoundSource = ((placementId: string) => FootstepMeshStepSounds | null) | null;

export function footstepBaseOfFloor(floor: MovementStandingFloor | null, meshStepSounds: FootstepMeshStepSoundSource): FootstepBase {
  if (floor === null) return { kind: "none" };
  const primitive = floor.primitive;
  switch (primitive.kind) {
    case "bsp-tree": return { kind: "actor", actor: levelInfoBaseActor, stepSounds: null };
    case "terrain": return { kind: "terrain", actor: terrainBaseActor };
    case "static-mesh":
    case "cross-tile-static": {
      const actor = floor.placementId ?? `${primitive.tileId} export ${primitive.exportIndex}`;
      if (floor.placementId === null) return { kind: "unresolved", actor, gap: footstepContextGaps.staticMeshPlacementUnresolved };
      if (meshStepSounds === null) return { kind: "unresolved", actor, gap: footstepContextGaps.placementStepSoundsUnavailable };
      return { kind: "actor", actor, stepSounds: meshStepSounds(floor.placementId) };
    }
    case "volume": return { kind: "unresolved", actor: `${primitive.tileId} volume export ${primitive.exportIndex}`, gap: footstepContextGaps.baseClassStepSoundUnresolved };
    case "mover": return { kind: "unresolved", actor: `${primitive.tileId} mover export ${primitive.exportIndex}`, gap: footstepContextGaps.baseClassStepSoundUnresolved };
    case "pawn": return { kind: "unresolved", actor: `pawn ${primitive.pawnIndex}`, gap: footstepContextGaps.baseClassStepSoundUnresolved };
  }
}

export function footstepPhysicsVolumeAt(world: CollisionWorld, point: Vector3, rules: MovementNativeRules): FootstepPhysicsVolume {
  const governing = governingPhysicsVolume(volumesContaining(world, point, rules));
  if (governing === null) return defaultPhysicsVolume;
  return { name: `${governing.tileId} volume export ${governing.volume.exportIndex}`, water: governing.volume.water, stepVolume: null, stepSoundId: null };
}

export interface FootstepPawnContextInputs {
  readonly gait: FootstepGait;
  readonly floor: MovementStandingFloor | null;
  readonly location: Vector3;
  readonly collisionHeight: number;
  readonly isLocalPawn: boolean;
  readonly meshStepSounds: FootstepMeshStepSoundSource;
  readonly world: CollisionWorld;
  readonly rules: MovementNativeRules;
}

const stepSoundNamesNotLoaded = () => null;

export function footstepNotifyContextOfPawn(inputs: FootstepPawnContextInputs): FootstepNotifyContext {
  const { location } = inputs;
  return {
    moveByte: moveByteOfGait[inputs.gait],
    boots: null,
    base: footstepBaseOfFloor(inputs.floor, inputs.meshStepSounds),
    footVolume: footstepPhysicsVolumeAt(inputs.world, { x: location.x, y: location.y, z: location.z - inputs.collisionHeight }, inputs.rules),
    bodyVolume: footstepPhysicsVolumeAt(inputs.world, location, inputs.rules),
    decoGrassCount: null,
    isLocalPawn: inputs.isLocalPawn,
    stepSoundNames: stepSoundNamesNotLoaded,
  };
}
