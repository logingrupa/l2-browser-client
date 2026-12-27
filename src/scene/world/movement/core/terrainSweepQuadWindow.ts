export interface TerrainQuadGrid {
  readonly quadColumns: number;
  readonly quadRows: number;
}

export interface TerrainWindowHorizontalPoint {
  readonly x: number;
  readonly y: number;
}

export interface TerrainQuadPosition {
  readonly column: number;
  readonly row: number;
}

export interface TerrainQuadStep {
  readonly stepIndex: number;
  readonly quads: readonly TerrainQuadPosition[];
}

type HorizontalAxis = "x" | "y";

interface CrossAxisRange {
  readonly minimum: number;
  readonly maximum: number;
}

const clampedQuadIndex = (localCoordinate: number, lastQuadIndex: number) => Math.min(Math.max(Math.trunc(localCoordinate), 0), lastQuadIndex);

function crossAxisRangeInsideStep(start: TerrainWindowHorizontalPoint, end: TerrainWindowHorizontalPoint, alongAxis: HorizontalAxis, stepIndex: number,
  isFirstStep: boolean, isLastStep: boolean): CrossAxisRange {
  const crossAxis: HorizontalAxis = alongAxis === "x" ? "y" : "x";
  const alongDelta = end[alongAxis] - start[alongAxis];
  const timeAt = (alongCoordinate: number) => (alongCoordinate - start[alongAxis]) / alongDelta;
  const stepEdgeTimes = [timeAt(stepIndex), timeAt(stepIndex + 1)];
  const clampedTime = (time: number) => Math.min(Math.max(time, 0), 1);
  const entryTime = isFirstStep ? 0 : clampedTime(Math.min(...stepEdgeTimes)), exitTime = isLastStep ? 1 : clampedTime(Math.max(...stepEdgeTimes));
  const crossAt = (time: number) => start[crossAxis] + (end[crossAxis] - start[crossAxis]) * time;
  const entryCross = crossAt(entryTime), exitCross = crossAt(exitTime);
  return { minimum: Math.min(entryCross, exitCross), maximum: Math.max(entryCross, exitCross) };
}

export function terrainQuadSteps(grid: TerrainQuadGrid, start: TerrainWindowHorizontalPoint, end: TerrainWindowHorizontalPoint, radius: number): TerrainQuadStep[] {
  const lastQuadColumn = grid.quadColumns - 1, lastQuadRow = grid.quadRows - 1;
  const startQuad = { column: clampedQuadIndex(start.x, lastQuadColumn), row: clampedQuadIndex(start.y, lastQuadRow) };
  const endQuad = { column: clampedQuadIndex(end.x, lastQuadColumn), row: clampedQuadIndex(end.y, lastQuadRow) };
  if (startQuad.column === endQuad.column && startQuad.row === endQuad.row) return [{ stepIndex: startQuad.column, quads: [startQuad] }];
  const alongAxis: HorizontalAxis = startQuad.column !== endQuad.column ? "x" : "y";
  const firstStepIndex = alongAxis === "x" ? startQuad.column : startQuad.row, lastStepIndex = alongAxis === "x" ? endQuad.column : endQuad.row;
  const lastCrossIndex = alongAxis === "x" ? lastQuadRow : lastQuadColumn, stepDirection = Math.sign(lastStepIndex - firstStepIndex);
  const steps: TerrainQuadStep[] = [];
  for (let stepOffset = 0; stepOffset <= Math.abs(lastStepIndex - firstStepIndex); stepOffset += 1) {
    const stepIndex = firstStepIndex + stepOffset * stepDirection;
    const crossRange = crossAxisRangeInsideStep(start, end, alongAxis, stepIndex, stepIndex === firstStepIndex, stepIndex === lastStepIndex);
    const quads: TerrainQuadPosition[] = [];
    const lastCrossInStep = clampedQuadIndex(crossRange.maximum + radius, lastCrossIndex);
    for (let crossIndex = clampedQuadIndex(crossRange.minimum - radius, lastCrossIndex); crossIndex <= lastCrossInStep; crossIndex += 1) {
      quads.push(alongAxis === "x" ? { column: stepIndex, row: crossIndex } : { column: crossIndex, row: stepIndex });
    }
    steps.push({ stepIndex, quads });
  }
  return steps;
}
