import { float32Vector, type Vector3 } from "../../../../shared/math/vector3";
import { indexNone } from "./bspNodeArrays";
import type { BspWalkRules } from "./bspNodeSelector";
import { zoneClassVisibilityOutdoorBit, type BspVisibilityModel } from "./decodeBspVisibility";
import { locateZone, type ZoneLocation } from "./locateZone";
import { gateMembers, type MemberRangeLimits } from "./memberVisibility";
import { nativeFrustumOfScene, nativeSceneMatrices, type NativeViewFrustum, type ViewPose } from "./nativeViewFrustum";
import { expandThroughPortals, seedZoneSet, type PortalWalkLimits } from "./portalWalk";
import { groupRangesBySection, orderTranslucentSections } from "./translucentOrder";
import { outdoorViewSections, walkVisibleSections, type SharedSkyTrigger } from "./visibleSectionWalk";
import { emptyZoneSet, isEmptyZoneSet, zoneSetIntersection, zoneSetMembers, zoneSetOf, zoneSetOfAllZones, zoneSetUnion, type ZoneSet } from "./zoneSet";

export interface TileVisibilityLimits extends PortalWalkLimits, MemberRangeLimits {}

export interface TileVisibilityFrame {
  readonly culling: boolean;
  readonly cameraLeaf: number;
  readonly cameraZone: number;
  readonly outdoorView: boolean;
  readonly visibleZones: ZoneSet;
  readonly visibleZoneCount: number;
  readonly openedPortalCount: number;
  readonly sharedSkyTriggerNode: number;
  readonly sharedSkyOtherZoneCandidates: number;
  readonly sectionVisible: Uint8Array;
  readonly rangeVisible: Uint8Array;
  readonly memberVisible: Uint8Array;
  readonly leafReached: Uint8Array | null;
  readonly terrainVisible: boolean;
  readonly translucentOrder: ReadonlyMap<number, Int32Array>;
}

export interface TileVisibilityFrameSource {
  setTranslucentSections(sections: readonly number[]): void;
  frame(pose: ViewPose, culling: boolean): TileVisibilityFrame;
  readonly computedFrameCount: number;
  readonly cacheHitCount: number;
}

interface CullingResult {
  readonly outdoorView: boolean;
  readonly visibleZones: ZoneSet;
  readonly openedPortalCount: number;
  readonly sectionVisible: Uint8Array;
  readonly rangeVisible: Uint8Array;
  readonly memberVisible: Uint8Array;
  readonly leafReached: Uint8Array | null;
  readonly sharedSky: SharedSkyTrigger;
}

function float32PoseKey(pose: ViewPose, culling: boolean): readonly number[] {
  const { position, forward, up } = pose;
  return [position.x, position.y, position.z, forward.x, forward.y, forward.z, up.x, up.y, up.z, pose.horizontalFieldOfView, pose.viewportWidth,
    pose.viewportHeight].map(Math.fround).concat(culling ? 1 : 0);
}

function zonesWithClassBit(model: BspVisibilityModel, bit: number): number[] {
  return [...model.zoneClass.keys()].filter(zone => (model.zoneClass[zone]! & bit) !== 0);
}

function zoneSetOfZones(zones: readonly number[]): ZoneSet {
  return zones.reduce((set, zone) => zoneSetUnion(set, zoneSetOf(zone)), emptyZoneSet);
}

export function translucentSectionRangesOf(model: BspVisibilityModel, translucentSections: readonly number[]): Map<number, Int32Array> {
  const rangesBySection = groupRangesBySection(model);
  return new Map(translucentSections.map(section => [section, rangesBySection[section]!]));
}

function cullTile(model: BspVisibilityModel, camera: Vector3, location: ZoneLocation, frustum: NativeViewFrustum, outdoorZones: ZoneSet,
  limits: TileVisibilityLimits, walkRules: BspWalkRules): CullingResult {
  if (location.leaf === indexNone) {
    const outdoor = outdoorViewSections(model, outdoorZones);
    return { outdoorView: true, visibleZones: outdoorZones, openedPortalCount: 0, sectionVisible: outdoor.sectionVisible, rangeVisible: outdoor.rangeVisible,
      memberVisible: gateMembers(model, camera, outdoorZones, outdoor.leafVisible, limits), leafReached: null,
      sharedSky: walkVisibleSections(model, camera, location.zone, zoneSetOf(location.zone), frustum, walkRules.selector) };
  }
  const { visibleZones, openedPortalCount } = expandThroughPortals(model, camera, seedZoneSet(model, location), frustum, limits);
  const walked = walkVisibleSections(model, camera, location.zone, visibleZones, frustum, walkRules.selector);
  return { outdoorView: false, visibleZones, openedPortalCount, sectionVisible: walked.sectionVisible, rangeVisible: walked.rangeVisible,
    memberVisible: gateMembers(model, camera, visibleZones, walked.leafVisible, limits), leafReached: walked.leafReached, sharedSky: walked };
}

function everythingVisible(model: BspVisibilityModel, camera: Vector3, location: ZoneLocation, frustum: NativeViewFrustum, walkRules: BspWalkRules):
  CullingResult {
  return { outdoorView: false, visibleZones: zoneSetOfAllZones(model.zoneCount), openedPortalCount: 0,
    sectionVisible: new Uint8Array(model.sections.count).fill(1), rangeVisible: new Uint8Array(model.ranges.count).fill(1),
    memberVisible: new Uint8Array(model.members.count).fill(1), leafReached: null,
    sharedSky: walkVisibleSections(model, camera, location.zone, zoneSetOf(location.zone), frustum, walkRules.selector) };
}

export function computeTileVisibilityFrame(model: BspVisibilityModel, translucentSectionRanges: ReadonlyMap<number, Int32Array>, pose: ViewPose,
  culling: boolean, limits: TileVisibilityLimits, walkRules: BspWalkRules): TileVisibilityFrame {
  const camera = float32Vector(pose.position), location = locateZone(model, camera);
  const outdoorZones = zoneSetOfZones(zonesWithClassBit(model, zoneClassVisibilityOutdoorBit));
  const scene = nativeSceneMatrices({ ...pose, position: camera }, walkRules.frustum.nearClip, walkRules.frustum.farClip);
  const frustum = nativeFrustumOfScene(scene, walkRules.frustum);
  const result = culling ? cullTile(model, camera, location, frustum, outdoorZones, limits, walkRules)
    : everythingVisible(model, camera, location, frustum, walkRules);
  const visibleTranslucentRanges = new Map([...translucentSectionRanges].filter(([section]) => result.sectionVisible[section] === 1));
  return { culling, cameraLeaf: location.leaf, cameraZone: location.zone, outdoorView: result.outdoorView, visibleZones: result.visibleZones,
    visibleZoneCount: zoneSetMembers(result.visibleZones, model.zoneCount).length, openedPortalCount: result.openedPortalCount,
    sharedSkyTriggerNode: result.sharedSky.triggerNode, sharedSkyOtherZoneCandidates: result.sharedSky.otherZoneCandidates,
    sectionVisible: result.sectionVisible, rangeVisible: result.rangeVisible,
    memberVisible: result.memberVisible, leafReached: result.leafReached,
    terrainVisible: !culling || !isEmptyZoneSet(zoneSetIntersection(result.visibleZones, outdoorZones)),
    translucentOrder: orderTranslucentSections(model, camera, visibleTranslucentRanges) };
}

export function createTileVisibilityFrameSource(model: BspVisibilityModel, limits: TileVisibilityLimits, walkRules: BspWalkRules): TileVisibilityFrameSource {
  let translucentSectionRanges = translucentSectionRangesOf(model, []);
  let lastKey: readonly number[] | null = null, lastFrame: TileVisibilityFrame | null = null, computedFrameCount = 0, cacheHitCount = 0;
  return {
    setTranslucentSections(sections) {
      translucentSectionRanges = translucentSectionRangesOf(model, sections);
      lastKey = null; lastFrame = null;
    },
    frame(pose, culling) {
      const key = float32PoseKey(pose, culling);
      if (lastFrame !== null && lastKey !== null && key.every((value, index) => Object.is(value, lastKey![index]))) {
        cacheHitCount++;
        return lastFrame;
      }
      lastKey = key;
      lastFrame = computeTileVisibilityFrame(model, translucentSectionRanges, pose, culling, limits, walkRules);
      computedFrameCount++;
      return lastFrame;
    },
    get computedFrameCount() { return computedFrameCount; },
    get cacheHitCount() { return cacheHitCount; },
  };
}
