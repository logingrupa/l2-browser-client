import { afterEach, beforeEach } from "vitest";
import { createNativeClipPreviewHub, type NativeClipPreviewHub } from "../../../src/assets/native/nativeClipPreview";
import type { NativeCatalogIndex, NativeCatalogLookup } from "../../../src/assets/native/nativeCatalogIndex";
import { DevSheet } from "../../../src/ui/devSheet/DevSheet";
import type { DevGroup } from "../../../src/ui/devSheet/devSheetParts";
import type { SandboxActionOutcome, SandboxPickerContext, SandboxSpawnedNpcs, SandboxWaitPoseActors } from "../../../src/ui/devSheet/sandboxPickerHost";
import { sandboxPickerSections, type SandboxPickerFactory } from "../../../src/ui/devSheet/sandboxPickerRegistry";
import { sandboxStartTileId } from "../../../src/scene/world/selectedNativeTile";
import type { NativeTableNameEntry, NativeTableNameIndexRead } from "../../../src/ui/nativeTables/readNativeTableNameIndex";
import type { WorldCommand } from "../../../src/world/worldTypes";
import { comboboxRowTexts, openCombobox, pickComboboxRow, selectComboboxRow, settleMicrotasks, typeIntoCombobox } from "./comboboxDriver";
import { fakeMedia, fire, installMiniDom, type FakeElement, type MiniDom } from "./miniDom";

export type CatalogEntries = Readonly<Record<string, NativeCatalogLookup>>;

export function converted(key: string, record: Record<string, unknown> = {}): NativeCatalogLookup {
  return { status: "converted", key, namedGaps: [], record: record as never };
}

export function nameEntries(rows: readonly (readonly [readonly number[], string])[]): NativeTableNameEntry[] {
  return rows.map(([identifiers, name], sourceOrder) => ({ identifiers, name, sourceOrder }));
}

function fakeCatalogIndex(entries: CatalogEntries): NativeCatalogIndex {
  return {
    lookup: key => entries[key] ?? { status: "not-in-catalog", key, reason: "not in catalog" },
    keys: prefix => Object.keys(entries).filter(key => key.startsWith(prefix)).sort(),
  };
}

interface FakeHost {
  readonly dispatched: WorldCommand[];
  readonly reloadedTiles: string[];
  readonly openedWindows: string[];
  readonly preparedSkills: string[];
}

export interface MountOptions {
  readonly catalog?: CatalogEntries;
  readonly nameIndexes?: Readonly<Record<string, NativeTableNameIndexRead>>;
  readonly readNameIndex?: (tableId: string) => Promise<NativeTableNameIndexRead>;
  readonly selectedEntityId?: string | null;
  readonly currentTileId?: string;
  readonly reloadOutcome?: SandboxActionOutcome;
  readonly windowOutcome?: Promise<SandboxActionOutcome>;
  readonly signal?: AbortSignal;
  readonly clipHub?: NativeClipPreviewHub;
  readonly waitPoseActors?: SandboxWaitPoseActors;
  readonly spawnedNpcs?: SandboxSpawnedNpcs;
}

const noWaitPoseActors: SandboxWaitPoseActors = { entityIds: () => [], variables: () => [] };
const noSpawnedNpcs: SandboxSpawnedNpcs = { entityIds: () => [], variables: () => [] };

function fakePickerContext(options: MountOptions, fakeHost: FakeHost, nameIndexReads: string[]): SandboxPickerContext {
  const clipHub = options.clipHub ?? createNativeClipPreviewHub();
  return {
    host: {
      dispatch: command => {
        fakeHost.dispatched.push(command);
        if (command.type === "play-clip") clipHub.play(command.entityId, command.clipName);
      },
      reloadTile: tileId => { fakeHost.reloadedTiles.push(tileId); return options.reloadOutcome ?? { tone: "info", text: `tile:${tileId} reloaded` }; },
      openWindow: windowId => { fakeHost.openedWindows.push(windowId); return options.windowOutcome ?? Promise.resolve({ tone: "info", text: `${windowId} opened` }); },
      actorClipEntityIds: () => clipHub.actorClipEntityIds(),
      actorClipListing: entityId => clipHub.actorClipListing(entityId),
      previewing: entityId => clipHub.previewing(entityId),
    },
    catalogIndex: fakeCatalogIndex(options.catalog ?? {}),
    readNameIndex: async tableId => {
      nameIndexReads.push(tableId);
      if (options.readNameIndex) return options.readNameIndex(tableId);
      return options.nameIndexes?.[tableId]
        ?? { status: "not-in-catalog", key: `table:${tableId.replace(/-/g, "_")}_names`, reason: "no tables record in the served catalog" };
    },
    selectedEntityId: () => options.selectedEntityId ?? null,
    currentTileId: () => options.currentTileId ?? sandboxStartTileId,
    prepareSkillEffects: (skillId, level) => { fakeHost.preparedSkills.push(`${skillId}:${level}`); },
    signal: options.signal ?? new AbortController().signal,
    waitPoseActors: options.waitPoseActors ?? noWaitPoseActors,
    spawnedNpcs: options.spawnedNpcs ?? noSpawnedNpcs,
  };
}

export function createPickerHarness() {
  let dom: MiniDom;
  const sheets: DevSheet[] = [];
  beforeEach(() => { dom = installMiniDom(); });
  afterEach(() => { for (const sheet of sheets.splice(0)) sheet.dispose(); dom.restore(); });

  function mountPicker(pickerId: string, options: MountOptions = {}) {
    const host = dom.document.createElement("section");
    const canvas = dom.document.createElement("canvas");
    const toggle = dom.document.createElement("button");
    host.append(toggle); dom.document.body.append(canvas, host);
    host.rect = { left: 0, top: 0, width: 1280, height: 800 };
    const sheet = new DevSheet({ host: host as unknown as HTMLElement, canvas: canvas as unknown as HTMLCanvasElement,
      toggle: toggle as unknown as HTMLButtonElement, worldTargets: [canvas] as unknown as EventTarget[], storage: null, matchMedia: fakeMedia().matchMedia });
    sheets.push(sheet);
    const factory = sandboxPickerSections.find(picker => picker.id === pickerId) as SandboxPickerFactory;
    const group: DevGroup = sheet.section("sandbox", { title: "Sandbox" }).group(factory.id, factory.title);
    const fakeHost: FakeHost = { dispatched: [], reloadedTiles: [], openedWindows: [], preparedSkills: [] };
    const nameIndexReads: string[] = [];
    const groupElement = group.element as unknown as FakeElement;
    const childCountBefore = groupElement.children.length;
    const release = factory.attach(group, fakePickerContext(options, fakeHost, nameIndexReads));
    const byTestId = (testId: string) => groupElement.querySelector(`[data-testid="${testId}"]`);
    const submit = async (testId: string, values: Record<string, string>) => {
      for (const [name, value] of Object.entries(values)) byTestId(`${testId}-${name}`)!.value = value;
      fire(byTestId(testId)!, "submit");
      await settleMicrotasks();
    };
    const open = (testId: string) => openCombobox(groupElement, testId);
    const type = (testId: string, text: string) => typeIntoCombobox(groupElement, testId, text);
    const select = (testId: string, position: number) => selectComboboxRow(groupElement, testId, position);
    const pick = (testId: string, position: number) => pickComboboxRow(groupElement, testId, position);
    const rowTexts = (testId: string) => comboboxRowTexts(groupElement, testId);
    const optionTexts = (testId: string) => byTestId(testId)!.querySelectorAll("option").map(option => option.textContent);
    const message = (testId: string) => byTestId(`${testId}-message`)!;
    const note = (testId: string) => byTestId(testId)?.textContent ?? null;
    const variables = (testId: string) => sheet.cards.info(byTestId(testId) as unknown as Element)?.variables?.() ?? [];
    return { groupElement, childCountBefore, release, fakeHost, nameIndexReads, byTestId, submit, open, type, select, pick, rowTexts, optionTexts, message, note, variables };
  }

  return { mountPicker, document: () => dom.document };
}

export type MountedPicker = ReturnType<ReturnType<typeof createPickerHarness>["mountPicker"]>;
