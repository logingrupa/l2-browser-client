import type { DevSection } from "../ui/devSheet/DevSheet";
import type { VariableInfo } from "../ui/devSheet/types";
import { nativeSandboxPresentation } from "../scene/presentationConfiguration";
import type { NativeSliceSheetTools } from "./nativeSliceSheet";
import { attachScenePresentationGroup } from "./attachScenePresentationGroup";
import { attachTimeOfDayGroup } from "./attachTimeOfDayGroup";
import type { NativeSliceSheetContext } from "./attachNativeSliceSheet";
import type { DisplayGammaControl } from "../materials/ue2/babylon/displayGammaPostProcess";

export interface NativeSliceCameraControls {
  follow: () => void;
  frameWorld: () => void;
  frameFlame: (placementId: string) => void;
  flamePlacementIds: readonly string[];
  visibleFlamePlacementIds: () => readonly string[];
  isFollowingFighter: () => boolean;
}

export interface NativeSliceWorldSheet {
  showFlameFailure(): void;
}

function attachCameraGroup(section: DevSection, context: NativeSliceSheetContext, tools: NativeSliceSheetTools): void {
  const { world: { section: nativeSection, worldFailure }, cameraControls } = context;
  const cameraGroup = section.group("camera", "Camera & terrain");
  const cameraVariables = (): VariableInfo[] => [
    { name: "camera.follow", value: () => String(cameraControls.isFollowingFighter()), values: "true | false", source: "Follow fighter / Frame world", status: "presentation" },
    { name: "terrain.material", value: () => nativeSection?.inspection().terrainMaterial ?? "not loaded", values: "candidate-source-textures | neutral-inspection", source: "staged terrain layers", status: "unverified" },
  ];
  if (!nativeSection) {
    cameraGroup.note(worldFailure ? `${worldFailure} Actor inspection area retained.` : "No native world section staged. Actor inspection area retained.", { tone: "warning" });
    return;
  }
  tools.button(cameraGroup, "Frame world", cameraControls.frameWorld, { hint: "Frames the whole staged 20_20 section.", variables: cameraVariables });
  tools.button(cameraGroup, "Follow fighter", cameraControls.follow, { hint: "Returns the orbit camera to the fighter.", variables: cameraVariables });
  tools.button(cameraGroup, "Source textures", () => nativeSection.setTerrainPreview(true), { hint: "Original terrain layer textures and alpha masks drawn by the UE2 terrain layer material with the section gaps named in the world inspection (native look unverified).", variables: cameraVariables });
  tools.button(cameraGroup, "Neutral terrain", () => nativeSection.setTerrainPreview(false), { hint: "Plain inspection material to read terrain shape and support.", variables: cameraVariables });
  const tileVisibility = nativeSection.tileVisibility;
  if (!tileVisibility) return;
  const visibilityVariables = () => tileVisibility.describe();
  tools.button(cameraGroup, "Culling on", () => tileVisibility.setCulling(true), { hint: "Hides BSP sections, static meshes and map emitters the zone and portal walk does not reach.", variables: visibilityVariables });
  tools.button(cameraGroup, "Culling off", () => tileVisibility.setCulling(false), { hint: "Draws every loaded section again; the default until PERF-02 measures culling.", variables: visibilityVariables });
}

function attachSkyGroup(section: DevSection, context: NativeSliceSheetContext): void {
  const { sky, skyFailure } = context.world;
  const skyGroup = section.group("sky", "Sky");
  skyGroup.note(skyFailure ? `Sky preview unavailable: ${skyFailure}` : sky ? "Original sky geometry · time-of-day sky, haze and cloud colours." : "Original sky has not been staged.",
    { testId: "native-sky-status", tone: skyFailure ? "warning" : "info",
      hint: "Original sky geometry. The sky, haze and cloud ColorModifier colours follow the DB-4 time of day; cloud motion and visual matching remain unverified.",
      variables: () => [{ name: "sky.status", value: () => sky ? "staged" : skyFailure ? "failed" : "not staged", values: "staged | failed | not staged", source: "createNativeSkyPresentation", status: "unverified" }] });
}

function attachFlameGroup(section: DevSection, context: NativeSliceSheetContext, tools: NativeSliceSheetTools): NativeSliceWorldSheet {
  const { world: { flames }, cameraControls: { flamePlacementIds, visibleFlamePlacementIds, frameFlame } } = context;
  const flameGroup = section.group("flames", "Flames");
  const flameFailureNote = document.createElement("p");
  flameFailureNote.id = "native-flame-status"; flameFailureNote.role = "status";
  const showFlameFailure = () => {
    flameFailureNote.hidden = !flames.failure;
    flameFailureNote.textContent = flames.failure ? `${flames.failure} World and saved materials retained.` : "";
  };
  showFlameFailure();
  flameGroup.element.append(flameFailureNote);
  if (flamePlacementIds.length) {
    let nextPlacement = 0;
    tools.button(flameGroup, "Inspect flame", () => {
      const candidates = visibleFlamePlacementIds();
      if (candidates.length === 0) return;
      frameFlame(candidates[nextPlacement % candidates.length]!);
      nextPlacement++;
    },
    { hint: "Frames the next Default_Flame01 placement in turn. Flame replay timing and lighting remain unverified.",
      variables: () => [{ name: "flames.placements", value: () => String(flamePlacementIds.length), values: "FX_E_S.Flameset.Default_Flame01 placements", source: "tile chunk manifests", status: "native" },
        { name: "flames.status", value: () => flames.presentation?.inspect().status ?? (flames.failure ? "failed" : "not present"), values: "status", source: "nativeFlamePresentation", status: "unverified" }] });
  }
  if (!flamePlacementIds.length && !flames.failure) flameGroup.note("No flame placements in this section.");
  return { showFlameFailure };
}

const unsettledRowStatuses: ReadonlySet<string> = new Set(["unconfirmed", "unknown"]);

function describeRampRowValue(value: unknown): string {
  if (typeof value === "number") return ` ${value}`;
  if (typeof value === "object" && value !== null) return ` ${Object.entries(value).map(([name, entry]) => `${name} ${String(entry)}`).join(", ")}`;
  return "";
}

function attachDisplayGammaGroup(section: DevSection, displayGamma: DisplayGammaControl, tools: NativeSliceSheetTools): void {
  const gammaGroup = section.group("display-gamma", "Display gamma");
  const { rows } = displayGamma.inspect();
  const rowText = rows.map(row => `${row.id}${describeRampRowValue(row.runtimeDefault)} (${row.status})`).join("; ");
  gammaGroup.note(`UpdateGamma ramp on the native world camera: ${rowText}. Interface windows and this sheet are outside it.`, {
    testId: "sandbox-display-gamma-note",
    hint: "One final post-process maps each colour channel through the 256-entry ramp.",
    variables: () => rows.map(row => ({ name: row.id, value: () => `${describeRampRowValue(row.runtimeDefault).trim() || "formula"} (${row.status})`,
      source: row.provenance, status: unsettledRowStatuses.has(row.status) ? "unverified" : "native" })),
  });
  const attachedVariables = (): VariableInfo[] => [{ name: "gamma.attached", value: () => String(displayGamma.inspect().attached), values: "true | false",
    source: "developer sheet or ?displayGamma=off", status: "presentation" }];
  tools.button(gammaGroup, "Display gamma on", () => displayGamma.setAttached(true), { testId: "native-display-gamma-on",
    hint: "Draws the world through the UpdateGamma ramp, the default.", variables: attachedVariables });
  tools.button(gammaGroup, "Display gamma off", () => displayGamma.setAttached(false), { testId: "native-display-gamma-off",
    hint: "Detaches the ramp so world pixels compare with pre-ramp reference captures (PrintWindow PNGs, gdigrab video). Capture scripts use ?displayGamma=off.", variables: attachedVariables });
}

export function attachNativeSliceWorldSheet(section: DevSection, context: NativeSliceSheetContext, tools: NativeSliceSheetTools): NativeSliceWorldSheet {
  attachCameraGroup(section, context, tools);
  attachSkyGroup(section, context);
  const { timeOfDay, sky, skyFailure, section: worldSection } = context.world;
  attachTimeOfDayGroup(section, { timeOfDay, adapter: context.adapter,
    skyEnvironmentColours: sky ? () => sky.inspection().environmentColours : null, skyAbsentReason: skyFailure === null ? "sky-not-staged" : "sky-failed",
    tileLighting: () => worldSection?.inspection().lighting ?? { gap: worldSection ? "tile-lighting-absent" : "world-section-absent" } });
  attachDisplayGammaGroup(section, context.displayGamma, tools);
  const flameSheet = attachFlameGroup(section, context, tools);
  attachScenePresentationGroup(section, nativeSandboxPresentation, { sceneName: "native sandbox scene", readoutTestId: "native-scene-presentation" });
  return flameSheet;
}
