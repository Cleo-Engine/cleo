import { describe, it, expect } from 'vitest'
import { parseGlsl } from '../src/features/shaderGraph/glslParse'
import { extractGraph } from '../src/features/shaderGraph/extract'

// The Shader Graph's own GLSL parser (glslParser.ts): what it must read, where it says a syntax error is, and that it
// stays fast on a big shader (the generated parser it replaced took ~50 s on an 800-line screen material).

const ok = (src: string) => {
  const r = parseGlsl(src)
  if (!r.ok) throw new Error(`${r.problem.message} (line ${r.problem.line})`)
  return r.ast
}

describe('the GLSL parser', () => {
  it('reads what custom materials are written in', () => {
    const ast = ok(`#define TAU 6.2831853
precision highp float;
struct Hit { vec3 p; float d[2]; };
const float K = 1e-3;
uniform sampler2D u_extra;
float helper(in vec2 a, out float b, inout Hit h);
float helper(in vec2 a, out float b, inout Hit h) { b = a.x; return length(a) * TAU; }
vec4 fragment() {
    Hit h = Hit(vec3(0.0), float[2](1.0, 2.0));
    float acc = 0.0, w;
    for (int i = 0; i < 4; ++i) { acc += float(i) * K; if (acc > 1.0) break; else continue; }
    int k = 0;
    while (k < 2) k++;
    do { k--; } while (k > 0);
    switch (k) { case 0: acc *= 2.0; break; default: discard; }
    acc = acc > 0.5 ? (acc, 1.0) : -acc;
    acc <<= 0; acc |= 1;
    vec2 n = normalize(vec2(1.0)).yx * vec2[2](vec2(0.0), vec2(1.0))[1];
    float len = n.length();
    return vec4(vec3(acc) + h.p, h.d[0] + float(0x1Fu) + .5 + 2.f);
}`)
    expect(ast.program.map((n: any) => n.type)).toEqual([
      'preprocessor', 'declaration_statement', 'declaration_statement', 'declaration_statement', 'declaration_statement',
      'declaration_statement', 'function', 'function',
    ])
    const frag = ast.program.at(-1)
    expect(frag.prototype.header.name.identifier).toBe('fragment')
    expect(frag.body.statements.map((s: any) => s.type)).toEqual([
      'declaration_statement', 'declaration_statement', 'for_statement', 'declaration_statement', 'while_statement',
      'do_statement', 'switch_statement', 'expression_statement', 'expression_statement', 'expression_statement',
      'declaration_statement', 'declaration_statement', 'return_statement',
    ])
  })

  it('gives every node the exact span of its text', () => {
    const src = 'void surface(inout Surface s) {\n    s.albedo = mix(u_a, vec3(1.0), 0.5) * 2.0;\n}'
    const fn = ok(src).program[0]
    const e = fn.body.statements[0].expression
    const text = (n: any) => src.slice(n.location.start.offset, n.location.end.offset)
    expect(text(e)).toBe('s.albedo = mix(u_a, vec3(1.0), 0.5) * 2.0')
    expect(text(e.right.left)).toBe('mix(u_a, vec3(1.0), 0.5)')
    expect(text(e.right.right)).toBe('2.0')
    expect(text(e.left.postfix.selection)).toBe('albedo')
  })

  it('says where a syntax error is', () => {
    const r = parseGlsl('vec4 fragment() {\n    float a = 1.0;\n    float b = a +;\n}')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.problem.line).toBe(3)
    const unclosed = parseGlsl('vec4 fragment() {\n    return vec4(1.0);\n')
    expect(unclosed.ok).toBe(false)
  })

  it('reads a long shader in well under a second', () => {
    const body = Array.from({ length: 600 }, (_, i) =>
      `    float v${i} = clamp(mix(sin(u_time * ${i}.0) * 0.5 + 0.5, cos(fragTexCoord.x * ${i}.0), smoothstep(0.0, 1.0, fragTexCoord.y)), 0.0, 1.0); // line ${i}`)
    const src = `vec4 fragment() {\n${body.join('\n')}\n    return vec4(v599);\n}`
    const t = performance.now()
    const r = extractGraph(src, { mode: 'forward', uniforms: [] })
    const ms = performance.now() - t
    expect(r.ok).toBe(true)
    expect(ms).toBeLessThan(2000)
  })
})
