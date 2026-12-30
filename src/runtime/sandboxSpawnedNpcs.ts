import type { SandboxSpawnedNpcs } from "../ui/devSheet/sandboxPickerHost";
import type { SpawnedPawnLocomotion } from "./spawnedPawnLocomotion";
import { spawnedPawnVariables } from "./spawnedPawnLocomotionVariables";

export function createSandboxSpawnedNpcs(spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">): SandboxSpawnedNpcs {
  return {
    entityIds: () => spawnedPawnLocomotion.inspection().flatMap(spawned => spawned.pawn === "npc" ? [spawned.entityId] : []),
    variables: entityId => spawnedPawnVariables(spawnedPawnLocomotion, entityId, "npc"),
  };
}
