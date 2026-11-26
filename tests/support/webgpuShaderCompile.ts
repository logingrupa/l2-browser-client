import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { Finalize, Initialize, Process } from "@babylonjs/core/Engines/Processors/shaderProcessor";
import type { _IProcessingOptions } from "@babylonjs/core/Engines/Processors/shaderProcessingOptions";
import { WebGPUShaderProcessingContext } from "@babylonjs/core/Engines/WebGPU/webgpuShaderProcessingContext";
import { WebGPUShaderProcessorGLSL } from "@babylonjs/core/Engines/WebGPU/webgpuShaderProcessorsGLSL";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";

export interface GlslangCompiler { compileGLSL(source: string, stage: "vertex" | "fragment"): Uint32Array }
export interface TwgslCompiler { convertSpirV2WGSL(spirv: Uint32Array): string }

const babylonAssets = join(dirname(createRequire(import.meta.url).resolve("@babylonjs/core/package.json")), "assets");
export const webgpuShaderVersion = "#version 450\n";
const compilerOrigin = "http://webgpu-compilers.local/";

export async function loadStagedCompiler<Compiler>(name: "glslang" | "twgsl"): Promise<Compiler> {
  const wasm = readFileSync(join(babylonAssets, name, `${name}.wasm`));
  const globals: Record<string, unknown> = {};
  runInNewContext(readFileSync(join(babylonAssets, name, `${name}.js`), "utf8"), {
    self: globals, window: globals, document: { currentScript: { src: compilerOrigin } }, location: { href: compilerOrigin },
    console, TextDecoder, WebAssembly, Response, URL, setTimeout, clearTimeout, performance,
    fetch: async () => new Response(wasm, { headers: { "content-type": "application/wasm" } }),
  });
  const factory = globals[name] as (wasmPath: string) => Promise<Compiler>;
  return factory(`${name}.wasm`);
}

export function processForWebGPU(vertexSource: string, fragmentSource: string, defines: readonly string[] = []): { vertexCode: string; fragmentCode: string } {
  const options: _IProcessingOptions = {
    defines: [...defines], indexParameters: {}, isFragment: false, shouldUseHighPrecisionShader: true,
    // @ts-expect-error
    processor: new WebGPUShaderProcessorGLSL(), supportsUniformBuffers: true,
    shadersRepository: "", includesShadersStore: ShaderStore.IncludesShadersStore, version: "200", platformName: "WEBGPU", processingContext: new WebGPUShaderProcessingContext(0),
    isNDCHalfZRange: true, useReverseDepthBuffer: false,
  };
  let vertexCode = "", fragmentCode = "";
  Initialize(options);
  Process(vertexSource, options, migrated => { vertexCode = migrated; });
  options.isFragment = true;
  Process(fragmentSource, options, migrated => { fragmentCode = migrated; });
  return Finalize(vertexCode, fragmentCode, options);
}
