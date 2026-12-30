import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const measurementRunnerPath = "scripts/measure-native-world.mjs";

describe("native world measurement runner options", () => {
	it("refuses the retired --route option before it starts a browser", () => {
		const run = spawnSync(process.execPath, [measurementRunnerPath, "--label=route-check", "--route=both"], { encoding: "utf8", windowsHide: true });
		expect(run.status).toBe(1);
		expect(run.stderr).toContain("Unknown option route");
	});

	it("measures only the native route, with no authored variant", () => {
		expect(readFileSync(measurementRunnerPath, "utf8")).not.toMatch(/authored|variant/);
	});
});
