import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { EntityRegistry } from "../entities/EntityRegistry";
import { projectPositionToRef, type WorldCanvasSize } from "../scene/projectPosition";
import type { WorldPosition } from "../world/sourceFrame";

type PresentedEntity = Pick<ReturnType<EntityRegistry["snapshot"]>[number], "position" | "bounds">;

export interface CanvasPoint { readonly x: number; readonly y: number }

export function worldPositionScreenPoint(scene: Scene, position: WorldPosition, canvasSize: WorldCanvasSize): CanvasPoint | null {
  const projected = new Vector3();
  if (!projectPositionToRef(scene, position.x, position.y, position.z, canvasSize, projected)) return null;
  const isOnCanvas = projected.z >= 0 && projected.z <= 1 && projected.x >= 0 && projected.x <= canvasSize.width && projected.y >= 0 && projected.y <= canvasSize.height;
  return isOnCanvas ? { x: projected.x, y: projected.y } : null;
}

export function entityBodyScreenPoint(scene: Scene, entity: PresentedEntity, canvasSize: WorldCanvasSize): CanvasPoint | null {
  const [, minimumHeight] = entity.bounds.minimum;
  const [, maximumHeight] = entity.bounds.maximum;
  const bodyHeight = entity.position.y + (minimumHeight + maximumHeight) / 2;
  return worldPositionScreenPoint(scene, { x: entity.position.x, y: bodyHeight, z: entity.position.z }, canvasSize);
}
