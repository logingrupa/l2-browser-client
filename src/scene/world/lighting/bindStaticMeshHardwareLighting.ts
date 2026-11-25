import type { NativePlane } from "../../../environment/model/nativePlane";
import type { TileVisibilityFrame } from "../bspVisibility/core/tileVisibilityFrame";
import type { StaticMeshVertexStreams } from "./loadStaticMeshVertexStreams";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { DynamicLightLeafSet } from "./staticMeshHardwareDynamicLightLeaves";
import type { StaticMeshHardwareLight } from "./staticMeshHardwareLights";
import { bakeStaticMeshHardwareDiffuse, staticMeshHardwareGaps, staticMeshHardwareSlotsOf, type StaticMeshHardwareScene } from "./staticMeshHardwareSlots";
import type { TileLightingVisibility } from "./tileLightingVisibility";

export interface StaticMeshHardwareLightingSettings {
  readonly scene: RebuildFieldResult<StaticMeshHardwareScene>;
  readonly visibility: TileLightingVisibility | null;
  readonly colourOf: (light: StaticMeshHardwareLight) => RebuildFieldResult<NativePlane>;
}

export interface StaticMeshHardwarePlacement {
  readonly exportIndex: number;
  readonly selectedInstance: boolean;
  readonly streams: StaticMeshVertexStreams;
  readonly writeDiffuse: (nativeRgb: Float32Array) => void;
  slots: readonly number[];
  gaps: readonly string[];
  reason: string | null;
  reachedKey: string;
  baked: boolean;
}

export interface StaticMeshHardwareProbe {
  readonly slots: readonly number[];
  readonly gaps: readonly string[];
  readonly reason: string | null;
}

export interface StaticMeshHardwareLighting {
  placement(exportIndex: number, selectedInstance: boolean, streams: StaticMeshVertexStreams, writeDiffuse: (nativeRgb: Float32Array) => void): StaticMeshHardwarePlacement;
  refresh(placements: readonly StaticMeshHardwarePlacement[]): void;
  dynamicLeafSet(): DynamicLightLeafSet;
  regatherCount(): number;
}

interface LeafReach {
  readonly leafSet: DynamicLightLeafSet;
  readonly frame: TileVisibilityFrame | null;
  reached(leaf: number): boolean;
}

const everyLeaf = () => true;

function leafReachOf(visibility: TileLightingVisibility | null): LeafReach {
  const frame = visibility?.frame() ?? null;
  if (frame === null) return { leafSet: "every-leaf-no-frame", frame, reached: everyLeaf };
  const { leafReached } = frame;
  if (leafReached === null) return { leafSet: "every-leaf-culling-off", frame, reached: everyLeaf };
  return { leafSet: "visibility-walk", frame, reached: leaf => leafReached[leaf] === 1 };
}

const sameSlots = (left: readonly number[], right: readonly number[]) => left.length === right.length && left.every((slot, index) => slot === right[index]);

export function createStaticMeshHardwareLighting(settings: StaticMeshHardwareLightingSettings): StaticMeshHardwareLighting {
  let lastFrame: TileVisibilityFrame | null = null, regathers = 0;
  const reachedKeyOf = (exportIndex: number, reach: LeafReach) => {
    if (settings.scene.status !== "resolved") return "";
    const receiver = settings.scene.value.receivers.receivers.get(exportIndex);
    return receiver ? Array.from(receiver.leaves, leaf => reach.reached(leaf) ? "1" : "0").join("") : "";
  };
  const unlitBy = (placement: StaticMeshHardwarePlacement, reason: string) => {
    placement.reason = reason;
    placement.slots = [];
    placement.gaps = [];
    placement.baked = true;
    placement.writeDiffuse(new Float32Array(placement.streams.nativePositions.length));
  };
  const light = (placement: StaticMeshHardwarePlacement, reach: LeafReach) => {
    placement.reachedKey = reachedKeyOf(placement.exportIndex, reach);
    if (settings.scene.status !== "resolved") { unlitBy(placement, settings.scene.reason); return; }
    const scene = settings.scene.value;
    const slots = staticMeshHardwareSlotsOf(scene, placement.exportIndex, placement.selectedInstance, leaf => reach.reached(leaf));
    if (slots.status !== "resolved") { unlitBy(placement, slots.reason); return; }
    const exportIndices = slots.slots.map(slot => slot.exportIndex);
    placement.gaps = [...slots.gaps, ...(reach.leafSet === "visibility-walk" ? [] : [staticMeshHardwareGaps.dynamicLeavesCullingOff])];
    if (placement.baked && placement.reason === null && sameSlots(exportIndices, placement.slots)) return;
    const diffuse = bakeStaticMeshHardwareDiffuse({ receiver: scene.receivers.receivers.get(placement.exportIndex)!, slots: slots.slots,
      nativePositions: placement.streams.nativePositions, nativeNormals: placement.streams.nativeNormals, colourOf: settings.colourOf });
    if (diffuse.status !== "resolved") { unlitBy(placement, diffuse.reason); return; }
    placement.slots = exportIndices;
    placement.reason = null;
    placement.baked = true;
    placement.writeDiffuse(diffuse.value);
  };
  return {
    placement(exportIndex, selectedInstance, streams, writeDiffuse) {
      const placement: StaticMeshHardwarePlacement = { exportIndex, selectedInstance, streams, writeDiffuse, slots: [], gaps: [], reason: null, reachedKey: "", baked: false };
      light(placement, leafReachOf(settings.visibility));
      return placement;
    },
    refresh(placements) {
      const reach = leafReachOf(settings.visibility);
      if (reach.frame === lastFrame) return;
      lastFrame = reach.frame;
      for (const placement of placements) {
        if (reachedKeyOf(placement.exportIndex, reach) === placement.reachedKey) continue;
        regathers += 1;
        light(placement, reach);
      }
    },
    dynamicLeafSet: () => leafReachOf(settings.visibility).leafSet,
    regatherCount: () => regathers,
  };
}
