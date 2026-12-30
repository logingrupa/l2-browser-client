import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";

export const SHIPPED_PUBLIC_FILES_PLUGIN_NAME = "shipped-public-files";
export const SHIPPED_PUBLIC_ENTRY_NAMES: readonly string[] = ["vendor"];

function copyRegularFileTree(sourcePath: string, outputPath: string, shippedRelativePath: string, copiedRelativePaths: string[]): void {
	const sourceStats = lstatSync(sourcePath);
	if (sourceStats.isSymbolicLink()) throw new Error(`public/${shippedRelativePath} is a link or junction; a build ships only regular files`);
	if (sourceStats.isFile()) {
		copyFileSync(sourcePath, outputPath);
		copiedRelativePaths.push(shippedRelativePath);
		return;
	}
	if (!sourceStats.isDirectory()) throw new Error(`public/${shippedRelativePath} is not a regular file or folder`);
	mkdirSync(outputPath, { recursive: true });
	for (const entryName of readdirSync(sourcePath).sort()) {
		copyRegularFileTree(join(sourcePath, entryName), join(outputPath, entryName), `${shippedRelativePath}/${entryName}`, copiedRelativePaths);
	}
}

export function copyShippedPublicEntries(publicDirectory: string, outputDirectory: string): string[] {
	const copiedRelativePaths: string[] = [];
	for (const entryName of SHIPPED_PUBLIC_ENTRY_NAMES) {
		const sourcePath = join(publicDirectory, entryName);
		if (!existsSync(sourcePath)) throw new Error(`public/${entryName} is missing; run scripts/stage-webgpu-compilers.mjs before the build`);
		copyRegularFileTree(sourcePath, join(outputDirectory, entryName), entryName, copiedRelativePaths);
	}
	return copiedRelativePaths;
}

export function shippedPublicFilesPlugin(): Plugin {
	let publicDirectory = "";
	let outputDirectory = "";
	return {
		name: SHIPPED_PUBLIC_FILES_PLUGIN_NAME,
		apply: "build",
		config: () => ({ build: { copyPublicDir: false } }),
		configResolved(config) {
			publicDirectory = config.publicDir;
			outputDirectory = resolve(config.root, config.build.outDir);
		},
		writeBundle() {
			copyShippedPublicEntries(publicDirectory, outputDirectory);
		},
	};
}
