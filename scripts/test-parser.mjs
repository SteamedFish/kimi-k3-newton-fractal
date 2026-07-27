// Parser unit tests. Run: node scripts/test-parser.mjs
// Imports the TypeScript module directly — Node >= 22.18 strips types at load
// time (src/parser/ uses erasable syntax only).

import { parseExpression, emitWGSL, emitWGSLDS, dsCompatible, compileJS } from '../src/parser/index.ts';
import { splitF64 } from '../src/render/ds.ts';

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failures.push(name);
    console.error(`FAIL ${name}\n     ${err.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function close(actual, expected, tol, what) {
  assert(
    Math.abs(actual - expected) <= tol,
    `${what}: 期望 ${expected}，实际 ${actual}`,
  );
}

function cclose(v, re, im, tol, what) {
  close(v[0], re, tol, `${what}（实部）`);
  close(v[1], im, tol, `${what}（虚部）`);
}

function mustParse(src) {
  const r = parseExpression(src);
  assert(r.ok, `解析 "${src}" 失败：${r.error}`);
  return r;
}

// 1. z^3 - 1：解析成功，导数为 3*z^2
test('"z^3 - 1" 解析，导数在 z=2 处为 [12,0]', () => {
  const r = mustParse('z^3 - 1');
  cclose(compileJS(r.ast)([2, 0], []), 7, 0, 1e-9, 'f(2)');
  cclose(compileJS(r.derivative)([2, 0], []), 12, 0, 1e-9, "f'(2)");
  assert(
    r.variables.length === 1 && r.variables[0] === 'z',
    `variables 应为 ["z"]，实际 ${JSON.stringify(r.variables)}`,
  );
});

// 2. x^2 + y：两个变量按出现顺序记录
test('"x^2 + y" 变量为 ["x","y"]，无常量', () => {
  const r = mustParse('x^2 + y');
  assert(
    JSON.stringify(r.variables) === '["x","y"]',
    `variables 实际为 ${JSON.stringify(r.variables)}`,
  );
  assert(r.constants.length === 0, `constants 应为空，实际 ${JSON.stringify(r.constants)}`);
});

// 3. a*z^2 + b*z + c：常量顺序与求值
test('"a*z^2 + b*z + c" 常量顺序 ["a","b","c"]，z^2-1 在 z=1 处为 0', () => {
  const r = mustParse('a*z^2 + b*z + c');
  assert(
    JSON.stringify(r.constants) === '["a","b","c"]',
    `constants 实际为 ${JSON.stringify(r.constants)}`,
  );
  cclose(compileJS(r.ast)([1, 0], [1, 0, -1]), 0, 0, 1e-12, 'a=1,b=0,c=-1 时 f(1)');
});

// 4. 隐式乘法
test('隐式乘法：2z === 2*z', () => {
  const a = compileJS(mustParse('2z').ast);
  const b = compileJS(mustParse('2*z').ast);
  const va = a([3, -4], []);
  const vb = b([3, -4], []);
  assert(va[0] === vb[0] && va[1] === vb[1], `2z=${va} 而 2*z=${vb}`);
});

test('隐式乘法：(z+1)(z-1) === z^2-1', () => {
  const a = compileJS(mustParse('(z+1)(z-1)').ast);
  const b = compileJS(mustParse('z^2-1').ast);
  const va = a([2, 1], []);
  const vb = b([2, 1], []);
  cclose(va, vb[0], vb[1], 1e-9, '(z+1)(z-1) 在 z=2+i');
});

test('隐式乘法：2 pi z', () => {
  const f = compileJS(mustParse('2 pi z').ast);
  cclose(f([1, 0], []), 2 * Math.PI, 0, 1e-12, '2*pi*z 在 z=1');
});

// 5. 科学计数法 / 欧拉常数 / π
test('"1e-3*z" 按 0.001*z 解析', () => {
  const f = compileJS(mustParse('1e-3*z').ast);
  cclose(f([1, 0], []), 0.001, 0, 1e-15, '1e-3*z 在 z=1');
});

test('"e^z" 使用欧拉常数', () => {
  const r = mustParse('e^z');
  cclose(compileJS(r.ast)([1, 0], []), Math.E, 0, 1e-12, 'e^z 在 z=1');
  // 导数仍为 e^z
  cclose(compileJS(r.derivative)([1, 0], []), Math.E, 0, 1e-9, "(e^z)' 在 z=1");
});

test('"sin(π)" 约等于 0', () => {
  const f = compileJS(mustParse('sin(π)').ast);
  const v = f([0, 0], []);
  assert(Math.abs(v[0]) < 1e-12 && Math.abs(v[1]) < 1e-12, `sin(π)=${v}`);
});

// 6. 错误路径：全部返回 ok:false 且含非空中文错误信息
const errorCases = [
  ['', '空表达式'],
  ['z +', '表达式截断'],
  ['(z+1', '括号不匹配'],
  ['foo(z)', '未知函数'],
  ['abs(z)', '不可微分函数'],
  ['z^z', '指数含变量'],
];
for (const [src, label] of errorCases) {
  test(`错误提示：${label} (${JSON.stringify(src)})`, () => {
    const r = parseExpression(src);
    assert(!r.ok, `"${src}" 应当解析失败`);
    assert(typeof r.error === 'string' && r.error.length > 0, '错误信息为空');
    assert(/[一-鿿]/.test(r.error), `错误信息应包含中文：${r.error}`);
  });
}

// 7. WGSL 代码生成约定
test('emitWGSL("z^3-1") 使用 cmul 链与 vec2<f32> 字面量，不含 cpow', () => {
  const wgsl = emitWGSL(mustParse('z^3-1').ast);
  assert(wgsl.includes('cmul'), `缺少 cmul：${wgsl}`);
  assert(wgsl.includes('vec2<f32>(1'), `缺少 vec2<f32>(1…：${wgsl}`);
  assert(!wgsl.includes('cpow'), `不应出现 cpow：${wgsl}`);
});

// 7b. 常量必须包装为 vec2<f32>（回归：曾发出裸 f32 导致 WGSL 类型错误）
test('emitWGSL("z^3-a") 中常量包装为 vec2<f32>，无裸 u.consts 标量', () => {
  const wgsl = emitWGSL(mustParse('z^3-a').ast);
  assert(
    wgsl.includes('vec2<f32>(u.consts[0][0], 0.0)'),
    `常量应包装为 vec2<f32>：${wgsl}`,
  );
  const bare = wgsl.replace(/vec2<f32>\(u\.consts\[\d+\]\[\d+\], 0\.0\)/g, '');
  assert(!/u\.consts/.test(bare), `存在未包装的 u.consts 标量：${wgsl}`);
});

// 8. sin(z)*z 的导数与数值差分对照
test('"sin(z)*z" 导数与有限差分一致 (rel err < 1e-5)', () => {
  const r = mustParse('sin(z)*z');
  const f = compileJS(r.ast);
  const df = compileJS(r.derivative);
  const z0 = [0.5, -0.25];
  const h = 1e-7;
  const fp = f([z0[0] + h, z0[1]], []);
  const fm = f([z0[0] - h, z0[1]], []);
  const numeric = [(fp[0] - fm[0]) / (2 * h), (fp[1] - fm[1]) / (2 * h)];
  const exact = df(z0, []);
  const dRe = exact[0] - numeric[0];
  const dIm = exact[1] - numeric[1];
  const absErr = Math.hypot(dRe, dIm);
  const relErr = absErr / Math.max(1, Math.hypot(numeric[0], numeric[1]));
  assert(relErr < 1e-5, `相对误差 ${relErr}，exact=${exact} numeric=${numeric}`);
});

/* ---------- DS (double-single) 深缩放发射 ---------- */

// 19. dsCompatible：常规表达式全部支持
test('dsCompatible("sin(z)*z^3 - a") 支持', () => {
  const c = dsCompatible(mustParse('sin(z)*z^3 - a').ast);
  assert(c.ok, `应支持，实际拒绝：${JSON.stringify(c)}`);
});

// 20. dsCompatible 拒绝 ln/log
test('dsCompatible 拒绝 ln(z)', () => {
  const c = dsCompatible(mustParse('ln(z)').ast);
  assert(!c.ok && /ln|log/.test(c.reason), `应拒绝 ln 并说明：${JSON.stringify(c)}`);
  const c2 = dsCompatible(mustParse('z + log(z)').ast);
  assert(!c2.ok, '嵌套 log 也应拒绝');
});

// 21. dsCompatible 幂次规则：整数 |n|<=8 支持，其余拒绝
test('dsCompatible 幂次规则（z^8/z^-3 支持，z^9/z^2.5 拒绝）', () => {
  assert(dsCompatible(mustParse('z^8').ast).ok, 'z^8 应支持');
  assert(dsCompatible(mustParse('z^-3').ast).ok, 'z^-3 应支持');
  assert(!dsCompatible(mustParse('z^9').ast).ok, 'z^9 应拒绝');
  assert(!dsCompatible(mustParse('z^2.5').ast).ok, 'z^2.5 应拒绝');
  assert(!dsCompatible(mustParse('pow(z, 0.5)').ast).ok, 'pow(z,0.5) 应拒绝');
});

// 22. emitWGSLDS：变量为 z，数字常量拆成 hi/lo 对
test('emitWGSLDS：变量为 z，数字拆成 hi/lo 对', () => {
  const w = emitWGSLDS(mustParse('z + 0.1').ast);
  assert(w.startsWith('dscAdd(z, vec4<f32>('), `应含 dscAdd(z, …)：${w}`);
  const [hi, lo] = splitF64(0.1);
  const f32 = (v) => {
    const s = v.toPrecision(9);
    return s.includes('.') || s.includes('e') || s.includes('E') || s.includes('n') ? s : `${s}.0`;
  };
  assert(
    w.includes(`vec4<f32>(${f32(hi)}, ${f32(lo)}, 0.0, 0.0)`),
    `0.1 应拆成 (${f32(hi)}, ${f32(lo)})：${w}`,
  );
});

// 23. emitWGSLDS("z^3") 为三层 dscm 链
test('emitWGSLDS("z^3") 为三层 dscm 链', () => {
  const w = emitWGSLDS(mustParse('z^3').ast);
  assert(w === 'dscm(z, dscm(z, z))', `实际：${w}`);
});

// 24. emitWGSLDS("z^-2") 为 dscDiv(1, 链)
test('emitWGSLDS("z^-2") 为 dscDiv(1, 链)', () => {
  const w = emitWGSLDS(mustParse('z^-2').ast);
  assert(w === 'dscDiv(vec4<f32>(1.0, 0.0, 0.0, 0.0), dscm(z, z))', `实际：${w}`);
});

// 25. emitWGSLDS 滑块常量按 DS 实数打包（每 vec4 两个）
test('emitWGSLDS 常量打包进 u.consts（.xy / .zw 槽位）', () => {
  const w0 = emitWGSLDS(mustParse('a*z').ast);
  assert(
    w0.includes('vec4<f32>(u.consts[0].x, u.consts[0].y, 0.0, 0.0)'),
    `a 应在 [0].xy：${w0}`,
  );
  const w1 = emitWGSLDS(mustParse('b*z + a').ast);
  assert(
    w1.includes('vec4<f32>(u.consts[0].x, u.consts[0].y, 0.0, 0.0)'),
    `b 应在 [0].xy：${w1}`,
  );
  assert(
    w1.includes('vec4<f32>(u.consts[0].z, u.consts[0].w, 0.0, 0.0)'),
    `a 应在 [0].zw：${w1}`,
  );
  const w2 = emitWGSLDS(mustParse('a+b+c+z').ast);
  assert(
    w2.includes('vec4<f32>(u.consts[1].x, u.consts[1].y, 0.0, 0.0)'),
    `c 应在 [1].xy：${w2}`,
  );
});

// 26. emitWGSLDS 函数映射
test('emitWGSLDS 函数映射（sin/cos/tan/exp/sqrt/sinh/cosh/tanh/i）', () => {
  assert(emitWGSLDS(mustParse('sin(z)').ast) === 'dscSin(z)', 'sin');
  assert(emitWGSLDS(mustParse('cos(z)').ast) === 'dscCos(z)', 'cos');
  assert(emitWGSLDS(mustParse('tan(z)').ast) === 'dscDiv(dscSin(z), dscCos(z))', 'tan');
  assert(emitWGSLDS(mustParse('exp(z)').ast) === 'dscExp(z)', 'exp');
  assert(emitWGSLDS(mustParse('sqrt(z)').ast) === 'dscSqrt(z)', 'sqrt');
  assert(emitWGSLDS(mustParse('sinh(z)').ast) === 'dscSinh(z)', 'sinh');
  assert(emitWGSLDS(mustParse('cosh(z)').ast) === 'dscCosh(z)', 'cosh');
  assert(emitWGSLDS(mustParse('tanh(z)').ast) === 'dscDiv(dscSinh(z), dscCosh(z))', 'tanh');
  assert(
    emitWGSLDS(mustParse('i*z').ast).includes('vec4<f32>(0.0, 0.0, 1.0, 0.0)'),
    'i 应为 (0,0,1,0)',
  );
});

// 27. emitWGSLDS 对不兼容结点抛错（调用前应先经 dsCompatible 拦截）
test('emitWGSLDS 对 ln/非整数幂抛错', () => {
  let threw = false;
  try {
    emitWGSLDS(mustParse('ln(z)').ast);
  } catch {
    threw = true;
  }
  assert(threw, 'ln 应抛错');
  threw = false;
  try {
    emitWGSLDS(mustParse('z^2.5').ast);
  } catch {
    threw = true;
  }
  assert(threw, 'z^2.5 应抛错');
});

// 28. emitWGSLDS 可发射符号导数
test('emitWGSLDS 可发射导数（sin(z)*z^3 - a）', () => {
  const r = mustParse('sin(z)*z^3 - a');
  assert(dsCompatible(r.derivative).ok, '导数应兼容');
  const w = emitWGSLDS(r.derivative);
  assert(w.includes('dscCos(z)') && w.includes('dscm'), `导数发射异常：${w}`);
});

// 8b. i 常数（零参数内部结点）回归：diff 曾对其 args[0] 崩溃
test('"i*z" 解析、求导与求值（i 回归）', () => {
  const r = mustParse('i*z');
  cclose(compileJS(r.ast)([2, 0], []), 0, 2, 1e-9, 'f(2)');
  cclose(compileJS(r.derivative)([2, 0], []), 0, 1, 1e-9, "f'(2)");
});

console.log(`\n共 ${passed + failures.length} 项测试：${passed} 通过，${failures.length} 失败`);
process.exit(failures.length === 0 ? 0 : 1);
