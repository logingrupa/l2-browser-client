import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { measurementServedFile } from "../../scripts/measure-native-world-served-file.mjs";

const measurementFolder = realpathSync(mkdtempSync(join(tmpdir(), "l2-measurement-served-")));
const buildDirectory = join(measurementFolder, "dist");
const nativeStoreDirectory = join(measurementFolder, "store");

function writeFileWithFolders(filePath: string, text: string): void {
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(filePath, text);
}

writeFileWithFolders(join(buildDirectory, "index.html"), "<!doctype html>");
writeFileWithFolders(join(buildDirectory, "assets", "index.js"), "export {};");
writeFileWithFolders(join(nativeStoreDirectory, "catalog.json"), "{}");
writeFileWithFolders(join(nativeStoreDirectory, "tiles", "tile.json"), "{}");
writeFileWithFolders(join(measurementFolder, "secret.txt"), "secret");

afterAll(() => rmSync(measurementFolder, { recursive: true, force: true }));

describe("measurement served file", () => {
	it.each([
		["/", join(buildDirectory, "index.html"), "index.html"],
		["/assets/index.js", join(buildDirectory, "assets", "index.js"), "assets/index.js"],
		["/l2/catalog.json", join(nativeStoreDirectory, "catalog.json"), "l2/catalog.json"],
		["/l2/tiles/tile.json", join(nativeStoreDirectory, "tiles", "tile.json"), "l2/tiles/tile.json"],
	])("serves %s from the build or from public/l2", async (pathname, filePath, receiptPath) => {
		expect(await measurementServedFile(pathname, buildDirectory, nativeStoreDirectory)).toEqual({ filePath, receiptPath });
	});

	it.each(["/../secret.txt", "/l2/../secret.txt"])("refuses %s, which escapes its served folder", async (pathname) => {
		await expect(measurementServedFile(pathname, buildDirectory, nativeStoreDirectory)).rejects.toThrow("Path escapes dist or public/l2");
	});

	it("does not look for the store inside the build", async () => {
		writeFileWithFolders(join(buildDirectory, "l2", "stale.json"), "{}");
		await expect(measurementServedFile("/l2/stale.json", buildDirectory, nativeStoreDirectory)).rejects.toThrow("ENOENT");
	});
});
