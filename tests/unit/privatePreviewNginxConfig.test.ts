import { describe, expect, it } from "vitest";
import { buildPrivatePreviewNginxConfig, devServerPort } from "../../scripts/private-preview-nginx-config.mjs";
import { privatePreviewWorldPath } from "../../scripts/private-preview-targets.mjs";

const accessKey = "a".repeat(64);
const configurationInputs = {
	key: accessKey,
	pidFile: "C:\\preview\\nginx.pid",
	directory: "C:\\preview",
	nginxExecutable: "C:/laragon/bin/nginx/nginx-1.22.0/nginx.exe",
	cookieName: "__Host-l2_preview",
	hostname: "l2.kingdom.lv",
	port: 8189,
};

describe("private preview nginx config", () => {
	it("proxies to the dev server with websocket upgrade, keeps only its own no-store cache header and serves no folder of its own", () => {
		const configuration = buildPrivatePreviewNginxConfig(configurationInputs);
		expect(configuration).toContain(`proxy_pass http://127.0.0.1:${devServerPort};`);
		expect(configuration).toContain(`proxy_set_header Host 127.0.0.1:${devServerPort};`);
		expect(configuration).toContain("proxy_set_header Upgrade $http_upgrade;");
		expect(configuration).toContain("map $http_upgrade $connection_upgrade");
		expect(configuration).toContain("proxy_hide_header Cache-Control;");
		expect(configuration).not.toContain("try_files");
		expect(configuration).not.toContain("root ");
		expect(configuration).not.toContain("dist");
	});

	it("keeps the invitation gate in front of every location", () => {
		const configuration = buildPrivatePreviewNginxConfig(configurationInputs);
		const gateIndex = configuration.indexOf("if ($preview_allowed = 0) { return 403; }");
		expect(gateIndex).toBeGreaterThan(-1);
		expect(gateIndex).toBeLessThan(configuration.indexOf("location / "));
		expect(configuration).toContain("if ($request_method !~ ^(GET|HEAD)$) { return 403; }");
		expect(configuration).toContain("listen 127.0.0.1:8189 default_server");
		expect(configuration).toContain(`${configurationInputs.cookieName}=${accessKey}`);
	});

	it("redirects a valid invite to the code-built world", () => {
		expect(privatePreviewWorldPath).toBe("/");
		expect(buildPrivatePreviewNginxConfig(configurationInputs)).toContain(`return 303 "${privatePreviewWorldPath}";`);
	});
});
