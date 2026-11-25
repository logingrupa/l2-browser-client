const lightmapSampleToken = "ue2Lightmap,";
const arithmeticOnly = /^[0-9.+*\-/(), ]*$/;

function topLevelArguments(call: string): string[] {
  const argumentsList: string[] = [];
  let depth = 0, start = 0;
  for (let position = 0; position < call.length; position += 1) {
    const character = call[position];
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) { argumentsList.push(call.slice(start, position).trim()); start = position + 1; }
  }
  argumentsList.push(call.slice(start).trim());
  return argumentsList;
}

export function stagedLightmapColourExpression(fragmentSource: string): { readonly rgb: string; readonly alpha: string } {
  const statement = fragmentSource.split("\n").map(line => line.trim()).find(line => line.startsWith("vec4 ") && line.includes(lightmapSampleToken));
  const match = statement === undefined ? null : /^vec4 \w+ = vec4\((.*)\);$/.exec(statement);
  if (match === null) throw new Error("The fragment source declares no staged lightmap colour.");
  const [rgb, alpha, ...rest] = topLevelArguments(match[1]!);
  if (rgb === undefined || alpha === undefined || rest.length > 0) throw new Error(`The staged lightmap colour ${statement} is not vec4(rgb, alpha).`);
  return { rgb, alpha };
}

export function evaluateGlslChannel(expression: string, tokenValues: Readonly<Record<string, number>>): number {
  let arithmetic = expression.replaceAll("vec3(1.0)", "1.0");
  for (const token of Object.keys(tokenValues).sort((first, second) => second.length - first.length)) {
    arithmetic = arithmetic.replaceAll(token, `(${tokenValues[token]})`);
  }
  const functionFree = arithmetic.replaceAll("clamp", "").replaceAll("mix", "");
  if (!arithmeticOnly.test(functionFree)) throw new Error(`The GLSL channel expression keeps unknown tokens: ${arithmetic}`);
  const clamp = (value: number, minimum: number, maximum: number) => Math.min(Math.max(value, minimum), maximum);
  const mix = (first: number, second: number, weight: number) => first * (1 - weight) + second * weight;
  return (new Function("clamp", "mix", `return ${arithmetic};`) as (clampFunction: typeof clamp, mixFunction: typeof mix) => number)(clamp, mix);
}
