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

export interface ViewFogScene {
  readonly viewTileId: string | null;
  readonly registeredTileIds: readonly string[];
  readonly visibility: TileLightingVisibility | null;
  readonly zonesByIndex: ReadonlyMap<number, ViewFogZone>;
  readonly localList: LocalFogListEvaluator;
  readonly listOrder: readonly ViewFogListedActor[];
  readonly unresolvedFogInfoReasons: readonly string[];
  readonly firstUnresolvedFogInfo: RetainedFogInfoList | null;
  readonly physicsVolumes: ViewTilePhysicsVolumes | null;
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

type TickedFogInfo = DecodedFogInfo & { readonly levelActorSlot: number };

function ticksInLevelRole(tickFlags: FogInfoTickFlags, role: ViewFogTileRole): boolean {
  return !tickFlags.isStatic && !tickFlags.deleteMe && (role !== "view-tile" || tickFlags.needTick);
}

function tickedFogInfosInLevelActorSlotOrder(fogInfos: readonly DecodedFogInfo[], role: ViewFogTileRole): TickedFogInfo[] {
  return fogInfos.filter((fogInfo): fogInfo is TickedFogInfo => fogInfo.levelActorSlot !== null && (fogInfo.tickFlags === null || ticksInLevelRole(fogInfo.tickFlags, role)))
    .sort((first, second) => first.levelActorSlot - second.levelActorSlot);
}

export function buildViewFogScene(tiles: readonly ViewFogTileRegistration[]): ViewFogScene {
  const viewTile = tiles.find(tile => tile.role === "view-tile") ?? null;
  const tickOrder = viewTile === null ? tiles : [viewTile, ...tiles.filter(tile => tile !== viewTile)];
  const listed = new Set<L2FogInfoRecord>(), resolved: L2FogInfoRecord[] = [], listOrder: ViewFogListedActor[] = [], unresolvedFogInfoReasons: string[] = [];
  for (const tile of tickOrder) {
    for (const fogInfo of tickedFogInfosInLevelActorSlotOrder(tile.records.fogInfos, tile.role)) {
      const record = fogInfo.record;
      if (record === null) { if (fogInfo.unresolvedReason !== null) unresolvedFogInfoReasons.push(fogInfo.unresolvedReason); continue; }
      if (listed.has(record)) continue;
      listed.add(record);
      resolved.push(record);
      listOrder.push({ tileId: tile.tileId, exportIndex: record.exportIndex });
    }
  }
  const [firstUnresolvedReason] = unresolvedFogInfoReasons;
  return {
    viewTileId: viewTile?.tileId ?? null, registeredTileIds: tiles.map(tile => tile.tileId), visibility: viewTile?.visibility ?? null,
    zonesByIndex: new Map((viewTile?.records.zones ?? []).map(zone => [zone.zoneIndex, viewFogZoneOf(zone)])),
    localList: createLocalFogListEvaluator(resolved), listOrder, unresolvedFogInfoReasons,
    firstUnresolvedFogInfo: firstUnresolvedReason === undefined ? null : { status: "unresolved", reason: firstUnresolvedReason },
    physicsVolumes: viewTile === null ? null : viewTilePhysicsVolumesOf(viewTile.tileId, viewTile.records.physicsVolumes),
  };
}
