import type { ColourExpression } from "./stagePlan";

export type FirstStageVertexDiffusePlacement =
  | { readonly status: "placed"; readonly expression: ColourExpression }
  | { readonly status: "unported"; readonly reason: string };

const firstStageVertexDiffuseUnportedPrefix = "material-first-stage-vertex-diffuse-unported:";

export function withFirstStageVertexDiffuse(expression: ColourExpression): FirstStageVertexDiffusePlacement {
  switch (expression.kind) {
    case "texture": return { status: "placed", expression: { kind: "vertex-diffuse", input: expression } };
    case "modulate": {
      const input = withFirstStageVertexDiffuse(expression.input);
      return input.status === "placed" ? { status: "placed", expression: { ...expression, input: input.expression } } : input;
    }
    case "shader": {
      const diffuse = withFirstStageVertexDiffuse(expression.diffuse);
      return diffuse.status === "placed" ? { status: "placed", expression: { ...expression, diffuse: diffuse.expression } } : diffuse;
    }
    default: return { status: "unported", reason: `${firstStageVertexDiffuseUnportedPrefix}${expression.kind}` };
  }
}
