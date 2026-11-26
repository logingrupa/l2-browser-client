import type { EnvironmentResult } from "../../environment/model/nativeEnvironmentColours";
import type { RgbBytes } from "../../environment/model/sampleNativeTimeTables";
import type { DistanceFogTuple } from "../../environment/parseNativeTimeTables";
import { FOG_CONSTANTS } from "../../materials/ue2/model/constants/fogConstants";
import { FOG_DISABLED, FOG_UNRESOLVED, FOG_ZONE_WITHOUT_FOG, type FogSourceName, type FogState } from "../../materials/ue2/model/fog";
import type { FogSourcePosition, WeightedFogInfo } from "../../shared/fogInfoHourlyColours";
import type { CameraFogTransition, CameraFogTransitionRoute } from "./cameraFogTransition";
import type { LocalFogListRanges } from "./viewFogLocalList";
import type { ViewFrameLevels } from "./viewLevelOwnership";
import { viewFogTileViewAt, type RetainedFogInfoList, type ViewClearColour, type ViewFogScene, type ViewFogTileView, type ViewFogZone } from "./viewFogScene";
import { viewPhysicsVolumeGaps, type ViewPhysicsVolume, type ViewPhysicsVolumeSelection } from "./viewPhysicsVolumes";
import { advanceVolumeFogHistory, createColdVolumeFogHistory, tickVolumeFogHistory, type VolumeFogHistory, type VolumeFogRoute } from "./viewVolumeFog";

export interface SkySceneFog {
  readonly route: typeof FOG_CONSTANTS.skySceneRoute.value;
  readonly fog: FogState;
}

export type CameraEnvironmentRoute = CameraFogTransitionRoute | VolumeFogRoute | "unresolved";

export interface CameraEnvironment {
  readonly rootLevelTileId: string | null;
  readonly cameraZone: number;
  readonly cameraLeaf: number;
  readonly dryFogLevelTileId: string | null;
  readonly dryFogZone: number;
  readonly rootVolume: ViewPhysicsVolume | null;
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
  readonly waterVolumeFog: DistanceFogTuple;
}

export interface CameraEnvironmentFrameSources {
  readonly hour: number;
  readonly referencePawnSourcePosition: FogSourcePosition | null;
  readonly hazeColour: () => EnvironmentResult<RgbBytes, string>;
  readonly deltaSeconds: number;
  readonly rootVolume: ViewPhysicsVolumeSelection;
  readonly levels: ViewFrameLevels;
}

export interface CameraEnvironmentEvaluator {
  readonly environment: CameraEnvironment;
  readonly volumeHistory: Readonly<VolumeFogHistory<ViewPhysicsVolume>>;
  advance(scene: ViewFogScene, sources: CameraEnvironmentFrameSources): CameraEnvironment;
}

interface MutableCameraEnvironment {
  rootLevelTileId: string | null;
  cameraZone: number;
  cameraLeaf: number;
  dryFogLevelTileId: string | null;
  dryFogZone: number;
  rootVolume: ViewPhysicsVolume | null;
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
  pawnRenderLevelFlagUnresolved: "fog-view-pawn-render-level-flag-unresolved",
  volumeLevelSetUnresolved: "fog-volume-level-set-unresolved",
  fogInfoResidentLevelOrderUnproven: "fog-info-resident-level-order-unproven",
} as const;

interface UnlistedZone {
  readonly reason: string;
  readonly clear: ViewClearColour;
}

const noCameraZone = -1;
const noCameraLeaf = -1;
const noRetainedFogInfos: readonly WeightedFogInfo[] = [];
const byteMaximum = 255;
const unknownZoneClear: ViewClearColour = { status: "unresolved", reason: cameraEnvironmentGaps.cameraZoneUnknown };
const pawnAbsentRetained: RetainedFogInfoList = { status: "unresolved", reason: cameraEnvironmentGaps.fogInfoReferencePawnAbsent };
const volumeFogEnabled: boolean = FOG_CONSTANTS.volumeViewportFlag.runtimeDefault;
const skySceneFogOf = (fog: FogState): SkySceneFog => ({ route: FOG_CONSTANTS.skySceneRoute.value, fog });

export function createCameraEnvironmentEvaluator(transition: CameraFogTransition, settings: ViewFogSettings): CameraEnvironmentEvaluator {
  const volumeHistory = createColdVolumeFogHistory<ViewPhysicsVolume>();
  const listed: ListedFogInfos = { status: "listed", hour: 0, fogInfos: noRetainedFogInfos };
  const environment: MutableCameraEnvironment = { rootLevelTileId: null, cameraZone: noCameraZone, cameraLeaf: noCameraLeaf, dryFogLevelTileId: null,
    dryFogZone: noCameraZone, rootVolume: null, route: "unresolved", fog: FOG_DISABLED, skyFog: skySceneFogOf(FOG_DISABLED),
    retainedFogInfos: listed, clearColour: unknownZoneClear, gaps: [] };
  const unlistedZones = new Map<number, UnlistedZone>();
  let hazeReason = "", hazeGap = "";
  const publishFog = (fog: FogState) => {
    if (fog === environment.fog) return;
    environment.fog = fog;
    environment.skyFog = skySceneFogOf(fog);
  };
  const publishTupleFog = (enabled: boolean, source: FogSourceName, redByte: number, greenByte: number, blueByte: number, start: number, end: number) => {
    const current = environment.fog, red = redByte / byteMaximum, green = greenByte / byteMaximum, blue = blueByte / byteMaximum;
    if (current.enabled === enabled && current.source === source && current.colour[0] === red && current.colour[1] === green && current.colour[2] === blue
      && current.startSourceUnits === start && current.endSourceUnits === end) return;
    publishFog({ enabled, source, colour: [red, green, blue], startSourceUnits: start, endSourceUnits: end });
  };
  const publishTransitionFog = (source: FogSourceName) => {
    const { colourBgra, start, end } = transition.state;
    publishTupleFog(true, source, colourBgra[2], colourBgra[1], colourBgra[0], start, end);
  };
  const advanceVolumeRoute = (sources: CameraEnvironmentFrameSources, route: VolumeFogRoute) => {
    environment.route = route;
    listed.hour = sources.hour;
    listed.fogInfos = noRetainedFogInfos;
    environment.retainedFogInfos = listed;
    const { rgbBytes, startSourceUnits, endSourceUnits } = volumeHistory.output;
    publishTupleFog(volumeFogEnabled, "volume", rgbBytes[0], rgbBytes[1], rgbBytes[2], startSourceUnits, endSourceUnits);
    return environment;
  };
  const unresolved = (fog: FogState = FOG_UNRESOLVED) => { environment.route = "unresolved"; publishFog(fog); return environment; };
  const unlistedZoneOf = (zoneIndex: number): UnlistedZone => {
    const known = unlistedZones.get(zoneIndex);
    if (known !== undefined) return known;
    const reason = `lighting-zone-unlisted:${zoneIndex}`, built: UnlistedZone = { reason, clear: { status: "unresolved", reason } };
    unlistedZones.set(zoneIndex, built);
    return built;
  };
  const pushGapOnce = (gap: string) => { if (!environment.gaps.includes(gap)) environment.gaps.push(gap); };
  const viewZoneAt = (view: ViewFogTileView | null, zoneIndex: number): ViewFogZone | undefined => {
    if (view === null || zoneIndex === noCameraZone) { pushGapOnce(cameraEnvironmentGaps.cameraZoneUnknown); return undefined; }
    const viewZone = view.zonesByIndex.get(zoneIndex);
    if (viewZone === undefined) pushGapOnce(unlistedZoneOf(zoneIndex).reason);
    return viewZone;
  };
  const clearColourOf = (viewZone: ViewFogZone | undefined, zoneIndex: number): ViewClearColour =>
    viewZone !== undefined ? viewZone.clearColour : zoneIndex === noCameraZone ? unknownZoneClear : unlistedZoneOf(zoneIndex).clear;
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
    volumeHistory,
    advance(scene, sources) {
      const gaps = environment.gaps;
      gaps.length = 0;
      tickVolumeFogHistory(volumeHistory, sources.deltaSeconds);
      const { levels, rootVolume } = sources;
      if (levels.pawnRenderLevelFlagUnresolved) gaps.push(cameraEnvironmentGaps.pawnRenderLevelFlagUnresolved);
      if (levels.volumeLevelSetUnresolved) gaps.push(cameraEnvironmentGaps.volumeLevelSetUnresolved);
      for (const reason of rootVolume.unresolvedReasons) gaps.push(reason);
      if (rootVolume.octreeTieOrderUnproven) gaps.push(viewPhysicsVolumeGaps.octreeTieOrderUnproven);
      const fogInfoList = scene.fogInfoListFor(levels.controllerLevelTileId);
      if (fogInfoList.residentLevelOrderUnproven) gaps.push(cameraEnvironmentGaps.fogInfoResidentLevelOrderUnproven);
      for (const reason of fogInfoList.unresolvedFogInfoReasons) gaps.push(reason);
      const rootView = viewFogTileViewAt(scene, levels.controllerLevelTileId), rootFrame = rootView?.visibility?.frame() ?? null;
      const cameraZone = rootFrame?.cameraZone ?? noCameraZone;
      environment.rootLevelTileId = levels.controllerLevelTileId;
      environment.cameraZone = cameraZone;
      environment.cameraLeaf = rootFrame?.cameraLeaf ?? noCameraLeaf;
      environment.clearColour = clearColourOf(viewZoneAt(rootView, cameraZone), cameraZone);
      environment.rootVolume = rootVolume.volume;
      const volumeRoute = advanceVolumeFogHistory(volumeHistory, rootVolume.volume, settings.waterVolumeFog);
      if (volumeRoute !== null) {
        environment.dryFogLevelTileId = null;
        environment.dryFogZone = noCameraZone;
        return advanceVolumeRoute(sources, volumeRoute);
      }
      const dryFogLevelTileId = levels.selectDryFogLevelTileId();
      const dryFogView = viewFogTileViewAt(scene, dryFogLevelTileId);
      const dryFogZone = dryFogView === rootView ? cameraZone : dryFogView?.visibility?.frame()?.cameraZone ?? noCameraZone;
      environment.dryFogLevelTileId = dryFogLevelTileId;
      environment.dryFogZone = dryFogZone;
      const viewZone = viewZoneAt(dryFogView, dryFogZone);
      const localList = fogInfoList.localList;
      const hasFogInfos = localList.fogInfos.length > 0 || fogInfoList.firstUnresolvedFogInfo !== null;
      const pawn = sources.referencePawnSourcePosition;
      const list = hasFogInfos && pawn !== null ? localList.evaluate(pawn, sources.hour, settings) : null;
      listed.hour = sources.hour;
      listed.fogInfos = list?.retained ?? noRetainedFogInfos;
      if (hasFogInfos && pawn === null) { gaps.push(cameraEnvironmentGaps.fogInfoReferencePawnAbsent); environment.retainedFogInfos = pawnAbsentRetained; }
      else environment.retainedFogInfos = fogInfoList.firstUnresolvedFogInfo ?? listed;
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
