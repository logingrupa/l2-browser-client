import { describe, expect, it } from "vitest";
import { fillDirect3dDirectionalLightRecord, halfColourType } from "../../src/environment/model/direct3dLightRecordFill";
import type { DayPart } from "../../src/environment/model/nativeEnvironmentManager";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../src/environment/model/hardwareLightingEngineConstants";
import { resolveLightActorColour } from "../../src/scene/world/lighting/lightActorColour";
import { movableSunState } from "../../src/scene/world/lighting/movableSunState";
import { rebuildLevelBrightness, type RebuildLightEnvironment } from "../../src/scene/world/lighting/rebuildShadowLights";
import { staticMeshHardwareSunLight } from "../../src/scene/world/lighting/staticMeshHardwareSunUniforms";
import { movableSunHardwareLights, resolveWorldHardwareLights, worldHardwareLightReasons } from "../../src/scene/world/lighting/worldHardwareLights";
import { unresolvedFieldProvenance } from "../../src/scene/world/lighting/lightingFieldRecords";
import type { TileLightActorRecord } from "../../src/scene/world/lighting/lightmapRebuildActors";
import { rebuildEnvironmentAtHourSix } from "../support/lightmapRebuildFixture";
import { float32Hex, readMovableSunFixtures } from "../support/movableSunFixtures";
import { readStaticMeshHardwareLightingFixtures } from "../support/staticMeshHardwareLightingFixtures";

const { hours, liveHours, setup } = readMovableSunFixtures();
const hardware = readStaticMeshHardwareLightingFixtures();
const movableSunsOf = (lights: readonly TileLightActorRecord[]) => movableSunHardwareLights(lights, resolveWorldHardwareLights(lights));
const movableSuns = movableSunsOf(hardware.lights);
const sunActor = hardware.lights.find(light => light.exportIndex === 1)!;
const levelBrightnessResult = rebuildLevelBrightness(hardware.levelInfos);
if (levelBrightnessResult.status !== "resolved") throw new Error(levelBrightnessResult.reason);
const levelBrightness = levelBrightnessResult.value;
const middayDayPart: DayPart = 1;

const environmentAt = (hour: number, dayPart: DayPart): RebuildLightEnvironment => ({ ...rebuildEnvironmentAtHourSix, hour, dayPart,
  celestialPhiDegrees: setup.celestialPhiDegrees, slopeSunAngle: setup.slopeSunAngle });

function sunAt(hour: number, dayPart: DayPart) {
  const sun = staticMeshHardwareSunLight(movableSuns, levelBrightness, environmentAt(hour, dayPart));
  if (sun.status !== "resolved") throw new Error(sun.reason);
  return sun.value;
}

describe("hardware sun slot fill: SetLight 0x10024410 over FDynamicLight::Update dyn+0x38 and dyn+0x14 (RM-32)", () => {
  it("takes the one 20_20 NMovableSunLight, export 1", () => {
    expect(movableSuns.map(light => light.status === "resolved" ? light.value.exportIndex : light.reason)).toEqual([1]);
    expect(staticMeshHardwareSunLight([], levelBrightness, environmentAt(12, middayDayPart)))
      .toEqual({ status: "unresolved", reason: `${worldHardwareLightReasons.movableSunCountPrefix}0` });
  });

  it("counts an unresolved NMovableSunLight and names its own reason", () => {
    const unresolvedSun = { ...sunActor, fields: new Map([...sunActor.fields, ["Rotation", { value: null, provenance: unresolvedFieldProvenance }]]) };
    const lights = hardware.lights.map(light => light === sunActor ? unresolvedSun : light);
    const sun = staticMeshHardwareSunLight(movableSunsOf(lights), levelBrightness, environmentAt(12, middayDayPart));
    expect(sun).toEqual({ status: "unresolved", reason: "static-mesh-hardware-light-field-unresolved:Rotation" });
    expect(staticMeshHardwareSunLight(movableSunsOf([...lights, { ...sunActor, exportIndex: 9001 }]), levelBrightness, environmentAt(12, middayDayPart)))
      .toEqual({ status: "unresolved", reason: `${worldHardwareLightReasons.movableSunCountPrefix}2` });
  });

  it.each(hours.map(row => [row.hour, row] as const))("matches dyn+0x38, the direction and both D3D diffuses at hour %f", (_hour, row) => {
    const environment = environmentAt(row.hour, row.dayPart), sun = sunAt(row.hour, row.dayPart);
    const sunLight = movableSuns[0]!;
    if (sunLight.status !== "resolved") throw new Error(sunLight.reason);
    const colour = resolveLightActorColour({ fields: sunLight.value.actor.fields, reasonPrefix: "sun", label: "sun" }, sunLight.value.lightType, levelBrightness, environment);
    if (colour.status !== "resolved") throw new Error(colour.reason);
    expect(float32Hex(colour.value)).toBe(row.dyn38Hex);
    expect(float32Hex(colour.value)).toBe(row.getLightColorHex);
    expect(float32Hex(sun.record.direction)).toBe(row.directionHex);
    expect(float32Hex(sun.record.diffuse)).toBe(row.d3dDiffuseOverbrightHex);
    expect(float32Hex(fillDirect3dDirectionalLightRecord({ direction: sun.record.direction, colour: colour.value }, halfColourType, false).diffuse))
      .toBe(row.d3dDiffuseNormalHex);
  });

  it.each(liveHours.map(row => [row.run, row] as const))("binds the RM-28 %s sun record at its RM-32 live hour, direction from the same movableSunState", (_run, row) => {
    const sun = sunAt(row.hour, middayDayPart);
    expect([sun.exportIndex, sun.hour, sun.dayPart]).toEqual([1, row.hour, middayDayPart]);
    expect([sun.rotation.pitch, sun.rotation.yaw, sun.rotation.roll]).toEqual(row.rotation);
    expect(float32Hex(sun.record.direction)).toBe(row.directionHex);
    expect(Array.from(sun.record.direction)).toEqual(Array.from(movableSunState(environmentAt(row.hour, middayDayPart)).direction));
    expect(float32Hex(sun.record.diffuse)).toBe(row.d3dDiffuseHex);
  });

  it("fills with the captured RM-28 bOverbright, set on every captured SetLight call", () => {
    expect(HARDWARE_LIGHTING_ENGINE_CONSTANTS.capturedOverbrightLighting.value).toBe(true);
    expect(new Set(hardware.fill.map(fixture => fixture.lighting2X))).toEqual(new Set([1]));
  });
});
