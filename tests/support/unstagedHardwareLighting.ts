import { createStaticMeshHardwareLighting, type StaticMeshHardwareLighting } from "../../src/scene/world/lighting/bindStaticMeshHardwareLighting";

export const unstagedHardwareLightingReason = "hourly-lighting-input-unstaged:SMHR.leafLightStart";

export function unstagedHardwareLighting(): StaticMeshHardwareLighting {
  return createStaticMeshHardwareLighting({ scene: { status: "unresolved", reason: unstagedHardwareLightingReason }, visibility: null,
    colourOf: () => ({ status: "unresolved", reason: unstagedHardwareLightingReason }), sunLight: () => ({ status: "unresolved", reason: unstagedHardwareLightingReason }) });
}
