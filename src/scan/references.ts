import { parseSync } from 'oxc-parser';
import type { ParserOptions } from 'oxc-parser';
import { createLineIndex } from '../core/text.ts';
import type { CodeAnalysis, CodeReference, Location } from '../core/types.ts';

type EnvSource = CodeReference['source'];
type Lang = NonNullable<ParserOptions['lang']>;

/** A loose view of an ESTree node, so the walk does not depend on every node type. */
type Node = { type: string; start: number; end: number } & Record<string, unknown>;

const CODE_PATH = /\.(?:[cm]?[jt]s|jsx|tsx)$/i;
const TEST_PATH = /(?:^|\/)(?:__tests__|test|tests)\/|\.(?:test|spec)\.[^/]+$/;

const WRAPPERS: ReadonlySet<string> = new Set([
  'ChainExpression',
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
]);

const TYPE_ONLY_KEYS: ReadonlySet<string> = new Set([
  'typeAnnotation',
  'returnType',
  'typeParameters',
  'typeArguments',
  'superTypeArguments',
]);

export function isCodePath(path: string): boolean {
  return CODE_PATH.test(path);
}

export function isTestPath(path: string): boolean {
  return TEST_PATH.test(path);
}

function isNode(value: unknown): value is Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

function child(node: Node, key: string): Node | undefined {
  const value = node[key];
  return isNode(value) ? value : undefined;
}

function children(node: Node, key: string): Node[] {
  const value = node[key];
  return Array.isArray(value) ? value.filter(isNode) : [];
}

function walk(node: Node, ancestors: Node[], visit: (node: Node, ancestors: Node[]) => void): void {
  visit(node, ancestors);
  ancestors.push(node);
  for (const key in node) {
    if (TYPE_ONLY_KEYS.has(key)) continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walk(item, ancestors, visit);
    } else if (isNode(value)) {
      walk(value, ancestors, visit);
    }
  }
  ancestors.pop();
}

function unwrap(node: Node): Node {
  let current = node;
  while (WRAPPERS.has(current.type)) {
    const inner = child(current, 'expression');
    if (inner === undefined) break;
    current = inner;
  }
  return current;
}

function identifierName(node: Node | undefined): string | undefined {
  if (node?.type !== 'Identifier') return undefined;
  const name = node['name'];
  return typeof name === 'string' ? name : undefined;
}

/** The value of a string literal or of a template literal without expressions. */
function literalString(node: Node | undefined): string | undefined {
  if (node === undefined) return undefined;
  // `('KEY')`, `'KEY' as const` and similar are still static.
  const inner = unwrap(node);
  if (inner.type === 'Literal') {
    const value = inner['value'];
    return typeof value === 'string' ? value : undefined;
  }
  if (inner.type === 'TemplateLiteral' && children(inner, 'expressions').length === 0) {
    const value = children(inner, 'quasis')[0]?.['value'] as { cooked?: unknown } | undefined;
    return typeof value?.cooked === 'string' ? value.cooked : undefined;
  }
  return undefined;
}

/** The static name of a member access or an object property. */
function staticName(node: Node, key: 'property' | 'key'): string | undefined {
  const target = child(node, key);
  if (node['computed'] === true) return literalString(target);
  return identifierName(target) ?? literalString(target);
}

/** Recognizes `process.env`, `import.meta.env`, `Bun.env` and `Deno.env`. */
function rootSource(node: Node, processNames: ReadonlySet<string>): EnvSource | undefined {
  if (node.type !== 'MemberExpression' || staticName(node, 'property') !== 'env') return undefined;
  const raw = child(node, 'object');
  if (raw === undefined) return undefined;
  const object = unwrap(raw);

  if (object.type === 'MetaProperty') {
    return identifierName(child(object, 'meta')) === 'import' ? 'import.meta.env' : undefined;
  }
  if (object.type === 'MemberExpression') {
    const base = identifierName(child(object, 'object'));
    const isGlobal = base === 'globalThis' || base === 'global';
    return isGlobal && staticName(object, 'property') === 'process' ? 'process.env' : undefined;
  }
  const name = identifierName(object);
  if (name === undefined) return undefined;
  if (processNames.has(name)) return 'process.env';
  if (name === 'Bun') return 'Bun.env';
  if (name === 'Deno') return 'Deno.env';
  return undefined;
}

function isProcessModule(node: Node | undefined): boolean {
  const name = literalString(node);
  return name === 'process' || name === 'node:process';
}

function isProcessObject(node: Node, processNames: ReadonlySet<string>): boolean {
  const name = identifierName(node);
  if (name !== undefined) return processNames.has(name);
  return (
    node.type === 'CallExpression' &&
    identifierName(child(node, 'callee')) === 'require' &&
    isProcessModule(children(node, 'arguments')[0])
  );
}

function collectBindings(pattern: Node | undefined, out: Node[]): void {
  if (pattern === undefined) return;
  switch (pattern.type) {
    case 'Identifier':
      out.push(pattern);
      break;
    case 'ObjectPattern':
      for (const property of children(pattern, 'properties')) {
        collectBindings(child(property, property.type === 'RestElement' ? 'argument' : 'value'), out);
      }
      break;
    case 'ArrayPattern':
      for (const element of children(pattern, 'elements')) collectBindings(element, out);
      break;
    case 'AssignmentPattern':
      collectBindings(child(pattern, 'left'), out);
      break;
    case 'RestElement':
      collectBindings(child(pattern, 'argument'), out);
      break;
    case 'TSParameterProperty':
      collectBindings(child(pattern, 'parameter'), out);
      break;
  }
}

function bindingsOf(node: Node): Node[] {
  const out: Node[] = [];
  switch (node.type) {
    case 'VariableDeclarator':
      collectBindings(child(node, 'id'), out);
      break;
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      collectBindings(child(node, 'id'), out);
      for (const parameter of children(node, 'params')) collectBindings(parameter, out);
      break;
    case 'ClassDeclaration':
      collectBindings(child(node, 'id'), out);
      break;
    case 'CatchClause':
      collectBindings(child(node, 'param'), out);
      break;
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
      collectBindings(child(node, 'local'), out);
      break;
  }
  return out;
}

interface AliasCandidate {
  name: string;
  source: EnvSource;
  node: Node;
}

/** False for identifiers that are only names: properties, keys and specifiers. */
function isValueReference(node: Node, parent: Node | undefined): boolean {
  if (parent === undefined) return false;
  switch (parent.type) {
    case 'MemberExpression':
      return parent['computed'] === true || parent['property'] !== node;
    case 'Property':
    case 'MethodDefinition':
    case 'PropertyDefinition':
      return parent['computed'] === true || parent['value'] === node || parent['key'] !== node;
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
      return false;
    case 'ExportSpecifier':
      return parent['local'] === node;
    default:
      return true;
  }
}

function analyzeProgram(program: Node, path: string, text: string): CodeAnalysis {
  const index = createLineIndex(text);
  const inTest = isTestPath(path);
  const references: CodeReference[] = [];
  const dynamicAccesses: Location[] = [];

  const locate = (node: Node): Location => index.location(path, node.start, node.end);
  const addDynamic = (node: Node): void => {
    dynamicAccesses.push(locate(node));
  };
  const addReference = (
    name: string,
    source: EnvSource,
    node: Node,
    access: CodeReference['access'],
  ): void => {
    references.push({ name, access, source, inTest, location: locate(node) });
  };
  const readPattern = (pattern: Node, source: EnvSource): void => {
    for (const property of children(pattern, 'properties')) {
      const name = property.type === 'Property' ? staticName(property, 'key') : undefined;
      if (name === undefined) addDynamic(property);
      else addReference(name, source, property, 'read');
    }
  };

  // First pass: bindings and aliases.
  const processNames = new Set<string>(['process']);
  const candidates: AliasCandidate[] = [];
  for (const statement of children(program, 'body')) {
    if (statement.type !== 'ImportDeclaration' || !isProcessModule(child(statement, 'source'))) {
      continue;
    }
    for (const specifier of children(statement, 'specifiers')) {
      const local = identifierName(child(specifier, 'local'));
      if (local === undefined) continue;
      if (specifier.type !== 'ImportSpecifier') {
        processNames.add(local);
        continue;
      }
      const imported = child(specifier, 'imported');
      if ((identifierName(imported) ?? literalString(imported)) === 'env') {
        candidates.push({ name: local, source: 'process.env', node: specifier });
      }
    }
  }

  const bindingNodes = new Set<Node>();
  const declarations = new Map<string, number>();
  walk(program, [], (node) => {
    for (const binding of bindingsOf(node)) {
      bindingNodes.add(binding);
      const name = identifierName(binding);
      if (name !== undefined) declarations.set(name, (declarations.get(name) ?? 0) + 1);
    }

    if (node.type !== 'VariableDeclarator') return;
    const id = child(node, 'id');
    const rawInit = child(node, 'init');
    if (id === undefined || rawInit === undefined) return;
    const init = unwrap(rawInit);
    const name = identifierName(id);
    if (name !== undefined) {
      const source = rootSource(init, processNames);
      if (source !== undefined && source !== 'Deno.env') candidates.push({ name, source, node });
    } else if (id.type === 'ObjectPattern' && isProcessObject(init, processNames)) {
      for (const property of children(id, 'properties')) {
        if (property.type !== 'Property' || staticName(property, 'key') !== 'env') continue;
        let value = child(property, 'value');
        if (value?.type === 'AssignmentPattern') value = child(value, 'left');
        const local = identifierName(value);
        if (local !== undefined) candidates.push({ name: local, source: 'process.env', node });
      }
    }
  });

  const aliases = new Map<string, EnvSource>();
  const aliasDeclarators = new Set<Node>();
  for (const candidate of candidates) {
    if (declarations.get(candidate.name) === 1) {
      aliases.set(candidate.name, candidate.source);
      aliasDeclarators.add(candidate.node);
    } else {
      addDynamic(candidate.node);
    }
  }

  /** Classifies one use of the env object by what surrounds it. */
  const handleRoot = (node: Node, source: EnvSource, ancestors: readonly Node[]): void => {
    let current = node;
    let at = ancestors.length - 1;
    while (at >= 0 && WRAPPERS.has(ancestors[at]!.type)) {
      current = ancestors[at]!;
      at -= 1;
    }
    const parent = ancestors[at];
    if (parent === undefined) return;
    const grandparent = ancestors[at - 1];

    switch (parent.type) {
      case 'MemberExpression': {
        if (parent['object'] !== current) break;
        const name = staticName(parent, 'property');
        if (source === 'Deno.env') {
          const isCall =
            grandparent?.type === 'CallExpression' && grandparent['callee'] === parent;
          const variable = isCall
            ? literalString(children(grandparent, 'arguments')[0])
            : undefined;
          if (variable !== undefined && (name === 'get' || name === 'has')) {
            addReference(variable, source, grandparent!, 'read');
          } else if (variable !== undefined && (name === 'set' || name === 'delete')) {
            addReference(variable, source, grandparent!, 'write');
          } else {
            addDynamic(parent);
          }
          return;
        }
        if (name === undefined) {
          addDynamic(parent);
          return;
        }
        let target = parent;
        let above = at - 1;
        while (above >= 0 && WRAPPERS.has(ancestors[above]!.type)) {
          target = ancestors[above]!;
          above -= 1;
        }
        const user = ancestors[above];
        const written =
          (user?.type === 'AssignmentExpression' &&
            user['left'] === target &&
            user['operator'] === '=') ||
          (user?.type === 'UnaryExpression' && user['operator'] === 'delete');
        addReference(name, source, parent, written ? 'write' : 'read');
        return;
      }
      case 'VariableDeclarator': {
        if (parent['init'] !== current) break;
        const id = child(parent, 'id');
        if (id?.type === 'ObjectPattern') {
          readPattern(id, source);
          return;
        }
        if (aliasDeclarators.has(parent)) {
          // An exported alias can be used by any other file.
          if (ancestors[at - 2]?.type === 'ExportNamedDeclaration') addDynamic(parent);
          return;
        }
        break;
      }
      case 'AssignmentExpression': {
        if (parent['left'] === current) return;
        const left = child(parent, 'left');
        if (left?.type === 'ObjectPattern') {
          readPattern(left, source);
          return;
        }
        break;
      }
      case 'BinaryExpression': {
        if (parent['operator'] !== 'in' || parent['right'] !== current) break;
        const name = literalString(child(parent, 'left'));
        if (name === undefined) break;
        addReference(name, source, parent, 'read');
        return;
      }
      case 'Property':
        // `{ env: process.env }` is how child processes inherit the environment.
        if (
          parent['value'] === current &&
          grandparent?.type === 'ObjectExpression' &&
          staticName(parent, 'key') === 'env'
        ) {
          return;
        }
        break;
      case 'SpreadElement': {
        const holder = ancestors[at - 2];
        if (
          grandparent?.type === 'ObjectExpression' &&
          holder?.type === 'Property' &&
          staticName(holder, 'key') === 'env'
        ) {
          return;
        }
        break;
      }
      case 'UnaryExpression':
        if (parent['operator'] === 'typeof' || parent['operator'] === '!') return;
        break;
    }
    addDynamic(current);
  };

  // Second pass: every use of the env object.
  walk(program, [], (node, ancestors) => {
    if (node.type === 'MemberExpression') {
      const source = rootSource(node, processNames);
      if (source !== undefined) handleRoot(node, source, ancestors);
      return;
    }
    if (node.type === 'VariableDeclarator') {
      const id = child(node, 'id');
      const init = child(node, 'init');
      if (id?.type !== 'ObjectPattern' || init === undefined) return;
      if (!isProcessObject(unwrap(init), processNames)) return;
      for (const property of children(id, 'properties')) {
        if (property.type !== 'Property' || staticName(property, 'key') !== 'env') continue;
        const value = child(property, 'value');
        if (value?.type === 'ObjectPattern') readPattern(value, 'process.env');
      }
      return;
    }
    const name = identifierName(node);
    if (name === undefined || bindingNodes.has(node)) return;
    const source = aliases.get(name);
    if (source === undefined || !isValueReference(node, ancestors[ancestors.length - 1])) return;
    handleRoot(node, source, ancestors);
  });

  return { references, dynamicAccesses, parseFailed: false };
}

function languagesFor(path: string): Lang[] {
  const lower = path.toLowerCase();
  if (/\.d\.[cm]?ts$/.test(lower)) return ['dts'];
  if (/\.[cm]?ts$/.test(lower)) return ['ts'];
  if (lower.endsWith('.tsx')) return ['tsx'];
  if (lower.endsWith('.jsx')) return ['jsx'];
  // Plain .js files often contain JSX.
  return ['js', 'jsx'];
}

function sourceTypeFor(path: string): NonNullable<ParserOptions['sourceType']> {
  if (/\.m[jt]s$/i.test(path)) return 'module';
  if (/\.c[jt]s$/i.test(path)) return 'commonjs';
  return 'unambiguous';
}

function parse(path: string, text: string): { program: Node | undefined; failed: boolean } {
  let program: Node | undefined;
  for (const lang of languagesFor(path)) {
    const result = parseSync(path, text, { lang, sourceType: sourceTypeFor(path) });
    // Parser messages are never forwarded: they can quote source code.
    const failed = result.errors.some((error) => String(error.severity) === 'Error');
    program = result.program as unknown as Node;
    if (!failed) return { program, failed: false };
  }
  return { program, failed: true };
}

/** `text` must not start with a BOM. */
export function analyzeCode(path: string, text: string): CodeAnalysis {
  const empty: CodeAnalysis = { references: [], dynamicAccesses: [], parseFailed: false };
  // Files that never mention env need no parsing.
  if (!/\benv\b/.test(text)) return empty;

  try {
    const { program, failed } = parse(path, text);
    if (program === undefined) return { ...empty, parseFailed: true };
    return { ...analyzeProgram(program, path, text), parseFailed: failed };
  } catch {
    return { ...empty, parseFailed: true };
  }
}
