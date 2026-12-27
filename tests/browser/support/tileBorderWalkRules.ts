import type { tileSeamNamedGaps } from "../../../src/scene/world/movement/core/terrainWindowPlacement";
import type { Sm1WalkTick } from "../../fixtures/movement/sm1BorderWalkFixtures";

type SourcePair = readonly [number, number];

export interface BorderWalkPosition {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface BorderWalkFloorMiss {
  readonly location: BorderWalkPosition;
  readonly terrainWindowOrigin: { readonly x: number; readonly y: number } | null;
}

export interface BorderWalkFrame extends BorderWalkPosition {
  readonly mode: string;
  readonly floorKind: string | null;
  readonly heldReason: string | null;
  readonly readiness: string | null;
  readonly isMoving: boolean;
  readonly lastFloorMiss: BorderWalkFloorMiss | null;
}

export interface TileSeamStrip {
  readonly westX: number;
  readonly eastX: number;
}

export interface SeamCrossingCheck {
  readonly frames: readonly BorderWalkFrame[];
  readonly startFloorMiss: BorderWalkFloorMiss | null;
  readonly start: SourcePair;
  readonly to: SourcePair;
  readonly ticks: readonly Sm1WalkTick[];
  readonly strip: TileSeamStrip;
  readonly bandHalfWidth: number;
  readonly floorGapBandWidth: number;
  readonly borderQuadEdgeBitsServed: boolean;
}

export interface TileBorderFallCheck {
  readonly frames: readonly BorderWalkFrame[];
  readonly startFloorMiss: BorderWalkFloorMiss | null;
  readonly lastRowY: number;
  readonly tileEdgeY: number;
  readonly bspRestCentreZ: number;
}

export const unrealPhysicsWalking = 1;
export const borderQuadEdgeBitUnservedGap: (typeof tileSeamNamedGaps)[number] = "terrain-window-border-quad-edge-bit-unserved";

export const firstVertexCoordinate = (location: number, scale: number, size: number) => location - Math.floor(size / 2) * scale;
export const lastVertexCoordinate = (location: number, scale: number, size: number) => location + (size - 1 - Math.floor(size / 2)) * scale;

export function tileSeamStrip(westLocationX: number, eastLocationX: number, scaleX: number, heightmapWidth: number): TileSeamStrip {
  const westX = lastVertexCoordinate(westLocationX, scaleX, heightmapWidth), eastX = firstVertexCoordinate(eastLocationX, scaleX, heightmapWidth);
  if (eastX - westX !== scaleX) throw new Error(`the west tile's last column X ${westX} and the east tile's first column X ${eastX} are not one ${scaleX} quad apart`);
  return { westX, eastX };
}

export const isInsideStrip = (strip: TileSeamStrip, x: number) => x >= strip.westX && x < strip.eastX;

export function borderQuadEdgeBitsServed(gaps: readonly string[], stripOwnerCellId: string): boolean {
  return !gaps.includes(borderQuadEdgeBitUnservedGap) && !gaps.includes(`${borderQuadEdgeBitUnservedGap}:${stripOwnerCellId}`);
}

const sameFloorMiss = (left: BorderWalkFloorMiss | null, right: BorderWalkFloorMiss | null) => JSON.stringify(left) === JSON.stringify(right);

export function firstFloorMissFrameIndex(frames: readonly BorderWalkFrame[], startFloorMiss: BorderWalkFloorMiss | null): number | null {
  const index = frames.findIndex(frame => !sameFloorMiss(frame.lastFloorMiss, startFloorMiss));
  return index === -1 ? null : index;
}

export const reachedLegEnd = (frames: readonly BorderWalkFrame[], startFloorMiss: BorderWalkFloorMiss | null, timedOut: boolean) =>
  !timedOut && frames.length > 0 && firstFloorMissFrameIndex(frames, startFloorMiss) === null;

export function nativeWalkingZAt(ticks: readonly Sm1WalkTick[], x: number): number | null {
  for (let tickIndex = 1; tickIndex < ticks.length; tickIndex += 1) {
    const [fromTick, fromX, , fromZ, fromPhysics] = ticks[tickIndex - 1]!, [toTick, toX, , toZ, toPhysics] = ticks[tickIndex]!;
    if (toTick - fromTick !== 1 || fromPhysics !== unrealPhysicsWalking || toPhysics !== unrealPhysicsWalking) continue;
    if (x < Math.min(fromX, toX) || x > Math.max(fromX, toX)) continue;
    return fromX === toX ? fromZ : fromZ + (toZ - fromZ) * (x - fromX) / (toX - fromX);
  }
  return null;
}

const describeX = (x: number) => x.toFixed(2);

function walkingFrameFindings(frames: readonly BorderWalkFrame[], ticks: readonly Sm1WalkTick[], floorGapBandWidth: number): string[] {
  return frames.flatMap(frame => {
    if (frame.mode !== "walking" || frame.floorKind !== "terrain" || frame.heldReason !== null) {
      return [`frame at X ${describeX(frame.x)} is ${frame.mode} on ${frame.floorKind ?? "no floor"}${frame.heldReason === null ? "" : `, held ${frame.heldReason}`}`];
    }
    const nativeZ = nativeWalkingZAt(ticks, frame.x);
    if (nativeZ === null || Math.abs(frame.z - nativeZ) <= floorGapBandWidth) return [];
    return [`frame at X ${describeX(frame.x)} has Z ${frame.z.toFixed(3)}, native ${nativeZ.toFixed(3)}, outside the ${floorGapBandWidth} floor gap band`];
  });
}

export function seamCrossingFindings(check: SeamCrossingCheck): string[] {
  const { frames, strip, bandHalfWidth } = check;
  const missIndex = firstFloorMissFrameIndex(frames, check.startFloorMiss);
  const miss = missIndex === null ? null : frames[missIndex]!.lastFloorMiss;
  const framesBeforeMiss = missIndex === null ? frames : frames.slice(0, missIndex);
  const insideBand = (x: number) => Math.abs(x - strip.eastX) <= bandHalfWidth;
  const walksWest = check.to[0] < check.start[0];
  const beforeStrip = (x: number) => walksWest ? x >= strip.eastX : x < strip.westX;
  const checkedFrames = framesBeforeMiss.filter(frame => insideBand(frame.x) && (check.borderQuadEdgeBitsServed || beforeStrip(frame.x)));
  const findings = checkedFrames.length === 0 ? [`no sampled frame lies in the seam band X ${strip.eastX - bandHalfWidth}..${strip.eastX + bandHalfWidth}`] : [];
  if (check.borderQuadEdgeBitsServed) {
    if (miss !== null && insideBand(miss.location.x)) findings.push(`floor miss at X ${describeX(miss.location.x)} inside the seam band with the border quad edge bits served`);
  } else if (miss === null) {
    findings.push(`no floor miss in the strip X ${strip.westX}..${strip.eastX} although its border quad edge bits are unserved`);
  } else if (!isInsideStrip(strip, miss.location.x)) {
    findings.push(`the first floor miss at X ${describeX(miss.location.x)} lies outside the strip X ${strip.westX}..${strip.eastX}`);
  }
  return [...findings, ...walkingFrameFindings(checkedFrames, check.ticks, check.floorGapBandWidth)];
}

export function tileBorderFallFindings(check: TileBorderFallCheck): string[] {
  const { frames, lastRowY, tileEdgeY } = check;
  const missIndex = firstFloorMissFrameIndex(frames, check.startFloorMiss);
  const findings: string[] = [];
  if (missIndex === null) findings.push("the walk had no floor miss");
  else if (frames[missIndex]!.lastFloorMiss!.location.y <= lastRowY) {
    findings.push(`the first floor miss at Y ${frames[missIndex]!.lastFloorMiss!.location.y} is not past the last row Y ${lastRowY}`);
  }
  const framesBeforeMiss = missIndex === null ? frames : frames.slice(0, missIndex);
  findings.push(...framesBeforeMiss.filter(frame => frame.y <= lastRowY && frame.mode !== "walking").map(frame => `frame at Y ${frame.y} is ${frame.mode} before the last row`));
  findings.push(...frames.filter(frame => frame.y > tileEdgeY && frame.heldReason !== null).map(frame => `frame at Y ${frame.y} past the tile edge Y ${tileEdgeY} is held ${frame.heldReason}`));
  const last = frames.at(-1);
  if (last === undefined || last.mode !== "walking" || last.floorKind !== "bsp-tree") findings.push(`the walk ended ${last?.mode ?? "with no frame"} on ${last?.floorKind ?? "no floor"}, not walking on BSP`);
  else if (last.z !== check.bspRestCentreZ) findings.push(`the pawn rests on BSP at centre Z ${last.z}, not the native ${check.bspRestCentreZ}`);
  return findings;
}

export function windowFinding(label: string, origin: { readonly x: number; readonly y: number } | null, capturedWindow: SourcePair): string | null {
  if (origin !== null && origin.x === capturedWindow[0] && origin.y === capturedWindow[1]) return null;
  return `window finding: ${label} has window ${origin === null ? "none" : `${origin.x}, ${origin.y}`}, captured ${capturedWindow[0]}, ${capturedWindow[1]}`;
}
