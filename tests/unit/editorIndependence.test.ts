import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "vite";
import { describe, expect, it } from "vitest";
import defaultVitestConfiguration from "../../vitest.config";
import { retiredEditorPackageNames } from "../support/retiredEditorPackages";

const projectDirectory = fileURLToPath(new URL("../../", import.meta.url));
const readProjectFile = (relativePath: string): string => readFileSync(`${projectDirectory}${relativePath}`, "utf8");
const packageManifest = JSON.parse(readProjectFile("package.json")) as {
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const packageScripts = packageManifest.scripts;
const retiredToolingPackages = [...retiredEditorPackageNames, "@recast-navigation/core", "@recast-navigation/generators"];
const retiredEditorViewerPaths = [
  "project.bjseditor", "src/editor", "src/scripts", "src/scripts.ts", "src/scene/authoredNativeWorld.ts", "src/scene/authoredWorldSelection.ts",
  "src/scene/world/loadAuthoredNativeSection.ts", "src/scene/guardSceneStartup.ts", "tests/editor", "vitest.editor.config.ts", "vitest.editor-runtime.config.ts",
  "scripts/native_editor_import.mjs", "scripts/native_editor_scene.mjs", "scripts/preserve-native-editor-uv2.mjs", "scripts/preserve-native-editor-fog.mjs",
  "scripts/share-native-terrain-export-materials.mjs", "scripts/validate-editor-materials.mjs", "scripts/ensure-webgpu-project.mjs", "docs/EDITOR_VIEWER.md",
  "tools/editor-webgpu-compat",
];
const retiredEditorViewerScripts = ["generate:editor", "assets:editor", "renderer:ensure", "test:editor", "test:editor-runtime"];
const editorBuildSteps = [
  "babylonjs-editor-cli", "ensure-webgpu-project", "validate-editor-materials", "preserve-native-editor-uv2",
  "preserve-native-editor-fog", "share-native-terrain-export-materials", "generate:editor", "test:editor",
];
const editorReferenceMarkers = [...retiredEditorPackageNames, "src/scripts\"", "src/editor/", "authoredNativeWorld"];
const editorGuardFiles = [
  "tests/unit/editorIndependence.test.ts", "tests/unit/defaultEntryImportGraph.test.ts", "tests/support/retiredEditorPackages.ts",
];
const scannedSourceDirectories = ["src/", "tests/unit/", "tests/support/", "tests/browser/", "tests/startup/"];
const typeScriptSourcePattern = /\.(?:ts|mts)$/;

function projectFilesUnder(directory: string): string[] {
  return readdirSync(`${projectDirectory}${directory}`, { recursive: true, encoding: "utf8" })
    .map(pathInsideDirectory => `${directory}${pathInsideDirectory.replaceAll("\\", "/")}`);
}

const scannedProjectFiles = scannedSourceDirectories.flatMap(projectFilesUnder);
const filesReferencingEditor = scannedProjectFiles
  .filter(projectPath => typeScriptSourcePattern.test(projectPath) && !editorGuardFiles.includes(projectPath))
  .filter(projectPath => editorReferenceMarkers.some(marker => readProjectFile(projectPath).includes(marker)));

describe("retired Babylon.js Editor viewer", () => {
  it.each(["dev", "build"])("runs %s with the WebGPU compiler staging and no Editor step", scriptName => {
    const command = packageScripts[scriptName] ?? "";
    expect(command).toContain("stage-webgpu-compilers");
    expect(editorBuildSteps.filter(step => command.includes(step))).toEqual([]);
  });

  it.each(["dependencies", "devDependencies"] as const)("lists no Editor package, Editor compat plugin or recast package in %s", dependencySection => {
    expect(retiredToolingPackages.filter(packageName => packageName in packageManifest[dependencySection])).toEqual([]);
  });

  it("leaves no Editor viewer route, scene producer, Editor project, Editor compat plugin, Editor test suite or viewer doc in the repository", () => {
    expect(retiredEditorViewerPaths.filter(projectPath => existsSync(`${projectDirectory}${projectPath}`))).toEqual([]);
  });

  it("leaves no Editor viewer package script and no script that runs an Editor step", () => {
    expect(retiredEditorViewerScripts.filter(scriptName => scriptName in packageScripts)).toEqual([]);
    const scriptsRunningEditorSteps = Object.entries(packageScripts)
      .filter(([, command]) => editorBuildSteps.some(step => command.includes(step)))
      .map(([scriptName]) => scriptName);
    expect(scriptsRunningEditorSteps).toEqual([]);
  });

  it.each([".planning/lanes.json", "STATUS.md", "AGENTS.md", "README.md"])("keeps %s free of the retired Editor scripts", processFile => {
    const contents = readProjectFile(processFile);
    expect(retiredEditorViewerScripts.filter(scriptName => contents.includes(scriptName))).toEqual([]);
  });

  it("starts the dev server without the Editor project runner ready announcement", async () => {
    const config = await resolveConfig({ configFile: "vite.config.ts", logLevel: "silent" }, "serve", "development");
    expect(config.plugins.map(plugin => plugin.name)).not.toContain("editor-run-ready");
  });

  it("runs only the unit tests under the default Vitest configuration", () => {
    expect(defaultVitestConfiguration.test?.include).toEqual(["tests/unit/**/*.test.ts"]);
  });

  it("keeps the runtime source and every test and its shared support free of Editor packages, Editor-generated scripts and the authored world, scanned once at collection", () => {
    expect(scannedProjectFiles).toContain("tests/support/nativeSliceRuntimeHarness.ts");
    expect(filesReferencingEditor).toEqual([]);
  });
});
