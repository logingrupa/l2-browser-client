import { afterEach, beforeEach, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";
import { createNativeSliceRuntime, type NativeSliceRuntimeOptions, type NativeSliceSettings } from "../../src/runtime/createNativeSliceRuntime";
import { catalogNativeSliceWorldSource, type NativeSliceWorldSource } from "../../src/runtime/nativeSliceWorldSource";
import { evaluateNativeFlameFade, selectNativeFlameFrame, type NativeFlameReplayTime } from "../../src/scene/world/nativeFlameMaterials";
import type { VariableInfo } from "../../src/ui/devSheet/types";
import { servedCharacterZeroModel, servedCharacterZeroPlayerProfile } from "./nativeActorCatalogFixtures";

const runtimeBoundaryMocks = vi.hoisted(() => ({
  load: vi.fn(), assembly: vi.fn<() => Promise<void>>(), section: vi.fn(), flames: vi.fn(), camera: vi.fn(), targeting: vi.fn(), detachCamera: vi.fn(), detachTargeting: vi.fn(),
  assetImport: vi.fn(), detachAssetImport: vi.fn(), audioControls: vi.fn(), factory: vi.fn(), effectBundle: vi.fn(), readCatalog: vi.fn(),
  sandboxWindowLayer: vi.fn(), releaseSandboxWindowLayer: vi.fn(),
  uis: [] as { adapter: NativeSliceAdapter; dispose: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; showStatus: ReturnType<typeof vi.fn> }[],
  registries: [] as { dispose: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; attachmentSnapshot: ReturnType<typeof vi.fn>;
    armorRenderSlots: ReturnType<typeof vi.fn>; missingAssetDiagnostic: ReturnType<typeof vi.fn> }[],
  sheetGroups: new Map<string, { variables?: () => VariableInfo[] }>(),
  sheetButtons: new Map<string, () => void>(),
  sheetReadouts: new Map<string, { value: () => string; variables?: () => VariableInfo[] }>(),
  worldInterfaceRootElements: new Map<string, { textContent: string }>(),
}));
vi.mock("../../src/assets/native/loadNativeCatalog", () => ({ loadNativeActorCatalog: runtimeBoundaryMocks.load }));
vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/effects/nativeEffectComponents")>(), loadNativeEffectComponents: runtimeBoundaryMocks.effectBundle,
}));
vi.mock("../../src/ui/nativeEffectComponentControls", () => ({ attachNativeEffectComponentControls: () => ({ dispose() {} }) }));
vi.mock("../../src/ui/nativeEffectInitControls", () => ({ attachNativeEffectInitControls: () => ({ dispose() {} }) }));
vi.mock("../../src/scene/world/nativeFlamePresentation", () => ({ createNativeFlamePresentation: runtimeBoundaryMocks.flames }));
vi.mock("../../src/scene/world/nativeSkyPresentation", () => ({ createNativeSkyPresentation: async () => null }));
vi.mock("../../src/runtime/mountSandboxWindowLayer", () => ({ mountSandboxWindowLayer: runtimeBoundaryMocks.sandboxWindowLayer }));
vi.mock("../../src/audio/worldAudioControls", () => ({ attachWorldAudioControls: runtimeBoundaryMocks.audioControls }));
vi.mock("../../src/audio/nativeFootstepControls", () => ({ attachNativeFootstepControls: () => ({ dispose() {}, refresh() {}, describe: () => [] }) }));
vi.mock("../../src/ui/nativeLocomotionControls", () => ({ attachNativeLocomotionControls: () => ({ dispose() {} }) }));
vi.mock("../../src/ui/nativeAnimationAliasTable", () => ({ attachNativeAnimationAliasTable: () => ({ refresh() {}, dispose() {} }) }));
vi.mock("../../src/ui/AssetImportPanel", () => ({ attachAssetImport: runtimeBoundaryMocks.assetImport }));
vi.mock("../../src/scene/world/loadNativeTileChunks", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/scene/world/loadNativeTileChunks")>(), loadNativeTileChunks: runtimeBoundaryMocks.section,
}));
vi.mock("../../src/assets/native/readNativeCatalog", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/assets/native/readNativeCatalog")>(),
  readNativeCatalog: runtimeBoundaryMocks.readCatalog,
}));
vi.mock("../../src/camera/WorldCamera", () => ({ attachWorldCamera: runtimeBoundaryMocks.camera }));
vi.mock("../../src/entities/attachTargeting", () => ({ attachTargeting: runtimeBoundaryMocks.targeting }));
vi.mock("../../src/assets/native/NativeCharacterVisual", () => ({ nativeCharacterFactory: runtimeBoundaryMocks.factory }));
vi.mock("../../src/ui/WorldInterface", () => ({ WorldInterface: class {
  readonly labels = {}; readonly dispose = vi.fn(); readonly update = vi.fn(); readonly showStatus = vi.fn();
  readonly clearStatus = vi.fn(); readonly watchSound = vi.fn(() => () => {}); readonly bindGait = vi.fn(() => () => {});
  readonly root = { querySelector: (selector: string) => {
    const element = { append() {}, remove() {}, after() {}, setAttribute() {}, addEventListener() {}, textContent: "" };
    runtimeBoundaryMocks.worldInterfaceRootElements.set(selector, element);
    return element;
  } };
  readonly sheet = (() => {
    const plainDomNode = () => Object.assign(new EventTarget(), { dataset: {}, children: [], disabled: false, hidden: false, textContent: "",
      append() {}, remove() {}, after() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [] });
    const group = (id: string, _title: string, options: { variables?: () => VariableInfo[] } = {}) => {
      runtimeBoundaryMocks.sheetGroups.set(id, options);
      const button = (buttonOptions: { label?: string } = {}) => {
        const element = plainDomNode();
        if (typeof buttonOptions.label === "string") {
          runtimeBoundaryMocks.sheetButtons.set(buttonOptions.label, () => { element.dispatchEvent(new Event("click")); });
        }
        return element;
      };
      return { element: plainDomNode(), header: plainDomNode(), collapsed: false, button, note: plainDomNode, idEntry: () => ({ element: plainDomNode(), setMessage() {} }),
        readout: (readoutOptions: { testId?: string; value: () => string; variables?: () => VariableInfo[] }) => {
          if (readoutOptions.testId !== undefined) runtimeBoundaryMocks.sheetReadouts.set(readoutOptions.testId, readoutOptions);
          return { element: plainDomNode(), output: plainDomNode(), refresh() {} };
        },
        choice: () => ({ element: plainDomNode(), value: "", set() {}, setOptions() {}, setDisabled() {} }),
        toggle: () => ({ element: plainDomNode(), control: plainDomNode(), checked: false, set() {}, setDisabled() {} }),
        combobox: () => ({ element: plainDomNode(), input: plainDomNode(), selected: () => null, query: () => "" }) };
    };
    const inertHoverCardDescribe = () => () => {};
    return { section: () => ({ group }), describe: inertHoverCardDescribe, inspect: () => ({ open: false }) };
  })();
  constructor(readonly adapter: NativeSliceAdapter) { runtimeBoundaryMocks.uis.push(this); }
} }));
vi.mock("../../src/entities/EntityRegistry", () => ({ EntityRegistry: class {
  readonly dispose = vi.fn(); readonly update = vi.fn(); readonly snapshot = () => []; readonly entity = () => null; readonly sourceClock = () => null;
  readonly attachmentSnapshot = vi.fn(() => []); readonly armorRenderSlots = vi.fn(() => []); readonly missingAssetDiagnostic = vi.fn(() => null);
  readonly whenReady = runtimeBoundaryMocks.assembly;
  constructor() { runtimeBoundaryMocks.registries.push(this); }
} }));

export { runtimeBoundaryMocks };

export const emptyNativeCatalog = { schemaVersion: 1, models: [], textures: [], npcProfiles: [], playerProfiles: [],
  combatAudio: [], effectComponents: [], tables: [], windows: [], tiles: [], materialPrograms: [], fonts: [], environments: [], skies: [], servedCatalogSha256: "c".repeat(64),
  laneCatalogSha256: null };

export const servedCharacterZeroCatalogSelection = { playerProfile: servedCharacterZeroPlayerProfile,
  playerProfiles: new Map([[servedCharacterZeroPlayerProfile.id, servedCharacterZeroPlayerProfile]]) };

export const baseRuntimeSettings: NativeSliceSettings = { playerProfileId: servedCharacterZeroPlayerProfile.id, origin: new Vector3(2, 3, 4) };

export interface SourceSectionFixture {
  readonly authored: ReturnType<typeof MeshBuilder.CreateBox>;
  readonly ground: ReturnType<typeof MeshBuilder.CreateGround>;
}

export interface FlameInspectionFixture { status: "ready" | "failed" | "aborted"; failure: string | null; bindings: number }

export interface NativeSliceRuntimeHarness {
  readonly engine: NullEngine;
  readonly scene: Scene;
  readonly camera: ArcRotateCamera;
  readonly stops: (() => void)[];
  useWorldSource(worldSource: NativeSliceWorldSource): void;
  startRuntime(runtimeSettings: NativeSliceSettings, signal: AbortSignal, options?: NativeSliceRuntimeOptions): Promise<() => void>;
  mockSourceSectionWithRealTerrain(materialFailure?: string): SourceSectionFixture;
  presentationFixture(order?: string[]): { owner: ReturnType<typeof createFlameOwner>; inspection: FlameInspectionFixture };
}

function createFlameOwner(inspection: FlameInspectionFixture, order: string[]) {
  return { validateReplayTime: vi.fn((time: NativeFlameReplayTime) => {
    selectNativeFlameFrame(time.textureSeconds, { maxFrameRate: 30, totalFrameNum: 16 });
    evaluateNativeFlameFade(time.fadeSeconds, { object: "FX_E_T.Flameset.FadeColor0", colorFadeType: 1, fadePeriod: Math.fround(.4), fadePhase: 1,
      color1: { bgraHex: "151b3100", rgbaBytes: [49, 27, 21, 0] }, color2: { bgraHex: "2e437c00", rgbaBytes: [124, 67, 46, 0] } });
  }), update: vi.fn(), inspect: vi.fn(() => inspection), dispose: vi.fn(() => { order.push("flames"); }) };
}

function sourceSectionWithRealTerrain(scene: Scene, signal: AbortSignal, materialFailure?: string) {
  const ground = MeshBuilder.CreateGround("Source terrain", { width: 20, height: 20 }, scene); ground.position.set(210, -30, 790);
  const disposeGround = () => { signal.removeEventListener("abort", disposeGround); ground.dispose(); };
  signal.addEventListener("abort", disposeGround, { once: true });
  const section = { manifest: { terrain: { sha256: "a".repeat(64) }, placements: [] }, terrainMeshes: [ground], spawnCandidate: new Vector3(210, -30, 790),
    minimum: new Vector3(200, -30, 780), maximum: new Vector3(220, -30, 800), manifestSha256: "a".repeat(64), dispose: disposeGround,
    inspection: () => ({ modelCount: 1, placementCount: 1, terrainTriangles: 2, collisionVerified: false,
      ...materialFailure ? { materialFailure } : {} }) };
  return { ground, section };
}

function resetRuntimeBoundaryMocks() {
  const mocks = runtimeBoundaryMocks;
  mocks.uis.length = 0; mocks.registries.length = 0; mocks.sheetGroups.clear(); mocks.sheetButtons.clear(); mocks.sheetReadouts.clear(); mocks.worldInterfaceRootElements.clear();
  mocks.load.mockReset(); mocks.section.mockReset(); mocks.flames.mockReset(); mocks.camera.mockReset(); mocks.targeting.mockReset();
  mocks.assembly.mockReset().mockResolvedValue(undefined);
  mocks.effectBundle.mockReset().mockResolvedValue(null);
  mocks.readCatalog.mockReset().mockResolvedValue(emptyNativeCatalog);
  mocks.detachCamera.mockReset(); mocks.detachTargeting.mockReset();
  mocks.detachAssetImport.mockReset(); mocks.assetImport.mockReset().mockReturnValue(mocks.detachAssetImport);
  mocks.audioControls.mockReset().mockReturnValue({ update() {}, dispose() {}, describe: () => [], cards: () => [], setWorldAudio() {} });
  mocks.factory.mockReset().mockReturnValue(() => undefined);
  mocks.releaseSandboxWindowLayer.mockReset();
  mocks.sandboxWindowLayer.mockReset().mockReturnValue({ layer: { open: vi.fn(), refresh() {}, dispose() {} },
    release: mocks.releaseSandboxWindowLayer });
  mocks.load.mockResolvedValue({ models: new Map([[servedCharacterZeroPlayerProfile.catalogId, servedCharacterZeroModel]]), ...servedCharacterZeroCatalogSelection,
    npcProfiles: new Map() });
  mocks.section.mockImplementation(async (scene: Scene, signal: AbortSignal) => sourceSectionWithRealTerrain(scene, signal).section);
  mocks.flames.mockImplementation(async () => ({ validateReplayTime: vi.fn(), update: vi.fn(), inspect: () => ({ status: "not-present", failure: null }), dispose: vi.fn() }));
  mocks.camera.mockReturnValue(mocks.detachCamera); mocks.targeting.mockReturnValue(mocks.detachTargeting);
}

export function useNativeSliceRuntimeHarness(): NativeSliceRuntimeHarness {
  let engine!: NullEngine, scene!: Scene, camera!: ArcRotateCamera;
  let worldSource: NativeSliceWorldSource = catalogNativeSliceWorldSource;
  const stops: (() => void)[] = [];
  beforeEach(() => {
    resetRuntimeBoundaryMocks();
    engine = new NullEngine(); scene = new Scene(engine); stops.length = 0;
    camera = new ArcRotateCamera("World camera", 0, 1, 5, Vector3.Zero(), scene);
    worldSource = catalogNativeSliceWorldSource;
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(new EventTarget() as HTMLCanvasElement);
    vi.spyOn(engine, "getDeltaTime").mockReturnValue(1000);
    vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { search: "" } }));
    vi.stubGlobal("document", Object.assign(new EventTarget(), { createElement: () => Object.assign(new EventTarget(), { dataset: {}, remove() {} }) }));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/l2/coverage.json") return new Response("missing", { status: 404 });
      throw new Error(`Unexpected request ${url}`);
    }));
  });
  afterEach(() => { for (const stop of stops) stop(); scene.dispose(); engine.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  function mockSourceSectionWithRealTerrain(materialFailure?: string): SourceSectionFixture {
    const authored = MeshBuilder.CreateBox("Retained inspection floor", {}, scene);
    let loaded: ReturnType<typeof sourceSectionWithRealTerrain> | undefined;
    runtimeBoundaryMocks.section.mockImplementationOnce(async (sectionScene: Scene, signal: AbortSignal) => {
      loaded = sourceSectionWithRealTerrain(sectionScene, signal, materialFailure);
      return loaded.section;
    });
    return { authored, get ground() {
      if (!loaded) throw new Error("The runtime has not loaded the source section.");
      return loaded.ground;
    } };
  }

  function presentationFixture(order: string[] = []) {
    const inspection: FlameInspectionFixture = { status: "ready", failure: null, bindings: 24 };
    const owner = createFlameOwner(inspection, order);
    runtimeBoundaryMocks.flames.mockImplementationOnce(async (_scene: Scene, section: NativeSection) => {
      const release = section.dispose.bind(section);
      vi.spyOn(section, "dispose").mockImplementation(() => { order.push("section"); release(); });
      return owner;
    });
    return { owner, inspection };
  }

  return {
    get engine() { return engine; },
    get scene() { return scene; },
    get camera() { return camera; },
    stops,
    useWorldSource(selectedWorldSource) { worldSource = selectedWorldSource; },
    startRuntime: (runtimeSettings, signal, options = {}) => createNativeSliceRuntime(scene, camera, runtimeSettings, signal, { worldSource, ...options }),
    mockSourceSectionWithRealTerrain,
    presentationFixture,
  };
}
