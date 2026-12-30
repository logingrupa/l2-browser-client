import { defineConfig, loadEnv } from "vite";
import { nativeStoreRootPlugin } from "./vite/nativeStoreRootPlugin";
import { shippedPublicFilesPlugin } from "./vite/shippedPublicFilesPlugin";

const unwatchedNativeEvidenceScratchTree = "**/artifacts/**";
const unwatchedImmutableNativeStore = "**/public/l2/**";
const viteDefaultDeniedFiles = [".env", ".env.*", "*.{crt,pem}", "**/.git/**"];
const unservedPrivateAssets = "**/.assets/**";

export default defineConfig(({ mode }) => ({
	plugins: [nativeStoreRootPlugin(), shippedPublicFilesPlugin()],
	server: {
		port: Number(loadEnv(mode, process.cwd(), "").DEV_PORT || 5173),
		strictPort: true,
		watch: { ignored: [unwatchedNativeEvidenceScratchTree, unwatchedImmutableNativeStore] },
		fs: { deny: [...viteDefaultDeniedFiles, unservedPrivateAssets] },
	},
	build: {
		target: "es2022",
	},
}));
