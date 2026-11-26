import type { EnvironmentResult } from "../../environment/model/nativeEnvironmentColours";
import type { RgbBytes } from "../../environment/model/sampleNativeTimeTables";
import { FOG_CONSTANTS } from "../../materials/ue2/model/constants/fogConstants";
import { FOG_DISABLED, FOG_UNRESOLVED, FOG_ZONE_WITHOUT_FOG, type FogSourceName, type FogState } from "../../materials/ue2/model/fog";
import type { FogSourcePosition, WeightedFogInfo } from "../../shared/fogInfoHourlyColours";
import type { CameraFogTransition, CameraFogTransitionRoute } from "./cameraFogTransition";
import type { LocalFogListRanges } from "./viewFogLocalList";
import type { RetainedFogInfoList, ViewClearColour, ViewFogScene, ViewFogZone } from "./viewFogScene";

export interface SkySceneFog {
  readonly route: typeof FOG_CONSTANTS.skySceneRoute.value;
  readonly fog: FogState;
}

export type CameraEnvironmentRoute = CameraFogTransitionRoute | "unresolved";

export interface CameraEnvironment {
  readonly cameraZone: number;
  readonly route: CameraEnvironmentRoute;
  readonly fog: FogState;
  readonly skyFog: SkySceneFog;
  readonly retainedFogInfos: RetainedFogInfoList;
  readonly clearColour: ViewClearColour;
  readonly gaps: readonly string[];
}

export interface ViewFogSettings extends LocalFogListRanges {
  readonly entryMapMode: number;
  readonly viewportFogFlag: boolean;
}

export interface CameraEnvironmentFrameSources {
  readonly hour: number;
  readonly referencePawnSourcePosition: FogSourcePosition | null;
  readonly hazeColour: () => EnvironmentResult<RgbBytes, string>;
  readonly deltaSeconds: number;
}

export interface CameraEnvironmentEvaluator {
  readonly environment: CameraEnvironment;
  advance(scene: ViewFogScene, sources: CameraEnvironmentFrameSources): CameraEnvironment;
}

interface MutableCameraEnvironment {
  cameraZone: number;
  route: CameraEnvironmentRoute;
  fog: FogState;
  skyFog: SkySceneFog;
  retainedFogInfos: RetainedFogInfoList;
  clearColour: ViewClearColour;
  readonly gaps: string[];
}

interface ListedFogInfos {
  readonly status: "listed";
  hour: number;
  fogInfos: readonly WeightedFogInfo[];
}

export const cameraEnvironmentGaps = {
  cameraZoneUnknown: "camera-zone-unknown",
  fogInfoReferencePawnAbsent: "fog-info-reference-pawn-absent",
  fogInfoListOrderAssumed: "fog-info-list-order-assumed",
  viewZoneCurrentLevelUnported: "fog-view-zone-current-level-unported",
  volumeQueryUnbound: "camera-volume-query-unbound",
  waterVolumeUnlinked: "lighting-water-volume-unlinked",
} as const;

const noCameraZone = -1;
const noRetainedFogInfos: readonly WeightedFogInfo[] = [];
const byteMaximum = 255;
const unknownZoneClear: ViewClearColour = { status: "unresolved", reason: cameraEnvironmentGaps.cameraZoneUnknown };
const pawnAbsentRetained: RetainedFogInfoList = { status: "unresolved", reason: cameraEnvironmentGaps.fogInfoReferencePawnAbsent };
const skySceneFogOf = (fog: FogState): SkySceneFog => ({ route: FOG_CONSTANTS.skySceneRoute.value, fog });

export function createCameraEnvironmentEvaluator(transition: CameraFogTransition, settings: ViewFogSettings): CameraEnvironmentEvaluator {
  const listed: ListedFogInfos = { status: "listed", hour: 0, fogInfos: noRetainedFogInfos };
  const environment: MutableCameraEnvironment = { cameraZone: noCameraZone, route: "unresolved", fog: FOG_DISABLED, skyFog: skySceneFogOf(FOG_DISABLED),
    retainedFogInfos: listed, clearColour: unknownZoneClear, gaps: [] };
  let unlistedZone = noCameraZone, unlistedZoneReason = "", unlistedZoneClear = unknownZoneClear, hazeReason = "", hazeGap = "";
  const publishFog = (fog: FogState) => {
    if (fog === environment.fog) return;
    environment.fog = fog;
    environment.skyFog = skySceneFogOf(fog);
  };
  const publishTransitionFog = (source: FogSourceName) => {
    const { colourBgra, start, end } = transition.state, current = environment.fog;
    const red = colourBgra[2] / byteMaximum, green = colourBgra[1] / byteMaximum, blue = colourBgra[0] / byteMaximum;
    if (current.enabled && current.source === source && current.colour[0] === red && current.colour[1] === green && current.colour[2] === blue
      && current.startSourceUnits === start && current.endSourceUnits === end) return;
    publishFog({ enabled: true, source, colour: [red, green, blue], startSourceUnits: start, endSourceUnits: end });
  };
  const unresolved = (fog: FogState = FOG_UNRESOLVED) => { environment.route = "unresolved"; publishFog(fog); return environment; };
  const unlistedZoneGap = (cameraZone: number) => {
    if (unlistedZone !== cameraZone) {
      unlistedZone = cameraZone;
      unlistedZoneReason = `lighting-zone-unlisted:${cameraZone}`;
      unlistedZoneClear = { status: "unresolved", reason: unlistedZoneReason };
    }
    return unlistedZoneReason;
  };
  const hazeGapOf = (reason: string) => {
    if (hazeReason !== reason) { hazeReason = reason; hazeGap = `fog-terrain-zone-haze-unresolved:${reason}`; }
    return hazeGap;
  };
  const advanceEmptyList = (viewZone: ViewFogZone, sources: CameraEnvironmentFrameSources): CameraEnvironment | FogSourceName => {
    const zone = viewZone.emptyListZone;
    if (zone === null) { environment.gaps.push(viewZone.terrainFlagUnresolvedReason); return unresolved(); }
    if (!zone.terrainZone && zone.distanceFog && zone.target === null) return unresolved();
    let hazeRgb: RgbBytes | null = null;
    if (zone.terrainZone) {
      const haze = sources.hazeColour();
      if (haze.status !== "resolved") { environment.gaps.push(hazeGapOf(haze.reason)); return unresolved(); }
      hazeRgb = haze.value;
    }
    const gap = transition.advanceEmptyList(zone, hazeRgb, sources.deltaSeconds);
    if (gap !== null) environment.gaps.push(gap);
    environment.route = "empty-list";
    return zone.terrainZone ? "terrain-zone-environment" : "camera-zone";
  };
  return {
    environment,
    advance(scene, sources) {
      const gaps = environment.gaps;
      gaps.length = 0;
      gaps.push(cameraEnvironmentGaps.volumeQueryUnbound);
      if (scene.registeredTileIds.length > 1) gaps.push(cameraEnvironmentGaps.viewZoneCurrentLevelUnported);
      if (scene.waterVolumeCount > 0) gaps.push(cameraEnvironmentGaps.waterVolumeUnlinked);
      for (const reason of scene.unresolvedFogInfoReasons) gaps.push(reason);
      const cameraZone = scene.visibility?.frame()?.cameraZone ?? noCameraZone;
      const viewZone = cameraZone === noCameraZone ? undefined : scene.zonesByIndex.get(cameraZone);
      environment.cameraZone = cameraZone;
      if (cameraZone === noCameraZone) { gaps.push(cameraEnvironmentGaps.cameraZoneUnknown); environment.clearColour = unknownZoneClear; }
      else if (viewZone === undefined) { gaps.push(unlistedZoneGap(cameraZone)); environment.clearColour = unlistedZoneClear; }
      else environment.clearColour = viewZone.clearColour;
      const pawn = sources.referencePawnSourcePosition;
      const hasFogInfos = scene.localList.fogInfos.length > 0 || scene.firstUnresolvedFogInfo !== null;
      const list = hasFogInfos && pawn !== null ? scene.localList.evaluate(pawn, sources.hour, settings) : null;
      listed.hour = sources.hour;
      listed.fogInfos = list?.retained ?? noRetainedFogInfos;
      if (hasFogInfos && pawn === null) { gaps.push(cameraEnvironmentGaps.fogInfoReferencePawnAbsent); environment.retainedFogInfos = pawnAbsentRetained; }
      else environment.retainedFogInfos = scene.firstUnresolvedFogInfo ?? listed;
      if (list?.orderCanChangeResult === true) gaps.push(cameraEnvironmentGaps.fogInfoListOrderAssumed);
      if (viewZone === undefined) return unresolved(FOG_DISABLED);
      const { zone } = viewZone, zoneFog = zone.fog;
      if (zone.unresolvedReason !== null) gaps.push(zone.unresolvedReason);
      if (zoneFog === null || (hasFogInfos && pawn === null)) return unresolved();
      let source: FogSourceName;
      if (list !== null && list.retained.length > 0) {
        transition.advanceLocalList(list.startSourceUnits, list.endSourceUnits, list.colourBgra, sources.deltaSeconds);
        environment.route = "local-list";
        source = "local-fog-list";
      } else if (settings.entryMapMode === 0) {
        const emptyListSource = advanceEmptyList(viewZone, sources);
        if (typeof emptyListSource !== "string") return emptyListSource;
        source = emptyListSource;
      } else {
        transition.bypassEmptyListUpdates();
        environment.route = "entry-map-bypass";
        if (!zoneFog.distanceFog || !settings.viewportFogFlag) publishFog(FOG_ZONE_WITHOUT_FOG);
        else if (viewZone.zoneTupleFog !== null) publishFog(viewZone.zoneTupleFog);
        else { if (zone.unresolvedReason === null) gaps.push(viewZone.zoneTupleUnstagedReason); publishFog(FOG_UNRESOLVED); }
        return environment;
      }
      if (zoneFog.distanceFog && settings.viewportFogFlag) publishTransitionFog(source);
      else publishFog(FOG_ZONE_WITHOUT_FOG);
      return environment;
    },
  };
}
