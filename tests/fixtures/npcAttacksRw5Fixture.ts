import fixtureText from "./npc-attacks-rw5-20261230.json?raw";

interface CapturedAttackPlays {
  readonly appRand: readonly number[];
  readonly clips: readonly string[];
  readonly rate: number;
  readonly tween: number;
}

interface CapturedRangedPlay {
  readonly clip: string;
  readonly rate: number;
  readonly tween: number;
}

export interface NpcAttacksRw5Fixture {
  readonly limit: string;
  readonly manifest: { readonly file: string; readonly sha256: string };
  readonly reports: Readonly<Record<"q1" | "q2" | "q3" | "q4" | "q7", string>>;
  readonly attackSpeedRate: number;
  readonly npcSwordAttacks: Readonly<Record<"npc20001" | "npc20301", CapturedAttackPlays>>;
  readonly npcSwordStates: Readonly<Record<"npc20001" | "npc30001", readonly string[]>>;
  readonly characterSwordAttacks: CapturedAttackPlays;
  readonly bowPlays: Readonly<Record<"npc20301 bow" | "char bow", CapturedRangedPlay>>;
  readonly throwPlays: Readonly<Record<"npc20296 throw" | "char throw" | "npc20001 throw", CapturedRangedPlay & { readonly returned: number }>>;
  readonly throwStates: Readonly<Record<"npc20296 throw" | "char throw" | "npc20001 throw", readonly string[]>>;
}

export const npcAttacksRw5 = JSON.parse(fixtureText) as NpcAttacksRw5Fixture;

export const npcAttacksRw5ManifestPrefix = `manifest ${npcAttacksRw5.manifest.sha256.slice(0, 8)}`;

export function npcAttacksRw5ReportCitation(report: keyof NpcAttacksRw5Fixture["reports"]): string {
  return `${report}.json ${npcAttacksRw5.reports[report].slice(0, 8)}`;
}
