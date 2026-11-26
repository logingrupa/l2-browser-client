import { renderDataAmbient } from "../../../environment/model/meshLightingTerms";
import type { BgraBytes } from "../../../environment/model/nativeColourBytes";
import { combinedSkeletalRenderSphere } from "../../../environment/model/skeletalReceiverSphere";
import type { NativePlane } from "../../../environment/model/nativePlane";
import { boxLeaves, unionNativeBoxes, type NativeBox } from "../bspVisibility/core/boxLeaves";
import type { ZoneAmbients } from "./decodeStaticMeshActorAmbients";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { SkeletalWorldRenderPrimitive } from "./skinnedActorLightingProfile";
import type { TilePartitionNodes } from "./tileLightingVisibility";

export interface SkinnedActorRenderData {
  readonly box: NativeBox;
  readonly sphere: NativePlane;
  readonly leaves: readonly number[];
  readonly touchedZones: readonly number[];
  readonly sunAffect: boolean;
  readonly cachedAmbient: BgraBytes;
}

export const skinnedActorRenderDataReasons = {
  zoneAmbientAbsentPrefix: "actor-touched-zone-ambient-absent:",
} as const;

const sameBox = (left: NativeBox, right: NativeBox) => left.every((value, index) => value === right[index]);

export function skinnedActorRenderData(previous: SkinnedActorRenderData | null, primitives: readonly SkeletalWorldRenderPrimitive[], nodes: TilePartitionNodes,
  zoneAmbients: ZoneAmbients, ambientGlow: number, levelSeconds: number): RebuildFieldResult<SkinnedActorRenderData> {
  const box = unionNativeBoxes(primitives.map(primitive => primitive.box));
  if (previous !== null && sameBox(previous.box, box)) return { status: "resolved", value: previous };
  const leaves = boxLeaves(nodes, box);
  const touchedZones = [...new Set(leaves.map(leaf => nodes.leafZone[leaf]!))];
  const vectors: NativePlane[] = [];
  let sunAffect = false;
  for (const zone of touchedZones) {
    const ambient = zoneAmbients.get(zone);
    if (ambient === undefined) return { status: "unresolved", reason: `${skinnedActorRenderDataReasons.zoneAmbientAbsentPrefix}${zone}` };
    if (ambient.status !== "resolved") return ambient;
    vectors.push(ambient.value.ambientVector);
    sunAffect ||= ambient.value.sunAffect;
  }
  const cachedAmbient = renderDataAmbient(vectors, ambientGlow, levelSeconds);
  if (cachedAmbient.status !== "resolved") return cachedAmbient;
  return { status: "resolved", value: { box, sphere: combinedSkeletalRenderSphere(primitives.map(primitive => primitive.sphere)), leaves, touchedZones, sunAffect,
    cachedAmbient: cachedAmbient.value } };
}
