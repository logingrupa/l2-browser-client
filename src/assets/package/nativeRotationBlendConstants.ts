import committedBlendConstantsText from "../../../recipes/animation/native-rotation-blend-constants.json?raw";

const recipeLabel = "recipes/animation/native-rotation-blend-constants.json";
const byteWidthOfType = { float64: 8, float32: 4 } as const;
type BlendConstantType = keyof typeof byteWidthOfType;

export interface NativeRotationBlendConstants {
  readonly heldDotThreshold: number;
  readonly linearDotThreshold: number;
  readonly normalizeLengthSquaredMinimum: number;
  readonly degenerateResultNativeZ: number;
}

const expectedConstantTypes: Readonly<Record<keyof NativeRotationBlendConstants, BlendConstantType>> = {
  heldDotThreshold: "float64", linearDotThreshold: "float32", normalizeLengthSquaredMinimum: "float32", degenerateResultNativeZ: "float32",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function littleEndianValueOfBytes(bytesHex: string, type: BlendConstantType): number {
  const width = byteWidthOfType[type];
  if (!new RegExp(`^[0-9a-f]{${width * 2}}$`).test(bytesHex)) throw new Error(`${recipeLabel} holds ${bytesHex}, not ${width} bytes of hex.`);
  const view = new DataView(new Uint8Array(bytesHex.match(/../g)!.map(pair => Number.parseInt(pair, 16))).buffer);
  return type === "float64" ? view.getFloat64(0, true) : view.getFloat32(0, true);
}

function constantValueOfRow(row: unknown, name: keyof NativeRotationBlendConstants): number {
  if (!isRecord(row) || row.name !== name) throw new Error(`${recipeLabel} has no ${name} row in its place.`);
  const type = expectedConstantTypes[name];
  if (row.type !== type || typeof row.bytesHex !== "string" || typeof row.value !== "number") throw new Error(`${recipeLabel} row ${name} is not a ${type} with bytes and a value.`);
  if (littleEndianValueOfBytes(row.bytesHex, type) !== row.value) throw new Error(`${recipeLabel} row ${name} value differs from its bytes.`);
  return row.value;
}

export function parseNativeRotationBlendConstants(document: unknown): NativeRotationBlendConstants {
  if (!isRecord(document) || document.schemaVersion !== 1 || document.kind !== "native-rotation-blend-constants" || !Array.isArray(document.constants)
    || document.constants.length !== Object.keys(expectedConstantTypes).length) throw new Error(`${recipeLabel} must hold schemaVersion 1 and four constants.`);
  const [held, linear, normalize, degenerate] = document.constants;
  return { heldDotThreshold: constantValueOfRow(held, "heldDotThreshold"), linearDotThreshold: constantValueOfRow(linear, "linearDotThreshold"),
    normalizeLengthSquaredMinimum: constantValueOfRow(normalize, "normalizeLengthSquaredMinimum"),
    degenerateResultNativeZ: constantValueOfRow(degenerate, "degenerateResultNativeZ") };
}

export const committedNativeRotationBlendConstants = parseNativeRotationBlendConstants(JSON.parse(committedBlendConstantsText));
