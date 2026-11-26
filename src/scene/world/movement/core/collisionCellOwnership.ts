import { seamlessIntegerCoordinate } from "../../../../shared/seamlessMapIndex";

export interface ChunkOwnershipRectangle {
  readonly minimumX: number;
  readonly minimumY: number;
  readonly maximumX: number;
  readonly maximumY: number;
}

export function chunkOwnsPosition(ownership: ChunkOwnershipRectangle | null, sourceX: number, sourceY: number): boolean {
  if (ownership === null) return false;
  const x = seamlessIntegerCoordinate(sourceX), y = seamlessIntegerCoordinate(sourceY);
  return x >= ownership.minimumX && x < ownership.maximumX && y >= ownership.minimumY && y < ownership.maximumY;
}
