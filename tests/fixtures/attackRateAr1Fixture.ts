import fixtureText from "./attack-rate-ar1-20261228.json?raw";

interface CapturedAttack {
  readonly label: string;
  readonly clip: string;
  readonly weaponType: number;
  readonly attackSpeedRate6b0: number;
  readonly getRate: number;
  readonly frames: number;
  readonly sequenceRate: number;
  readonly playAnim: { readonly rate: number; readonly tween: number };
  readonly lastFrame: number;
  readonly atkShotNum640: number;
  readonly shotsDone644: number;
  readonly attackShotNotifyFrames: readonly number[];
}

interface LiveAttackAnimRates {
  readonly weaponType: number;
  readonly rates: readonly number[];
}

export interface AttackRateAr1Fixture {
  readonly source: string;
  readonly files: Readonly<Record<"manifest.json" | "attacks.json" | "q1.json" | "q3.json", string>>;
  readonly liveAttackAnimRates: Readonly<Record<"sword" | "sword, doubles 1.3 and 1.2" | "dual swords" | "bow", LiveAttackAnimRates>>;
  readonly attackAnimRateExceptions: readonly { readonly file: string; readonly section: string; readonly key: string; readonly value: string }[];
  readonly attackShotCountsByClip: Readonly<Record<"sword" | "dual swords" | "bow", { readonly weaponType: number; readonly clips: Readonly<Record<string, number>> }>>;
  readonly attacks: readonly CapturedAttack[];
}

export const attackRateAr1 = JSON.parse(fixtureText) as AttackRateAr1Fixture;
