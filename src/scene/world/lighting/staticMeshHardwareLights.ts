import { resolvedResult } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { rotatorVector } from "../../../environment/model/lightmapRebuild/rotatorVector";
import { worldLightRadius } from "../../../environment/model/lightmapRebuild/worldLightRadius";
import type { GatheredHardwareLight } from "../../../environment/model/staticMeshHardwareLightGather";
import type { HardwareLightImportanceSource } from "../../../environment/model/staticMeshHardwareLightImportance";
import type { HardwareLightAdmissionFlags } from "../../../environment/model/staticMeshHardwareLightSelection";
import type { TileLightActorRecord } from "./lightmapRebuildActors";
import { allFieldsResolved, readBooleanField, readByteField, readNumberField, readRotatorField, readVectorField, type RebuildFieldResult } from "./rebuildFieldReaders";
import { dynamicLightCacheFlags } from "./staticMeshLightCacheGate";

export interface StaticMeshHardwareLight extends GatheredHardwareLight, HardwareLightImportanceSource, HardwareLightAdmissionFlags {
  readonly lightType: number;
  readonly actor: TileLightActorRecord;
}

export interface ScoredStaticMeshHardwareLight extends StaticMeshHardwareLight {
  readonly score: number;
}

const switchedOffLightType = 0;

function hardwareLightOf(actor: TileLightActorRecord): RebuildFieldResult<StaticMeshHardwareLight> {
  const owner = { fields: actor.fields, reasonPrefix: "static-mesh-hardware-light", label: `light ${actor.object}` };
  const read = allFieldsResolved({ effect: readByteField(owner, "LightEffect"), lightType: readByteField(owner, "LightType"), position: readVectorField(owner, "Location"),
    lightRadius: readNumberField(owner, "LightRadius"), brightness: readNumberField(owner, "LightBrightness"), cone: readByteField(owner, "LightCone"),
    rotation: readRotatorField(owner, "Rotation"), specialLit: readBooleanField(owner, "bSpecialLit") });
  if (read.status !== "resolved") return read;
  const flags = dynamicLightCacheFlags(owner);
  if (flags.status !== "resolved") return flags;
  const { effect, lightType, position, lightRadius, brightness, cone, rotation, specialLit } = read.value;
  const direction: NativeVector3 = rotatorVector(rotation);
  return resolvedResult({ exportIndex: actor.exportIndex, actor, effect, lightType, position, direction, radius: worldLightRadius(lightRadius), brightness, cone, specialLit,
    ...flags.value });
}

export function resolveStaticMeshHardwareLights(actors: readonly TileLightActorRecord[]): ReadonlyMap<number, RebuildFieldResult<StaticMeshHardwareLight>> {
  return new Map(actors.map(actor => [actor.exportIndex, hardwareLightOf(actor)]));
}

export function isSeededDynamicLight(light: StaticMeshHardwareLight): boolean {
  return light.lightType !== switchedOffLightType && (light.dynamicFlag || light.changedFlag);
}
