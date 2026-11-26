export interface TerrainQuadLayerPlanes {
  readonly drawn: Uint16Array;
  readonly unresolved: Uint16Array;
}

export interface TerrainQuadClassCounts {
  readonly drawnBase: number;
  readonly undecidedBase: number;
  readonly baseAfterUnconvertedLayer: number;
  readonly withoutConvertedLayer: number;
  readonly drawnOnUndecidedUnion: number;
}

const terrainQuadsUndecidedBaseReasonPrefix = "terrain-quads-undecided-base:";
const terrainQuadsBaseAfterUnconvertedLayerReasonPrefix = "terrain-quads-base-after-unconverted-layer:";
const terrainQuadsDrawnOnUndecidedUnionReasonPrefix = "terrain-quads-drawn-on-undecided-union:";
export const terrainQuadsWithoutConvertedLayerReasonPrefix = "terrain-quads-without-converted-layer:";

export function terrainQuadLayerUnion(planes: TerrainQuadLayerPlanes): Uint16Array {
  const union = new Uint16Array(planes.drawn.length);
  for (let quad = 0; quad < union.length; quad++) union[quad] = planes.drawn[quad]! | planes.unresolved[quad]!;
  return union;
}

export function countTerrainQuadClasses(planes: TerrainQuadLayerPlanes, convertedLayerBits: number): TerrainQuadClassCounts {
  let drawnBase = 0, undecidedBase = 0, baseAfterUnconvertedLayer = 0, withoutConvertedLayer = 0, drawnOnUndecidedUnion = 0;
  for (let quad = 0; quad < planes.drawn.length; quad++) {
    const unresolved = planes.unresolved[quad]!, union = planes.drawn[quad]! | unresolved;
    if (union === 0) continue;
    if ((unresolved & convertedLayerBits) !== 0) drawnOnUndecidedUnion += 1;
    if ((union & convertedLayerBits) === 0) { withoutConvertedLayer += 1; continue; }
    const lowestSetBit = union & -union;
    if ((lowestSetBit & convertedLayerBits) === 0) baseAfterUnconvertedLayer += 1;
    else if ((lowestSetBit & unresolved) !== 0) undecidedBase += 1;
    else drawnBase += 1;
  }
  return { drawnBase, undecidedBase, baseAfterUnconvertedLayer, withoutConvertedLayer, drawnOnUndecidedUnion };
}

export function terrainQuadClassReasons(counts: TerrainQuadClassCounts): string[] {
  return [
    ...(counts.undecidedBase > 0 ? [`${terrainQuadsUndecidedBaseReasonPrefix}${counts.undecidedBase}`] : []),
    ...(counts.baseAfterUnconvertedLayer > 0 ? [`${terrainQuadsBaseAfterUnconvertedLayerReasonPrefix}${counts.baseAfterUnconvertedLayer}`] : []),
    ...(counts.drawnOnUndecidedUnion > 0 ? [`${terrainQuadsDrawnOnUndecidedUnionReasonPrefix}${counts.drawnOnUndecidedUnion}`] : []),
  ];
}
