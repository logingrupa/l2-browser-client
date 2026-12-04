import fixtureText from "./footstep-notify-fs3.json?raw";

interface RandomClassDefaultPin {
  readonly answer: string;
  readonly engineU: { readonly sha256: string; readonly row: number; readonly fileOffset: number; readonly encoded: string; readonly decoded: string };
  readonly gate: { readonly va: string; readonly disasm: string };
  readonly classDefaultObject: { readonly fieldOffset: number; readonly bytes: readonly number[] };
  readonly value: number;
}

interface ExplicitSoundNotifyPin {
  readonly answer: string;
  readonly capture: string;
  readonly branchAddresses: readonly string[];
  readonly notify: string;
  readonly clip: string;
  readonly sound: string;
  readonly random: number;
  readonly volume: number;
  readonly radius: number;
  readonly capturedPlay: { readonly sound: string; readonly gain: number; readonly radius: number; readonly pitch: number };
  readonly requestedCycles: number;
  readonly cycles: readonly (readonly [number, boolean])[];
  readonly servedWave: { readonly archiveSha256: string; readonly assetJsonSha256: string; readonly file: string; readonly sha256: string; readonly bytes: number };
}

export interface FootstepNotifyFs3Fixture {
  readonly manifest: { readonly file: string; readonly sha256: string };
  readonly answers: Readonly<Record<string, string>>;
  readonly engineDllSha256: string;
  readonly randomClassDefault: RandomClassDefaultPin;
  readonly explicitSoundNotify: ExplicitSoundNotifyPin;
  readonly inheritedStepSoundData: {
    readonly answer: string;
    readonly vtableSlot: string;
    readonly inheritedNullSlots: Readonly<Record<string, string>>;
    readonly inheritedTarget: string;
    readonly nullReturn: string;
    readonly staticMeshActorOverride: string;
    readonly notifyCall: string;
    readonly unresolved: string;
  };
  readonly physicsVolumeBaseShortcut: {
    readonly answer: string;
    readonly gate: string;
    readonly skeletalCast: string;
    readonly attachmentBoneOffset: string;
    readonly basePhysicsVolumeOffset: string;
    readonly unresolved: string;
  };
  readonly stepVolumeSoundLookup: {
    readonly answer: string;
    readonly notifyBranch: string;
    readonly loadSound: string;
    readonly uaxFilesScanned: number;
    readonly mapNameTablesScanned: number;
    readonly usoundHits: number;
    readonly musicInfoNames: readonly string[];
    readonly looseMusicFiles: readonly string[];
  };
  readonly servedMoveType: {
    readonly answer: string;
    readonly onChangeMoveType: string;
    readonly engineSlot: string;
    readonly packetCaller: string;
    readonly moveByte: string;
    readonly speedTripletTypes: readonly number[];
    readonly otherWriters: readonly string[];
  };
  readonly playSoundAttenuation: {
    readonly answer: string;
    readonly alAudioSha256: string;
    readonly defOpenAl32Sha256: string;
    readonly startGain: string;
    readonly updateGain: string;
    readonly openAlDistanceModel: string;
    readonly openAlUnitsPerUnrealUnit: { readonly va: string; readonly value: number };
    readonly radiusMultiplier: { readonly va: string; readonly value: number };
    readonly maximumDistance: { readonly va: string; readonly encoded: string; readonly value: number };
    readonly radius: number;
    readonly referenceDistanceOpenAlUnits: number;
    readonly rolloff: number;
    readonly linearCutoffUnits: number;
    readonly calculated: readonly { readonly distanceUU: number; readonly directALGain: number; readonly inverseFactor: number; readonly combinedRelative: number }[];
  };
  readonly nonBlockingIcePlacement: {
    readonly answer: string;
    readonly actor: string;
    readonly flags2f8: string;
    readonly capturedBases: Readonly<Record<string, number>>;
    readonly placement: { readonly id: string; readonly exportIndex: number; readonly collision: Readonly<Record<string, boolean>> };
    readonly chunkCollision: { readonly payloadSha256: string; readonly decisionCode: number; readonly mesh: number };
    readonly floorPlacement: { readonly id: string; readonly exportIndex: number; readonly decisionCode: number; readonly mesh: number };
    readonly tileCensus: { readonly serializedNonColliding: number; readonly serializedNonCollidingDeclaredNone: number;
      readonly classDefaultCollision: number; readonly classDefaultCollisionSlots: number };
  };
}

export const fs3Fixture = JSON.parse(fixtureText) as FootstepNotifyFs3Fixture;
