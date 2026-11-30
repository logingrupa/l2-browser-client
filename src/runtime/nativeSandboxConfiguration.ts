import { formerlyEditorAuthoredStatusLabel, type ColorRgbTuple, type Vector3Tuple } from "../scene/presentationConfiguration";

export interface NativeSandboxConfiguration {
  playerProfileId: string;
  origin: Vector3Tuple;
  materialOverrideEnabled: boolean;
  materialEntityId: string;
  materialTint: ColorRgbTuple;
  materialRoughness: number;
  flamePreviewEnabled: boolean;
  flameTextureSeconds: number;
  flameFadeSeconds: number;
  flameTextureRate: number;
  flameFadeRate: number;
  statusLabel: typeof formerlyEditorAuthoredStatusLabel;
  source: { savedScriptValues: string; unsavedCodeDefaults: string; playerProfileIdChoice: string };
}

export const nativeSandboxConfiguration: NativeSandboxConfiguration = {
  playerProfileId: "character-0",
  origin: [0, 0, 0],
  materialOverrideEnabled: false,
  materialEntityId: "local-player",
  materialTint: [0.45, 1, 0.6],
  materialRoughness: 0.45,
  flamePreviewEnabled: true,
  flameTextureSeconds: 0,
  flameFadeSeconds: 0,
  flameTextureRate: 1,
  flameFadeRate: 1,
  statusLabel: formerlyEditorAuthoredStatusLabel,
  source: {
    savedScriptValues: "assets/native-parity.scene/config.json metadata.scripts[0].values",
    unsavedCodeDefaults: "src/scripts/nativeParity.ts field initializers at commit 89205db (flame replay fields)",
    playerProfileIdChoice: "sandbox developer choice: code default nativeSandboxConfiguration.playerProfileId or the Editor script value; the named profile loads from catalog.playerProfiles",
  },
};
