import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { refuseRetiredStaticOrigin, retiredStaticOriginMessage } from "../../scripts/private-preview-origin-state.mjs";

function runPrivatePreviewCommand(commandArguments: readonly string[]) {
	const run = spawnSync(process.execPath, ["scripts/private-preview.mjs", ...commandArguments], { encoding: "utf8", windowsHide: true });
	return { exitCode: run.status, standardError: run.stderr.trim(), standardOutput: run.stdout.trim() };
}

describe("private preview command", () => {
	it("refuses the retired static mode and names DEC-OWN-17", () => {
		const run = runPrivatePreviewCommand(["start", "static"]);
		expect(run.exitCode).toBe(1);
		expect(run.standardOutput).toBe("");
		expect(run.standardError).toBe("Static mode is retired by DEC-OWN-17: the private preview serves the native client only through the dev server, "
			+ "which reads the store from public/l2, and builds never copy it. Run pnpm preview:private start.");
	});

	it.each([[["start", "production"]], [["stop", "dev"]], [["start", "dev", "extra"]], [["serve"]], [[]]])("refuses %j with the dev-only usage", (commandArguments) => {
		const run = runPrivatePreviewCommand(commandArguments);
		expect(run.exitCode).toBe(1);
		expect(run.standardError).toBe("Usage: pnpm preview:private start [dev]|stop|status");
	});

	it("refuses an origin recorded in static mode before DEC-OWN-17 and asks for stop first", () => {
		const staticOriginState = { pid: 4242, created: "2026-12-29T10:00:00.0000000Z", configSha256: "a".repeat(64), mode: "static" };
		expect(() => refuseRetiredStaticOrigin(staticOriginState)).toThrow(retiredStaticOriginMessage);
		expect(retiredStaticOriginMessage).toBe("Static mode is retired by DEC-OWN-17: the private preview serves the native client only through the dev server, "
			+ "which reads the store from public/l2, and builds never copy it. A static origin started before it still runs; "
			+ "run pnpm preview:private stop, then pnpm preview:private start.");
	});

	it.each([
		[{ pid: 4242, created: "2026-12-29T10:00:00.0000000Z", configSha256: "a".repeat(64) }],
		[{ pid: 4242, created: "2026-12-29T10:00:00.0000000Z", configSha256: "a".repeat(64), mode: "dev" }],
		[null],
	])("keeps the origin state %j that dev mode can manage", (originState) => {
		expect(refuseRetiredStaticOrigin(originState)).toBe(originState);
	});

	it("checks the recorded mode on start and status but lets stop end a static origin", () => {
		const privatePreviewScriptText = readFileSync("scripts/private-preview.mjs", "utf8");
		expect(privatePreviewScriptText.match(/refuseRetiredStaticOrigin\(await ownedState\(\)\)/g)).toHaveLength(2);
		expect(privatePreviewScriptText).toContain("const existing = refuseRetiredStaticOrigin(await ownedState());");
		expect(privatePreviewScriptText).toMatch(/const state = await ownedState\(\);\r?\n {2}if \(!state\) return \{ status: 'stopped', port \};/);
	});
});
