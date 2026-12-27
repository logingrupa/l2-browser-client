import { confirmedInterludeConstantRow } from "./referenceConstant";

export interface SeamlessMapIndex {
  x: number;
  y: number;
}

const tileIndexEvidence = "DB-27 tile-index.json a461b016 (REA zone-ownership-db27 commit 620999dc, manifest e3008915)";
const engineConstant = (virtualAddress: string, binary64Bits: string, use: string) =>
  `${tileIndexEvidence}; Engine.dll 4dd2f63c constant ${virtualAddress} (binary64 ${binary64Bits}); ${use}`;

export const SEAMLESS_TILE_LEVEL_CONSTANTS = {
  xOffset: confirmedInterludeConstantRow("seamless-tile-level.x-offset", 360448,
    engineConstant("0x108b2ee8", "0x4116000000000000", "GetSWMapXY 0x105887b0 adds it to X truncated toward zero by the FVector overload 0x10588890")),
  yOffset: confirmedInterludeConstantRow("seamless-tile-level.y-offset", 294912,
    engineConstant("0x108b5740", "0x4112000000000000", "GetSWMapXY 0x105887b0 adds it to Y truncated toward zero by the FVector overload 0x10588890")),
  scale: confirmedInterludeConstantRow("seamless-tile-level.scale", 2 ** -15,
    engineConstant("0x10898798", "0x3f00000000000000", "GetSWMapXY 0x105887b0 multiplies each offset coordinate by it, exact in binary64 and x87 64-bit")),
  bias: confirmedInterludeConstantRow("seamless-tile-level.bias", 9,
    engineConstant("0x108a3588", "0x4022000000000000", "GetSWMapXY 0x105887b0 adds it before _ftol2 truncates toward zero")),
  tableSide: confirmedInterludeConstantRow("seamless-tile-level.table-side", 100,
    `${tileIndexEvidence}; the level table 0x10c59710 holds 100 x 100 slots at 0x10c59710 + 4 * (100 * MapX + MapY), and its accessor 0x10598d90 asserts X, then Y, in [0, 0x63]`),
} as const;

export const seamlessMapAssertExpressions = { x: "x >= 0 && x < MAX_X", y: "y >= 0 && y < MAX_Y" } as const;

const { xOffset, yOffset, scale, bias, tableSide } = SEAMLESS_TILE_LEVEL_CONSTANTS;
const tileIdsBySlot = new Array<string | undefined>(tableSide.value * tableSide.value);
const lookupIndex: SeamlessMapIndex = { x: 0, y: 0 };

export const integerTowardZero = (value: number) => Math.trunc(value) + 0;

export const tileIdOfGrid = (column: number, row: number) => `${String(column).padStart(2, "0")}_${String(row).padStart(2, "0")}`;

export const seamlessIntegerCoordinate = (sourceCoordinate: number) => integerTowardZero(Math.fround(sourceCoordinate));

function seamlessAxisIndexOfCoordinate(coordinate: number, offset: number, assertExpression: string): number {
  const index = integerTowardZero((coordinate + offset) * scale.value + bias.value);
  if (!(index >= 0 && index < tableSide.value)) {
    throw new RangeError(`Seamless map index ${index} of source coordinate ${coordinate} fails the native assert ${assertExpression}.`);
  }
  return index;
}

export function seamlessMapIndexOf(sourceX: number, sourceY: number, target: SeamlessMapIndex): SeamlessMapIndex {
  target.x = seamlessAxisIndexOfCoordinate(seamlessIntegerCoordinate(sourceX), xOffset.value, seamlessMapAssertExpressions.x);
  target.y = seamlessAxisIndexOfCoordinate(seamlessIntegerCoordinate(sourceY), yOffset.value, seamlessMapAssertExpressions.y);
  return target;
}

export function seamlessTerrainInfoTileIndexOf(terrainX: number, terrainY: number): SeamlessMapIndex {
  return {
    x: seamlessAxisIndexOfCoordinate(Math.fround(terrainX), xOffset.value, seamlessMapAssertExpressions.x),
    y: seamlessAxisIndexOfCoordinate(Math.fround(terrainY), yOffset.value, seamlessMapAssertExpressions.y),
  };
}

export const seamlessIndexInTable = (index: SeamlessMapIndex) => index.x >= 0 && index.x < tableSide.value && index.y >= 0 && index.y < tableSide.value;

export function seamlessIndexTileId(index: SeamlessMapIndex): string {
  if (!seamlessIndexInTable(index)) throw new RangeError(`Seamless map index ${index.x}, ${index.y} lies outside the level table.`);
  return tileIdsBySlot[index.x * tableSide.value + index.y] ??= tileIdOfGrid(index.x, index.y);
}

const tileIdPattern = /^(\d{2})_(\d{2})$/;

export function seamlessIndexOfTileId(tileId: string): SeamlessMapIndex {
  const match = tileIdPattern.exec(tileId);
  if (match === null) throw new RangeError(`Tile id ${JSON.stringify(tileId)} is not XX_YY.`);
  return { x: Number(match[1]), y: Number(match[2]) };
}

export interface SeamlessTileSourceRectangle {
  readonly minimumX: number;
  readonly minimumY: number;
  readonly maximumX: number;
  readonly maximumY: number;
}

export function seamlessTileSourceRectangle(tileId: string): SeamlessTileSourceRectangle {
  const index = seamlessIndexOfTileId(tileId), tileSourceSize = 1 / scale.value;
  const minimumX = (index.x - bias.value) * tileSourceSize - xOffset.value, minimumY = (index.y - bias.value) * tileSourceSize - yOffset.value;
  return { minimumX, minimumY, maximumX: minimumX + tileSourceSize, maximumY: minimumY + tileSourceSize };
}

export function seamlessTileIdOf(sourceX: number, sourceY: number): string {
  return seamlessIndexTileId(seamlessMapIndexOf(sourceX, sourceY, lookupIndex));
}
