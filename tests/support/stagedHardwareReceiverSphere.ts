import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { StaticMeshHardwareReceiver, StaticMeshHardwareReceivers } from "../../src/scene/world/lighting/decodeStaticMeshHardwareReceivers";
import type { StagedLightingInput } from "../../src/scene/world/lighting/stagedLightingInput";

export function stagedHardwareReceiverSphere(exportIndex: number, center: NativeVector3, radius: number,
  unresolvedExportIndex: number | null = null): StagedLightingInput<StaticMeshHardwareReceivers> {
  const receiver: StaticMeshHardwareReceiver = { drawType: 8, maxLights: 0, localToWorld: new Float32Array(16), sphere: [...center, radius], leaves: new Int32Array(0),
    flags: { static: true, specialLit: false, staticLighting: false, useDynamicLights: false, unlitCheck: false, lightChanged: false, culledSunlight: false } };
  const receivers = new Map<number, StaticMeshHardwareReceiver | null>([[exportIndex, receiver]]);
  if (unresolvedExportIndex !== null) receivers.set(unresolvedExportIndex, null);
  return { status: "staged", value: { receivers, leafLights: () => new Int32Array(0), leafCount: 0 } };
}
