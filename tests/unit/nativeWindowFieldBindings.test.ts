import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readWindowCatalogRecord } from "../../src/assets/native/nativeCatalogRecords";
import { readNativeWindowFieldBindings } from "../../src/ui/nativeWindows/nativeWindowFieldBindings";
import { parseNativeWindowManifest, type NativeWindowNode } from "../../src/ui/nativeWindows/nativeWindowLayoutTree";

const storeRoots = ["artifacts/lane-store/data-ui", "public"];
const committedRecipeText = readFileSync("recipes/data/window-field-bindings.json", "utf8");

function descendantNodes(node: NativeWindowNode): NativeWindowNode[] {
  return [node, ...node.children.flatMap(descendantNodes)];
}

function recipeWithFirstBinding(changes: Record<string, unknown>): string {
  const recipe = JSON.parse(committedRecipeText) as { bindings: Record<string, unknown>[] };
  return JSON.stringify({ ...recipe, bindings: [{ ...recipe.bindings[0], ...changes }] });
}

describe("readNativeWindowFieldBindings", () => {
  it("reads the committed recipe: the local player and selected target health gauges and adapter-field-absent rows, each citing a pinned source", () => {
    const bindings = readNativeWindowFieldBindings();
    expect(bindings.filter(binding => binding.worldField === "health").map(binding => [binding.windowId, binding.controlName, binding.boundEntity]))
      .toEqual([["StatusWnd", "HPBarTex", "localPlayer"], ["TargetStatusWnd", "barHP", "selectedTarget"]]);
    expect(bindings.map(binding => binding.gapReason).filter(reason => reason !== null)).toEqual(["adapter-field-absent:cp", "adapter-field-absent:mp"]);
    expect(bindings.find(binding => binding.controlName === "barHP")?.fillTextureRef).toBeNull();
    bindings.forEach(binding => {
      expect(binding.status).toBe("unverified");
      expect(binding.source.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(binding.source.excerpt.length).toBeGreaterThan(0);
    });
  });

  it("refuses a row with both a world field and a gap reason, an unknown field or bound entity, and a repeated control", () => {
    expect(() => readNativeWindowFieldBindings(recipeWithFirstBinding({ gapReason: "adapter-field-absent:cp" }))).toThrow(/either a world field/);
    expect(() => readNativeWindowFieldBindings(recipeWithFirstBinding({ worldField: "mana" }))).toThrow(/worldField/);
    expect(() => readNativeWindowFieldBindings(recipeWithFirstBinding({ boundEntity: "party-member" }))).toThrow(/boundEntity/);
    expect(() => readNativeWindowFieldBindings(recipeWithFirstBinding({ extra: 1 }))).toThrow(/exactly/);
    const recipe = JSON.parse(committedRecipeText) as { bindings: unknown[] };
    expect(() => readNativeWindowFieldBindings(JSON.stringify({ ...recipe, bindings: [recipe.bindings[0], recipe.bindings[0]] }))).toThrow(/twice/);
  });

  describe.each(storeRoots)("against the store at %s", storeRoot => {
    const catalogPath = `${storeRoot}/l2/catalog.json`;
    it.skipIf(!existsSync(catalogPath))("binds each row to exactly one decoded control and a fill texture of its window", () => {
      const catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as { windows: unknown[] };
      for (const binding of readNativeWindowFieldBindings()) {
        const record = catalog.windows.map(readWindowCatalogRecord).find(windowRecord => windowRecord.window === binding.windowId);
        expect(record, binding.windowId).toBeDefined();
        const manifest = parseNativeWindowManifest(JSON.parse(readFileSync(`${storeRoot}${record!.manifest}`, "utf8")));
        expect(descendantNodes(manifest.root).filter(node => node.name === binding.controlName)).toHaveLength(1);
        if (binding.fillTextureRef !== null) expect(manifest.textureRefs).toContain(binding.fillTextureRef);
      }
    });
  });
});
