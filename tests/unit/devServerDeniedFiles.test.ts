import { isFileLoadingAllowed, normalizePath, resolveConfig } from "vite";
import { describe, expect, it } from "vitest";

async function devServerAllowsProjectFile(relativePath: string): Promise<boolean> {
	const config = await resolveConfig({ configFile: "vite.config.ts", logLevel: "silent" }, "serve", "development");
	return isFileLoadingAllowed(config, `${normalizePath(config.root)}/${relativePath}`);
}

describe("files the dev server refuses to serve", () => {
	it.each([
		".assets/private-preview/access-key",
		".assets/private-preview/private-invite.txt",
		".assets/private-preview/tunnel/connector-state.json",
		".env",
		".env.local",
		".git/config",
	])("refuses %s, which the private preview gate would otherwise pass to invited viewers", async (relativePath) => {
		expect(await devServerAllowsProjectFile(relativePath)).toBe(false);
	});

	it.each(["src/main.ts", "index.html", "public/l2/catalog.json", "public/vendor/babylon/9.27.1/twgsl.wasm"])("serves %s", async (relativePath) => {
		expect(await devServerAllowsProjectFile(relativePath)).toBe(true);
	});
});
