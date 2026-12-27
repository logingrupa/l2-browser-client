import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";
import { seamlessMapIndexOf, type SeamlessMapIndex } from "../../shared/seamlessMapIndex";

export type SeamlessRequestDirection = 0x01 | 0x02 | 0x10 | 0x20;

export interface SeamlessAnchorState {
  anchorX: number;
  anchorY: number;
  phaseX: number;
  phaseY: number;
  direction: SeamlessRequestDirection | null;
  primary: SeamlessMapIndex | null;
  secondary: SeamlessMapIndex | null;
}

export interface SeamlessHorizontalPosition {
  readonly x: number;
  readonly y: number;
}

interface SeamlessRequestRule {
  readonly direction: SeamlessRequestDirection;
  readonly axis: "x" | "y";
  readonly step: -1 | 1;
}

const streamingEvidence = "DB-28 streaming.json 91619ff4 (REA seamless-edges-db28 commit a389d400, manifest b79ddbce)";
const engineConstant = (virtualAddress: string, bits: string, use: string) => `${streamingEvidence}; Engine.dll 4dd2f63c constant ${virtualAddress} (binary64 ${bits}); ${use}`;

export const SEAMLESS_LEVEL_ANCHOR_CONSTANTS = {
  anchorStep: confirmedInterludeConstantRow("seamless-level-anchor.step", 8192,
    engineConstant("0x108bb6c0", "0x40c0000000000000", "AdjustTerrain 0x1059be70 tests each axis strictly against it at 0x1059bf63 and advances the anchor by it")),
  marginTileParts: confirmedInterludeConstantRow("seamless-level-anchor.margin-tile-parts", 8,
    engineConstant("0x10891830", "0x4020000000000000", "Tick 0x10597510 computes (8 - GL2SeamlessMaginotLine) * 32768 * 0.0625")),
  marginTileSize: confirmedInterludeConstantRow("seamless-level-anchor.margin-tile-size", 32768,
    engineConstant("0x10854b70", "0x40e0000000000000", "Tick 0x10597510 margin factor")),
  marginPartScale: confirmedInterludeConstantRow("seamless-level-anchor.margin-part-scale", 0.0625,
    engineConstant("0x10882e20", "0x3fb0000000000000", "Tick 0x10597510 margin factor")),
  maginotLine: confirmedInterludeConstantRow("seamless-level-anchor.maginot-line", 0.75,
    `${streamingEvidence}; Core.dll 9462f87a default 0x10237374 (binary32 0x3f400000); stock l2.ini 9881523b holds no [ClippingRange] SeamlessMaginotLine key, so Engine 0x10579e79 keeps the default`),
} as const;

const { anchorStep, marginTileParts, marginTileSize, marginPartScale, maginotLine } = SEAMLESS_LEVEL_ANCHOR_CONSTANTS;

export const seamlessCatchUpMargin = Math.fround((marginTileParts.value - maginotLine.value) * marginTileSize.value * marginPartScale.value);

const seamlessRequestRules: readonly SeamlessRequestRule[] = [
  { direction: 0x01, axis: "x", step: -1 }, { direction: 0x02, axis: "x", step: 1 },
  { direction: 0x10, axis: "y", step: -1 }, { direction: 0x20, axis: "y", step: 1 },
];

const otherAxis = (axis: "x" | "y") => axis === "x" ? "y" : "x";
const phaseOf = (state: SeamlessAnchorState, axis: "x" | "y") => axis === "x" ? state.phaseX : state.phaseY;
const anchorOf = (state: SeamlessAnchorState, axis: "x" | "y") => axis === "x" ? state.anchorX : state.anchorY;
const ruleOf = (direction: SeamlessRequestDirection) => seamlessRequestRules.find(rule => rule.direction === direction)!;

export function seededAnchorPosition(terrainLocation: SeamlessHorizontalPosition): SeamlessHorizontalPosition {
  return { x: Math.fround(terrainLocation.x), y: Math.fround(terrainLocation.y) };
}

export function seededSeamlessAnchor(terrainLocation: SeamlessHorizontalPosition): SeamlessAnchorState {
  const seeded = seededAnchorPosition(terrainLocation);
  return { anchorX: seeded.x, anchorY: seeded.y, phaseX: 0, phaseY: 0, direction: null, primary: null, secondary: null };
}

const seamlessRequestPending = (state: SeamlessAnchorState) => state.primary !== null || state.secondary !== null;
const noSeamlessMapIndices: readonly SeamlessMapIndex[] = Object.freeze([]);

export function chooseSeamlessRequest(pawn: SeamlessHorizontalPosition, state: SeamlessAnchorState): boolean {
  if (seamlessRequestPending(state)) return false;
  for (const rule of seamlessRequestRules) {
    if (!(rule.step * (Math.fround(pawn[rule.axis]) - anchorOf(state, rule.axis)) > anchorStep.value)) continue;
    const primary = seamlessMapIndexOf(state.anchorX, state.anchorY, { x: 0, y: 0 });
    if (rule.step * phaseOf(state, rule.axis) <= 0) primary[rule.axis] += rule.step;
    const secondary = { ...primary };
    secondary[otherAxis(rule.axis)] -= Math.sign(phaseOf(state, otherAxis(rule.axis)));
    state.direction = rule.direction;
    state.primary = primary;
    state.secondary = secondary;
    return true;
  }
  return false;
}

export function advanceSeamlessAnchor(state: SeamlessAnchorState): void {
  if (state.direction === null) throw new Error("The seamless anchor holds no pending request to advance.");
  const { axis, step } = ruleOf(state.direction);
  const phase = phaseOf(state, axis);
  const advancedPhase = step > 0 ? (phase - 3) % 4 + 2 : (phase + 2) % 4 - 1;
  const advancedAnchor = Math.fround(anchorOf(state, axis) + step * anchorStep.value);
  if (axis === "x") { state.anchorX = advancedAnchor; state.phaseX = advancedPhase; }
  else { state.anchorY = advancedAnchor; state.phaseY = advancedPhase; }
  clearSeamlessRequest(state);
}

export function clearSeamlessRequest(state: SeamlessAnchorState): void {
  state.direction = null;
  state.primary = null;
  state.secondary = null;
}

export function seamlessSlideCornerIndices(state: SeamlessAnchorState): readonly SeamlessMapIndex[] {
  if (state.direction === null || state.primary === null || state.secondary === null) return noSeamlessMapIndices;
  const { axis, step } = ruleOf(state.direction);
  if (phaseOf(state, otherAxis(axis)) === 0) return noSeamlessMapIndices;
  return [state.primary, state.secondary].map(index => axis === "x" ? { x: index.x - step, y: index.y } : { x: index.x, y: index.y - step });
}

export function seamlessCatchUpOffsets(pawn: SeamlessHorizontalPosition, state: SeamlessAnchorState): readonly SeamlessMapIndex[] {
  if (!seamlessRequestPending(state)) return noSeamlessMapIndices;
  const distanceX = Math.fround(pawn.x) - state.anchorX, distanceY = Math.fround(pawn.y) - state.anchorY;
  if (Math.abs(distanceX) <= seamlessCatchUpMargin && Math.abs(distanceY) <= seamlessCatchUpMargin) return noSeamlessMapIndices;
  const signX = Math.sign(distanceX), signY = Math.sign(distanceY);
  return [
    ...(signX !== 0 ? [{ x: signX, y: 0 }] : []),
    ...(signY !== 0 ? [{ x: 0, y: signY }] : []),
    ...(signX !== 0 && signY !== 0 ? [{ x: signX, y: signY }] : []),
  ];
}
