import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Scene } from "@babylonjs/core/scene";
import { attachNativeSliceDebugSection } from "../../src/runtime/nativeSliceDebug";
import { servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import type { EntityRegistry } from "../../src/entities/EntityRegistry";
import type { DevSection } from "../../src/ui/devSheet/DevSheet";

function debugSectionAt(href: string) {
  vi.stubGlobal("location", { href, search: new URL(href).search, assign: vi.fn() });
  const readoutTestIds: string[] = [], buttonTestIds: string[] = [];
  const group = {
    readout(options: { testId: string }) { readoutTestIds.push(options.testId); },
    button(options: { testId: string }) { buttonTestIds.push(options.testId); return new EventTarget(); },
  };
  const section = { group: () => group } as unknown as DevSection;
  attachNativeSliceDebugSection(section, {
    scene: {} as Scene, camera: {} as ArcRotateCamera, registry: () => ({}) as EntityRegistry,
    playerProfile: servedCharacterZeroPlayerProfile, playerChoices: new Map([[servedCharacterZeroPlayerProfile.id, servedCharacterZeroPlayerProfile]]),
  });
  return { readoutTestIds, buttonTestIds };
}

afterEach(() => vi.unstubAllGlobals());

describe("native debug URL parameters", () => {
  it("offers the character readout and no authored or world parameter", () => {
    const { readoutTestIds } = debugSectionAt("http://127.0.0.1:5173/");
    expect(readoutTestIds).toContain("native-debug-url-character");
    expect(readoutTestIds).not.toContain("native-debug-url-authored");
    expect(readoutTestIds).not.toContain("native-debug-url-world");
  });

  it("offers no world reload buttons", () => {
    const { buttonTestIds } = debugSectionAt("http://127.0.0.1:5173/?character=human-female-fighter");
    expect(buttonTestIds).toEqual([]);
  });
});
