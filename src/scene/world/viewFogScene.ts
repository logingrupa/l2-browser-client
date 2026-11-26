import type { FogState } from "../../materials/ue2/model/fog";
import type { FogColourBytes, L2FogInfoRecord, WeightedFogInfo } from "../../shared/fogInfoHourlyColours";
import type { EmptyListZone, ZoneFogTarget } from "./cameraFogTransition";
import type { DecodedFogInfo, FogInfoTickFlags } from "./lighting/tileFogInfoRecords";
import type { TileLightingRecords, TileLightingZone } from "./lighting/tileLightingRecords";
import type { TileLightingVisibility } from "./lighting/tileLightingVisibility";
import { createLocalFogListEvaluator, type LocalFogListEvaluator } from "./viewFogLocalList";
import { viewTilePhysicsVolumesOf, type ViewTilePhysicsVolumes } from "./viewPhysicsVolumes";

export type ViewFogTileRole = "view-tile" | "resident-tile";

export interface ViewFogTileRegistration {
  readonly tileId: string;
  readonly role: ViewFogTileRole;
  readonly records: TileLightingRecords;
  readonly visibility: TileLightingVisibility | null;
}

export type ViewClearColour =
  | { readonly status: "zone-fog-colour"; readonly zoneIndex: number; readonly rgbBytes: FogColourBytes }
  | { readonly status: "unresolved"; readonly reason: string };

export type RetainedFogInfoList =
  | { readonly status: "listed"; readonly hour: number; readonly fogInfos: readonly WeightedFogInfo[] }
  | { readonly status: "unresolved"; readonly reason: string };

export interface ViewFogZone {
  readonly zone: TileLightingZone;
  readonly emptyListZone: EmptyListZone | null;
  readonly zoneTupleFog: FogState | null;
  readonly clearColour: ViewClearColour;
  readonly terrainFlagUnresolvedReason: string;
  readonly zoneTupleUnstagedReason: string;
}

export interface ViewFogListedActor {
  readonly tileId: string;
  readonly exportIndex: number;
}

export interface ViewFogTileView {
  readonly tileId: string;
  readonly visibility: TileLightingVisibility | null;
  readonly zonesByIndex: ReadonlyMap<number, ViewFogZone>;
  readonly physicsVolumes: ViewTilePhysicsVolumes;
}

export interface ViewFogInfoList {
  readonly localList: LocalFogListEvaluator;
  readonly listOrder: readonly ViewFogListedActor[];
  readonly unresolvedFogInfoReasons: readonly string[];
  readonly firstUnresolvedFogInfo: RetainedFogInfoList | null;
  readonly residentLevelOrderUnproven: boolean;
}

export interface ViewFogScene {
  readonly viewTileId: string | null;
  readonly registeredTileIds: readonly string[];
  readonly registeredTileIdSet: ReadonlySet<string>;
  readonly tileViews: ReadonlyMap<string, ViewFogTileView>;
  fogInfoListFor(controllerLevelTileId: string | null): ViewFogInfoList;
}

export const zoneTupleUnstagedReasonPrefix = "fog-zone-distance-fog-tuple-unstaged:";
export const viewClearWithoutFogColourReason = "view-clear-without-fog-colour-unresolved";
const clearWithoutFogColour: ViewClearColour = { status: "unresolved", reason: viewClearWithoutFogColourReason };
const byteMaximum = 255;

function zoneFogTarget(zone: TileLightingZone): ZoneFogTarget | null {
  const range = zone.fog?.fog ?? null;
  if (range === null || zone.distanceFogAlpha === null) return null;
  const [red, green, blue] = range.colourBytes;
  return { colourBgra: [blue, green, red, zone.distanceFogAlpha], startSourceUnits: range.startSourceUnits, endSourceUnits: range.endSourceUnits };
}

function zoneTupleFog(zone: TileLightingZone): FogState | null {
  const fog = zone.fog, range = fog?.fog ?? null;
  if (fog === null || range === null) return null;
  return { enabled: fog.distanceFog, source: "camera-zone", colour: [range.colourBytes[0] / byteMaximum, range.colourBytes[1] / byteMaximum, range.colourBytes[2] / byteMaximum],
    startSourceUnits: range.startSourceUnits, endSourceUnits: range.endSourceUnits };
}

function viewClearColourOf(zone: TileLightingZone): ViewClearColour {
  const clear = zone.clearToFogColour;
  if (clear.status === "clears-to-fog-colour") return { status: "zone-fog-colour", zoneIndex: zone.zoneIndex, rgbBytes: clear.rgbBytes };
  return clear.status === "unresolved" ? { status: "unresolved", reason: clear.reason } : clearWithoutFogColour;
}

const viewFogZonesByZone = new WeakMap<TileLightingZone, ViewFogZone>();

function buildViewFogZone(zone: TileLightingZone): ViewFogZone {
  const fog = zone.fog;
  const emptyListZone: EmptyListZone | null = fog === null || fog.terrainZone === null ? null
    : { terrainZone: fog.terrainZone, distanceFog: fog.distanceFog, target: zoneFogTarget(zone), blendTime: zone.distanceFogBlendTime };
  return { zone, emptyListZone, zoneTupleFog: zoneTupleFog(zone), clearColour: viewClearColourOf(zone),
    terrainFlagUnresolvedReason: `lighting-zone-terrain-flag-unresolved:${zone.zoneIndex}`, zoneTupleUnstagedReason: `${zoneTupleUnstagedReasonPrefix}${zone.zoneIndex}` };
}

function viewFogZoneOf(zone: TileLightingZone): ViewFogZone {
  const known = viewFogZonesByZone.get(zone);
  if (known !== undefined) return known;
  const built = buildViewFogZone(zone);
  viewFogZonesByZone.set(zone, built);
  return built;
}

const viewFogTileViewsByRegistration = new WeakMap<ViewFogTileRegistration, ViewFogTileView>();

function viewFogTileViewOf(tile: ViewFogTileRegistration): ViewFogTileView {
  const known = viewFogTileViewsByRegistration.get(tile);
  if (known !== undefined) return known;
  const built: ViewFogTileView = { tileId: tile.tileId, visibility: tile.visibility,
    zonesByIndex: new Map(tile.records.zones.map(zone => [zone.zoneIndex, viewFogZoneOf(zone)])),
    physicsVolumes: viewTilePhysicsVolumesOf(tile.tileId, tile.records.physicsVolumes) };
  viewFogTileViewsByRegistration.set(tile, built);
  return built;
}

type TickedFogInfo = DecodedFogInfo & { readonly levelActorSlot: number };

function ticksInLevel(tickFlags: FogInfoTickFlags, isControllerLevel: boolean): boolean {
  return !tickFlags.isStatic && !tickFlags.deleteMe && (!isControllerLevel || tickFlags.needTick);
}

function tickedFogInfosInLevelActorSlotOrder(fogInfos: readonly DecodedFogInfo[], isControllerLevel: boolean): TickedFogInfo[] {
  return fogInfos.filter((fogInfo): fogInfo is TickedFogInfo => fogInfo.levelActorSlot !== null
    && (fogInfo.tickFlags === null || ticksInLevel(fogInfo.tickFlags, isControllerLevel)))
    .sort((first, second) => first.levelActorSlot - second.levelActorSlot);
}

function buildViewFogInfoList(tiles: readonly ViewFogTileRegistration[], controllerLevelTileId: string | null): ViewFogInfoList {
  const controllerTile = tiles.find(tile => tile.tileId === controllerLevelTileId);
  const tickOrder = controllerTile === undefined ? tiles : [controllerTile, ...tiles.filter(tile => tile !== controllerTile)];
  const listed = new Set<L2FogInfoRecord>(), resolved: L2FogInfoRecord[] = [], listOrder: ViewFogListedActor[] = [], unresolvedFogInfoReasons: string[] = [];
  let tilesWithTickingFogInfo = 0;
  for (const tile of tickOrder) {
    const ticked = tickedFogInfosInLevelActorSlotOrder(tile.records.fogInfos, tile === controllerTile);
    if (ticked.length > 0) tilesWithTickingFogInfo += 1;
    for (const fogInfo of ticked) {
      const record = fogInfo.record;
      if (record === null) { if (fogInfo.unresolvedReason !== null) unresolvedFogInfoReasons.push(fogInfo.unresolvedReason); continue; }
      if (listed.has(record)) continue;
      listed.add(record);
      resolved.push(record);
      listOrder.push({ tileId: tile.tileId, exportIndex: record.exportIndex });
    }
  }
  const [firstUnresolvedReason] = unresolvedFogInfoReasons;
  return { localList: createLocalFogListEvaluator(resolved), listOrder, unresolvedFogInfoReasons,
    firstUnresolvedFogInfo: firstUnresolvedReason === undefined ? null : { status: "unresolved", reason: firstUnresolvedReason },
    residentLevelOrderUnproven: tilesWithTickingFogInfo > 1 };
}

export function viewFogTileViewAt(scene: ViewFogScene, tileId: string | null): ViewFogTileView | null {
  return tileId === null ? null : scene.tileViews.get(tileId) ?? null;
}

export function buildViewFogScene(tiles: readonly ViewFogTileRegistration[]): ViewFogScene {
  const registered = [...tiles];
  const fogInfoLists = new Map<string | null, ViewFogInfoList>();
  return {
    viewTileId: registered.find(tile => tile.role === "view-tile")?.tileId ?? null,
    registeredTileIds: registered.map(tile => tile.tileId),
    registeredTileIdSet: new Set(registered.map(tile => tile.tileId)),
    tileViews: new Map(registered.map(tile => [tile.tileId, viewFogTileViewOf(tile)])),
    fogInfoListFor(controllerLevelTileId) {
      const known = fogInfoLists.get(controllerLevelTileId);
      if (known !== undefined) return known;
      const built = buildViewFogInfoList(registered, controllerLevelTileId);
      fogInfoLists.set(controllerLevelTileId, built);
      return built;
    },
  };
}
