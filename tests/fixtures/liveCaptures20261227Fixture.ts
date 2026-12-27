import fixtureText from "./live-captures-20261227.json?raw";

type LiveCaptureReport = "rw1-q1" | "q2b-q1" | "q2b-q2" | "ss1-q1" | "ss2-q1" | "eq1-q1" | "fs3-q1" | "fs3-q3" | "fs3-q4" | "fs3-q7" | "fs3-q8";

interface LiveCapturePin {
  readonly report: LiveCaptureReport;
}

interface PlaySoundGainRow {
  readonly playerDistance: number;
  readonly startGain: number;
  readonly cameraDistance: number;
  readonly updateGain: number;
}

export interface LiveCaptures20261227Fixture {
  readonly limit: string;
  readonly manifest: { readonly file: string; readonly sha256: string };
  readonly reports: Readonly<Record<LiveCaptureReport, string>>;
  readonly combatStanceWait: LiveCapturePin & { readonly standingWait: string; readonly combatStanceWait: string };
  readonly sixSwordAttacks: LiveCapturePin & { readonly clips: readonly string[] };
  readonly forcedThrowAttack: LiveCapturePin & { readonly weaponType: number; readonly keptClip: string; readonly actionStopCaller: string;
    readonly onAttackTick: number; readonly actionStopTick: number; readonly swordActionStopCaller: string; readonly limit: string };
  readonly skillCancelsSwordAttack: LiveCapturePin & { readonly skillClip: string; readonly skillShotSound: string; readonly castDelayMilliseconds: number };
  readonly skillSoundStageActors: LiveCapturePin & { readonly initEffectActor: string; readonly initEffectActorSpawnGate: string; readonly mainVolumeByte: number;
    readonly mainRadius: number; readonly iceBoltVoices: readonly { readonly stage: 1 | 2; readonly sound: string; readonly radius: number }[] };
  readonly shieldAloneWeaponType: LiveCapturePin & { readonly shieldItemId: number; readonly field: string; readonly weaponType: number; readonly openPath: string };
  readonly bowWeaponType: LiveCapturePin & { readonly bowItemId: number; readonly field: string; readonly weaponType: number };
  readonly swordWithShieldWeaponType: LiveCapturePin & { readonly swordItemId: number; readonly swordField: string; readonly shieldItemId: number;
    readonly shieldField: string; readonly weaponType: number };
  readonly breathCycles: LiveCapturePin & { readonly capture: string; readonly captureSha256: string; readonly cycles: number; readonly passed: number;
    readonly random: number; readonly sound: string; readonly volume: number; readonly radius: number; readonly cycleDraws: readonly (readonly [number, boolean])[] };
  readonly inheritedStepSoundBases: LiveCapturePin & { readonly bases: readonly string[]; readonly steps: number; readonly sound: string };
  readonly staticMeshWaterSteps: LiveCapturePin & { readonly base: string; readonly volumes: readonly string[]; readonly missingFloorVolume: string };
  readonly moveByteWriters: LiveCapturePin & { readonly writer: string; readonly unchanged: readonly string[] };
  readonly playSoundGain: LiveCapturePin & { readonly volumeByte: number; readonly radius: number; readonly silentAtUnits: number;
    readonly referenceDistanceOpenAlUnits: number; readonly rolloff: number; readonly maxError: number; readonly rows: readonly PlaySoundGainRow[] };
}

export const liveCaptures = JSON.parse(fixtureText) as LiveCaptures20261227Fixture;

export function liveCaptureCitation(pin: LiveCapturePin): string {
  return `${pin.report} ${liveCaptures.reports[pin.report].slice(0, 8)}`;
}

export const liveCaptureManifestPrefix = `manifest ${liveCaptures.manifest.sha256.slice(0, 8)}`;
