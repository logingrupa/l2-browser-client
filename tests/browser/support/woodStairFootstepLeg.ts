import type { SourcePosition } from "../../../src/world/sourceFrame";

export interface FootstepLeg {
  readonly start: SourcePosition;
  readonly end: SourcePosition;
  readonly source: string;
}

const servedFighterCollisionRadius = 9;
const woodStairTopWestEdgeOnCaptureRow = 10752;
const captureRow38Position: SourcePosition = { x: 11091.162109375, y: 95368, z: -3059.999267578125 };
const captureRow37PawnZ = -3059;

export const woodStairLegFromServedWestEdgeToCaptureRow38: FootstepLeg = {
  start: { x: woodStairTopWestEdgeOnCaptureRow + servedFighterCollisionRadius, y: captureRow38Position.y, z: captureRow37PawnZ },
  end: captureRow38Position,
  source: "start: the served 20_20 chunk-1-3 collision (asset 0808fd40…, PLAC export 922 = interlude:20_20.StaticMeshActor1910, "
    + "mesh l2fortress_01_s.fort01_command_stair01) has one flat walkable top at z -3085 crossing y 95368 from x 10752 to 11107, "
    + "inset by the served LineageWarrior.MFighter CollisionRadius 9, at the pawn z of capture row 37; "
    + "end: rea-in/20261130-footstep-fs1/steps.jsonl row 38 (sha256 b865072d…)",
};

export function horizontalLegSeconds(leg: Pick<FootstepLeg, "start" | "end">, groundUnitsPerSecond: number): number {
  return Math.hypot(leg.end.x - leg.start.x, leg.end.y - leg.start.y) / groundUnitsPerSecond;
}

export function footstepRowsAddedSince<Row>(rowsBeforeLeg: readonly Row[], rowsAfterLeg: readonly Row[]): readonly Row[] {
  const lastRowBeforeLeg = rowsBeforeLeg.at(-1);
  if (lastRowBeforeLeg === undefined) return rowsAfterLeg;
  const lastRowBeforeLegText = JSON.stringify(lastRowBeforeLeg);
  const rowTextsNewestFirst = rowsAfterLeg.map(row => JSON.stringify(row)).reverse();
  const rowsAfterMarker = rowTextsNewestFirst.indexOf(lastRowBeforeLegText);
  return rowsAfterMarker < 0 ? rowsAfterLeg : rowsAfterLeg.slice(rowsAfterLeg.length - rowsAfterMarker);
}
