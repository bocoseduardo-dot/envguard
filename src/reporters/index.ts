import type { Format, Reporter } from '../core/types.ts';
import { githubReporter } from './github.ts';
import { jsonReporter } from './json.ts';
import { prettyReporter } from './pretty.ts';
import { sarifReporter } from './sarif.ts';

export const REPORTERS: Record<Format, Reporter> = {
  pretty: prettyReporter,
  json: jsonReporter,
  sarif: sarifReporter,
  github: githubReporter,
};

export function isFormat(value: string): value is Format {
  return Object.hasOwn(REPORTERS, value);
}
