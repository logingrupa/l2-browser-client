import fixtureText from "./throw-end-ta1-20261227.json?raw";

export interface ThrowEndNativeTickRow {
  readonly tick: number;
  readonly action: number;
  readonly attackState: number;
  readonly totalShots: number;
  readonly targetHeld: boolean;
}

interface ThrowEndActionRow {
  readonly action: number;
  readonly attackState: number;
  readonly targetHeld: boolean;
}

interface SwordChannelZeroRead {
  readonly clip: string;
  readonly frame: number;
}

interface SwordFirstNativeTick {
  readonly tick: number;
  readonly onAttackReturn: SwordChannelZeroRead;
  readonly nActionProcessEnter: SwordChannelZeroRead & { readonly returnVA: string };
  readonly nActionProcessLeave: ThrowEndActionRow & SwordChannelZeroRead & { readonly totalShots: number; readonly lastFrame: number };
}

export interface ThrowEndTa1Fixture {
  readonly limit: string;
  readonly manifest: { readonly file: string; readonly sha256: string };
  readonly reports: Readonly<Record<"q1" | "q2" | "q3", string>>;
  readonly capture: { readonly file: string; readonly sha256: string };
  readonly channelZeroClip: string;
  readonly throwOnAttackReturn: ThrowEndActionRow;
  readonly swordOnAttackReturn: ThrowEndActionRow;
  readonly firstNativeTickNActionProcessReturn: string;
  readonly throwRunsAfterEachNativeTick: Readonly<Record<"throw-1" | "throw-2", readonly ThrowEndNativeTickRow[]>>;
  readonly throwActionClear: string;
  readonly idleCleanupCall: string;
  readonly idleCleanupReturn: string;
  readonly swordActionStop: { readonly call: string; readonly return: string; readonly before: ThrowEndActionRow; readonly after: ThrowEndActionRow };
  readonly swordFirstNativeTick: SwordFirstNativeTick;
  readonly attackShotOrHitDuringThrow: number;
  readonly attackShotOrHitDuringSword: number;
}

export const throwEndTa1 = JSON.parse(fixtureText) as ThrowEndTa1Fixture;

export const throwEndTa1ManifestPrefix = `manifest ${throwEndTa1.manifest.sha256.slice(0, 8)}`;

export function throwEndTa1ReportCitation(report: keyof ThrowEndTa1Fixture["reports"]): string {
  return `${report}.json ${throwEndTa1.reports[report].slice(0, 8)}`;
}
