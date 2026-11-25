import { resolvedResult, type NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { rotatorVector } from "../../../environment/model/lightmapRebuild/rotatorVector";
import { worldLightRadius } from "../../../environment/model/lightmapRebuild/worldLightRadius";
import type { LightSampler } from "../../../environment/model/lightSampleIntensity";
import type { TileLightActorRecord } from "./lightmapRebuildActors";
import { isMovableSunLight, movableSunState, type MovableSunEnvironment } from "./movableSunState";
import { allFieldsResolved, readByteField, readNumberField, readRotatorField, readVectorField, type RebuildFieldOwner, type RebuildFieldResult } from "./rebuildFieldReaders";

export function lightActorDirection(actor: TileLightActorRecord, owner: RebuildFieldOwner, environment: MovableSunEnvironment): RebuildFieldResult<NativeVector3> {
  if (isMovableSunLight(actor)) return resolvedResult(movableSunState(environment).direction);
  const rotation = readRotatorField(owner, "Rotation");
  return rotation.status === "resolved" ? resolvedResult(rotatorVector(rotation.value)) : rotation;
}

export function resolveLightActorSampler(actor: TileLightActorRecord, owner: RebuildFieldOwner, effect: LightSampler["effect"], environment: MovableSunEnvironment):
  RebuildFieldResult<LightSampler> {
  if (effect === "sunlight") {
    const direction = lightActorDirection(actor, owner, environment);
    return direction.status === "resolved" ? resolvedResult({ effect, direction: direction.value }) : direction;
  }
  const placement = allFieldsResolved({ position: readVectorField(owner, "Location"), lightRadius: readNumberField(owner, "LightRadius") });
  if (placement.status !== "resolved") return placement;
  const position = placement.value.position, radius = worldLightRadius(placement.value.lightRadius);
  if (effect !== "spot") return resolvedResult({ effect, position, radius });
  const cone = readByteField(owner, "LightCone");
  if (cone.status !== "resolved") return cone;
  const direction = lightActorDirection(actor, owner, environment);
  return direction.status === "resolved" ? resolvedResult({ effect, position, radius, cone: cone.value, direction: direction.value }) : direction;
}
