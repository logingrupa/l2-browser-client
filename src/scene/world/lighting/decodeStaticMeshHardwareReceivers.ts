import type { NativePlane } from "../../../environment/model/nativePlane";
import type { TypedPayload } from "../../../shared/typedPayload";
import { requireLightingInput, requireLightingPrefixStarts } from "./stagedLightingInput";

export interface StaticMeshHardwareReceiverFlags {
  readonly static: boolean;
  readonly specialLit: boolean;
  readonly staticLighting: boolean;
  readonly useDynamicLights: boolean;
  readonly unlitCheck: boolean;
  readonly lightChanged: boolean;
  readonly culledSunlight: boolean;
}

export interface StaticMeshHardwareReceiver {
  readonly drawType: number;
  readonly maxLights: number;
  readonly flags: StaticMeshHardwareReceiverFlags;
  readonly localToWorld: Float32Array;
  readonly sphere: NativePlane;
  readonly leaves: Int32Array;
}

export interface StaticMeshHardwareReceivers {
  readonly receivers: ReadonlyMap<number, StaticMeshHardwareReceiver | null>;
  leafLights(leaf: number): Int32Array;
  readonly leafCount: number;
}

export const staticMeshHardwareReceiverArrayNames = ["SMHR.leafLightStart", "SMHR.leafLight", "SMHR.actorExportIndex", "SMHR.resolved", "SMHR.drawType",
  "SMHR.maxLights", "SMHR.flags", "SMHR.localToWorld", "SMHR.sphere", "SMHR.leafStart", "SMHR.leaf"] as const;

export const staticMeshHardwareReceiverFlagBits = { static: 1, specialLit: 2, staticLighting: 4, useDynamicLights: 8, unlitCheck: 16, lightChanged: 32, culledSunlight: 64 } as const;
const allReceiverFlagBits = Object.values(staticMeshHardwareReceiverFlagBits).reduce((bits, bit) => bits | bit, 0);
const localToWorldComponents = 16;
const sphereComponents = 4;
const byteMaximum = 0xff;

function receiverFlags(bits: number): StaticMeshHardwareReceiverFlags {
  return { static: (bits & staticMeshHardwareReceiverFlagBits.static) !== 0, specialLit: (bits & staticMeshHardwareReceiverFlagBits.specialLit) !== 0,
    staticLighting: (bits & staticMeshHardwareReceiverFlagBits.staticLighting) !== 0, useDynamicLights: (bits & staticMeshHardwareReceiverFlagBits.useDynamicLights) !== 0,
    unlitCheck: (bits & staticMeshHardwareReceiverFlagBits.unlitCheck) !== 0, lightChanged: (bits & staticMeshHardwareReceiverFlagBits.lightChanged) !== 0,
    culledSunlight: (bits & staticMeshHardwareReceiverFlagBits.culledSunlight) !== 0 };
}

export function decodeStaticMeshHardwareReceivers(payload: TypedPayload): StaticMeshHardwareReceivers {
  const leafLightStart = payload.uint32("SMHR.leafLightStart"), leafLight = payload.int32("SMHR.leafLight");
  const actorExportIndex = payload.int32("SMHR.actorExportIndex"), resolved = payload.int32("SMHR.resolved"), drawType = payload.int32("SMHR.drawType");
  const maxLights = payload.int32("SMHR.maxLights"), flags = payload.uint32("SMHR.flags"), localToWorld = payload.float32("SMHR.localToWorld");
  const sphere = payload.float32("SMHR.sphere"), leafStart = payload.uint32("SMHR.leafStart"), leaf = payload.int32("SMHR.leaf");
  const leafCount = leafLightStart.length - 1, actorCount = actorExportIndex.length;
  requireLightingInput(leafCount >= 0, "SMHR.leafLightStart is empty.");
  requireLightingPrefixStarts("SMHR.leafLightStart", leafLightStart, leafCount, leafLight.length);
  requireLightingInput([resolved, drawType, maxLights, flags].every(values => values.length === actorCount) && localToWorld.length === actorCount * localToWorldComponents
    && sphere.length === actorCount * sphereComponents, "SMHR arrays disagree on the static mesh actor count.");
  requireLightingPrefixStarts("SMHR.leafStart", leafStart, actorCount, leaf.length);
  const leafOutside = leaf.findIndex(value => value < 0 || value >= leafCount);
  requireLightingInput(leafOutside === -1, `SMHR.leaf[${leafOutside}] = ${leaf[leafOutside]} is not one of the ${leafCount} leaves.`);
  const lightOutside = leafLight.findIndex(value => value <= 0);
  requireLightingInput(lightOutside === -1, `SMHR.leafLight[${lightOutside}] = ${leafLight[lightOutside]} is not a map export.`);
  const receivers = new Map<number, StaticMeshHardwareReceiver | null>();
  for (let actor = 0; actor < actorCount; actor += 1) {
    const exportIndex = actorExportIndex[actor]!;
    requireLightingInput(!receivers.has(exportIndex), `static mesh actor ${exportIndex} has two SMHR rows.`);
    requireLightingInput(resolved[actor] === 0 || resolved[actor] === 1, `SMHR.resolved[${actor}] = ${resolved[actor]} is not 0 or 1.`);
    requireLightingInput((flags[actor]! & ~allReceiverFlagBits) === 0 && maxLights[actor]! >= 0 && maxLights[actor]! <= byteMaximum,
      `SMHR row of static mesh actor ${exportIndex} holds flags ${flags[actor]} and MaxLights ${maxLights[actor]}.`);
    const leaves = leaf.subarray(leafStart[actor]!, leafStart[actor + 1]!);
    if (resolved[actor] !== 1) {
      requireLightingInput(leaves.length === 0, `unresolved SMHR row of static mesh actor ${exportIndex} lists leaves.`);
      receivers.set(exportIndex, null);
      continue;
    }
    const sphereStart = actor * sphereComponents;
    const receiverSphere: NativePlane = [sphere[sphereStart]!, sphere[sphereStart + 1]!, sphere[sphereStart + 2]!, sphere[sphereStart + 3]!];
    requireLightingInput(receiverSphere.every(Number.isFinite) && receiverSphere[3] >= 0, `SMHR.sphere of static mesh actor ${exportIndex} is not a finite sphere.`);
    receivers.set(exportIndex, { drawType: drawType[actor]!, maxLights: maxLights[actor]!, flags: receiverFlags(flags[actor]!),
      localToWorld: localToWorld.subarray(actor * localToWorldComponents, (actor + 1) * localToWorldComponents), sphere: receiverSphere, leaves });
  }
  return { receivers, leafLights: leafIndex => leafLight.subarray(leafLightStart[leafIndex]!, leafLightStart[leafIndex + 1]!), leafCount };
}
