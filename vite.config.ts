import { defineConfig, loadEnv } from "vite";
import { nativeStoreRootPlugin } from "./vite/nativeStoreRootPlugin";

const unwatchedNativeEvidenceScratchTree = "**/artifacts/**";
const unwatchedImmutableNativeStore = "**/public/l2/**";

export default defineConfig(({ mode }) => ({
	plugins: [nativeStoreRootPlugin()],
	server: {
		port: Number(loadEnv(mode, process.cwd(), "").DEV_PORT || 5173),
		strictPort: true,
		watch: { ignored: [unwatchedNativeEvidenceScratchTree, unwatchedImmutableNativeStore] },
	},
	build: {
		target: "es2022",
	},
}));
