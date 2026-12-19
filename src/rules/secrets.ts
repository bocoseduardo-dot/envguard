import type { Config, Finding, SourceFile } from '../core/types.ts';
import { detectSecrets } from '../secrets/detect.ts';
import type { LocalEnvState } from '../sources/worktree.ts';

export function secretFindings(
  files: readonly SourceFile[],
  localEnv: ReadonlyMap<string, LocalEnvState>,
  config: Config,
): Finding[] {
  return files.flatMap((file) => {
    const state = localEnv.get(file.path);
    // Secrets are expected in an ignored local env file.
    const publicPrefixOnly = state !== undefined && state.ignored && !state.tracked;
    return detectSecrets(file, { publicPrefixes: config.publicPrefixes, publicPrefixOnly });
  });
}
