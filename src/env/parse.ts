import { createLineIndex, stripBom } from '../core/text.ts';
import type { EnvDocument, EnvEntry, EnvIssue, QuoteStyle } from '../core/types.ts';

const STANDARD_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*(=|:(?=[ \t]|$))/;
const EXPORT_PREFIX = /^export[ \t]+(?=[^ \t=:])/;
const INTERPOLATION = /\$\{[^}]*\}/;

interface Line {
  contentEnd: number;
  next: number;
}

function lineFrom(text: string, offset: number): Line {
  const newline = text.indexOf('\n', offset);
  const rawEnd = newline === -1 ? text.length : newline;
  const contentEnd = rawEnd > offset && text[rawEnd - 1] === '\r' ? rawEnd - 1 : rawEnd;
  return { contentEnd, next: newline === -1 ? text.length : newline + 1 };
}

function skipBlank(text: string, from: number, to: number): number {
  let at = from;
  while (at < to && (text[at] === ' ' || text[at] === '\t')) at += 1;
  return at;
}

function findClosingQuote(text: string, from: number, quote: string): number {
  if (quote !== '"') return text.indexOf(quote, from);
  for (let at = from; at < text.length; at += 1) {
    if (text[at] === '\\') at += 1;
    else if (text[at] === quote) return at;
  }
  return -1;
}

/** A base64 fragment of a broken multiline secret must not be reported as a key. */
function looksLikeBlob(key: string, rest: string): boolean {
  return (
    key.length >= 32 && /[a-z]/.test(key) && /[A-Z]/.test(key) && /\d/.test(key) && /^=*$/.test(rest)
  );
}

function quoteStyle(quote: string): QuoteStyle {
  return quote === '"' ? 'double' : quote === "'" ? 'single' : 'backtick';
}

export function parseEnv(source: string, path: string, role: EnvDocument['role']): EnvDocument {
  const text = stripBom(source);
  const index = createLineIndex(text);
  const entries: EnvEntry[] = [];
  const issues: EnvIssue[] = [];

  const report = (
    kind: EnvIssue['kind'],
    code: EnvIssue['code'],
    start: number,
    end: number,
    key?: string,
  ): void => {
    const issue: EnvIssue = { kind, code, location: index.location(path, start, end) };
    if (key !== undefined) issue.key = key;
    issues.push(issue);
  };

  /** Parses the entry that starts at `offset` and returns where the next one starts. */
  const parseAt = (offset: number): number => {
    const line = lineFrom(text, offset);
    const start = skipBlank(text, offset, line.contentEnd);
    if (start >= line.contentEnd || text[start] === '#') return line.next;

    let cursor = start;
    const prefix = EXPORT_PREFIX.exec(text.slice(cursor, line.contentEnd));
    const exported = prefix !== null;
    if (prefix !== null) cursor += prefix[0].length;

    const body = text.slice(cursor, line.contentEnd);
    const assignment = ASSIGNMENT.exec(body);
    const key = assignment?.[1];
    const delimiter = assignment?.[2];
    if (assignment === null || key === undefined || delimiter === undefined) {
      const code = body.includes('=') ? 'invalid-key' : 'missing-equals';
      report('syntax', code, start, line.contentEnd);
      return line.next;
    }

    const afterDelimiter = cursor + assignment[0].length;
    if (looksLikeBlob(key, text.slice(afterDelimiter, line.contentEnd).trim())) {
      report('syntax', 'invalid-key', start, line.contentEnd);
      return line.next;
    }
    if (delimiter === ':') report('portability', 'colon-delimiter', start, line.contentEnd, key);
    if (!STANDARD_KEY.test(key)) {
      report('portability', 'nonstandard-key', start, line.contentEnd, key);
    }

    const valueFrom = skipBlank(text, afterDelimiter, line.contentEnd);
    const first = valueFrom < line.contentEnd ? text[valueFrom] : undefined;

    if (first === '"' || first === "'" || first === '`') {
      const close = findClosingQuote(text, valueFrom + 1, first);
      if (close !== -1) {
        const closing = lineFrom(text, close + 1);
        const rest = text.slice(close + 1, closing.contentEnd).trim();
        const clean = rest === '' || rest.startsWith('#');
        const multiline = close >= line.contentEnd;
        // A "closing" quote on a later line followed by text is the opening
        // quote of another entry, so the current one is unclosed.
        if (!multiline || clean) {
          const inner = text.slice(valueFrom + 1, close).replaceAll('\r\n', '\n');
          const value =
            first === '"' ? inner.replaceAll('\\n', '\n').replaceAll('\\r', '\r') : inner;
          entries.push({
            key,
            value,
            quote: quoteStyle(first),
            exported,
            location: index.location(path, start, close + 1),
            valueStart: valueFrom + 1,
            valueEnd: close,
          });
          if (!clean) report('syntax', 'trailing-content', close + 1, closing.contentEnd, key);
          if (first === '`') report('portability', 'backtick', start, close + 1, key);
          if (first === '"' && INTERPOLATION.test(inner)) {
            report('portability', 'interpolation', start, close + 1, key);
          }
          return closing.next;
        }
      }
      report('syntax', 'unclosed-quote', start, line.contentEnd, key);
    }

    const raw = text.slice(valueFrom, line.contentEnd);
    const hash = raw.indexOf('#');
    if (hash !== -1) {
      const before = text[valueFrom + hash - 1];
      if (before !== ' ' && before !== '\t') {
        report('portability', 'hash-without-space', start, line.contentEnd, key);
      }
    }
    const value = (hash === -1 ? raw : raw.slice(0, hash)).trimEnd();
    const valueEnd = valueFrom + value.length;
    const entryEnd = Math.max(valueEnd, afterDelimiter);
    entries.push({
      key,
      value,
      quote: 'none',
      exported,
      location: index.location(path, start, entryEnd),
      valueStart: valueFrom,
      valueEnd,
    });
    if (INTERPOLATION.test(value)) {
      report('portability', 'interpolation', start, entryEnd, key);
    }
    return line.next;
  };

  let offset = 0;
  while (offset < text.length) {
    offset = parseAt(offset);
  }

  return { path, role, entries, issues };
}

/** One entry per key; the last definition wins. */
export function effectiveEntries(document: EnvDocument): Map<string, EnvEntry> {
  const result = new Map<string, EnvEntry>();
  for (const entry of document.entries) result.set(entry.key, entry);
  return result;
}
