import type { PawnLocomotionAnimationInspection, PawnLocomotionPlayedSelection } from "../animation/pawnLocomotionAnimation";

function tickDecisionText(choice: PawnLocomotionAnimationInspection["run"]): string {
  if (choice === null) return "no selection yet";
  if (choice.status === "play") return `${choice.clip} (${choice.key})`;
  if (choice.status === "keep-current") return `current sequence kept (${choice.key}: ${choice.cause})`;
  return `current clip kept (${choice.reason})`;
}

export function lastPlayedLocomotionClipText(lastPlayed: PawnLocomotionPlayedSelection | null, choice: PawnLocomotionAnimationInspection["run"]): string {
  if (lastPlayed === null) return tickDecisionText(choice);
  const playedText = `${lastPlayed.clip} (${lastPlayed.key})`;
  return choice?.status === "play" ? playedText : `${playedText}; this tick ${tickDecisionText(choice)}`;
}
