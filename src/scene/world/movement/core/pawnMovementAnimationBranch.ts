import type { PawnBody } from "./pawnBody";

export type PawnMovementAnimationBranch = "standing" | "moving" | "falling";

export function movementAnimationBranchOfBody(body: Pick<PawnBody, "velocity" | "mode">): PawnMovementAnimationBranch {
  const { x, y, z } = body.velocity;
  if (x === 0 && y === 0 && z === 0) return "standing";
  return body.mode === "falling" ? "falling" : "moving";
}
