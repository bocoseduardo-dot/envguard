import { sep } from 'node:path';
import type { Location, Position } from './types.ts';

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function looksBinary(text: string): boolean {
  return text.includes('\0');
}

export function toPosixPath(path: string): string {
  return sep === '\\' ? path.replaceAll('\\', '/') : path;
}

// Control characters, line separators and bidirectional overrides.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** Makes untrusted text (paths, keys) safe to print on a terminal line. */
export function escapeControlChars(text: string): string {
  return text.replace(UNSAFE_CHARS, (char) => {
    const code = char.charCodeAt(0);
    return code <= 0xff
      ? `\\x${code.toString(16).padStart(2, '0')}`
      : `\\u${code.toString(16).padStart(4, '0')}`;
  });
}

export interface LineIndex {
  readonly lineCount: number;
  position(offset: number): Position;
  location(path: string, start: number, end: number): Location;
  /** Text of a 1-based line without its line break. */
  lineText(line: number): string;
}

export function createLineIndex(text: string): LineIndex {
  const starts: number[] = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
    starts.push(at + 1);
  }

  const position = (offset: number): Position => {
    const clamped = Math.max(0, Math.min(offset, text.length));
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= clamped) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: clamped - (starts[low] ?? 0) + 1 };
  };

  return {
    lineCount: starts.length,
    position,
    location(path, start, end) {
      return { path, start: position(start), end: position(end) };
    },
    lineText(line) {
      const start = starts[line - 1];
      if (start === undefined) return '';
      const next = starts[line];
      const raw = text.slice(start, next === undefined ? text.length : next - 1);
      return raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    },
  };
}
