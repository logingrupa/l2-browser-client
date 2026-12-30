import type { MeleeAttackAnimationInspection } from "../animation/meleeAttackAnimation";
import { npcAttackAnswers } from "../animation/meleeAttackAction";
import { npcLocomotionAnswers } from "../animation/pawnLocomotionNamedGaps";
import { pawnAnimationRateFactorsText } from "../animation/pawnMovementAnimationRates";
import type { PawnLocomotionAnimationInspection } from "../animation/pawnLocomotionAnimation";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { VariableInfo } from "../ui/devSheet/types";
import { lastPlayedLocomotionClipText } from "./pawnLocomotionClipText";
import { pawnClipRatesText, pawnClipRateSource } from "./pawnLocomotionVariables";
import { deadFlagVariable, waitClipVariable, waitTypeVariable, type PawnWaitPoseRead } from "./pawnWaitPoseVariables";
import type {
  SpawnedPawnGaitSource, SpawnedPawnKind, SpawnedPawnLocomotion, SpawnedPawnLocomotionInspection, SpawnedPawnNpcSpeed,
} from "./spawnedPawnLocomotion";

type SpawnedPawnLocomotionSource = Pick<SpawnedPawnLocomotion, "inspection">;

const pawnLocomotionSourceOfKind: Readonly<Record<SpawnedPawnKind, string>> = {
  character: "The local player's UpdateMovementAnimation owner, one per spawned character: CurWeaponType from the character's served "
    + "equipment (direct class-id mode, CharInfo), clips from the package of its served characterTemplateIndex, combat stance from its own attacks.",
  npc: "The local player's UpdateMovementAnimation owner, one per spawned NPC: CurWeaponType from the NPC's served hands (NpcInfo body parts 7 "
    + "and 8, GetItemClassID 0x10482100 then GetAnimType 0x10485c10 in class-id mode with the NPC left-slot rule), clips from its served profile "
    + `animationFamilyClips, combat stance from AutoAttackStart and its own attacks (${npcLocomotionAnswers} q3.json eeaaceef, q6.json b4cd98d7, `
    + "q7.json ba9a2e2b).",
};

const gaitSource = "MoveType, the second NpcInfo or CharInfo byte read only when the packet creates the pawn (0x1049547c, 0x1049652a), then "
  + "OnChangeMoveType 0x10489080; an update carrying another locomotion changes nothing.";

const gaitSourceTexts: Readonly<Record<SpawnedPawnGaitSource, string>> = {
  "spawn-move-type": "spawn MoveType",
  "change-move-type": "OnChangeMoveType",
};

const npcSpeedSource = "npcgrp npc_speed (+0x58) of the row keyed by NpcClassID +0x69c, the NpcInfo id minus 1,000,000, a float32; GetRunAnimRate "
  + `0x1061fe20 and GetWalkAnimRate 0x1061fd60 multiply it when it is not 0; wait and AtkWait do not (${npcLocomotionAnswers} q4.json d05dedde, `
  + "q6.json b4cd98d7).";

const clipRateFactorsSource = "Each factor of the played rate: RunAnimRate[w] +0x1180 and WalkAnimRate[w] +0x1160 from the served profile "
  + "animationRates (1 when 0), npc_speed +0x58 for an NPC with a nonzero npcgrp row, and moveMultiplier +0x6b4 from the server's UserInfo; a "
  + "missing factor names its gap and the clip plays at its source rate.";

const turnClipSource = "TurnAnimName[CurWeaponType] (+0x78c, getter 0x10617620) while the stationary yaw change exceeds 1 heading unit per ms; a "
  + "key-absent family names animation-family-key-absent and keeps the current clip.";

const meleeAttackSource = "The local player's OnAttack owner, one per spawned pawn: OnAttack 0x10497900 on the attack command with this pawn as attacker, "
  + "then SwordAttackProcess (appRand() % 3 over Atk01 to Atk03AnimName[CurWeaponType]), BowAttackProcess or ThrowAttackProcess (Atk01AnimName[CurWeaponType], "
  + "no draw), played at r = AttackSpeedRate x Atk0NAnimRate (0 read as 1): rate r x 1.1 and tween 0.1 / r for the sword, rate r and tween 0.2 / r for "
  + `the bow and throw; no bNpc or remote attacker test (${npcAttackAnswers} q1.json 1f8a96c3, q2.json 5054b674, q3.json 9dd21350, q4.json 64a70d7b).`;

function npcSpeedText(npcSpeed: SpawnedPawnNpcSpeed): string {
  if (npcSpeed.status === "factor") return `served ${npcSpeed.npcSpeed}`;
  if (npcSpeed.status === "no-factor") return `no factor (${npcSpeed.cause})`;
  if (npcSpeed.status === "unserved") return npcSpeed.reason;
  if (npcSpeed.status === "npc-id-absent") return "no npcId spawned";
  return npcSpeed.status === "unread" ? "unread" : "not an NPC";
}

function weaponTypeText(weaponType: WeaponAnimTypeRead | null): string {
  if (weaponType === null) return "unread";
  return weaponType.status === "resolved" ? `CurWeaponType ${weaponType.weaponType}` : weaponType.reason;
}

function gaitText({ gait, gaitSource: source }: SpawnedPawnLocomotionInspection): string {
  return gait === null || source === null ? "unserved" : `${gait} (${gaitSourceTexts[source]})`;
}

function clipRateFactorsText({ rateFactors }: PawnLocomotionAnimationInspection): string {
  return `run ${pawnAnimationRateFactorsText(rateFactors.run)}; walk ${pawnAnimationRateFactorsText(rateFactors.walk)}; `
    + `wait ${pawnAnimationRateFactorsText(rateFactors.wait)}; turn ${pawnAnimationRateFactorsText(rateFactors.turn)}`;
}

function loadedLocomotionText(text: (locomotion: PawnLocomotionAnimationInspection) => string) {
  return ({ locomotion }: SpawnedPawnLocomotionInspection) => locomotion === null ? "model loading" : text(locomotion);
}

const standingWaitText = loadedLocomotionText(({ lastPlayed, standingWait }) => lastPlayedLocomotionClipText(lastPlayed.standingWait, standingWait));
const runText = loadedLocomotionText(({ lastPlayed, run }) => lastPlayedLocomotionClipText(lastPlayed.run, run));
const walkText = loadedLocomotionText(({ lastPlayed, walk }) => lastPlayedLocomotionClipText(lastPlayed.walk, walk));
const turnText = loadedLocomotionText(({ lastPlayed, turn }) => lastPlayedLocomotionClipText(lastPlayed.turn, turn));

function meleeAttackPlayText({ last, lastPlayAnim }: MeleeAttackAnimationInspection): string {
  if (last === null) return "no attack yet";
  if (last.status === "gap") return `current clip kept (${last.reason})`;
  const draw = last.appRandDraw === null ? "" : `, appRand ${last.appRandDraw}`;
  if (last.status === "keep-current") return `current sequence kept (${last.key}${draw}: none-name)`;
  const pacing = lastPlayAnim?.pacing;
  const pacingText = pacing === undefined ? "" : pacing.status === "served" ? ` at rate ${pacing.rate}, tween ${pacing.tweenSeconds}`
    : ` at its source rate (${pacing.missingInputs.join(", ")})`;
  return `${last.clip} (${last.key}${draw})${pacingText}`;
}

const meleeAttackText = ({ meleeAttack }: SpawnedPawnLocomotionInspection) => meleeAttack === null ? "model loading" : meleeAttackPlayText(meleeAttack);

function spawnedPawnText(inspection: SpawnedPawnLocomotionInspection): string {
  return `${inspection.entityId}: ${weaponTypeText(inspection.weaponType)}; wait ${standingWaitText(inspection)}; run ${runText(inspection)}`;
}

export function readSpawnedPawnWaitPose(spawnedPawnLocomotion: SpawnedPawnLocomotionSource, entityId: string): PawnWaitPoseRead {
  const inspection = spawnedPawnLocomotion.inspection().find(spawned => spawned.entityId === entityId);
  if (inspection === undefined) return "despawned";
  return inspection.locomotion ?? "model loading";
}

export function spawnedPawnLocomotionSummary(spawnedPawnLocomotion: SpawnedPawnLocomotionSource): string {
  const inspections = spawnedPawnLocomotion.inspection();
  return inspections.length === 0 ? "no spawned pawns" : inspections.map(spawnedPawnText).join(" | ");
}

export function spawnedPawnVariables(spawnedPawnLocomotion: SpawnedPawnLocomotionSource, entityId: string, pawn: SpawnedPawnKind): VariableInfo[] {
  const source = pawnLocomotionSourceOfKind[pawn];
  const pawnText = (text: (inspection: SpawnedPawnLocomotionInspection) => string) => () => {
    const inspection = spawnedPawnLocomotion.inspection().find(spawned => spawned.entityId === entityId);
    return inspection === undefined ? "despawned" : text(inspection);
  };
  const readWaitPose = () => readSpawnedPawnWaitPose(spawnedPawnLocomotion, entityId);
  const clipVariable = (family: string, text: (inspection: SpawnedPawnLocomotionInspection) => string, clipSource: string): VariableInfo =>
    ({ name: `${entityId}.${family}Clip`, value: pawnText(text), values: "original clip (family key) | kept clip and its reason", source: clipSource,
      status: "native" });
  const npcRows: VariableInfo[] = pawn === "npc" ? [{ name: `${entityId}.npcSpeed`, value: pawnText(inspection => npcSpeedText(inspection.npcSpeed)),
    values: "served npc_speed | no factor | gap reason", source: npcSpeedSource, status: "native" }] : [];
  return [
    { name: `${entityId}.weaponType`, value: pawnText(inspection => weaponTypeText(inspection.weaponType)), values: "CurWeaponType | gap reason",
      source, status: "native" },
    { name: `${entityId}.gait`, value: pawnText(gaitText), values: "run | walk (spawn MoveType | OnChangeMoveType) | unserved", source: gaitSource,
      status: "native" },
    ...npcRows,
    { name: `${entityId}.clipRates`, value: pawnText(loadedLocomotionText(pawnClipRatesText)),
      values: "played rate per family | source rate with the missing inputs", source: pawnClipRateSource, status: "native" },
    { name: `${entityId}.clipRateFactors`, value: pawnText(loadedLocomotionText(clipRateFactorsText)),
      values: "factor value | factor missing (gap)", source: clipRateFactorsSource, status: "native" },
    waitTypeVariable(entityId, readWaitPose),
    deadFlagVariable(entityId, readWaitPose),
    waitClipVariable(entityId, readWaitPose),
    clipVariable("walk", walkText, "WalkAnimName[CurWeaponType] (0x10341620, +0x7ac); a gap keeps the current channel 0 clip"),
    clipVariable("run", runText, "RunAnimName[CurWeaponType] (0x10341640, +0x7cc); a gap keeps the current channel 0 clip"),
    clipVariable("turn", turnText, turnClipSource),
    { name: `${entityId}.attack`, value: pawnText(meleeAttackText), values: "drawn clip (family key, appRand draw) at its played rate and tween | "
      + "source rate with the missing inputs | kept clip and its reason", source: meleeAttackSource, status: "native" },
    { name: `${entityId}.namedGaps`, value: pawnText(inspection => inspection.namedGaps.map(gap => gap.name).join(", ")), values: "open gaps",
      source, status: "unverified" },
  ];
}

export function spawnedPawnLocomotionVariables(spawnedPawnLocomotion: SpawnedPawnLocomotionSource): VariableInfo[] {
  return spawnedPawnLocomotion.inspection().flatMap(({ entityId, pawn }) => spawnedPawnVariables(spawnedPawnLocomotion, entityId, pawn));
}
