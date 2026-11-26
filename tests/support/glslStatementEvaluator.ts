export class GlslVector {
  constructor(readonly components: readonly number[]) {}
}

export class GlslMatrix {
  constructor(readonly columns: readonly GlslVector[]) {}
}

export class GlslArray {
  constructor(readonly elements: readonly GlslValue[]) {}
}

export type GlslValue = number | boolean | GlslVector | GlslMatrix | GlslArray;

type Expression =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "call"; readonly callee: string; readonly argumentList: readonly Expression[] }
  | { readonly kind: "index"; readonly target: Expression; readonly index: Expression }
  | { readonly kind: "swizzle"; readonly target: Expression; readonly components: string }
  | { readonly kind: "negate"; readonly operand: Expression }
  | { readonly kind: "binary"; readonly operator: string; readonly left: Expression; readonly right: Expression }
  | { readonly kind: "conditional"; readonly condition: Expression; readonly whenTrue: Expression; readonly whenFalse: Expression };

type Statement =
  | { readonly kind: "assign"; readonly name: string; readonly operator: string; readonly value: Expression }
  | { readonly kind: "continue" }
  | { readonly kind: "if"; readonly condition: Expression; readonly body: readonly Statement[] }
  | { readonly kind: "for"; readonly counter: string; readonly start: Expression; readonly condition: Expression; readonly body: readonly Statement[] };

const tokenPattern = /\s*(\d+\.\d*|\d+|[A-Za-z_]\w*|==|!=|<=|>=|\+\+|\+=|-=|\*=|\/=|[-+*/<>=?:;,.()[\]{}])/y;
const declarationTypes = new Set(["float", "int", "bool", "vec3", "vec4", "mat3", "mat4"]);
const assignmentOperators = new Set(["=", "+=", "-=", "*=", "/="]);
const comparisonOperators = new Set(["==", "!=", "<", ">", "<=", ">="]);
const swizzleIndices: Readonly<Record<string, number>> = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 };

function tokenize(source: string): string[] {
  const tokens: string[] = [];
  tokenPattern.lastIndex = 0;
  while (source.slice(tokenPattern.lastIndex).trim().length > 0) {
    const start = tokenPattern.lastIndex, match = tokenPattern.exec(source);
    if (match === null) throw new Error(`The GLSL evaluator cannot read ${source.slice(start, start + 24)}.`);
    tokens.push(match[1]!);
  }
  return tokens;
}

class GlslParser {
  private position = 0;

  constructor(private readonly tokens: readonly string[]) {}

  statements(): Statement[] {
    const statements: Statement[] = [];
    while (this.position < this.tokens.length && this.peek() !== "}") statements.push(this.statement());
    return statements;
  }

  private peek(): string | undefined {
    return this.tokens[this.position];
  }

  private next(): string {
    const token = this.tokens[this.position];
    if (token === undefined) throw new Error("The GLSL statements end early.");
    this.position += 1;
    return token;
  }

  private expect(token: string): void {
    const found = this.next();
    if (found !== token) throw new Error(`The GLSL evaluator expected ${token} and found ${found}.`);
  }

  private block(): Statement[] {
    if (this.peek() !== "{") return [this.statement()];
    this.expect("{");
    const body = this.statements();
    this.expect("}");
    return body;
  }

  private statement(): Statement {
    const token = this.next();
    if (token === "continue") { this.expect(";"); return { kind: "continue" }; }
    if (token === "if") {
      this.expect("(");
      const condition = this.expression();
      this.expect(")");
      return { kind: "if", condition, body: this.block() };
    }
    if (token === "for") {
      this.expect("("); this.expect("int");
      const counter = this.next();
      this.expect("=");
      const start = this.expression();
      this.expect(";");
      const condition = this.expression();
      this.expect(";"); this.expect(counter); this.expect("++"); this.expect(")");
      return { kind: "for", counter, start, condition, body: this.block() };
    }
    const name = declarationTypes.has(token) ? this.next() : token;
    const operator = this.next();
    if (!assignmentOperators.has(operator)) throw new Error(`The GLSL evaluator reads no statement ${token} ${operator}.`);
    const value = this.expression();
    this.expect(";");
    return { kind: "assign", name, operator, value };
  }

  private expression(): Expression {
    const condition = this.comparison();
    if (this.peek() !== "?") return condition;
    this.expect("?");
    const whenTrue = this.expression();
    this.expect(":");
    return { kind: "conditional", condition, whenTrue, whenFalse: this.expression() };
  }

  private comparison(): Expression {
    const left = this.additive();
    if (!comparisonOperators.has(this.peek() ?? "")) return left;
    return { kind: "binary", operator: this.next(), left, right: this.additive() };
  }

  private additive(): Expression {
    let left = this.multiplicative();
    while (this.peek() === "+" || this.peek() === "-") left = { kind: "binary", operator: this.next(), left, right: this.multiplicative() };
    return left;
  }

  private multiplicative(): Expression {
    let left = this.unary();
    while (this.peek() === "*" || this.peek() === "/") left = { kind: "binary", operator: this.next(), left, right: this.unary() };
    return left;
  }

  private unary(): Expression {
    if (this.peek() !== "-") return this.postfix();
    this.expect("-");
    return { kind: "negate", operand: this.unary() };
  }

  private postfix(): Expression {
    let target = this.primary();
    for (;;) {
      if (this.peek() === "[") {
        this.expect("[");
        target = { kind: "index", target, index: this.expression() };
        this.expect("]");
      } else if (this.peek() === ".") {
        this.expect(".");
        target = { kind: "swizzle", target, components: this.next() };
      } else return target;
    }
  }

  private primary(): Expression {
    const token = this.next();
    if (token === "(") {
      const inner = this.expression();
      this.expect(")");
      return inner;
    }
    if (/^\d/.test(token)) return { kind: "number", value: Number(token) };
    if (this.peek() !== "(") return { kind: "name", name: token };
    this.expect("(");
    const argumentList: Expression[] = [];
    while (this.peek() !== ")") {
      argumentList.push(this.expression());
      if (this.peek() === ",") this.expect(",");
    }
    this.expect(")");
    return { kind: "call", callee: token, argumentList };
  }
}

const single = (value: number) => Math.fround(value);

function asNumber(value: GlslValue): number {
  if (typeof value !== "number") throw new Error("The GLSL evaluator expected a float.");
  return value;
}

function asVector(value: GlslValue): GlslVector {
  if (!(value instanceof GlslVector)) throw new Error("The GLSL evaluator expected a vector.");
  return value;
}

function asMatrix(value: GlslValue): GlslMatrix {
  if (!(value instanceof GlslMatrix)) throw new Error("The GLSL evaluator expected a matrix.");
  return value;
}

function componentwise(left: GlslValue, right: GlslValue, operation: (first: number, second: number) => number): GlslValue {
  if (typeof left === "number" && typeof right === "number") return single(operation(left, right));
  const length = left instanceof GlslVector ? left.components.length : asVector(right).components.length;
  const at = (value: GlslValue, index: number) => typeof value === "number" ? value : asVector(value).components[index]!;
  return new GlslVector(Array.from({ length }, (_, index) => single(operation(at(left, index), at(right, index)))));
}

function matrixTimesVector(matrix: GlslMatrix, vector: GlslVector): GlslVector {
  return matrix.columns.reduce<GlslVector>((sum, column, index) => asVector(componentwise(sum, componentwise(column, vector.components[index]!, (first, second) => first * second),
    (first, second) => first + second)), new GlslVector(matrix.columns[0]!.components.map(() => 0)));
}

function multiply(left: GlslValue, right: GlslValue): GlslValue {
  if (left instanceof GlslMatrix && right instanceof GlslMatrix) return new GlslMatrix(right.columns.map(column => matrixTimesVector(left, column)));
  if (left instanceof GlslMatrix) return matrixTimesVector(left, asVector(right));
  return componentwise(left, right, (first, second) => first * second);
}

function dot(left: GlslValue, right: GlslValue): number {
  const first = asVector(left).components, second = asVector(right).components;
  return single(first.reduce((sum, component, index) => sum + component * second[index]!, 0));
}

function constructVector(length: number, values: readonly GlslValue[]): GlslVector {
  if (values.length === 1 && typeof values[0] === "number") return new GlslVector(Array<number>(length).fill(values[0]));
  const components = values.flatMap(value => typeof value === "number" ? [value] : asVector(value).components);
  if (values.length === 1 && components.length > length) return new GlslVector(components.slice(0, length));
  if (components.length !== length) throw new Error(`The GLSL evaluator cannot build vec${length} from ${components.length} components.`);
  return new GlslVector(components);
}

function constructMatrix3(values: readonly GlslValue[]): GlslMatrix {
  if (values.length === 1) return new GlslMatrix(asMatrix(values[0]!).columns.slice(0, 3).map(column => new GlslVector(column.components.slice(0, 3))));
  return new GlslMatrix(values.map(asVector));
}

function callBuiltIn(callee: string, values: readonly GlslValue[]): GlslValue {
  const [first, second, third] = values;
  if (callee === "vec3") return constructVector(3, values);
  if (callee === "vec4") return constructVector(4, values);
  if (callee === "mat3") return constructMatrix3(values);
  if (callee === "dot") return dot(first!, second!);
  if (callee === "length") return single(Math.sqrt(dot(first!, first!)));
  if (callee === "inversesqrt") return single(1 / Math.sqrt(asNumber(first!)));
  if (callee === "sign") return Math.sign(asNumber(first!));
  if (callee === "pow") return single(asNumber(first!) ** asNumber(second!));
  if (callee === "max") return componentwise(first!, second!, Math.max);
  if (callee === "clamp") return componentwise(componentwise(first!, second!, Math.max), third!, Math.min);
  if (callee === "cross") {
    const [ax, ay, az] = asVector(first!).components as readonly [number, number, number], [bx, by, bz] = asVector(second!).components as readonly [number, number, number];
    return new GlslVector([single(ay * bz - az * by), single(az * bx - ax * bz), single(ax * by - ay * bx)]);
  }
  throw new Error(`The GLSL evaluator has no built-in ${callee}.`);
}

const continueSignal = Symbol("continue");

class GlslInterpreter {
  constructor(private readonly variables: Map<string, GlslValue>) {}

  run(statements: readonly Statement[]): typeof continueSignal | null {
    for (const statement of statements) {
      if (statement.kind === "continue") return continueSignal;
      if (statement.kind === "assign") this.assign(statement.name, statement.operator, this.evaluate(statement.value));
      if (statement.kind === "if" && this.evaluate(statement.condition) === true && this.run(statement.body) === continueSignal) return continueSignal;
      if (statement.kind === "for") {
        for (this.variables.set(statement.counter, this.evaluate(statement.start)); this.evaluate(statement.condition) === true;
          this.variables.set(statement.counter, asNumber(this.variables.get(statement.counter)!) + 1)) this.run(statement.body);
      }
    }
    return null;
  }

  private assign(name: string, operator: string, value: GlslValue): void {
    if (operator === "=") { this.variables.set(name, value); return; }
    const current = this.read(name);
    if (operator === "*=") this.variables.set(name, multiply(current, value));
    else this.variables.set(name, componentwise(current, value, operator === "+=" ? (first, second) => first + second : operator === "-="
      ? (first, second) => first - second : (first, second) => first / second));
  }

  private read(name: string): GlslValue {
    const value = this.variables.get(name);
    if (value === undefined) throw new Error(`The GLSL evaluator has no binding for ${name}.`);
    return value;
  }

  private evaluate(expression: Expression): GlslValue {
    switch (expression.kind) {
      case "number": return expression.value;
      case "name": return this.read(expression.name);
      case "negate": return componentwise(this.evaluate(expression.operand), -1, (first, second) => first * second);
      case "conditional": return this.evaluate(this.evaluate(expression.condition) === true ? expression.whenTrue : expression.whenFalse);
      case "call": return callBuiltIn(expression.callee, expression.argumentList.map(argument => this.evaluate(argument)));
      case "index": return this.index(this.evaluate(expression.target), asNumber(this.evaluate(expression.index)));
      case "swizzle": return this.swizzle(asVector(this.evaluate(expression.target)), expression.components);
      case "binary": return this.binary(expression.operator, this.evaluate(expression.left), this.evaluate(expression.right));
    }
  }

  private index(target: GlslValue, index: number): GlslValue {
    if (target instanceof GlslArray) return target.elements[index]!;
    if (target instanceof GlslMatrix) return target.columns[index]!;
    return asVector(target).components[index]!;
  }

  private swizzle(vector: GlslVector, components: string): GlslValue {
    const picked = [...components].map(component => {
      const index = swizzleIndices[component];
      if (index === undefined || index >= vector.components.length) throw new Error(`The GLSL evaluator cannot swizzle .${components}.`);
      return vector.components[index]!;
    });
    return picked.length === 1 ? picked[0]! : new GlslVector(picked);
  }

  private binary(operator: string, left: GlslValue, right: GlslValue): GlslValue {
    if (operator === "*") return multiply(left, right);
    if (operator === "+") return componentwise(left, right, (first, second) => first + second);
    if (operator === "-") return componentwise(left, right, (first, second) => first - second);
    if (operator === "/") return componentwise(left, right, (first, second) => first / second);
    const first = asNumber(left), second = asNumber(right);
    if (operator === "==") return first === second;
    if (operator === "!=") return first !== second;
    if (operator === "<") return first < second;
    if (operator === ">") return first > second;
    return operator === "<=" ? first <= second : first >= second;
  }
}

export function evaluateGlslStatements(statements: readonly string[], bindings: ReadonlyMap<string, GlslValue>): ReadonlyMap<string, GlslValue> {
  const variables = new Map(bindings);
  new GlslInterpreter(variables).run(new GlslParser(tokenize(statements.join("\n"))).statements());
  return variables;
}
