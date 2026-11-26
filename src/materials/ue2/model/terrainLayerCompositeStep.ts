export type TerrainCompositeNamedValue = "Drawn" | "Weight";

export interface TerrainCompositeOperations<Value> {
  readonly one: Value;
  layerBit(quadBits: Value, authoredIndex: number): Value;
  multiply(left: Value, right: Value): Value;
  mix(from: Value, to: Value, amount: Value): Value;
  maximum(left: Value, right: Value): Value;
  name(role: TerrainCompositeNamedValue, value: Value): Value;
}

export interface TerrainCompositeStepInputs<Value> {
  readonly quadBits: Value;
  readonly authoredIndex: number;
  readonly maskAlpha: Value | null;
  readonly passColour: Value;
  readonly colour: Value;
  readonly based: Value;
}

export interface TerrainCompositeStepResult<Value> {
  readonly drawn: Value;
  readonly weight: Value;
  readonly colour: Value;
  readonly based: Value;
}

export function terrainCompositeStep<Value>(operations: TerrainCompositeOperations<Value>, inputs: TerrainCompositeStepInputs<Value>): TerrainCompositeStepResult<Value> {
  const drawn = operations.name("Drawn", operations.layerBit(inputs.quadBits, inputs.authoredIndex));
  const gatedWeight = inputs.maskAlpha === null ? drawn : operations.multiply(drawn, operations.mix(operations.one, inputs.maskAlpha, inputs.based));
  const weight = operations.name("Weight", gatedWeight);
  return { drawn, weight, colour: operations.mix(inputs.colour, inputs.passColour, weight), based: operations.maximum(inputs.based, drawn) };
}
