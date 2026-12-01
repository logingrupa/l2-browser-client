import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";

it("bundles the browser plugins the desktop Editor adds to a regenerated src/scripts.ts without unresolved external dependencies", async () => {
  const result = await build({
    stdin: {
      contents: [
        'import "babylonjs-editor-tools/loading/gaussian-splatting";',
        'import "babylonjs-editor-tools/loading/script/preload/plugins/gui";',
        'import "babylonjs-editor-tools/loading/script/preload/plugins/navmesh";',
      ].join("\n"),
      resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
    },
    bundle: true, platform: "browser", format: "esm", target: "es2022",
    write: false, metafile: true,
  });
  expect(Object.keys(result.metafile!.inputs).some(path => path.endsWith("/plugins/navmesh.js"))).toBe(true);
  expect(Object.values(result.metafile!.outputs).flatMap(output => output.imports).filter(item => item.external)).toEqual([]);
});
