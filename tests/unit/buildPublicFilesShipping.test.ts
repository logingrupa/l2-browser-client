import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { resolveConfig } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { copyShippedPublicEntries, SHIPPED_PUBLIC_ENTRY_NAMES, SHIPPED_PUBLIC_FILES_PLUGIN_NAME } from "../../vite/shippedPublicFilesPlugin";

const temporaryFolders: string[] = [];

function temporaryFolder(): string {
	const folder = mkdtempSync(join(tmpdir(), "l2-build-public-"));
	temporaryFolders.push(folder);
	return folder;
}

function writeFileWithFolders(filePath: string, text: string): void {
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(filePath, text);
}

function publicFolderWithStoreAndCompilers(): string {
	const publicDirectory = temporaryFolder();
	writeFileWithFolders(join(publicDirectory, "l2", "catalog.json"), "{}");
	writeFileWithFolders(join(publicDirectory, "scene", "native-world.babylon"), "{}");
	writeFileWithFolders(join(publicDirectory, "vendor", "babylon", "9.27.1", "glslang.js"), "glslang");
	writeFileWithFolders(join(publicDirectory, "vendor", "babylon", "9.27.1", "twgsl.wasm"), "twgsl");
	return publicDirectory;
}

async function resolvedViteConfig(command: "build" | "serve", mode: string) {
	return resolveConfig({ configFile: "vite.config.ts", logLevel: "silent" }, command, mode);
}

afterEach(() => {
	for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("public files a build ships", () => {
	it("turns off the whole public folder copy and adds the shipped files plugin in the production build", async () => {
		const config = await resolvedViteConfig("build", "production");
		expect(config.build.copyPublicDir).toBe(false);
		expect(config.plugins.map((plugin) => plugin.name)).toContain(SHIPPED_PUBLIC_FILES_PLUGIN_NAME);
	});

	it("leaves the dev server serving public/l2", async () => {
		const config = await resolvedViteConfig("serve", "development");
		expect(config.plugins.map((plugin) => plugin.name)).not.toContain(SHIPPED_PUBLIC_FILES_PLUGIN_NAME);
		expect(resolve(config.publicDir)).toBe(resolve("public"));
	});

	it("offers no package script that previews a build", () => {
		const packageScripts: Record<string, string> = JSON.parse(readFileSync("package.json", "utf8")).scripts;
		expect(Object.keys(packageScripts)).not.toContain("serve");
		expect(Object.values(packageScripts).join("\n")).not.toContain("vite preview");
	});

	it("ships only the staged WebGPU compilers", () => {
		expect(SHIPPED_PUBLIC_ENTRY_NAMES).toEqual(["vendor"]);
	});

	it("copies public/vendor and leaves the native store and scene leftovers out", () => {
		const publicDirectory = publicFolderWithStoreAndCompilers();
		const outputDirectory = temporaryFolder();
		expect(copyShippedPublicEntries(publicDirectory, outputDirectory)).toEqual([
			"vendor/babylon/9.27.1/glslang.js",
			"vendor/babylon/9.27.1/twgsl.wasm",
		]);
		expect(existsSync(join(outputDirectory, "vendor", "babylon", "9.27.1", "twgsl.wasm"))).toBe(true);
		expect(existsSync(join(outputDirectory, "l2"))).toBe(false);
		expect(existsSync(join(outputDirectory, "scene"))).toBe(false);
	});

	it("refuses a junction inside a shipped folder", () => {
		const publicDirectory = publicFolderWithStoreAndCompilers();
		symlinkSync(join(publicDirectory, "l2"), join(publicDirectory, "vendor", "store"), "junction");
		expect(() => copyShippedPublicEntries(publicDirectory, temporaryFolder()))
			.toThrow("public/vendor/store is a link or junction; a build ships only regular files");
	});

	it("refuses a build without the staged compilers", () => {
		const publicDirectory = temporaryFolder();
		writeFileWithFolders(join(publicDirectory, "l2", "catalog.json"), "{}");
		expect(() => copyShippedPublicEntries(publicDirectory, temporaryFolder()))
			.toThrow("public/vendor is missing; run scripts/stage-webgpu-compilers.mjs before the build");
	});
});
