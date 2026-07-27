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
 *    Exception: `e^<expr>` (Euler's constant raised to a variable-containing
 *    expression) is rewritten to exp(<expr>) — mathematically identical and
 *    differentiable — instead of being rejected.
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

/* ================================================================== */
/* Implementation below — everything above is the frozen public API.  */
/* ================================================================== */

class ParseError extends Error {}

type Token =
  | { t: 'num'; value: number; pos: number }
  | { t: 'ident'; name: string; pos: number }
  | { t: 'op'; ch: '+' | '-' | '*' | '/' | '^'; pos: number }
  | { t: 'lparen'; pos: number }
  | { t: 'rparen'; pos: number }
  | { t: 'comma'; pos: number }
  | { t: 'eof'; pos: number };

function perr(pos: number, msg: string): ParseError {
  return new ParseError(`第 ${pos} 个字符附近：${msg}`);
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isIdentChar(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === 'π';
}

/** Tokenizer. `pos` is 1-based for error messages. Throws ParseError. */
function tokenize(src: string): Token[] {
  const toks: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if (isDigit(ch) || (ch === '.' && i + 1 < src.length && isDigit(src[i + 1]))) {
      let j = i;
      while (j < src.length && isDigit(src[j])) j++;
      if (src[j] === '.') {
        j++;
        while (j < src.length && isDigit(src[j])) j++;
      }
      // Scientific notation: 'e' is the exponent marker only when directly
      // followed by digits (optionally signed); otherwise it is Euler's number.
      if (src[j] === 'e' || src[j] === 'E') {
        let k = j + 1;
        if (src[k] === '+' || src[k] === '-') k++;
        if (k < src.length && isDigit(src[k])) {
          j = k;
          while (j < src.length && isDigit(src[j])) j++;
        }
      }
      const value = Number.parseFloat(src.slice(i, j));
      if (!Number.isFinite(value)) {
        throw perr(i + 1, '数字超出可表示范围');
      }
      toks.push({ t: 'num', value, pos: i + 1 });
      i = j;
      continue;
    }
    if (isIdentChar(ch)) {
      let j = i + 1;
      while (j < src.length && isIdentChar(src[j])) j++;
      toks.push({ t: 'ident', name: src.slice(i, j), pos: i + 1 });
      i = j;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      toks.push({ t: 'op', ch, pos: i + 1 });
      i++;
      continue;
    }
    if (ch === '(') {
      toks.push({ t: 'lparen', pos: i + 1 });
      i++;
      continue;
    }
    if (ch === ')') {
      toks.push({ t: 'rparen', pos: i + 1 });
      i++;
      continue;
    }
    if (ch === ',') {
      toks.push({ t: 'comma', pos: i + 1 });
      i++;
      continue;
    }
    throw perr(i + 1, `无法识别的字符 '${ch}'`);
  }
  toks.push({ t: 'eof', pos: src.length + 1 });
  return toks;
}

const KNOWN_FUNCS = new Set([
  'sin', 'cos', 'tan', 'exp', 'ln', 'log', 'sqrt', 'sinh', 'cosh', 'tanh', 'pow',
]);
const NONDIFF_FUNCS = new Set(['abs', 'arg', 're', 'im', 'conj']);
const FUNC_ARITY: Record<string, number> = {
  sin: 1, cos: 1, tan: 1, exp: 1, ln: 1, log: 1, sqrt: 1,
  sinh: 1, cosh: 1, tanh: 1, pow: 2,
};

function containsVar(n: ASTNode): boolean {
  switch (n.kind) {
    case 'var':
      return true;
    case 'num':
    case 'const':
      return false;
    case 'unary':
      return containsVar(n.arg);
    case 'binary':
      return containsVar(n.left) || containsVar(n.right);
    case 'call':
      return n.args.some(containsVar);
  }
}

class Parser {
  toks: Token[];
  i = 0;
  variables: string[] = [];
  constants: string[] = [];

  constructor(src: string) {
    this.toks = tokenize(src);
  }

  peek(): Token {
    return this.toks[this.i];
  }

  next(): Token {
    return this.toks[this.i++];
  }

  // expr := term (('+' | '-') term)*
  parseExpr(): ASTNode {
    let left = this.parseTerm();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && (t.ch === '+' || t.ch === '-')) {
        this.next();
        const right = this.parseTerm();
        left = { kind: 'binary', op: t.ch, left, right };
      } else {
        return left;
      }
    }
  }

  // term := unary (('*' | '/' | <implicit>) unary)*
  parseTerm(): ASTNode {
    let left = this.parseUnary();
    for (;;) {
      const t = this.peek();
      if (t.t === 'op' && (t.ch === '*' || t.ch === '/')) {
        this.next();
        const right = this.parseUnary();
        left = { kind: 'binary', op: t.ch, left, right };
      } else if (t.t === 'num' || t.t === 'ident' || t.t === 'lparen') {
        // Implicit multiplication: "2z", "2(z+1)", "(z+1)(z-1)", "2 pi z".
        const right = this.parseUnary();
        left = { kind: 'binary', op: '*', left, right };
      } else {
        return left;
      }
    }
  }

  // unary := ('-' | '+') unary | power   (so -z^2 === -(z^2))
  parseUnary(): ASTNode {
    const t = this.peek();
    if (t.t === 'op' && t.ch === '-') {
      this.next();
      return negN(this.parseUnary());
    }
    if (t.t === 'op' && t.ch === '+') {
      this.next();
      return this.parseUnary();
    }
    return this.parsePower();
  }

  // power := atom ('^' unary)?  — right-associative, allows z^-2.
  parsePower(): ASTNode {
    const base = this.parseAtom();
    const t = this.peek();
    if (t.t === 'op' && t.ch === '^') {
      this.next();
      const exp = this.parseUnary();
      return this.makePow(base, exp, t.pos);
    }
    return base;
  }

  /** Build base^exp enforcing the exponent rule (shared by '^' and pow()). */
  makePow(base: ASTNode, exp: ASTNode, pos: number): ASTNode {
    if (containsVar(exp)) {
      // e^<expr> === exp(<expr>): differentiable, so rewrite instead of failing.
      if (base.kind === 'num' && base.value === Math.E) {
        return { kind: 'call', fn: 'exp', args: [exp] };
      }
      throw perr(pos, '指数中不能包含变量');
    }
    return { kind: 'binary', op: '^', left: base, right: exp };
  }

  parseAtom(): ASTNode {
    const t = this.next();
    switch (t.t) {
      case 'num':
        return { kind: 'num', value: t.value };
      case 'ident':
        return this.parseIdent(t);
      case 'lparen': {
        const inner = this.parseExpr();
        const close = this.next();
        if (close.t !== 'rparen') {
          throw perr(close.pos, '括号不匹配');
        }
        return inner;
      }
      case 'eof':
        throw perr(t.pos, '表达式意外结束');
      case 'rparen':
        throw perr(t.pos, "此处不应出现 ')'");
      case 'comma':
        throw perr(t.pos, "此处不应出现 ','");
      case 'op':
        throw perr(t.pos, `此处不应出现 '${t.ch}'`);
    }
  }

  parseIdent(t: { t: 'ident'; name: string; pos: number }): ASTNode {
    const name = t.name;
    if (this.peek().t === 'lparen') {
      // Identifier directly followed by '(' → function call, never implicit
      // multiplication (per contract).
      if (NONDIFF_FUNCS.has(name)) {
        throw perr(t.pos, `函数 ${name} 不可微分，不能用于牛顿迭代`);
      }
      if (name === 'x' || name === 'y' || name === 'z') {
        throw perr(t.pos, `变量 '${name}' 后面不能直接跟括号（请用 * 显式相乘）`);
      }
      if (name === 'pi' || name === 'π' || name === 'e' || name === 'i') {
        throw perr(t.pos, `'${name}' 是常数，不能当作函数调用`);
      }
      if (!KNOWN_FUNCS.has(name)) {
        throw perr(t.pos, `未知函数 '${name}'`);
      }
      this.next();
      const args: ASTNode[] = [];
      if (this.peek().t !== 'rparen') {
        args.push(this.parseExpr());
        while (this.peek().t === 'comma') {
          this.next();
          args.push(this.parseExpr());
        }
      }
      const close = this.next();
      if (close.t !== 'rparen') {
        throw perr(close.pos, '括号不匹配');
      }
      const arity = FUNC_ARITY[name];
      if (args.length !== arity) {
        throw perr(t.pos, `函数 ${name} 需要 ${arity} 个参数，但提供了 ${args.length} 个`);
      }
      if (name === 'pow') {
        return this.makePow(args[0], args[1], t.pos);
      }
      return { kind: 'call', fn: name === 'log' ? 'ln' : name, args };
    }

    if (name === 'x' || name === 'y' || name === 'z') {
      if (!this.variables.includes(name)) {
        this.variables.push(name);
      }
      return { kind: 'var' };
    }
    if (name === 'pi' || name === 'π') {
      return { kind: 'num', value: Math.PI };
    }
    if (name === 'e') {
      return { kind: 'num', value: Math.E };
    }
    if (name === 'i') {
      // The imaginary unit, represented as a zero-arg internal call so it can
      // carry a complex value through the frozen (real-only) 'num' node.
      return { kind: 'call', fn: 'i', args: [] };
    }
    if (KNOWN_FUNCS.has(name) || NONDIFF_FUNCS.has(name)) {
      throw perr(t.pos, `函数 '${name}' 后面必须跟括号`);
    }
    let index = this.constants.indexOf(name);
    if (index < 0) {
      index = this.constants.length;
      this.constants.push(name);
    }
    return { kind: 'const', name, index };
  }
}

export function parseExpression(input: string): ParseResult {
  let variables: string[] = [];
  let constants: string[] = [];
  try {
    if (input.trim().length === 0) {
      throw new ParseError('表达式不能为空');
    }
    const parser = new Parser(input);
    variables = parser.variables;
    constants = parser.constants;
    const ast = parser.parseExpr();
    const tail = parser.peek();
    if (tail.t !== 'eof') {
      throw perr(tail.pos, tail.t === 'rparen' ? '括号不匹配' : `此处不应出现 '${tokenLabel(tail)}'`);
    }
    return { ok: true, ast, derivative: diff(ast), variables, constants };
  } catch (err) {
    if (err instanceof ParseError) {
      return { ok: false, error: err.message, variables, constants };
    }
    throw err;
  }
}

function tokenLabel(t: Token): string {
  switch (t.t) {
    case 'num':
      return String(t.value);
    case 'ident':
      return t.name;
    case 'op':
      return t.ch;
    case 'lparen':
      return '(';
    case 'rparen':
      return ')';
    case 'comma':
      return ',';
    case 'eof':
      return '';
  }
}

/* ---------------- Symbolic differentiation + simplification -------- */

function numNode(v: number): ASTNode {
  return { kind: 'num', value: v };
}

function isNum(n: ASTNode, v: number): boolean {
  return n.kind === 'num' && n.value === v;
}

function callN(fn: string, arg: ASTNode): ASTNode {
  return { kind: 'call', fn, args: [arg] };
}

function negN(a: ASTNode): ASTNode {
  if (a.kind === 'num') return numNode(-a.value);
  if (a.kind === 'unary' && a.op === '-') return a.arg;
  return { kind: 'unary', op: '-', arg: a };
}

function addN(a: ASTNode, b: ASTNode): ASTNode {
  if (a.kind === 'num' && b.kind === 'num') return numNode(a.value + b.value);
  if (isNum(a, 0)) return b;
  if (isNum(b, 0)) return a;
  return { kind: 'binary', op: '+', left: a, right: b };
}

function subN(a: ASTNode, b: ASTNode): ASTNode {
  if (a.kind === 'num' && b.kind === 'num') return numNode(a.value - b.value);
  if (isNum(b, 0)) return a;
  if (isNum(a, 0)) return negN(b);
  return { kind: 'binary', op: '-', left: a, right: b };
}

function mulN(a: ASTNode, b: ASTNode): ASTNode {
  if (a.kind === 'num' && b.kind === 'num') return numNode(a.value * b.value);
  if (isNum(a, 0) || isNum(b, 0)) return numNode(0);
  if (isNum(a, 1)) return b;
  if (isNum(b, 1)) return a;
  return { kind: 'binary', op: '*', left: a, right: b };
}

function divN(a: ASTNode, b: ASTNode): ASTNode {
  if (a.kind === 'num' && b.kind === 'num' && b.value !== 0) return numNode(a.value / b.value);
  if (isNum(a, 0)) return numNode(0);
  if (isNum(b, 1)) return a;
  return { kind: 'binary', op: '/', left: a, right: b };
}

function powN(a: ASTNode, b: ASTNode): ASTNode {
  if (a.kind === 'num' && b.kind === 'num') return numNode(Math.pow(a.value, b.value));
  if (isNum(b, 0)) return numNode(1);
  if (isNum(b, 1)) return a;
  return { kind: 'binary', op: '^', left: a, right: b };
}

type CallNode = Extract<ASTNode, { kind: 'call' }>;

function diff(n: ASTNode): ASTNode {
  switch (n.kind) {
    case 'num':
    case 'const':
      return numNode(0);
    case 'var':
      return numNode(1);
    case 'unary':
      return n.op === '-' ? negN(diff(n.arg)) : diff(n.arg);
    case 'binary': {
      const dl = diff(n.left);
      const dr = diff(n.right);
      switch (n.op) {
        case '+':
          return addN(dl, dr);
        case '-':
          return subN(dl, dr);
        case '*':
          return addN(mulN(dl, n.right), mulN(n.left, dr));
        case '/':
          return divN(subN(mulN(dl, n.right), mulN(n.left, dr)), powN(n.right, numNode(2)));
        case '^':
          return diffPow(n.left, n.right, dl);
      }
      break;
    }
    case 'call':
      return diffCall(n);
  }
}

/** d(base^exp)/dz where exp is guaranteed variable-free (parse-time rule). */
function diffPow(base: ASTNode, exp: ASTNode, dbase: ASTNode): ASTNode {
  return mulN(mulN(exp, powN(base, subN(exp, numNode(1)))), dbase);
}

function diffCall(n: CallNode): ASTNode {
  if (n.fn === 'i') {
    // Zero-arg internal constant: args[0] does not exist.
    return numNode(0);
  }
  const u = n.args[0];
  const du = diff(u);
  switch (n.fn) {
    case 'sin':
      return mulN(callN('cos', u), du);
    case 'cos':
      return mulN(negN(callN('sin', u)), du);
    case 'tan':
      return divN(du, powN(callN('cos', u), numNode(2)));
    case 'exp':
      return mulN(callN('exp', u), du);
    case 'ln':
    case 'log':
      return divN(du, u);
    case 'sqrt':
      return divN(du, mulN(numNode(2), callN('sqrt', u)));
    case 'sinh':
      return mulN(callN('cosh', u), du);
    case 'cosh':
      return mulN(callN('sinh', u), du);
    case 'tanh':
      return divN(du, powN(callN('cosh', u), numNode(2)));
    case 'pow':
      return diffPow(n.args[0], n.args[1], diff(n.args[0]));
    default:
      // 'i' (and anything else that can never arise from parsing) is constant.
      return numNode(0);
  }
}

/* ---------------- WGSL emission ------------------------------------ */

/** 9-significant-digit f32 literal, always containing '.' or an exponent. */
function fmtF32(v: number): string {
  const s = v.toPrecision(9);
  return s.includes('.') || s.includes('e') || s.includes('E') || s.includes('n') ? s : `${s}.0`;
}

function emitPow(base: ASTNode, exp: ASTNode): string {
  if (exp.kind === 'num' && Number.isInteger(exp.value) && Math.abs(exp.value) <= 8) {
    const n = exp.value;
    if (n === 0) {
      return 'vec2<f32>(1.0, 0.0)';
    }
    const chain = (k: number): string =>
      k === 1 ? emitWGSL(base) : `cmul(${emitWGSL(base)}, ${chain(k - 1)})`;
    if (n > 0) {
      return chain(n);
    }
    return `cdiv(vec2<f32>(1.0, 0.0), ${chain(-n)})`;
  }
  return `cpow(${emitWGSL(base)}, ${emitWGSL(exp)})`;
}

const WGSL_CALLS: Record<string, string> = {
  sin: 'csin', cos: 'ccos', tan: 'ctan', exp: 'cexp', ln: 'clog', log: 'clog',
  sqrt: 'csqrt', sinh: 'csinh', cosh: 'ccosh', tanh: 'ctanh', conj: 'cconj',
};

/**
 * Emit a WGSL `vec2<f32>` expression for the given AST. Conventions (the render
 * module's shader template implements exactly these symbols):
 *  - the complex variable is referenced as local `z: vec2<f32>`
 *  - numeric literal -> `vec2<f32>(<9-significant-digit f32 literal>, 0.0)`
 *  - slider constant with index i -> `vec2<f32>(u.consts[{i >> 2}][{i & 3}], 0.0)`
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
export function emitWGSL(node: ASTNode): string {
  switch (node.kind) {
    case 'num':
      return `vec2<f32>(${fmtF32(node.value)}, 0.0)`;
    case 'var':
      return 'z';
    case 'const':
      return `vec2<f32>(u.consts[${node.index >> 2}][${node.index & 3}], 0.0)`;
    case 'unary':
      return node.op === '-' ? `cneg(${emitWGSL(node.arg)})` : emitWGSL(node.arg);
    case 'binary':
      switch (node.op) {
        case '+':
          return `cadd(${emitWGSL(node.left)}, ${emitWGSL(node.right)})`;
        case '-':
          return `csub(${emitWGSL(node.left)}, ${emitWGSL(node.right)})`;
        case '*':
          return `cmul(${emitWGSL(node.left)}, ${emitWGSL(node.right)})`;
        case '/':
          return `cdiv(${emitWGSL(node.left)}, ${emitWGSL(node.right)})`;
        case '^':
          return emitPow(node.left, node.right);
      }
      break;
    case 'call': {
      const fn = node.fn;
      if (fn === 'i') {
        return 'vec2<f32>(0.0, 1.0)';
      }
      if (fn === 'pow') {
        return emitPow(node.args[0], node.args[1]);
      }
      if (fn === 'abs') {
        return `vec2<f32>(cabs(${emitWGSL(node.args[0])}), 0.0)`;
      }
      if (fn === 'arg') {
        return `vec2<f32>(carg(${emitWGSL(node.args[0])}), 0.0)`;
      }
      if (fn === 're') {
        return `vec2<f32>(${emitWGSL(node.args[0])}.x, 0.0)`;
      }
      if (fn === 'im') {
        return `vec2<f32>(${emitWGSL(node.args[0])}.y, 0.0)`;
      }
      const helper = WGSL_CALLS[fn];
      if (helper !== undefined) {
        return `${helper}(${emitWGSL(node.args[0])})`;
      }
      throw new Error(`emitWGSL: unknown function '${fn}'`);
    }
  }
}

/* ---------------- DS (double-single) WGSL emission -------------------- */

/**
 * DS-pipeline compatibility. v1 covers the full operator set, integer powers
 * with |n| <= 8 (unrolled dscm chains, same rule as the f32 emitter), and
 * sin/cos/tan/exp/sqrt/sinh/cosh/tanh. ln/log and general cpow need a DS
 * complex logarithm (DS atan2) — out of v1 scope, so those expressions stay
 * on the f32 pipeline with the 1e-7 zoom floor.
 */
export type DSCompat = { ok: true } | { ok: false; reason: string };

const DS_POWER_REASON = 'DS 深缩放暂不支持非整数幂或 |n|>8 的幂次';

export function dsCompatible(node: ASTNode): DSCompat {
  switch (node.kind) {
    case 'num':
    case 'var':
    case 'const':
      return { ok: true };
    case 'unary':
      return dsCompatible(node.arg);
    case 'binary': {
      if (node.op === '^') {
        const e = node.right;
        if (!(e.kind === 'num' && Number.isInteger(e.value) && Math.abs(e.value) <= 8)) {
          return { ok: false, reason: DS_POWER_REASON };
        }
      }
      const l = dsCompatible(node.left);
      return l.ok ? dsCompatible(node.right) : l;
    }
    case 'call': {
      if (node.fn === 'ln' || node.fn === 'log') {
        return { ok: false, reason: 'DS 深缩放暂不支持 ln/log（需要 DS 复对数）' };
      }
      if (node.fn === 'pow') {
        const e = node.args[1];
        if (!(e.kind === 'num' && Number.isInteger(e.value) && Math.abs(e.value) <= 8)) {
          return { ok: false, reason: DS_POWER_REASON };
        }
      }
      for (const a of node.args) {
        const c = dsCompatible(a);
        if (!c.ok) return c;
      }
      return { ok: true };
    }
  }
}

/** Numeric literal as a DS real: f64 value split into the f32 transport pair. */
function fmtPairF32(v: number): string {
  const hi = Math.fround(v);
  const lo = Math.fround(v - hi);
  return `${fmtF32(hi)}, ${fmtF32(lo)}`;
}

function emitPowDS(base: ASTNode, exp: ASTNode): string {
  if (exp.kind === 'num' && Number.isInteger(exp.value) && Math.abs(exp.value) <= 8) {
    const n = exp.value;
    if (n === 0) {
      return 'vec4<f32>(1.0, 0.0, 0.0, 0.0)';
    }
    const chain = (k: number): string =>
      k === 1 ? emitWGSLDS(base) : `dscm(${emitWGSLDS(base)}, ${chain(k - 1)})`;
    if (n > 0) {
      return chain(n);
    }
    return `dscDiv(vec4<f32>(1.0, 0.0, 0.0, 0.0), ${chain(-n)})`;
  }
  throw new Error(`emitWGSLDS: ${DS_POWER_REASON}`);
}

const DS_CALLS: Record<string, string> = {
  sin: 'dscSin', cos: 'dscCos', exp: 'dscExp', sqrt: 'dscSqrt',
  sinh: 'dscSinh', cosh: 'dscCosh',
};

/**
 * Emit a WGSL `vec4<f32>` (reHi, reLo, imHi, imLo) DS expression for the given
 * AST — the double-single counterpart of emitWGSL, consumed by
 * render/shader.ts buildShaderDS. Conventions:
 *  - the complex variable is local `z: vec4<f32>`
 *  - numeric literal -> `vec4<f32>(hi, lo, 0.0, 0.0)` (f64 split, exact to DS)
 *  - slider constant i -> DS real at u.consts[i>>1], .xy when i even, .zw odd
 *  - complex helpers: dscAdd dscSub dscm dscDiv dscNeg dscExp dscSin dscCos
 *    dscSqrt dscSinh dscCosh; tan/tanh emit dscDiv of the sin/cos pair
 * Callers MUST gate on dsCompatible first; unsupported nodes throw here.
 */
export function emitWGSLDS(node: ASTNode): string {
  switch (node.kind) {
    case 'num':
      return `vec4<f32>(${fmtPairF32(node.value)}, 0.0, 0.0)`;
    case 'var':
      return 'z';
    case 'const': {
      const slot = node.index >> 1;
      const hi = (node.index & 1) === 0 ? 'x' : 'z';
      const lo = (node.index & 1) === 0 ? 'y' : 'w';
      return `vec4<f32>(u.consts[${slot}].${hi}, u.consts[${slot}].${lo}, 0.0, 0.0)`;
    }
    case 'unary':
      return node.op === '-' ? `dscNeg(${emitWGSLDS(node.arg)})` : emitWGSLDS(node.arg);
    case 'binary':
      switch (node.op) {
        case '+':
          return `dscAdd(${emitWGSLDS(node.left)}, ${emitWGSLDS(node.right)})`;
        case '-':
          return `dscSub(${emitWGSLDS(node.left)}, ${emitWGSLDS(node.right)})`;
        case '*':
          return `dscm(${emitWGSLDS(node.left)}, ${emitWGSLDS(node.right)})`;
        case '/':
          return `dscDiv(${emitWGSLDS(node.left)}, ${emitWGSLDS(node.right)})`;
        case '^':
          return emitPowDS(node.left, node.right);
      }
      break;
    case 'call': {
      const fn = node.fn;
      if (fn === 'i') {
        return 'vec4<f32>(0.0, 0.0, 1.0, 0.0)';
      }
      if (fn === 'pow') {
        return emitPowDS(node.args[0], node.args[1]);
      }
      if (fn === 'tan') {
        return `dscDiv(dscSin(${emitWGSLDS(node.args[0])}), dscCos(${emitWGSLDS(node.args[0])}))`;
      }
      if (fn === 'tanh') {
        return `dscDiv(dscSinh(${emitWGSLDS(node.args[0])}), dscCosh(${emitWGSLDS(node.args[0])}))`;
      }
      const helper = DS_CALLS[fn];
      if (helper !== undefined) {
        return `${helper}(${emitWGSLDS(node.args[0])})`;
      }
      throw new Error(`emitWGSLDS: 不支持的函数 '${fn}'（ln/log 暂无 DS 版本）`);
    }
  }
}

/* ---------------- JS compilation (float64 complex) ------------------ */

type C2 = [number, number];
type Eval2 = (z: readonly [number, number], c: readonly number[]) => C2;

const cadd2 = (a: C2, b: C2): C2 => [a[0] + b[0], a[1] + b[1]];
const csub2 = (a: C2, b: C2): C2 => [a[0] - b[0], a[1] - b[1]];
const cmul2 = (a: C2, b: C2): C2 => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cdiv2 = (a: C2, b: C2): C2 => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const cexp2 = (a: C2): C2 => {
  const m = Math.exp(a[0]);
  return [m * Math.cos(a[1]), m * Math.sin(a[1])];
};
const clog2 = (a: C2): C2 => [0.5 * Math.log(a[0] * a[0] + a[1] * a[1]), Math.atan2(a[1], a[0])];
const csin2 = (a: C2): C2 => [Math.sin(a[0]) * Math.cosh(a[1]), Math.cos(a[0]) * Math.sinh(a[1])];
const ccos2 = (a: C2): C2 => [Math.cos(a[0]) * Math.cosh(a[1]), -Math.sin(a[0]) * Math.sinh(a[1])];
const csinh2 = (a: C2): C2 => [Math.sinh(a[0]) * Math.cos(a[1]), Math.cosh(a[0]) * Math.sin(a[1])];
const ccosh2 = (a: C2): C2 => [Math.cosh(a[0]) * Math.cos(a[1]), Math.sinh(a[0]) * Math.sin(a[1])];
const csqrt2 = (a: C2): C2 => {
  const r = Math.hypot(a[0], a[1]);
  if (r === 0) return [0, 0];
  const t = Math.sqrt((r + a[0]) / 2);
  const s = Math.sqrt((r - a[0]) / 2);
  return [t, a[1] < 0 ? -s : s];
};

function cpow2(a: C2, b: C2): C2 {
  // Integer exponents via repeated multiplication (accuracy + defined at 0).
  if (b[1] === 0 && Number.isInteger(b[0]) && Math.abs(b[0]) <= 16) {
    const n = b[0];
    if (n === 0) return [1, 0];
    let acc: C2 = [1, 0];
    for (let k = 0; k < Math.abs(n); k++) {
      acc = cmul2(acc, a);
    }
    return n > 0 ? acc : cdiv2([1, 0], acc);
  }
  const r = Math.hypot(a[0], a[1]);
  if (r === 0) return [0, 0];
  const th = Math.atan2(a[1], a[0]);
  const lr = Math.log(r);
  const mag = Math.exp(b[0] * lr - b[1] * th);
  const ang = b[0] * th + b[1] * lr;
  return [mag * Math.cos(ang), mag * Math.sin(ang)];
}

function buildJS(node: ASTNode): Eval2 {
  switch (node.kind) {
    case 'num': {
      const v = node.value;
      return () => [v, 0];
    }
    case 'var':
      return (z) => [z[0], z[1]];
    case 'const': {
      const idx = node.index;
      return (_z, c) => [c[idx] ?? 0, 0];
    }
    case 'unary': {
      const f = buildJS(node.arg);
      if (node.op === '+') return f;
      return (z, c) => {
        const v = f(z, c);
        return [-v[0], -v[1]];
      };
    }
    case 'binary': {
      const l = buildJS(node.left);
      const r = buildJS(node.right);
      switch (node.op) {
        case '+':
          return (z, c) => cadd2(l(z, c), r(z, c));
        case '-':
          return (z, c) => csub2(l(z, c), r(z, c));
        case '*':
          return (z, c) => cmul2(l(z, c), r(z, c));
        case '/':
          return (z, c) => cdiv2(l(z, c), r(z, c));
        case '^':
          return (z, c) => cpow2(l(z, c), r(z, c));
      }
      break;
    }
    case 'call': {
      const fs = node.args.map(buildJS);
      switch (node.fn) {
        case 'sin':
          return (z, c) => csin2(fs[0](z, c));
        case 'cos':
          return (z, c) => ccos2(fs[0](z, c));
        case 'tan':
          return (z, c) => cdiv2(csin2(fs[0](z, c)), ccos2(fs[0](z, c)));
        case 'exp':
          return (z, c) => cexp2(fs[0](z, c));
        case 'ln':
        case 'log':
          return (z, c) => clog2(fs[0](z, c));
        case 'sqrt':
          return (z, c) => csqrt2(fs[0](z, c));
        case 'sinh':
          return (z, c) => csinh2(fs[0](z, c));
        case 'cosh':
          return (z, c) => ccosh2(fs[0](z, c));
        case 'tanh':
          return (z, c) => cdiv2(csinh2(fs[0](z, c)), ccosh2(fs[0](z, c)));
        case 'pow':
          return (z, c) => cpow2(fs[0](z, c), fs[1](z, c));
        case 'i':
          return () => [0, 1];
        case 'abs':
          return (z, c) => [Math.hypot(fs[0](z, c)[0], fs[0](z, c)[1]), 0];
        case 'arg':
          return (z, c) => {
            const v = fs[0](z, c);
            return [Math.atan2(v[1], v[0]), 0];
          };
        case 're':
          return (z, c) => [fs[0](z, c)[0], 0];
        case 'im':
          return (z, c) => [fs[0](z, c)[1], 0];
        case 'conj':
          return (z, c) => {
            const v = fs[0](z, c);
            return [v[0], -v[1]];
          };
        default:
          throw new Error(`compileJS: unknown function '${node.fn}'`);
      }
    }
  }
}

/**
 * Compile an AST to a JS complex evaluator: z = [re, im], consts values ordered
 * by ParseResult.constants. Used for CPU-side root finding (float64).
 */
export type CompiledFn = (z: readonly [number, number], consts: readonly number[]) => [number, number];

export function compileJS(node: ASTNode): CompiledFn {
  const f = buildJS(node);
  return (z, consts) => f(z, consts);
}
