import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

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
});
