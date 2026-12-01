import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import defaultVitestConfiguration from "../../vitest.config";
import editorVitestConfiguration from "../../vitest.editor.config";
import editorRuntimeVitestConfiguration from "../../vitest.editor-runtime.config";

const projectDirectory = fileURLToPath(new URL("../../", import.meta.url));
const readProjectFile = (relativePath: string): string => readFileSync(`${projectDirectory}${relativePath}`, "utf8");
const packageScripts = (JSON.parse(readProjectFile("package.json")) as { scripts: Record<string, string> }).scripts;
const editorBuildSteps = [
  "babylonjs-editor-cli", "ensure-webgpu-project", "validate-editor-materials", "preserve-native-editor-uv2",
  "preserve-native-editor-fog", "share-native-terrain-export-materials", "generate:editor",
];
const optionalEditorScripts = ["generate:editor", "assets:editor"];
const editorReferenceMarkers = ["babylonjs-editor-tools", "babylonjs-editor-cli", "l2-editor-webgpu-compat", "src/scripts\"", "src/editor/", "authoredNativeWorld"];
const editorGuardTestFiles = ["tests/unit/editorIndependence.test.ts", "tests/unit/defaultEntryImportGraph.test.ts"];
const defaultSuiteTestDirectories = ["tests/unit/", "tests/support/"];
const editorTestDirectory = "tests/editor/";
const runtimeSourceOrHarnessModuleSpecifierPattern = /["'`]\.\.\/(?:\.\.\/src|support)\//;

describe("Editor independence of the default build and process", () => {
  it.each(["dev", "build"])("runs %s with the WebGPU compiler staging and no Editor step", scriptName => {
    const command = packageScripts[scriptName] ?? "";
    expect(command).toContain("stage-webgpu-compilers");
    expect(editorBuildSteps.filter(step => command.includes(step))).toEqual([]);
  });

  it("keeps the Editor steps available as optional scripts beside the Editor project", () => {
    expect(packageScripts["generate:editor"]).toContain("babylonjs-editor-cli pack");
    expect(packageScripts["assets:editor"]).toBeDefined();
    expect(existsSync(`${projectDirectory}project.bjseditor`)).toBe(true);
  });

  it.each([".planning/lanes.json", "STATUS.md"])("keeps %s free of the optional Editor scripts", processFile => {
    const contents = readProjectFile(processFile);
    expect(optionalEditorScripts.filter(scriptName => contents.includes(scriptName))).toEqual([]);
  });

  it("runs the Editor-path tests only under test:editor", () => {
    expect(packageScripts["test:editor"]).toBe("vitest run --config vitest.editor.config.ts");
    expect(defaultVitestConfiguration.test?.include).toEqual(["tests/unit/**/*.test.ts"]);
    expect(editorVitestConfiguration.test?.include).toEqual(["tests/editor/**/*.test.ts"]);
  });

  it("runs exactly the Editor-path tests that import runtime source or the runtime harness under the editor runtime gate", () => {
    const runtimeFacingEditorTestFiles = readdirSync(`${projectDirectory}${editorTestDirectory}`)
      .filter(fileName => fileName.endsWith(".test.ts"))
      .map(fileName => `${editorTestDirectory}${fileName}`)
      .filter(projectPath => runtimeSourceOrHarnessModuleSpecifierPattern.test(readProjectFile(projectPath)))
      .sort();
    expect(editorRuntimeVitestConfiguration.test?.include).toEqual(runtimeFacingEditorTestFiles);
  });

  it("keeps every default unit test and the shared test support it imports free of Editor packages and Editor-generated scripts", () => {
    const defaultSuiteFiles = defaultSuiteTestDirectories.flatMap(testDirectory =>
      readdirSync(`${projectDirectory}${testDirectory}`, { recursive: true, encoding: "utf8" })
        .map(pathInsideDirectory => `${testDirectory}${pathInsideDirectory.replaceAll("\\", "/")}`));
    expect(defaultSuiteFiles).toContain("tests/support/nativeSliceRuntimeHarness.ts");
    const defaultSuiteFilesReferencingEditor = defaultSuiteFiles
      .filter(projectPath => projectPath.endsWith(".ts") && !editorGuardTestFiles.includes(projectPath))
      .filter(projectPath => {
        const contents = readProjectFile(projectPath);
        return editorReferenceMarkers.some(marker => contents.includes(marker));
      });
    expect(defaultSuiteFilesReferencingEditor).toEqual([]);
  });
});
