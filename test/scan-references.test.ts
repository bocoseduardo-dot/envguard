import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isBuiltinVariable } from '../src/scan/builtins.ts';
import { analyzeCode } from '../src/scan/references.ts';

describe('scan/references', () => {
  it('detects all supported roots, accesses, destructuring, and in checks', () => {
    const code = `
      import { env as nodeEnv } from 'node:process';
      const a = process.env.DOT_VAR;
      const b = process.env['BRACKET_VAR'];
      const c = process.env[\`TEMPLATE_VAR\`];
      const d = process.env?.OPTIONAL_VAR;
      const e = ('IN_VAR' in process.env);
      const { DESTRUCT_A, DESTRUCT_B: aliasB = 'fallback' } = process.env;
      const f = globalThis.process.env.GLOBAL_VAR;
      const g = import.meta.env.VITE_URL;
      const h = Bun.env.BUN_VAR;
      const i = Deno.env.get('DENO_GET');
      const j = Deno.env.has('DENO_HAS');
      const k = nodeEnv.IMPORTED_ENV_VAR;
      const { env: { NESTED_VAR } } = process;
      const wrapped = (process.env as Record<string, string>)!.WRAPPED_VAR;
      const parenKey = process.env[('PAREN_KEY')];
    `;
    const result = analyzeCode('src/app.ts', code);
    assert.equal(result.parseFailed, false);
    assert.equal(result.dynamicAccesses.length, 0);

    const names = new Set(result.references.filter((r) => r.access === 'read').map((r) => r.name));
    for (const expected of [
      'DOT_VAR',
      'BRACKET_VAR',
      'TEMPLATE_VAR',
      'OPTIONAL_VAR',
      'IN_VAR',
      'DESTRUCT_A',
      'DESTRUCT_B',
      'GLOBAL_VAR',
      'VITE_URL',
      'BUN_VAR',
      'DENO_GET',
      'DENO_HAS',
      'IMPORTED_ENV_VAR',
      'NESTED_VAR',
      'WRAPPED_VAR',
      'PAREN_KEY',
    ]) {
      assert.ok(names.has(expected), `expected to find ${expected}, got: ${[...names].join(', ')}`);
    }
  });

  it('distinguishes reads from writes and handles ??= as read', () => {
    const code = `
      process.env.WRITTEN = '1';
      delete process.env.DELETED;
      Deno.env.set('DENO_SET', '1');
      Deno.env.delete('DENO_DEL');
      process.env.COALESCED ??= 'default';
    `;
    const result = analyzeCode('src/setup.ts', code);
    const byName = new Map(result.references.map((r) => [r.name, r.access]));
    assert.equal(byName.get('WRITTEN'), 'write');
    assert.equal(byName.get('DELETED'), 'write');
    assert.equal(byName.get('DENO_SET'), 'write');
    assert.equal(byName.get('DENO_DEL'), 'write');
    assert.equal(byName.get('COALESCED'), 'read');
  });

  it('ignores comments and string literals containing process.env', () => {
    const code = `
      // process.env.IN_COMMENT
      /* process.env.IN_BLOCK_COMMENT */
      const msg = "process.env.IN_STRING";
      const tmpl = \`process.env.IN_TEMPLATE\`;
      export const ok = process.env.REAL_VAR;
    `;
    const result = analyzeCode('src/clean.ts', code);
    assert.deepEqual(
      result.references.map((r) => r.name),
      ['REAL_VAR'],
    );
  });

  it('handles aliases, duplicate-declared aliases, dynamic accesses, and spawn exceptions', () => {
    const goodAlias = `
      const e = process.env;
      export const x = e.ALIASED_VAR;
      spawn('cmd', [], { env: process.env });
      spawn('cmd', [], { env: { ...process.env, EXTRA: '1' } });
    `;
    const r1 = analyzeCode('src/alias.ts', goodAlias);
    assert.equal(r1.dynamicAccesses.length, 0);
    assert.deepEqual(r1.references.map((r) => r.name), ['ALIASED_VAR']);

    const dynamic = `
      const key = 'X';
      const v1 = process.env[key];
      const { A, ...rest } = process.env;
      schema.parse(process.env);
    `;
    const r2 = analyzeCode('src/dyn.ts', dynamic);
    assert.ok(r2.dynamicAccesses.length >= 3);
    assert.deepEqual(r2.references.map((r) => r.name), ['A']);

    const redeclared = `
      function f1() { const e = process.env; return e.ONE; }
      function f2() { const e = {}; return e; }
    `;
    const r3 = analyzeCode('src/redecl.ts', redeclared);
    assert.ok(r3.dynamicAccesses.length >= 1);
  });

  it('parses JSX in .js, TSX, CommonJS, and handles syntax errors gracefully', () => {
    const jsxInJs = `export function App() { return <div>{process.env.JSX_VAR}</div>; }`;
    const rJs = analyzeCode('src/App.js', jsxInJs);
    assert.equal(rJs.parseFailed, false);
    assert.deepEqual(rJs.references.map((r) => r.name), ['JSX_VAR']);

    const tsx = `export const View: React.FC = () => <span>{import.meta.env.VITE_TITLE}</span>;`;
    const rTsx = analyzeCode('src/View.tsx', tsx);
    assert.equal(rTsx.parseFailed, false);
    assert.deepEqual(rTsx.references.map((r) => r.name), ['VITE_TITLE']);

    const cjs = `const { env } = require('node:process'); module.exports = env.CJS_VAR;`;
    const rCjs = analyzeCode('src/legacy.cjs', cjs);
    assert.equal(rCjs.parseFailed, false);
    assert.deepEqual(rCjs.references.map((r) => r.name), ['CJS_VAR']);

    const broken = `const x = process.env.BROKEN; function ( {`;
    const rBroken = analyzeCode('src/broken.ts', broken);
    assert.equal(rBroken.parseFailed, true);
  });

  it('computes accurate UTF-16 positions after emojis and handles __proto__/constructor safely', () => {
    const code = `const emoji = "🚀🔥"; const x = process.env.__proto__; const y = process.env.constructor;`;
    const result = analyzeCode('src/unicode.ts', code);
    assert.equal(result.parseFailed, false);
    assert.deepEqual(
      result.references.map((r) => r.name),
      ['__proto__', 'constructor'],
    );
    const expectedCol = code.indexOf('process.env.__proto__') + 1;
    assert.equal(result.references[0]?.location.start.column, expectedCol);
  });

  it('treats builtins accurately without swallowing GITHUB_CLIENT_SECRET', () => {
    assert.equal(isBuiltinVariable('NODE_ENV', 'process.env'), true);
    assert.equal(isBuiltinVariable('CI', 'process.env'), true);
    assert.equal(isBuiltinVariable('npm_lifecycle_event', 'process.env'), true);
    assert.equal(isBuiltinVariable('MODE', 'import.meta.env'), true);
    assert.equal(isBuiltinVariable('MODE', 'process.env'), false);
    assert.equal(isBuiltinVariable('GITHUB_SHA', 'process.env'), true);
    assert.equal(isBuiltinVariable('GITHUB_CLIENT_SECRET', 'process.env'), false);
  });
});
