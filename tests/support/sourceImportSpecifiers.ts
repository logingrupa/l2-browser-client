import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export interface SourceImport {
  readonly specifier: string;
  readonly resolvedModulePath: string | null;
  readonly typeOnly: boolean;
}

const projectDirectory = fileURLToPath(new URL("../../", import.meta.url));
const staticSpecifierPattern = /\b(?:import|export)\s+(type\s+)?(?:[^"'`;]*?\s+from\s+)?["']([^"']+)["']/g;
const dynamicSpecifierPattern = /\bimport\(\s*["']([^"']+)["']\s*\)/g;

export function listTypeScriptModules(projectFolder: string): string[] {
  return readdirSync(path.join(projectDirectory, projectFolder), { recursive: true, encoding: "utf8" })
    .filter(relativePath => relativePath.endsWith(".ts"))
    .map(relativePath => path.posix.join(projectFolder, relativePath.split(path.sep).join("/")))
    .sort();
}

export function readSourceModuleText(modulePath: string): string {
  return readFileSync(path.join(projectDirectory, modulePath), "utf8");
}

export function readSourceImports(modulePath: string): SourceImport[] {
  return readSourceTextImports(modulePath, readSourceModuleText(modulePath));
}

export function readSourceTextImports(modulePath: string, sourceText: string): SourceImport[] {
  const staticImports = [...sourceText.matchAll(staticSpecifierPattern)].map(match => ({ specifier: match[2]!, typeOnly: match[1] !== undefined }));
  const dynamicImports = [...sourceText.matchAll(dynamicSpecifierPattern)].map(match => ({ specifier: match[1]!, typeOnly: false }));
  return [...staticImports, ...dynamicImports]
    .map(({ specifier, typeOnly }) => ({ specifier, resolvedModulePath: resolveRelativeSpecifier(modulePath, specifier), typeOnly }));
}

const typeScriptModulesByProjectFolder = new Map<string, ReadonlySet<string>>();

function typeScriptModulesInProjectFolder(projectFolder: string): ReadonlySet<string> {
  let modules = typeScriptModulesByProjectFolder.get(projectFolder);
  if (modules === undefined) {
    modules = existsSync(path.join(projectDirectory, projectFolder)) ? new Set(listTypeScriptModules(projectFolder)) : new Set<string>();
    typeScriptModulesByProjectFolder.set(projectFolder, modules);
  }
  return modules;
}

function isExistingTypeScriptModule(candidatePath: string): boolean {
  if (!candidatePath.endsWith(".ts") || candidatePath.startsWith("../")) return false;
  if (!candidatePath.includes("/")) return existsSync(path.join(projectDirectory, candidatePath));
  return typeScriptModulesInProjectFolder(candidatePath.split("/")[0]!).has(candidatePath);
}

function resolveRelativeSpecifier(modulePath: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const joinedPath = path.posix.normalize(path.posix.join(path.posix.dirname(modulePath), specifier));
  const candidatePaths = [joinedPath, `${joinedPath}.ts`, `${joinedPath}/index.ts`];
  return candidatePaths.find(isExistingTypeScriptModule) ?? joinedPath;
}
