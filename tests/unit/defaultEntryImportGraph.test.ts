import { beforeAll, describe, expect, it } from "vitest";
import { retiredEditorPackageNames } from "../support/retiredEditorPackages";
import { staticImportClosure, type StaticImportClosure } from "../support/staticImportGraph";

const inspectorPackagePrefixes = ["@babylonjs/inspector", "react", "react-dom", "@fluentui/", "@fluentui-contrib/"];
const inspectorModulePath = "src/scene/openBabylonInspector.ts";

describe("default entry static import graph", () => {
  let defaultEntryClosure: StaticImportClosure;
  beforeAll(async () => {
    defaultEntryClosure = await staticImportClosure("src/main.ts");
  });

  it("reaches the code-built scene modules", () => {
    expect(defaultEntryClosure.modules).toContain("src/main.ts");
    expect(defaultEntryClosure.modules).toContain("src/scene/loadEnvironment.ts");
  });

  it("imports no Editor package", () => {
    const editorPackages = [...defaultEntryClosure.packages].filter(packagePath =>
      retiredEditorPackageNames.some(packageName => packagePath === packageName || packagePath.startsWith(`${packageName}/`)));
    expect(editorPackages).toEqual([]);
  });

  it("reaches the Babylon Inspector only through a dynamic import", () => {
    expect(defaultEntryClosure.dynamicImportTargets).toContain(inspectorModulePath);
    expect(defaultEntryClosure.modules).not.toContain(inspectorModulePath);
    const inspectorPackages = [...defaultEntryClosure.packages].filter(packagePath =>
      inspectorPackagePrefixes.some(prefix => prefix.endsWith("/") ? packagePath.startsWith(prefix) : packagePath === prefix || packagePath.startsWith(`${prefix}/`)));
    expect(inspectorPackages).toEqual([]);
  });
});
