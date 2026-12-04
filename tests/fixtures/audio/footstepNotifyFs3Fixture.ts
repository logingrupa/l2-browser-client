import fixtureText from "./footstep-notify-fs3.json?raw";

interface RandomClassDefaultPin {
  readonly answer: string;
  readonly engineU: { readonly sha256: string; readonly row: number; readonly fileOffset: number; readonly encoded: string; readonly decoded: string };
  readonly gate: { readonly va: string; readonly disasm: string };
  readonly classDefaultObject: { readonly fieldOffset: number; readonly bytes: readonly number[] };
  readonly value: number;
}

export interface FootstepNotifyFs3Fixture {
  readonly manifest: { readonly file: string; readonly sha256: string };
  readonly answers: Readonly<Record<string, string>>;
  readonly engineDllSha256: string;
  readonly randomClassDefault: RandomClassDefaultPin;
}

export const fs3Fixture = JSON.parse(fixtureText) as FootstepNotifyFs3Fixture;
