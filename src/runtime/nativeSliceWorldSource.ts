import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { NativeSection } from "../scene/world/nativeWorldGeometry";
import { loadNativeTileChunks } from "../scene/world/loadNativeTileChunks";
import { selectedNativeTileIdentity } from "../scene/world/selectedNativeTile";
import type { WorldMovementOptions } from "./worldMovementWiring";

export interface NativeSliceWorldSourceResult {
  section: NativeSection | null;
  release: () => void;
  loadCollisionCells: WorldMovementOptions["loadCollisionCells"];
}

export type NativeSliceWorldSource = (scene: Scene, camera: ArcRotateCamera, signal: AbortSignal) => Promise<NativeSliceWorldSourceResult>;

const catalogTileNeedsNoExtraRelease = () => undefined;
const catalogTileStreamsItsOwnCollisionCells = () => Promise.resolve(null);

export const catalogNativeSliceWorldSource: NativeSliceWorldSource = async (scene, _camera, signal) => ({
  section: await loadNativeTileChunks(scene, signal, selectedNativeTileIdentity(window.location)),
  release: catalogTileNeedsNoExtraRelease,
  loadCollisionCells: catalogTileStreamsItsOwnCollisionCells,
});
