import {
  createColdFogTransitionState, seedFogTransitionColourFromTarget, setFogTransitionColourTarget, setFogTransitionDuration, setFogTransitionRangeTarget,
  setFogTransitionRgbTarget, snapshotFogTransition, updateFogTransition, type FogTransitionState,
} from "../../environment/model/fogTransition";
import type { BgraBytes } from "../../environment/model/nativeColourBytes";
import type { RgbBytes } from "../../environment/model/sampleNativeTimeTables";
import type { EnvironmentFogPresetRange } from "../../materials/ue2/model/fog";
import type { ZoneFogBlendTime } from "./lighting/tileLightingRecords";

export type FogTransitionRestartDuration = "FogSpeed" | "DistanceFogBlendTime" | "fog-zone-blend-time-unstaged";

export type CameraFogTransitionRoute = "local-list" | "empty-list" | "entry-map-bypass";

export interface ZoneFogTarget {
  readonly colourBgra: BgraBytes;
  readonly startSourceUnits: number;
  readonly endSourceUnits: number;
}

export interface EmptyListZone {
  readonly terrainZone: boolean;
  readonly distanceFog: boolean;
  readonly target: ZoneFogTarget | null;
  readonly blendTime: ZoneFogBlendTime;
}

export interface CameraFogTransitionInspection {
  readonly state: FogTransitionState;
  readonly route: CameraFogTransitionRoute | null;
  readonly fogSpeedSeconds: number;
  readonly preset: EnvironmentFogPresetRange;
  readonly previousLocal: boolean;
  readonly previousTerrainZone: boolean;
  readonly terrainHazeSeen: boolean;
  readonly lastRestart: FogTransitionRestartDuration | null;
}

export interface CameraFogTransition {
  readonly state: FogTransitionState;
  advanceLocalList(startSourceUnits: number, endSourceUnits: number, colourBgra: BgraBytes, deltaSeconds: number): void;
  advanceEmptyList(zone: EmptyListZone, hazeRgb: RgbBytes | null, deltaSeconds: number): string | null;
  bypassEmptyListUpdates(): void;
  inspection(): CameraFogTransitionInspection;
}

export function createCameraFogTransition(preset: EnvironmentFogPresetRange, fogSpeedSeconds: number): CameraFogTransition {
  const state = createColdFogTransitionState(preset.startSourceUnits, preset.endSourceUnits, fogSpeedSeconds);
  let route: CameraFogTransitionRoute | null = null, lastRestart: FogTransitionRestartDuration | null = null;
  let previousLocal = false, previousTerrainZone = false, terrainHazeSeen = false;
  const restart = (seconds: number, duration: FogTransitionRestartDuration) => {
    setFogTransitionDuration(state, seconds);
    snapshotFogTransition(state);
    lastRestart = duration;
  };
  const restartFromZone = (blendTime: ZoneFogBlendTime): string | null => {
    if (blendTime.status === "staged") { restart(blendTime.seconds, "DistanceFogBlendTime"); return null; }
    restart(0, "fog-zone-blend-time-unstaged");
    return blendTime.reason;
  };
  return {
    state,
    advanceLocalList(startSourceUnits, endSourceUnits, colourBgra, deltaSeconds) {
      route = "local-list";
      setFogTransitionRangeTarget(state, startSourceUnits, endSourceUnits);
      setFogTransitionColourTarget(state, colourBgra);
      if (!previousLocal) restart(fogSpeedSeconds, "FogSpeed");
      updateFogTransition(state, deltaSeconds);
      previousLocal = true;
    },
    advanceEmptyList(zone, hazeRgb, deltaSeconds) {
      route = "empty-list";
      let gap: string | null = null;
      if (zone.terrainZone && hazeRgb !== null) {
        setFogTransitionRgbTarget(state, hazeRgb[0], hazeRgb[1], hazeRgb[2]);
        if (!terrainHazeSeen) { terrainHazeSeen = true; seedFogTransitionColourFromTarget(state); }
      }
      if (previousLocal || (zone.terrainZone && !previousTerrainZone)) {
        setFogTransitionRangeTarget(state, preset.startSourceUnits, preset.endSourceUnits);
        restart(fogSpeedSeconds, "FogSpeed");
      } else if (!zone.terrainZone && zone.distanceFog && zone.target !== null) {
        setFogTransitionColourTarget(state, zone.target.colourBgra);
        setFogTransitionRangeTarget(state, zone.target.startSourceUnits, zone.target.endSourceUnits);
        if (previousTerrainZone) gap = restartFromZone(zone.blendTime);
      }
      previousTerrainZone = zone.terrainZone;
      updateFogTransition(state, deltaSeconds);
      previousLocal = false;
      return gap;
    },
    bypassEmptyListUpdates() {
      route = "entry-map-bypass";
      previousLocal = false;
    },
    inspection: () => ({ state: structuredClone(state), route, fogSpeedSeconds, preset, previousLocal, previousTerrainZone, terrainHazeSeen, lastRestart }),
  };
}
