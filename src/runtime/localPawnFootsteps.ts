import type { Scene } from "@babylonjs/core/scene";
import type { NativePlayerProfile } from "../assets/native/loadNativePlayerProfiles";
import type { WorldAudioMixer } from "../audio/WorldAudioMixer";
import type { FootstepGait } from "../audio/footstepSurfaces";
import type { FootstepNotifyContext } from "../audio/nativeFootstepNotifyRule";
import { createNativeFootstepPreview, NATIVE_FOOTSTEP_WORLD_DEFAULT, type NativeFootstepDefinition,
  type NativeFootstepPreview } from "../audio/nativeFootstepPreview";
import { registerNativeFootstepExplicitSounds } from "../audio/nativeFootstepExplicitSounds";
import type { EntityRegistry } from "../entities/EntityRegistry";
import type { CollisionWorld } from "../scene/world/movement/core/collisionWorld";
import { committedMovementRules } from "./committedMovementRules";
import { footstepGroundOfPawn, footstepNotifyContextOfPawn, type FootstepPawnGroundInputs, type LocalFootstepGroundReading } from "./footstepNotifyContext";
import { sampleFootstepSurfaceContact } from "./footstepSurfaceContact";
import type { NativeSliceAudio } from "./loadNativeSliceAudio";
import { localPawnLocationProvider, type LocalPawnLocation } from "./localPawnLocation";
import { servedFootstepGaitOf } from "./servedFootstepGait";
import type { WorldMovement } from "./worldMovementWiring";

const localPlayerId = "local-player";

export interface LocalPawnFootstepInputs {
  readonly scene: Scene;
  readonly playerProfile: Pick<NativePlayerProfile, "collisionHeight" | "sourceUnitsPerMetre">;
  readonly movement: Pick<WorldMovement, "pose" | "sourceCylinder" | "standingFloor">;
  readonly collisionWorld: CollisionWorld;
  readonly nativeAudio: Pick<NativeSliceAudio, "worldAudio" | "listenerFollowsLocalPawn">;
  readonly footstepDefinitions: readonly NativeFootstepDefinition[];
  readonly mixer: WorldAudioMixer;
  readonly appRand: () => number;
  readonly registry: () => EntityRegistry | undefined;
  readonly addRelease: (release: () => void) => void;
}

export interface LocalPawnFootsteps {
  readonly localPawn: LocalPawnLocation;
  readonly footsteps: NativeFootstepPreview;
  localSurfaceContact(): ReturnType<typeof sampleFootstepSurfaceContact>;
  localFootstepGround(): LocalFootstepGroundReading | null;
}

export function wireLocalPawnFootsteps(inputs: LocalPawnFootstepInputs): LocalPawnFootsteps {
  const { scene, playerProfile, movement, collisionWorld, nativeAudio, footstepDefinitions, mixer } = inputs;
  const playerCollisionHeightMetres = playerProfile.collisionHeight / playerProfile.sourceUnitsPerMetre;
  const localPawn = localPawnLocationProvider({ movementFeet: () => movement.pose(localPlayerId)?.feetPosition ?? null,
    entityFeet: () => inputs.registry()?.localPlayer?.position ?? null, collisionHeightMetres: playerCollisionHeightMetres });
  const localFootstepGroundInputs = (): FootstepPawnGroundInputs | null => {
    const cylinder = movement.sourceCylinder(localPlayerId);
    if (cylinder === null) return null;
    const placementSounds = nativeAudio.worldAudio.footstepPlacementSounds;
    return { floor: movement.standingFloor(localPlayerId), location: cylinder.location, collisionHeight: playerProfile.collisionHeight,
      meshStepSounds: placementSounds ? placementId => placementSounds.meshStepSounds(placementId) : null,
      world: collisionWorld, rules: committedMovementRules };
  };
  const localFootstepContext = (gait: FootstepGait): FootstepNotifyContext | null => {
    const groundInputs = localFootstepGroundInputs();
    return groundInputs === null ? null : footstepNotifyContextOfPawn({ ...groundInputs, gait, isLocalPawn: true });
  };
  const entityVector = (id: string): [number, number, number] | null => {
    const position = inputs.registry()?.entity(id)?.position;
    return position ? [position.x, position.y, position.z] : null;
  };
  const servedFootstepGait = servedFootstepGaitOf(entityId => inputs.registry()?.entity(entityId) ?? null);
  const footstepExplicitSounds = registerNativeFootstepExplicitSounds(footstepDefinitions, mixer);
  inputs.addRelease(() => footstepExplicitSounds.release());
  const footsteps = createNativeFootstepPreview(footstepDefinitions, mixer, {
    notifyContext: (owner, gait) => owner === localPlayerId ? localFootstepContext(gait) : null,
    soundKey: soundName => footstepExplicitSounds.registeredKeyOf(soundName) ?? nativeAudio.worldAudio.footstepPlacementSounds?.registeredKeyOf(soundName) ?? null,
    gait: servedFootstepGait,
    appRand: inputs.appRand,
    spatial: { position: entityVector, listener: () => nativeAudio.listenerFollowsLocalPawn() ? entityVector(localPlayerId) : null,
      sourceUnitsPerMetre: playerProfile.sourceUnitsPerMetre },
    initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT,
  });
  inputs.addRelease(() => footsteps.dispose());
  return {
    localPawn, footsteps,
    localSurfaceContact: () => sampleFootstepSurfaceContact(scene, localPawn.feet(), playerCollisionHeightMetres),
    localFootstepGround() {
      const groundInputs = localFootstepGroundInputs();
      return groundInputs === null ? null : { ...footstepGroundOfPawn(groundInputs), servedGait: servedFootstepGait(localPlayerId) };
    },
  };
}
