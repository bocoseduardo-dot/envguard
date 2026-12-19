import assert from 'node:assert/strict';
import { symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { scan } from '../src/core/scan.ts';
import { createTempDir, FAKE_TOKENS, initGitRepo, removeDir, runGit, writeFiles } from './helpers.ts';

describe('sources/git & --staged', () => {
  it('reads from the git index rather than disk, ignores old secrets, and catches new ones', () => {
    const dir = createTempDir();
    try {
      initGitRepo(dir);
      const oldSecret = FAKE_TOKENS.githubToken();
      const newSecret = FAKE_TOKENS.stripeSecretKey();

      writeFiles(dir, {
        '.env.example': 'API_URL=\n',
        'src/app.ts': `const oldTok = "${oldSecret}";\nexport const url = process.env.API_URL;\n`,
      });
      runGit(dir, ['add', '.']);
      runGit(dir, ['commit', '-m', 'initial']);

      // Stage a new secret, then clean the working tree so disk != index.
      writeFiles(dir, {
        'src/app.ts': `const oldTok = "${oldSecret}";\nexport const url = process.env.API_URL;\nconst newlyAdded = "${newSecret}";\n`,
      });
      runGit(dir, ['add', 'src/app.ts']);
      writeFiles(dir, {
        'src/app.ts': `const oldTok = "${oldSecret}";\nexport const url = process.env.API_URL;\n// cleaned on disk!\n`,
      });

      const staged = scan({ cwd: dir, config: defaultConfig(), staged: true });
      const secretIds = staged.findings.filter((f) => f.ruleId.startsWith('secret/')).map((f) => f.ruleId);
      assert.deepEqual(secretIds, ['secret/stripe-secret-key']);
    } finally {
      removeDir(dir);
    }
  });

  it('works before the first commit (no HEAD), with spaces/accents/leading dash, deletions, symlinks, and subdirectories', () => {
    const dir = createTempDir();
    try {
      initGitRepo(dir);
      const tok = FAKE_TOKENS.npmToken();
      writeFiles(dir, {
        'packages/app/.env.example': 'APP_KEY=\n',
        'packages/app/dir with spaces/café.ts': `export const x = process.env.UNDOC_VAR;\n`,
        'packages/app/-leading-dash.ts': `export const t = "${tok}";\n`,
        'packages/app/target.txt': 'ok\n',
      });
      if (process.platform !== 'win32') {
        symlinkSync('target.txt', join(dir, 'packages/app/link.txt'));
      }
      runGit(dir, ['add', '.']);

      const result = scan({
        cwd: join(dir, 'packages/app'),
        config: defaultConfig(),
        staged: true,
      });
      assert.equal(result.repoPrefix, 'packages/app/');
      const rules = new Set(result.findings.map((f) => f.ruleId));
      assert.ok(rules.has('drift/undocumented'));
      assert.ok(rules.has('secret/npm-token'));

      // Commit and then stage a deletion; scan must not crash.
      runGit(dir, ['commit', '-m', 'first']);
      unlinkSync(join(dir, 'packages/app/-leading-dash.ts'));
      runGit(dir, ['add', '-A']);
      const afterDel = scan({ cwd: join(dir, 'packages/app'), config: defaultConfig(), staged: true });
      assert.equal(afterDel.findings.length, 0);
    } finally {
      removeDir(dir);
    }
  });

  it('reports code/parse-error in --staged mode even when the syntax error is not on line 1', () => {
    const dir = createTempDir();
    try {
      initGitRepo(dir);
      writeFiles(dir, {
        '.env.example': 'OK=\n',
        'src/file.ts': [
          'export const a = 1;',
          'export const b = 2;',
          'export const c = 3;',
          'export const d = process.env.OK;',
        ].join('\n') + '\n',
      });
      runGit(dir, ['add', '.']);
      runGit(dir, ['commit', '-m', 'init']);

      // Break syntax on line 5 while leaving line 1 untouched.
      writeFileSync(
        join(dir, 'src/file.ts'),
        [
          'export const a = 1;',
          'export const b = 2;',
          'export const c = 3;',
          'export const d = process.env.OK;',
          'export const broken = function ( {',
        ].join('\n') + '\n',
      );
      runGit(dir, ['add', 'src/file.ts']);

      const result = scan({ cwd: dir, config: defaultConfig(), staged: true });
      assert.ok(
        result.findings.some((f) => f.ruleId === 'code/parse-error'),
        `expected code/parse-error in staged mode, got: ${JSON.stringify(result.findings)}`,
      );
    } finally {
      removeDir(dir);
    }
  });

  it('distinguishes tracked, untracked-not-ignored, and ignored local .env files', () => {
    const dir = createTempDir();
    try {
      initGitRepo(dir);
      const tok = FAKE_TOKENS.githubToken();
      writeFiles(dir, {
        '.gitignore': '.env.local\n',
        '.env.example': 'API_KEY=\nNEXT_PUBLIC_BAD=\n',
        '.env': `API_KEY=${tok}\n`,
        '.env.local': `API_KEY=${tok}\nNEXT_PUBLIC_BAD=${tok}\n`,
        '.env.tracked': `API_KEY=${tok}\n`,
        'src/index.ts': 'export const a = process.env.API_KEY; export const b = process.env.NEXT_PUBLIC_BAD;\n',
      });
      runGit(dir, ['add', '.gitignore', '.env.example', '.env.tracked', 'src/index.ts']);
      runGit(dir, ['commit', '-m', 'init']);

      const result = scan({ cwd: dir, config: defaultConfig(), staged: false });
      const byFileAndRule = result.findings.map((f) => `${f.location.path}:${f.ruleId}`);

      assert.ok(byFileAndRule.includes('.env.tracked:git/env-tracked'));
      assert.ok(byFileAndRule.includes('.env.tracked:secret/github-token'));
      assert.ok(byFileAndRule.includes('.env:git/env-not-ignored'));
      // .env.local is gitignored: no secret/github-token, ONLY secret/public-prefix
      assert.ok(byFileAndRule.includes('.env.local:secret/public-prefix'));
      assert.equal(byFileAndRule.includes('.env.local:secret/github-token'), false);
    } finally {
      removeDir(dir);
    }
  });
});
