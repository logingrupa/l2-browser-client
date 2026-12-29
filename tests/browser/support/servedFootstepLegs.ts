import type { SourcePosition } from "../../../src/world/sourceFrame";

export interface FootstepLeg {
  readonly start: SourcePosition;
  readonly end: SourcePosition;
  readonly source: string;
}

export interface ServedFootstepLegs {
  readonly woodStair: FootstepLeg;
  readonly bsp: FootstepLeg;
}

export const woodStairTopWestEdgeOnCaptureRow38 = 10752;
const captureRow37PawnZ = -3059;
const captureRow38Position: SourcePosition = { x: 11091.162109375, y: 95368, z: -3059.999267578125 };
const captureRow61PawnZ = -2592.706787109375;
const captureRow63Position: SourcePosition = { x: 9080.1494140625, y: 78592, z: -2586.85791015625 };
const captureSource = "rea-in/20261130-footstep-fs1/steps.jsonl (sha256 b865072d…)";

export function horizontalLegUnits(leg: Pick<FootstepLeg, "start" | "end">): number {
  return Math.hypot(leg.end.x - leg.start.x, leg.end.y - leg.start.y);
}

export function servedFootstepLegs(pawnCollisionRadius: number): ServedFootstepLegs {
  const woodStair: FootstepLeg = {
    start: { x: woodStairTopWestEdgeOnCaptureRow38 + pawnCollisionRadius, y: captureRow38Position.y, z: captureRow37PawnZ },
    end: captureRow38Position,
    source: "start: the west edge of the flat walkable top of the served 20_20 chunk-1-3 collision placement export 922 "
      + "(interlude:20_20.StaticMeshActor1910) on the y of capture row 38, traced by tests/unit/servedFootstepLegs.test.ts, "
      + `inset by the served pawn collision radius, at the pawn z of capture row 37; end: ${captureSource} row 38`,
  };
  const bsp: FootstepLeg = {
    start: { x: captureRow63Position.x - horizontalLegUnits(woodStair), y: captureRow63Position.y, z: captureRow61PawnZ },
    end: captureRow63Position,
    source: "start: as far west of capture row 63 as the wood stair leg is long, on the served 20_20 BSP floor traced by "
      + `tests/unit/servedFootstepLegs.test.ts, at the pawn z of capture row 61; end: ${captureSource} row 63`,
  };
  return { woodStair, bsp };
}

export function footstepRowsAddedSince<Row>(rowsBeforeLeg: readonly Row[], rowsAfterLeg: readonly Row[]): readonly Row[] {
  const lastRowBeforeLeg = rowsBeforeLeg.at(-1);
  if (lastRowBeforeLeg === undefined) return rowsAfterLeg;
  const lastRowBeforeLegText = JSON.stringify(lastRowBeforeLeg);
  const rowTextsNewestFirst = rowsAfterLeg.map(row => JSON.stringify(row)).reverse();
  const rowsAfterMarker = rowTextsNewestFirst.indexOf(lastRowBeforeLegText);
  return rowsAfterMarker < 0 ? rowsAfterLeg : rowsAfterLeg.slice(rowsAfterLeg.length - rowsAfterMarker);
}
