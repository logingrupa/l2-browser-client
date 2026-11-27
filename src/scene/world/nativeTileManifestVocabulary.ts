import tileManifestVocabularyText from "../../../recipes/world/tile-manifest-vocabulary.json?raw";
import { hasExactKeys } from "./nativeManifestRecordGuards";

export interface NativeTileResourceKindRule {
  readonly pathTemplate: string;
  readonly repeatable: boolean;
}

const vocabularyLabel = "recipes/world/tile-manifest-vocabulary.json";
const vocabularySchemaVersion = 2;
const vocabularyFields = ["schemaVersion", "listVersion", "resourceKinds", "maskUvRules"];
const resourceKindFields = ["kind", "pathTemplate", "repeatable"];
const resourceKindPattern = /^[a-z][a-z0-9-]*$/;
const resourcePathTemplatePrefix = "/l2/";
const sha256Placeholder = "<sha256>";

function isResourcePathTemplate(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(resourcePathTemplatePrefix) && value.split(sha256Placeholder).length === 2;
}

export function parseNativeTileResourceKindRules(input: unknown): ReadonlyMap<string, NativeTileResourceKindRule> {
  if (!hasExactKeys(input, vocabularyFields) || input.schemaVersion !== vocabularySchemaVersion || !Array.isArray(input.resourceKinds)) {
    throw new Error(`${vocabularyLabel} must hold schemaVersion ${vocabularySchemaVersion}, listVersion, resourceKinds and maskUvRules.`);
  }
  const rules = new Map<string, NativeTileResourceKindRule>();
  for (const entry of input.resourceKinds) {
    if (!hasExactKeys(entry, resourceKindFields) || typeof entry.kind !== "string" || !resourceKindPattern.test(entry.kind) ||
      !isResourcePathTemplate(entry.pathTemplate) || typeof entry.repeatable !== "boolean") {
      throw new Error(`${vocabularyLabel} resource kind ${JSON.stringify(entry)} must hold a kind, a ${resourcePathTemplatePrefix} pathTemplate with one ${sha256Placeholder} and a repeatable flag.`);
    }
    if (rules.has(entry.kind)) throw new Error(`${vocabularyLabel} lists resource kind ${entry.kind} twice.`);
    rules.set(entry.kind, { pathTemplate: entry.pathTemplate, repeatable: entry.repeatable });
  }
  return rules;
}

export const nativeTileResourceKindRules = parseNativeTileResourceKindRules(JSON.parse(tileManifestVocabularyText));
