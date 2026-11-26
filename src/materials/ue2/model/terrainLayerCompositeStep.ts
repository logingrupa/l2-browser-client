import { TERRAIN_LAYER_CONSTANTS } from "./constants/terrainLayerConstants";

export type TerrainCompositeNamedValue = "Drawn" | "Weight" | "SourceBytes" | "WeightByte";

export interface TerrainCompositeOperations<Value> {
  constant(value: number): Value;
  layerBit(quadBits: Value, authoredIndex: number): Value;
  add(left: Value, right: Value): Value;
  subtract(left: Value, right: Value): Value;
  multiply(left: Value, right: Value): Value;
  divide(numerator: Value, denominator: Value): Value;
  floor(value: Value): Value;
  maximum(left: Value, right: Value): Value;
  name(role: TerrainCompositeNamedValue, value: Value): Value;
}

export interface TerrainCompositeStepInputs<Value> {
  readonly quadBits: Value;
  readonly authoredIndex: number;
  readonly maskAlpha: Value | null;
  readonly passColour: Value;
  readonly storedBytes: Value;
  readonly based: Value;
}

export interface TerrainCompositeStepResult<Value> {
  readonly drawn: Value;
  readonly weight: Value;
  readonly sourceBytes: Value;
  readonly weightByte: Value;
  readonly storedBytes: Value;
  readonly based: Value;
}

const { unormByteMaximum, outputConversionSteps, outputConversionBias, nearestStoreBias } = TERRAIN_LAYER_CONSTANTS.passStoreRounding.runtimeDefault;
const halfStepClearOfWholeQuotients = 0.5;

function wholeNumberQuotient<Value>(operations: TerrainCompositeOperations<Value>, wholeNumerator: Value, wholeDivisor: number): Value {
  return operations.floor(operations.divide(operations.add(wholeNumerator, operations.constant(halfStepClearOfWholeQuotients)), operations.constant(wholeDivisor)));
}

function fixedFunctionOutputByte<Value>(operations: TerrainCompositeOperations<Value>, output: Value): Value {
  const conversionStep = operations.floor(operations.multiply(output, operations.constant(outputConversionSteps)));
  const biasedNumerator = operations.add(operations.multiply(conversionStep, operations.constant(unormByteMaximum)), operations.constant(outputConversionBias));
  return wholeNumberQuotient(operations, biasedNumerator, outputConversionSteps);
}

function nearestPassStore<Value>(operations: TerrainCompositeOperations<Value>, sourceBytes: Value, destinationBytes: Value, alphaByte: Value): Value {
  const inverseAlphaByte = operations.subtract(operations.constant(unormByteMaximum), alphaByte);
  const weightedSum = operations.add(operations.multiply(sourceBytes, alphaByte), operations.multiply(destinationBytes, inverseAlphaByte));
  return wholeNumberQuotient(operations, operations.add(weightedSum, operations.constant(nearestStoreBias)), unormByteMaximum);
}

function exactSelectByBased<Value>(operations: TerrainCompositeOperations<Value>, maskAlpha: Value, based: Value): Value {
  return operations.add(operations.multiply(maskAlpha, based), operations.subtract(operations.constant(1), based));
}

export function terrainStoredBytesColour<Value>(operations: TerrainCompositeOperations<Value>, storedBytes: Value): Value {
  return operations.divide(storedBytes, operations.constant(unormByteMaximum));
}

export function terrainCompositeStep<Value>(operations: TerrainCompositeOperations<Value>, inputs: TerrainCompositeStepInputs<Value>): TerrainCompositeStepResult<Value> {
  const drawn = operations.name("Drawn", operations.layerBit(inputs.quadBits, inputs.authoredIndex));
  const gatedWeight = inputs.maskAlpha === null ? drawn
    : operations.multiply(drawn, exactSelectByBased(operations, inputs.maskAlpha, inputs.based));
  const weight = operations.name("Weight", gatedWeight);
  const sourceBytes = operations.name("SourceBytes", fixedFunctionOutputByte(operations, inputs.passColour));
  const weightByte = operations.name("WeightByte", fixedFunctionOutputByte(operations, weight));
  return { drawn, weight, sourceBytes, weightByte, storedBytes: nearestPassStore(operations, sourceBytes, inputs.storedBytes, weightByte),
    based: operations.maximum(inputs.based, drawn) };
}
