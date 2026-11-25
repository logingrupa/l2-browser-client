import type { HourlyEnvironmentLighting } from "../worldTimeOfDay";
import type { StaticMeshHourlyLightingFrame } from "./bindStaticMeshLibraryMaterials";
import { staticMeshInstanceAmbient } from "./hourlyLightingTerms";
import { movableSunState } from "./movableSunState";
import type { RebuildLightEnvironment } from "./rebuildShadowLights";

export function staticMeshHourlyLightingFrame(environment: HourlyEnvironmentLighting, lightEnvironment: RebuildLightEnvironment): StaticMeshHourlyLightingFrame {
  const ambient = staticMeshInstanceAmbient(environment);
  if (ambient.status !== "resolved") return { status: "unresolved", reason: ambient.reason };
  if (environment.staticMeshLight.status !== "resolved") return { status: "unresolved", reason: environment.staticMeshLight.reason };
  const [x, y, z] = movableSunState(lightEnvironment).direction;
  return { status: "resolved", ambient: ambient.value, sun: { hour: environment.hour, lightDirection: { x, y, z }, staticSunPlane: environment.staticMeshLight.value },
    lightEnvironment };
}
