/**
 * CONTRACT — Expression parser module. Signatures in this file are FROZEN:
 * main.ts and the render module code against them. Implementations may live in
 * sibling files (tokenizer.ts, ast.ts, differentiate.ts, …) but everything is
 * re-exported here.
 *
 * Language: complex arithmetic over a single variable.
 *  - Variables: x, y, z — ALL map to the same complex variable. `variables` lists
 *    which of them appeared, in first-appearance order (e.g. ["x","y"]).
 *  - Reserved math constants: `pi` | `π` (3.14159…), `e` (2.71828…), `i` (imaginary unit).
 *  - Any other identifier that is not a known function name is a SLIDER CONSTANT.
 *    `constants` lists them in first-appearance order; 'const' AST nodes carry the
 *    matching `index` into that list.
 *  - Functions (1 arg unless noted): sin cos tan exp ln log sqrt sinh cosh tanh.
 *    pow(a,b) === a^b. log === ln.
 *    NON-differentiable (parse-time error when used): abs arg re im conj.
 *  - Operators: + - * / ^ (right-associative), unary +/-. Implicit multiplication
 *    is supported: "2z", "2(z+1)", "(z+1)(z-1)", "2 pi z". An identifier directly
 *    followed by '(' is a function call when it names a known function, otherwise
 *    it is a syntax error (unknown function), NOT implicit multiplication.
 *  - Numbers: decimals with optional scientific notation ("1e-3", "2.5E+6").
 *    'e' inside a number literal is the exponent marker; standalone 'e' is Euler's number.
 *  - Exponent rule: an exponent AST containing the variable is a parse-time error
 *    ("指数中不能包含变量"). pow() follows the same rule.
 *
 * Semantics: everything is complex. Real literals embed as (v, 0).
 * `derivative` is the symbolic derivative w.r.t. the variable, lightly simplified
 * (constant folding; dropping +0, *1, *0; (u^n)' = n*u^(n-1) for numeric literal n).
 * Errors: ParseFailure with a Chinese, position-aware message covering: syntax errors,
 * unknown functions/symbols, unmatched parentheses, non-differentiable functions,
 * variable-containing exponents, empty input.
 */

export type ASTNode =
  | { kind: 'num'; value: number }
  | { kind: 'var' }
  | { kind: 'const'; name: string; index: number }
  | { kind: 'unary'; op: '-' | '+'; arg: ASTNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: ASTNode; right: ASTNode }
  | { kind: 'call'; fn: string; args: ASTNode[] };

export interface ParseSuccess {
  ok: true;
  ast: ASTNode;
  derivative: ASTNode;
  variables: string[];
  constants: string[];
}

export interface ParseFailure {
  ok: false;
  error: string;
  variables: string[];
  constants: string[];
}

export type ParseResult = ParseSuccess | ParseFailure;

export function parseExpression(_input: string): ParseResult {
  throw new Error('not implemented');
}

/**
 * Emit a WGSL `vec2<f32>` expression for the given AST. Conventions (the render
 * module's shader template implements exactly these symbols):
 *  - the complex variable is referenced as local `z: vec2<f32>`
 *  - numeric literal -> `vec2<f32>(<9-significant-digit f32 literal>, 0.0)`
 *  - slider constant with index i -> `u.consts[{i >> 2}][{i & 3}]`
 *  - complex helpers (all `vec2<f32> -> vec2<f32>`):
 *      cadd csub cmul cdiv cneg
 *      cpow(a,b)   complex^complex via cexp(cmul(b, clog(a)))
 *      csin ccos ctan cexp clog csqrt csinh ccosh ctanh cconj
 *    real helpers (`vec2<f32> -> f32`): cabs carg — wrapped on emission as
 *    `vec2<f32>(cabs(x), 0.0)` / `vec2<f32>(carg(x), 0.0)`
 *  - a^b where b is an integer literal n with |n| <= 8:
 *      n == 0  -> vec2<f32>(1.0, 0.0)
 *      n > 0   -> nested cmul chain
 *      n < 0   -> cdiv(vec2<f32>(1.0, 0.0), nested cmul chain)
 *    otherwise cpow(a, b)
 */
export function emitWGSL(_node: ASTNode): string {
  throw new Error('not implemented');
}

/**
 * Compile an AST to a JS complex evaluator: z = [re, im], consts values ordered
 * by ParseResult.constants. Used for CPU-side root finding (float64).
 */
export type CompiledFn = (z: readonly [number, number], consts: readonly number[]) => [number, number];

export function compileJS(_node: ASTNode): CompiledFn {
  throw new Error('not implemented');
}
