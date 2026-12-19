import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseEnv as nodeParseEnv } from 'node:util';
import { effectiveEntries, parseEnv } from '../src/env/parse.ts';

describe('env/parse', () => {
  it('handles empty files, BOM, CRLF, and missing trailing newline', () => {
    const empty = parseEnv('', '.env', 'local');
    assert.equal(empty.entries.length, 0);
    assert.equal(empty.issues.length, 0);

    const bomCrlf = parseEnv('\uFEFFFOO=bar\r\nBAZ=qux', '.env', 'local');
    assert.equal(bomCrlf.issues.length, 0);
    assert.deepEqual(
      bomCrlf.entries.map((e) => [e.key, e.value, e.location.start.line, e.location.start.column]),
      [
        ['FOO', 'bar', 1, 1],
        ['BAZ', 'qux', 2, 1],
      ],
    );
  });

  it('parses empty values, equals in values, export prefix, and spaces around =', () => {
    const src = [
      'EMPTY=',
      'QUOTED_EMPTY=""',
      'CHAIN=a=b=c',
      'export EXPORTED_KEY = 42',
      '  INDENTED=ok  ',
    ].join('\n');
    const doc = parseEnv(src, '.env', 'local');
    assert.equal(doc.issues.length, 0);
    const map = effectiveEntries(doc);
    assert.equal(map.get('EMPTY')?.value, '');
    assert.equal(map.get('QUOTED_EMPTY')?.value, '');
    assert.equal(map.get('CHAIN')?.value, 'a=b=c');
    assert.equal(map.get('EXPORTED_KEY')?.value, '42');
    assert.equal(map.get('EXPORTED_KEY')?.exported, true);
    assert.equal(map.get('INDENTED')?.value, 'ok');
  });

  it('distinguishes val#x portability warning vs val # comment vs quoted #', () => {
    const src = [
      'A=val#x',
      'B=val # comment',
      'C="val#kept"',
      "D='val#kept'",
    ].join('\n');
    const doc = parseEnv(src, '.env', 'local');
    const map = effectiveEntries(doc);
    assert.equal(map.get('A')?.value, 'val');
    assert.equal(map.get('B')?.value, 'val');
    assert.equal(map.get('C')?.value, 'val#kept');
    assert.equal(map.get('D')?.value, 'val#kept');

    const hashIssues = doc.issues.filter((i) => i.code === 'hash-without-space');
    assert.equal(hashIssues.length, 1);
    assert.equal(hashIssues[0]?.key, 'A');
  });

  it('handles multiline quoted values, double-quote escapes, backticks, and unclosed quotes without losing next lines', () => {
    const src = [
      'MULTI="line1\nline2"',
      'ESCAPED="a\\nb\\rc"',
      "SINGLE='a\\nb'",
      'BT=`hello\nworld`',
      'BROKEN="unclosed value',
      'AFTER_BROKEN=still_parsed',
    ].join('\n');
    const doc = parseEnv(src, '.env', 'local');
    const map = effectiveEntries(doc);
    assert.equal(map.get('MULTI')?.value, 'line1\nline2');
    assert.equal(map.get('ESCAPED')?.value, 'a\nb\rc');
    assert.equal(map.get('SINGLE')?.value, 'a\\nb');
    assert.equal(map.get('BT')?.value, 'hello\nworld');
    assert.equal(map.get('AFTER_BROKEN')?.value, 'still_parsed');

    assert.ok(doc.issues.some((i) => i.code === 'backtick' && i.key === 'BT'));
    assert.ok(doc.issues.some((i) => i.code === 'unclosed-quote' && i.key === 'BROKEN'));
  });

  it('reports syntax issues, portability issues, and duplicate keys where last wins', () => {
    const src = [
      'NO_EQUALS_LINE',
      '123INVALID=foo',
      'COLON: value',
      'dot.key=1',
      'INTERP=${OTHER}',
      'QUOTED_INTERP="${OTHER}"',
      "SINGLE_INTERP='${OTHER}'",
      'TRAILING="ok" extra',
      'DUP=first',
      'DUP=second',
    ].join('\n');
    const doc = parseEnv(src, '.env', 'local');
    const codes = doc.issues.map((i) => i.code);
    assert.ok(codes.includes('missing-equals'));
    assert.ok(codes.includes('invalid-key'));
    assert.ok(codes.includes('colon-delimiter'));
    assert.ok(codes.includes('nonstandard-key'));
    assert.ok(codes.includes('trailing-content'));
    const interpKeys = doc.issues.filter((i) => i.code === 'interpolation').map((i) => i.key);
    assert.deepEqual(interpKeys, ['INTERP', 'QUOTED_INTERP']);

    const eff = effectiveEntries(doc);
    assert.equal(eff.get('DUP')?.value, 'second');
    assert.equal(doc.entries.filter((e) => e.key === 'DUP').length, 2);
  });

  it('matches Node util.parseEnv on standard cases', () => {
    const sample = [
      '# comment',
      'PORT=3000',
      'HOST=localhost # inline comment',
      'EMPTY=',
      'DOUBLE="hello\\nworld"',
      "SINGLE='literal\\nvalue'",
      'DUP=1',
      'DUP=2',
      'EQUALS=a=b=c',
    ].join('\n');
    const expected = { ...nodeParseEnv(sample) };
    const actual = Object.fromEntries(
      [...effectiveEntries(parseEnv(sample, '.env', 'local')).entries()].map(([k, v]) => [k, v.value]),
    );
    assert.deepEqual(actual, expected);
  });

  it('handles __proto__ and constructor keys safely via Map', () => {
    const doc = parseEnv('__proto__=1\nconstructor=2\ntoString=3\n', '.env', 'local');
    const eff = effectiveEntries(doc);
    assert.equal(eff.get('__proto__')?.value, '1');
    assert.equal(eff.get('constructor')?.value, '2');
    assert.equal(eff.get('toString')?.value, '3');
  });
});
