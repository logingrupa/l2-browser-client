import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const materialSurveyDelivery = "C:/laragon/l2b-orchestration/rea-in/20261228-armor-eq4b survey-names.json, manifest c04080b8";
export const materialSurveySha256 = "fc5cb4c3723a584d4c26e4f4ba456ba8db90fdf72e26961f4cdbce7769aa4157";
export const materialSurveyKinds = ["armor texture", "weapon texture", "icon"];
export const materialSurveyExportClasses = ["Texture", "Shader", "FinalBlend", "GlowModifier"];

export function sha256OfCommittedText(text) {
  return createHash("sha256").update(text.replace(/\r\n/g, "\n"), "utf8").digest("hex");
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireSurveyExport(entry) {
  const surveyExport = entry.export;
  if (!isPlainObject(surveyExport) || !Number.isSafeInteger(surveyExport.index) || surveyExport.index < 0
    || typeof surveyExport.path !== "string" || typeof surveyExport.class !== "string") {
    throw new Error(`Material survey name ${entry.name} with ${entry.matches} matches has no export index, path and class.`);
  }
  const pathParts = surveyExport.path.split(".");
  if (pathParts.length < 2 || `${pathParts[0]}.${pathParts.at(-1)}`.toLowerCase() !== entry.name) {
    throw new Error(`Material survey name ${entry.name} has the export path ${surveyExport.path} of another package or object.`);
  }
  return surveyExport;
}

function requireSurveyEntry(entry, kind) {
  if (!isPlainObject(entry) || typeof entry.name !== "string" || entry.name !== entry.name.toLowerCase() || entry.name.split(".").length !== 2) {
    throw new Error(`Material survey kind ${kind} holds an entry without a lower-case Package.Object name.`);
  }
  if (!Number.isSafeInteger(entry.matches) || entry.matches < 0) throw new Error(`Material survey name ${entry.name} has no match count.`);
  if (entry.matches === 0 && entry.export !== null) throw new Error(`Material survey name ${entry.name} has no match but an export.`);
  if (entry.matches > 0) requireSurveyExport(entry);
  return entry;
}

function countSurveyKind(entries) {
  const count = { names: entries.length, single: 0, several: 0, none: 0 };
  for (const entry of entries) {
    if (entry.matches === 0) count.none += 1;
    else if (entry.matches === 1) count.single += 1;
    else count.several += 1;
  }
  return count;
}

function surveyEntriesByName(survey) {
  if (!isPlainObject(survey) || !isPlainObject(survey.names) || !isPlainObject(survey.counts)) {
    throw new Error("The material survey has no names and counts by kind.");
  }
  const entryByName = new Map();
  for (const kind of materialSurveyKinds) {
    const entries = survey.names[kind];
    if (!Array.isArray(entries)) throw new Error(`The material survey has no ${kind} names.`);
    const checkedEntries = entries.map(entry => requireSurveyEntry(entry, kind));
    const counted = countSurveyKind(checkedEntries), declared = survey.counts[kind];
    for (const field of Object.keys(counted)) {
      if (declared?.[field] !== counted[field]) {
        throw new Error(`The material survey declares ${String(declared?.[field])} ${kind} ${field} names, but lists ${counted[field]}.`);
      }
    }
    for (const entry of checkedEntries) {
      const listed = entryByName.get(entry.name);
      if (listed !== undefined && (listed.matches !== entry.matches || JSON.stringify(listed.export) !== JSON.stringify(entry.export))) {
        throw new Error(`Material survey name ${entry.name} has two different results in two kinds.`);
      }
      entryByName.set(entry.name, entry);
    }
  }
  return [...entryByName.values()].sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}

export function buildMaterialSurveyExportTable(survey) {
  const singleExportsByClass = Object.fromEntries(materialSurveyExportClasses.map(materialClass => [materialClass, []]));
  const absentNames = [];
  for (const entry of surveyEntriesByName(survey)) {
    if (entry.matches === 0) absentNames.push(entry.name);
    if (entry.matches !== 1) continue;
    const surveyExport = entry.export, exports = singleExportsByClass[surveyExport.class];
    if (exports === undefined) throw new Error(`Material survey name ${entry.name} exports the class ${surveyExport.class}, which the resolver does not load.`);
    exports.push([surveyExport.path, surveyExport.index]);
  }
  return { source: { delivery: materialSurveyDelivery, sha256: materialSurveySha256 }, absentNames, singleExportsByClass };
}

export function formatMaterialSurveyExportTable(table) {
  const listLines = (values, indent) => values.map(value => `${indent}${JSON.stringify(value)}`).join(",\n");
  const classBlocks = Object.entries(table.singleExportsByClass)
    .map(([materialClass, exports]) => `    ${JSON.stringify(materialClass)}: [\n${listLines(exports, "      ")}\n    ]`);
  return `{\n  "source": ${JSON.stringify(table.source)},\n  "absentNames": [\n${listLines(table.absentNames, "    ")}\n  ],\n`
    + `  "singleExportsByClass": {\n${classBlocks.join(",\n")}\n  }\n}\n`;
}

function writeMaterialSurveyExportTable(surveyPath, tablePath) {
  const surveyText = readFileSync(surveyPath, "utf8"), surveySha256 = sha256OfCommittedText(surveyText);
  if (surveySha256 !== materialSurveySha256) {
    throw new Error(`${surveyPath} has SHA-256 ${surveySha256}, not the manifest value ${materialSurveySha256}.`);
  }
  writeFileSync(tablePath, formatMaterialSurveyExportTable(buildMaterialSurveyExportTable(JSON.parse(surveyText))), "utf8");
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [surveyPath, tablePath] = process.argv.slice(2);
  if (surveyPath === undefined || tablePath === undefined) {
    console.error("usage: node scripts/actors/build-material-survey-export-table.mjs <survey-names.json> <material survey export table .json>");
    process.exitCode = 2;
  } else {
    writeMaterialSurveyExportTable(surveyPath, tablePath);
  }
}
