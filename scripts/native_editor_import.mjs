import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeNativeEditorScene } from "./native_editor_scene.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const snapshotPath = resolve(root, "artifacts/native-parity/editor/world-import/captured-world.json");
if (process.argv.length > 2) throw new Error("Usage: pnpm assets:editor. The section-route world capture is gone; the scene is rewritten from the saved snapshot only.");
const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
console.log(JSON.stringify(await writeNativeEditorScene({ projectRoot: root, snapshot }), null, 2));
