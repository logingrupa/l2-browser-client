import type { Scene } from "@babylonjs/core/scene";
import { celestialActorTick, type CelestialActorBody, type CelestialActorTickResult } from "../../environment/model/celestialActorTick";
import {
  actorAmbientColour, bspAmbientColour, environmentLightPlane, environmentScale, skyBoxColour, skyLayerColour, staticMeshAmbientColour, terrainAmbientColour,
  type ActorAmbientResult, type BspAmbientResult, type EnvironmentResult, type SkyColourResult, type StaticMeshAmbientResult,
  type TerrainAmbientResult,
} from "../../environment/model/nativeEnvironmentColours";
import type { NativePlane } from "../../environment/model/nativePlane";
import type { NativeEnvironmentTables } from "../../environment/model/nativeEnvironmentTypeTables";
import {
  createNativeEnvironmentManager, type NativeEnvironmentBlend, type NativeEnvironmentManager, type NativeEnvironmentSnapshot,
} from "../../environment/model/nativeEnvironmentManager";
import type { NativeHourSource, ReadRealSeconds } from "../../environment/model/nativeTimeClock";
import type { RgbBytes, TimeScaleSample } from "../../environment/model/sampleNativeTimeTables";
import { moonAngles, sunAngles } from "../../environment/model/nativeSunMoonDirection";
import type { Vector3 } from "../../shared/math/vector3";
import type { DistanceFogTuple, NativeTimeTablesExport, SkyEnvironmentBinding } from "../../environment/parseNativeTimeTables";
import type { EnvironmentFogRanges } from "../../materials/ue2/model/fog";
import type { WorldEntry } from "../../world/worldTypes";
import { createSceneScopedContext } from "../sceneScopedContext";
import { loadNativeTimeTables } from "./nativeEnvironmentTables";

export interface WorldEnvironmentSample {
  readonly hour: number;
  readonly hourSource: NativeHourSource;
  readonly oldType: number;
  readonly targetType: number;
  readonly weight: number;
}

export interface SkyEnvironmentColour extends SkyEnvironmentBinding {
  readonly colour: SkyColourResult;
}

export interface CelestialTickActor {
  readonly body: CelestialActorBody;
  readonly radius: number;
  readonly scaleProperty: number;
}

export interface CelestialTickRoster {
  readonly skyZoneLocation: Vector3;
  readonly actors: readonly CelestialTickActor[];
}

export interface WorldCelestialSample {
  readonly sunTheta: number;
  readonly moonTheta: number;
  readonly moonScale: TimeScaleSample;
  readonly ticks: readonly CelestialActorTickResult[];
}

export interface HourlyEnvironmentLighting {
  readonly hour: number;
  readonly terrainAmbient: TerrainAmbientResult;
  readonly terrainLight: EnvironmentResult<NativePlane>;
  readonly staticMeshAmbient: StaticMeshAmbientResult;
  readonly staticMeshLight: EnvironmentResult<NativePlane>;
  readonly actorAmbient: ActorAmbientResult;
  readonly bspAmbient: BspAmbientResult;
}

export interface RunningWorldTimeOfDay {
  readonly status: "running";
  readonly manager: NativeEnvironmentManager;
  readonly skyBindings: readonly SkyEnvironmentBinding[];
  readonly environmentTypes: readonly number[];
  readonly fogRanges: EnvironmentFogRanges;
  readonly fogSpeedSeconds: number;
  readonly waterVolumeFog: DistanceFogTuple;
  readonly tables: NativeEnvironmentTables;
  sample(): WorldEnvironmentSample;
  skyEnvironmentColours(): readonly SkyEnvironmentColour[];
  hazeColour(): SkyColourResult;
  celestial(roster: CelestialTickRoster): WorldCelestialSample;
  hourlyEnvironmentLighting(): HourlyEnvironmentLighting;
  actorAmbient(): ActorAmbientResult;
  dispose(): void;
}

export interface WorldTimeOfDayGap {
  readonly status: "gap";
  readonly reason: string;
  readonly detail: string;
}

export type WorldTimeOfDay = RunningWorldTimeOfDay | WorldTimeOfDayGap;

export type WorldTimeOfDayInspection =
  | { readonly status: "running"; readonly snapshot: NativeEnvironmentSnapshot; readonly environmentTypes: readonly number[];
      readonly skyEnvironmentColours: readonly SkyEnvironmentColour[]; readonly celestial: WorldCelestialSample }
  | WorldTimeOfDayGap;

const millisecondsPerSecond = 1000;
export const celestialRosterWithoutActors: CelestialTickRoster = { skyZoneLocation: { x: 0, y: 0, z: 0 }, actors: [] };
const worldTimeOfDayContexts = createSceneScopedContext<WorldTimeOfDay>("world time of day");
const worldTimeOfDayUnprovidedGap: WorldTimeOfDayGap = { status: "gap", reason: "environment-time-of-day-unprovided",
  detail: "No world time of day was provided for this scene." };

export function startWorldTimeOfDay(scene: Scene, timeTables: NativeTimeTablesExport, readRealSeconds: ReadRealSeconds): RunningWorldTimeOfDay {
  const { setup, subLightCount, tables, skyBindings, fogRanges, fogSpeedSeconds, waterVolumeFog } = timeTables;
  const manager = createNativeEnvironmentManager({ setup, loadedEnvironmentTypes: new Set(tables.keys()), readRealSeconds });
  const tick = scene.onBeforeRenderObservable.add(() => manager.tick(scene.getEngine().getDeltaTime() / millisecondsPerSecond));
  let disposed = false, hazeHour = 0, hazeBlend: NativeEnvironmentBlend | null = null, haze: SkyColourResult | null = null;
  return {
    status: "running", manager, skyBindings, fogRanges, fogSpeedSeconds, waterVolumeFog, tables, environmentTypes: [...tables.keys()].sort((first, second) => first - second),
    sample() {
      const snapshot = manager.snapshot();
      return { hour: snapshot.clock.hour, hourSource: snapshot.clock.hourSource, oldType: snapshot.oldType, targetType: snapshot.targetType, weight: snapshot.weight };
    },
    skyEnvironmentColours() {
      const hour = manager.hour(), blend = manager.blend();
      return skyBindings.map(binding => ({ ...binding, colour: binding.section === "SkyBoxColor"
        ? skyBoxColour(tables, blend, subLightCount, hour) : skyLayerColour(tables, blend, subLightCount, binding.section, hour) }));
    },
    hazeColour() {
      const hour = manager.hour(), blend = manager.blend();
      if (haze === null || hour !== hazeHour || blend !== hazeBlend) { hazeHour = hour; hazeBlend = blend; haze = skyLayerColour(tables, blend, subLightCount, "HazeringColor", hour); }
      return haze;
    },
    celestial({ skyZoneLocation, actors }) {
      const hour = manager.hour(), snapshot = manager.snapshot(), blend = manager.blend();
      const ticks = actors.map(({ body, radius, scaleProperty }) => celestialActorTick({ body, managerHour: hour, dayPart: snapshot.dayPart,
        phiDegrees: snapshot.celestialPhiDegrees, slopeDegrees: snapshot.slopeSunAngleDegrees, slopeSignFlipped: snapshot.frozen, radius, skyZoneLocation, scaleProperty,
        scaleAtHour: sampleHour => environmentScale(tables, blend, snapshot, body === "sun" ? "SunScale" : "MoonScale", sampleHour) }));
      return { sunTheta: sunAngles(hour, snapshot.celestialPhiDegrees).theta, moonTheta: moonAngles(hour, snapshot.celestialPhiDegrees).theta,
        moonScale: environmentScale(tables, blend, snapshot, "MoonScale", hour), ticks };
    },
    hourlyEnvironmentLighting() {
      const hour = manager.hour(), blend = manager.blend();
      return { hour,
        terrainAmbient: terrainAmbientColour(tables, blend, subLightCount, hour), terrainLight: environmentLightPlane(tables, blend, "HSVTerrainLight", hour),
        staticMeshAmbient: staticMeshAmbientColour(tables, blend, subLightCount, hour),
        staticMeshLight: environmentLightPlane(tables, blend, "HSVStaticMeshLight", hour),
        actorAmbient: actorAmbientColour(tables, blend, subLightCount, hour), bspAmbient: bspAmbientColour(tables, blend, subLightCount, hour) };
    },
    actorAmbient: () => actorAmbientColour(tables, manager.blend(), subLightCount, manager.hour()),
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.onBeforeRenderObservable.remove(tick);
    },
  };
}

export async function loadWorldTimeOfDay(scene: Scene, signal: AbortSignal, readRealSeconds: ReadRealSeconds): Promise<WorldTimeOfDay> {
  const loaded = await loadNativeTimeTables(signal);
  if (loaded.status === "gap") return loaded;
  return startWorldTimeOfDay(scene, loaded.timeTables, readRealSeconds);
}

const worldEntryTickSeconds = 0;

export function enterWorldTimeOfDay(timeOfDay: WorldTimeOfDay, worldEntry: WorldEntry): void {
  if (timeOfDay.status !== "running") return;
  if (worldEntry.serverGameMinutes !== null) timeOfDay.manager.receiveServerTime(worldEntry.serverGameMinutes);
  timeOfDay.manager.tick(worldEntryTickSeconds);
}

export function inspectWorldTimeOfDay(timeOfDay: WorldTimeOfDay): WorldTimeOfDayInspection {
  if (timeOfDay.status === "gap") return timeOfDay;
  return { status: "running", snapshot: timeOfDay.manager.snapshot(), environmentTypes: timeOfDay.environmentTypes,
    skyEnvironmentColours: timeOfDay.skyEnvironmentColours(), celestial: timeOfDay.celestial(celestialRosterWithoutActors) };
}

export function provideWorldTimeOfDay(scene: Scene, timeOfDay: WorldTimeOfDay): () => void {
  return worldTimeOfDayContexts.provide(scene, timeOfDay);
}

export function worldTimeOfDayFor(scene: Scene): WorldTimeOfDay {
  return worldTimeOfDayContexts.contextFor(scene) ?? worldTimeOfDayUnprovidedGap;
}
