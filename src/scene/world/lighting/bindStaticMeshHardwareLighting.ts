import type { NativePlane } from "../../../environment/model/nativePlane";
import { sunLightEffect } from "../../../environment/model/hardwareLightImportance";
import type { TileVisibilityFrame } from "../bspVisibility/core/tileVisibilityFrame";
import type { StaticMeshVertexStreams } from "./loadStaticMeshVertexStreams";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { DynamicLightLeafSet } from "./hardwareDynamicLightLeaves";
import type { WorldHardwareLight } from "./worldHardwareLights";
import {
  bakeStaticMeshHardwareLighting, staticMeshHardwareGaps, staticMeshHardwareSlotsOf, type StaticMeshHardwareBake, type StaticMeshHardwareScene,
} from "./staticMeshHardwareSlots";
import type { StaticMeshHardwareSunLight } from "./staticMeshHardwareSunUniforms";
import type { TileLightingVisibility } from "./tileLightingVisibility";

export interface StaticMeshHardwareLightingSettings {
  readonly scene: RebuildFieldResult<StaticMeshHardwareScene>;
  readonly visibility: TileLightingVisibility | null;
  readonly colourOf: (light: WorldHardwareLight) => RebuildFieldResult<NativePlane>;
  readonly sunLight: () => RebuildFieldResult<StaticMeshHardwareSunLight>;
}

export interface StaticMeshHardwarePlacement {
  readonly exportIndex: number;
  readonly selectedInstance: boolean;
  readonly streams: StaticMeshVertexStreams;
  readonly writeLighting: (bake: StaticMeshHardwareBake) => void;
  readonly receiverLeaves: Int32Array;
  readonly gatheredLeafReached: Uint8Array;
  gatheredLeafSet: DynamicLightLeafSet;
  slots: readonly number[];
  sunSlot: boolean;
  gaps: readonly string[];
  reason: string | null;
  baked: boolean;
}

export interface StaticMeshHardwareProbe {
  readonly slots: readonly number[];
  readonly gaps: readonly string[];
  readonly reason: string | null;
}

export interface StaticMeshHardwareLighting {
  placement(exportIndex: number, selectedInstance: boolean, streams: StaticMeshVertexStreams, writeLighting: (bake: StaticMeshHardwareBake) => void):
    StaticMeshHardwarePlacement;
  refresh(placements: () => Iterable<StaticMeshHardwarePlacement>): void;
  probe(placement: StaticMeshHardwarePlacement): StaticMeshHardwareProbe;
  sunLight(): RebuildFieldResult<StaticMeshHardwareSunLight>;
  dynamicLeafSet(): DynamicLightLeafSet;
  regatherCount(): number;
}

export interface LeafReach {
  readonly leafSet: DynamicLightLeafSet;
  readonly frame: TileVisibilityFrame | null;
  reached(leaf: number): boolean;
}

const everyLeaf = () => true;
const noReceiverLeaves = new Int32Array(0);

export function dynamicLightLeafReach(visibility: TileLightingVisibility | null): LeafReach {
  const frame = visibility?.frame() ?? null;
  if (frame === null) return { leafSet: "every-leaf-no-frame", frame, reached: everyLeaf };
  const { leafReached } = frame;
  if (leafReached === null) return { leafSet: frame.outdoorView ? "every-leaf-outdoor-view" : "every-leaf-culling-off", frame, reached: everyLeaf };
  return { leafSet: "visibility-walk", frame, reached: leaf => leafReached[leaf] === 1 };
}

function leafSetGaps(leafSet: DynamicLightLeafSet): readonly string[] {
  if (leafSet === "visibility-walk") return [];
  return [leafSet === "every-leaf-outdoor-view" ? staticMeshHardwareGaps.dynamicLeavesOutdoorView : staticMeshHardwareGaps.dynamicLeavesCullingOff];
}

function visibleWithChangedReach(placement: StaticMeshHardwarePlacement, reach: LeafReach): boolean {
  let anyReached = false, changed = placement.gatheredLeafSet !== reach.leafSet;
  for (let position = 0; position < placement.receiverLeaves.length; position += 1) {
    const reached = reach.reached(placement.receiverLeaves[position]!) ? 1 : 0;
    anyReached ||= reached === 1;
    changed ||= reached !== placement.gatheredLeafReached[position];
  }
  return anyReached && changed;
}

function recordGatheredReach(placement: StaticMeshHardwarePlacement, reach: LeafReach): void {
  placement.gatheredLeafSet = reach.leafSet;
  for (let position = 0; position < placement.receiverLeaves.length; position += 1) {
    placement.gatheredLeafReached[position] = reach.reached(placement.receiverLeaves[position]!) ? 1 : 0;
  }
}

const sameSlots = (left: readonly number[], right: readonly number[]) => left.length === right.length && left.every((slot, index) => slot === right[index]);

export function createStaticMeshHardwareLighting(settings: StaticMeshHardwareLightingSettings): StaticMeshHardwareLighting {
  let lastFrame: TileVisibilityFrame | null = null, regathers = 0;
  const receiverLeavesOf = (exportIndex: number) =>
    settings.scene.status === "resolved" ? settings.scene.value.receivers.receivers.get(exportIndex)?.leaves ?? noReceiverLeaves : noReceiverLeaves;
  const unlitBy = (placement: StaticMeshHardwarePlacement, reason: string) => {
    placement.reason = reason;
    placement.slots = [];
    placement.sunSlot = false;
    placement.gaps = [];
    placement.baked = true;
    const unlit = new Float32Array(placement.streams.nativePositions.length);
    placement.writeLighting({ diffuse: unlit, sunNormals: unlit });
  };
  const light = (placement: StaticMeshHardwarePlacement, reach: LeafReach) => {
    recordGatheredReach(placement, reach);
    if (settings.scene.status !== "resolved") { unlitBy(placement, settings.scene.reason); return; }
    const scene = settings.scene.value;
    const slots = staticMeshHardwareSlotsOf(scene, placement.exportIndex, placement.selectedInstance, leaf => reach.reached(leaf));
    if (slots.status !== "resolved") { unlitBy(placement, slots.reason); return; }
    const exportIndices = slots.slots.map(slot => slot.exportIndex);
    placement.gaps = [...slots.gaps, ...leafSetGaps(reach.leafSet)];
    placement.sunSlot = slots.slots.some(slot => slot.effect === sunLightEffect);
    if (placement.baked && placement.reason === null && sameSlots(exportIndices, placement.slots)) return;
    const bake = bakeStaticMeshHardwareLighting({ receiver: scene.receivers.receivers.get(placement.exportIndex)!, slots: slots.slots,
      nativePositions: placement.streams.nativePositions, nativeNormals: placement.streams.nativeNormals, colourOf: settings.colourOf });
    if (bake.status !== "resolved") { unlitBy(placement, bake.reason); return; }
    placement.slots = exportIndices;
    placement.reason = null;
    placement.baked = true;
    placement.writeLighting(bake.value);
  };
  return {
    placement(exportIndex, selectedInstance, streams, writeLighting) {
      const receiverLeaves = receiverLeavesOf(exportIndex);
      const placement: StaticMeshHardwarePlacement = { exportIndex, selectedInstance, streams, writeLighting, receiverLeaves,
        gatheredLeafReached: new Uint8Array(receiverLeaves.length), gatheredLeafSet: "every-leaf-no-frame", slots: [], sunSlot: false, gaps: [], reason: null,
        baked: false };
      light(placement, dynamicLightLeafReach(settings.visibility));
      return placement;
    },
    refresh(placements) {
      const reach = dynamicLightLeafReach(settings.visibility);
      if (reach.frame === lastFrame) return;
      lastFrame = reach.frame;
      for (const placement of placements()) {
        if (!visibleWithChangedReach(placement, reach)) continue;
        regathers += 1;
        light(placement, reach);
      }
    },
    probe(placement) {
      const sun = placement.sunSlot ? settings.sunLight() : null;
      const sunGaps = sun !== null && sun.status !== "resolved" ? [`${staticMeshHardwareGaps.sunUnresolvedPrefix}${sun.reason}`] : [];
      return { slots: placement.slots, gaps: [...placement.gaps, ...sunGaps], reason: placement.reason };
    },
    sunLight: settings.sunLight,
    dynamicLeafSet: () => dynamicLightLeafReach(settings.visibility).leafSet,
    regatherCount: () => regathers,
  };
}
