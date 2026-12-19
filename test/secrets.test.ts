import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultConfig } from '../src/config.ts';
import { finalizeFindings } from '../src/core/finding.ts';
import type { ScanResult } from '../src/core/types.ts';
import { REPORTERS } from '../src/reporters/index.ts';
import { detectSecrets } from '../src/secrets/detect.ts';
import { FAKE_TOKENS, varied } from './helpers.ts';

const PUBLIC_PREFIXES = defaultConfig().publicPrefixes;

describe('secrets/detect', () => {
  const providerCases: Array<{
    rule: string;
    positive: () => string;
    negative: () => string;
    path?: string;
  }> = [
    {
      rule: 'secret/aws-access-key-id',
      positive: () => `AWS_KEY="${FAKE_TOKENS.awsAccessKeyId()}"`,
      negative: () => `AWS_KEY="AKIA12345"`,
    },
    {
      rule: 'secret/github-token',
      positive: () => `TOKEN="${FAKE_TOKENS.githubToken()}"`,
      negative: () => `TOKEN="${['gh', 'p_', 'short123'].join('')}"`,
    },
    {
      rule: 'secret/github-fine-grained-pat',
      positive: () => `PAT="${FAKE_TOKENS.githubFineGrainedPat()}"`,
      negative: () => `PAT="${['github_', 'pat_short'].join('')}"`,
    },
    {
      rule: 'secret/gitlab-pat',
      positive: () => `GL="${FAKE_TOKENS.gitlabPat()}"`,
      negative: () => `GL="${['glp', 'at-short'].join('')}"`,
    },
    {
      rule: 'secret/slack-token',
      positive: () => `SL="${FAKE_TOKENS.slackToken()}"`,
      negative: () => `SL="${['xo', 'xb-123'].join('')}"`,
    },
    {
      rule: 'secret/slack-webhook',
      positive: () => `HOOK="${FAKE_TOKENS.slackWebhook()}"`,
      negative: () => `HOOK="https://hooks.slack.com/services/short"`,
    },
    {
      rule: 'secret/stripe-secret-key',
      positive: () => `STRIPE="${FAKE_TOKENS.stripeSecretKey()}"`,
      negative: () => `STRIPE="${['pk_', 'live_', varied('AbCdEf123456', 24)].join('')}"`,
    },
    {
      rule: 'secret/stripe-webhook-secret',
      positive: () => `WH="${FAKE_TOKENS.stripeWebhookSecret()}"`,
      negative: () => `WH="${['whs', 'ec_short'].join('')}"`,
    },
    {
      rule: 'secret/openai-api-key',
      positive: () => `OAI="${FAKE_TOKENS.openaiApiKey()}"`,
      negative: () => `OAI="sk-not-a-valid-key-without-marker"`,
    },
    {
      rule: 'secret/anthropic-api-key',
      positive: () => `ANT="${FAKE_TOKENS.anthropicApiKey()}"`,
      negative: () => `ANT="${['sk-a', 'nt-api03-short'].join('')}"`,
    },
    {
      rule: 'secret/google-api-key',
      positive: () => `G="${FAKE_TOKENS.googleApiKey()}"`,
      negative: () => `G="${['AI', 'zaShort'].join('')}"`,
    },
    {
      rule: 'secret/google-oauth-secret',
      positive: () => `GO="${FAKE_TOKENS.googleOauthSecret()}"`,
      negative: () => `GO="${['GOC', 'SPX-short'].join('')}"`,
    },
    {
      rule: 'secret/sendgrid-api-key',
      positive: () => `SG="${FAKE_TOKENS.sendgridApiKey()}"`,
      negative: () => `SG="SG.short.key"`,
    },
    {
      rule: 'secret/mailgun-api-key',
      positive: () => `// mailgun config\nMG="${FAKE_TOKENS.mailgunApiKey()}"`,
      negative: () => `// unrelated config\nMG="${FAKE_TOKENS.mailgunApiKey()}"`,
    },
    {
      rule: 'secret/npm-token',
      positive: () => `NPM="${FAKE_TOKENS.npmToken()}"`,
      negative: () => `NPM="${['np', 'm_short'].join('')}"`,
    },
    {
      rule: 'secret/pypi-token',
      positive: () => `PYPI="${FAKE_TOKENS.pypiToken()}"`,
      negative: () => `PYPI="${['pyp', 'i-short'].join('')}"`,
    },
    {
      rule: 'secret/digitalocean-token',
      positive: () => `DO="${FAKE_TOKENS.digitaloceanToken()}"`,
      negative: () => `DO="${['do', 'p_v1_short'].join('')}"`,
    },
    {
      rule: 'secret/shopify-token',
      positive: () => `SH="${FAKE_TOKENS.shopifyToken()}"`,
      negative: () => `SH="${['shp', 'at_short'].join('')}"`,
    },
    {
      rule: 'secret/telegram-bot-token',
      positive: () => `TG="${FAKE_TOKENS.telegramBotToken()}"`,
      negative: () => `TG="123:AAshort"`,
    },
    {
      rule: 'secret/discord-webhook',
      positive: () => `DC="${FAKE_TOKENS.discordWebhook()}"`,
      negative: () => `DC="https://discord.com/api/webhooks/123/short"`,
    },
    {
      rule: 'secret/huggingface-token',
      positive: () => `HF="${FAKE_TOKENS.huggingfaceToken()}"`,
      negative: () => `HF="${['hf', '_short'].join('')}"`,
    },
    {
      rule: 'secret/linear-api-key',
      positive: () => `LIN="${FAKE_TOKENS.linearApiKey()}"`,
      negative: () => `LIN="${['lin_', 'api_short'].join('')}"`,
    },
    {
      rule: 'secret/vault-token',
      positive: () => `V="${FAKE_TOKENS.vaultToken()}"`,
      negative: () => `V="${['hv', 's.short'].join('')}"`,
    },
    {
      rule: 'secret/private-key',
      positive: () => FAKE_TOKENS.privateKey(),
      negative: () => '-----BEGIN PUBLIC KEY-----\n' + varied('AbCdEf123456', 64),
    },
    {
      rule: 'secret/url-credentials',
      positive: () => `DATABASE_URL="${FAKE_TOKENS.urlCredentials()}"`,
      negative: () => `DATABASE_URL="postgres://devuser:password@localhost:5432/app"`,
    },
  ];

  for (const tc of providerCases) {
    it(`detects positive and ignores negative for ${tc.rule}`, () => {
      const pos = detectSecrets(
        { path: tc.path ?? 'src/config.ts', text: tc.positive() },
        { publicPrefixes: PUBLIC_PREFIXES },
      );
      assert.ok(
        pos.some((f) => f.ruleId === tc.rule),
        `expected ${tc.rule} in ${JSON.stringify(pos.map((f) => f.ruleId))}`,
      );

      const neg = detectSecrets(
        { path: tc.path ?? 'src/config.ts', text: tc.negative() },
        { publicPrefixes: PUBLIC_PREFIXES },
      );
      assert.equal(
        neg.some((f) => f.ruleId === tc.rule),
        false,
        `unexpected ${tc.rule} on negative input`,
      );
    });
  }

  it('handles secret/generic, YAML unquoted assignments, bracketed keys, and allowlist', () => {
    const secret = FAKE_TOKENS.highEntropyGeneric();
    const js = detectSecrets(
      { path: 'src/auth.ts', text: `const api_secret = "${secret}";\nobj['api_token'] = "${secret}";\n` },
      { publicPrefixes: PUBLIC_PREFIXES },
    );
    assert.equal(js.filter((f) => f.ruleId === 'secret/generic').length, 2);

    const yaml = detectSecrets(
      { path: 'config.yml', text: `api_secret: ${secret}\n` },
      { publicPrefixes: PUBLIC_PREFIXES },
    );
    assert.equal(yaml.filter((f) => f.ruleId === 'secret/generic').length, 1);

    const placeholders = [
      'const api_secret = "your_super_secret_12345";',
      'const api_secret = "changeme_secret_123456";',
      'const api_secret = "${MY_REAL_SECRET_VALUE}";',
      'const api_secret = "aaaaaaaaaaaa12345678";',
      'const api_secret = "notrandomnotrandom11";',
    ].join('\n');
    const clean = detectSecrets(
      { path: 'src/placeholders.ts', text: placeholders },
      { publicPrefixes: PUBLIC_PREFIXES },
    );
    assert.equal(clean.length, 0);
  });

  it('prioritizes secret/public-prefix over provider and ignores public Google API key', () => {
    const stripe = FAKE_TOKENS.stripeSecretKey();
    const google = FAKE_TOKENS.googleApiKey();
    const envText = [
      `NEXT_PUBLIC_STRIPE_KEY=${stripe}`,
      `NEXT_PUBLIC_FIREBASE_KEY=${google}`,
      `VITE_APP_SECRET=MyRealSecretVal99`,
    ].join('\n');

    const ignoredEnv = detectSecrets(
      { path: '.env', text: envText },
      { publicPrefixes: PUBLIC_PREFIXES, publicPrefixOnly: true },
    );
    assert.deepEqual(
      ignoredEnv.map((f) => [f.ruleId, f.key]),
      [
        ['secret/public-prefix', 'NEXT_PUBLIC_STRIPE_KEY'],
        ['secret/public-prefix', 'VITE_APP_SECRET'],
      ],
    );
  });

  it('never leaks any secret value across all four report formats', () => {
    const tokens = [
      FAKE_TOKENS.githubToken(),
      FAKE_TOKENS.stripeSecretKey(),
      FAKE_TOKENS.urlCredentials(),
      FAKE_TOKENS.highEntropyGeneric(),
    ];
    const text = [
      `GITHUB_TOKEN=${tokens[0]}`,
      `STRIPE_KEY=${tokens[1]}`,
      `DATABASE_URL=${tokens[2]}`,
      `APP_SECRET=${tokens[3]}`,
    ].join('\n');

    const rawFindings = detectSecrets({ path: '.env.tracked', text }, { publicPrefixes: PUBLIC_PREFIXES });
    assert.equal(rawFindings.length, 4);
    const findings = finalizeFindings(rawFindings, {});
    const result: ScanResult = {
      findings,
      mode: 'worktree',
      repoPrefix: '',
      stats: {
        filesScanned: 1,
        filesSkipped: 0,
        variablesReferenced: 0,
        dynamicAccesses: 0,
        errors: findings.length,
        warnings: 0,
        suppressed: 0,
      },
    };

    for (const [format, reporter] of Object.entries(REPORTERS)) {
      const rendered = reporter(result, { version: '0.1.0', color: false });
      for (const secret of tokens) {
        assert.equal(rendered.includes(secret), false, `${format} leaked secret value!`);
      }
    }
  });

  it('skips lockfiles, minified bundles, and finishes a 1 MB line quickly without ReDoS', () => {
    const tok = FAKE_TOKENS.githubToken();
    assert.equal(detectSecrets({ path: 'package-lock.json', text: tok }, { publicPrefixes: PUBLIC_PREFIXES }).length, 0);
    assert.equal(detectSecrets({ path: 'dist/bundle.min.js', text: tok }, { publicPrefixes: PUBLIC_PREFIXES }).length, 0);
    assert.equal(detectSecrets({ path: 'dist/bundle.js.map', text: tok }, { publicPrefixes: PUBLIC_PREFIXES }).length, 0);

    const tricky1Mb =
      'sk-proj-' +
      'a'.repeat(400_000) +
      'T3BlbkFJ' +
      ' '.repeat(200_000) +
      '-----BEGIN PRIVATE KEY-----' +
      ' '.repeat(400_000);
    const start = performance.now();
    detectSecrets({ path: 'src/huge.ts', text: tricky1Mb }, { publicPrefixes: PUBLIC_PREFIXES });
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1000, `1 MB scan took too long: ${elapsed.toFixed(1)}ms`);
  });
});
