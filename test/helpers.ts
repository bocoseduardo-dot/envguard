import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { IO } from '../src/run.ts';

/** Clean git environment so tests never touch any outer repository. */
export function cleanEnv(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GIT_')) env[key] = value;
  }
  return { ...env, ...extra };
}

export function createTempDir(prefix = 'envguard-test-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function writeFiles(root: string, files: Record<string, string | Buffer>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

export function runGit(cwd: string, args: readonly string[], extraEnv: Record<string, string | undefined> = {}): string {
  return execFileSync('git', [...args], {
    cwd,
    env: cleanEnv({
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      ...extraEnv,
    }),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function initGitRepo(cwd: string): void {
  runGit(cwd, ['init', '-b', 'main']);
  runGit(cwd, ['config', 'user.name', 'Test User']);
  runGit(cwd, ['config', 'user.email', 'test@example.com']);
  runGit(cwd, ['config', 'commit.gpgsign', 'false']);
}

export function createMemoryIO(cwd: string, env: Record<string, string | undefined> = {}): {
  io: IO;
  stdout: () => string;
  stderr: () => string;
} {
  let out = '';
  let err = '';
  return {
    io: {
      cwd,
      env: cleanEnv(env),
      stdout: { write: (text: string) => { out += text; }, isTTY: false },
      stderr: { write: (text: string) => { err += text; }, isTTY: false },
    },
    stdout: () => out,
    stderr: () => err,
  };
}

/** Deterministic non-repeating character sequence so allowlist's 8-repeat rule never triggers. */
export function varied(alphabet: string, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[(i * 7 + 3) % alphabet.length]!;
  }
  return out;
}

const ALNUM = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const HEX = '0123456789abcdef';
const URLSAFE = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-';

/** Builds synthetic provider tokens strictly at runtime (never literal in source). */
export const FAKE_TOKENS = {
  awsAccessKeyId: () => ['AK', 'IA', varied(BASE32, 16)].join(''),
  githubToken: () => ['gh', 'p_', varied(ALNUM, 36)].join(''),
  githubFineGrainedPat: () => ['github_', 'pat_', varied(ALNUM, 22), '_', varied(ALNUM, 59)].join(''),
  gitlabPat: () => ['glp', 'at-', varied(URLSAFE, 22)].join(''),
  slackToken: () => ['xo', 'xb-', '1234567890-', '0987654321-', varied(ALNUM, 16)].join(''),
  slackWebhook: () => ['https://hooks.', 'slack.com/services/', 'T01234567/', 'B01234567/', varied(ALNUM, 24)].join(''),
  stripeSecretKey: () => ['sk_', 'live_', varied(ALNUM, 24)].join(''),
  stripeWebhookSecret: () => ['whs', 'ec_', varied(ALNUM, 36)].join(''),
  openaiApiKey: () => ['sk-', 'proj-', varied(URLSAFE, 24), 'T3Bl', 'bkFJ', varied(URLSAFE, 24)].join(''),
  anthropicApiKey: () => ['sk-a', 'nt-api03-', varied(URLSAFE, 85)].join(''),
  googleApiKey: () => ['AI', 'za', varied(URLSAFE, 35)].join(''),
  googleOauthSecret: () => ['GOC', 'SPX-', varied(URLSAFE, 28)].join(''),
  sendgridApiKey: () => ['SG', '.', varied(URLSAFE, 22), '.', varied(URLSAFE, 43)].join(''),
  mailgunApiKey: () => ['ke', 'y-', varied(HEX, 32)].join(''),
  npmToken: () => ['np', 'm_', varied(ALNUM, 36)].join(''),
  pypiToken: () => ['pyp', 'i-AgEIcHlwaS5vcmc', varied(URLSAFE, 52)].join(''),
  digitaloceanToken: () => ['do', 'p_v1_', varied(HEX, 64)].join(''),
  shopifyToken: () => ['shp', 'at_', varied(HEX, 32)].join(''),
  telegramBotToken: () => ['123456789', ':AA', varied(URLSAFE, 33)].join(''),
  discordWebhook: () => ['https://dis', 'cord.com/api/webhooks/123456789012345678/', varied(URLSAFE, 64)].join(''),
  huggingfaceToken: () => ['hf', '_', varied(ALNUM, 34)].join(''),
  linearApiKey: () => ['lin_', 'api_', varied(ALNUM, 40)].join(''),
  vaultToken: () => ['hv', 's.', varied(URLSAFE, 92)].join(''),
  privateKey: () => ['-----BEGIN ', 'RSA PRIVATE ', 'KEY-----\n', varied(ALNUM + '+/', 64), '\n-----END RSA PRIVATE KEY-----'].join(''),
  urlCredentials: () => ['post', 'gres://produser:', 'Xy9!kLmN4pQr@', 'db.production.io:5432/app'].join(''),
  highEntropyGeneric: () => ['K9xM', '2pQr', '7vLn', '4wYz', '8bFj'].join(''),
} as const;
