import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { NativeSection } from "../scene/world/nativeWorldGeometry";
import { loadNativeTileChunks } from "../scene/world/loadNativeTileChunks";
import { selectedNativeTileIdentity } from "../scene/world/selectedNativeTile";
import { noStaticPlacementIds, type StaticPlacementIdOfExport } from "../scene/world/nativeTileStaticPlacements";
import type { WorldMovementOptions } from "./worldMovementWiring";

export interface NativeSliceWorldSourceResult {
  section: NativeSection | null;
  release: () => void;
  loadCollisionCells: WorldMovementOptions["loadCollisionCells"];
  staticPlacementIdOf: StaticPlacementIdOfExport;
}

export type NativeSliceWorldSource = (scene: Scene, camera: ArcRotateCamera, signal: AbortSignal) => Promise<NativeSliceWorldSourceResult>;

const catalogTileNeedsNoExtraRelease = () => undefined;
const catalogTileStreamsItsOwnCollisionCells = () => Promise.resolve(null);

export const catalogNativeSliceWorldSource: NativeSliceWorldSource = async (scene, _camera, signal) => {
  const section = await loadNativeTileChunks(scene, signal, selectedNativeTileIdentity(window.location));
  return { section, release: catalogTileNeedsNoExtraRelease, loadCollisionCells: catalogTileStreamsItsOwnCollisionCells,
    staticPlacementIdOf: section?.staticPlacementIdOf ?? noStaticPlacementIds };
};
