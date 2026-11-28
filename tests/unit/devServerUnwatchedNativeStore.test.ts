import { resolveConfig } from "vite";
import { describe, expect, it } from "vitest";

async function resolvedWatchIgnored(): Promise<unknown> {
	const config = await resolveConfig({ configFile: "vite.config.ts", logLevel: "silent" }, "serve", "development");
	return config.server.watch?.ignored;
}

describe("dev server file watching", () => {
	it("never watches the immutable native store under public/l2", async () => {
		expect(await resolvedWatchIgnored()).toEqual(expect.arrayContaining(["**/public/l2/**", "**/artifacts/**"]));
	});
});
