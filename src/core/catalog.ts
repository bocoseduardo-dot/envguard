import type { CoreRuleId, RuleId, RuleMeta, RuleSetting, SecretRuleId, Severity } from './types.ts';

interface CoreRuleInfo {
  defaultSeverity: Severity;
  title: string;
  help: string;
}

const CORE_RULES: Record<CoreRuleId, CoreRuleInfo> = {
  'env/syntax': {
    defaultSeverity: 'warning',
    title: 'Invalid line in env file',
    help: 'Use KEY=value, and close every quote on the value.',
  },
  'env/duplicate-key': {
    defaultSeverity: 'warning',
    title: 'Duplicate key in env file',
    help: 'Keep a single definition per key. The last one wins.',
  },
  'env/portability': {
    defaultSeverity: 'warning',
    title: 'Syntax that differs between env loaders',
    help: 'Quote the value or use plain KEY=value so dotenv, Node and Compose agree.',
  },
  'drift/undocumented': {
    defaultSeverity: 'error',
    title: 'Variable used in code but not documented',
    help: 'Add the variable to the example env file (envguard generate example --update).',
  },
  'drift/missing-example': {
    defaultSeverity: 'error',
    title: 'No example env file',
    help: 'Create one with: envguard generate example',
  },
  'drift/unused': {
    defaultSeverity: 'warning',
    title: 'Documented variable is not used',
    help: 'Remove it from the example env file, or add it to ignoreVars.',
  },
  'drift/missing-local': {
    defaultSeverity: 'warning',
    title: 'Documented variable missing from local env',
    help: 'Define the variable in your .env or .env.local file.',
  },
  'drift/undocumented-local': {
    defaultSeverity: 'warning',
    title: 'Local variable is not documented',
    help: 'Add it to the example env file, or remove it from the local file.',
  },
  'code/parse-error': {
    defaultSeverity: 'warning',
    title: 'Source file could not be parsed',
    help: 'Fix the syntax error, or add the file to ignore.',
  },
  'git/env-tracked': {
    defaultSeverity: 'warning',
    title: 'Local env file is tracked by git',
    help: 'Run git rm --cached on the file, ignore it, and rotate any secret it contained.',
  },
  'git/env-not-ignored': {
    defaultSeverity: 'warning',
    title: 'Local env file is not ignored by git',
    help: 'Add the file to .gitignore.',
  },
};

/** Provider rules come first and in priority order; the contextual ones are last. */
export const SECRET_NAMES = [
  'aws-access-key-id',
  'github-token',
  'github-fine-grained-pat',
  'gitlab-pat',
  'slack-token',
  'slack-webhook',
  'stripe-secret-key',
  'stripe-webhook-secret',
  'openai-api-key',
  'anthropic-api-key',
  'google-api-key',
  'google-oauth-secret',
  'sendgrid-api-key',
  'mailgun-api-key',
  'npm-token',
  'pypi-token',
  'digitalocean-token',
  'shopify-token',
  'telegram-bot-token',
  'discord-webhook',
  'huggingface-token',
  'linear-api-key',
  'vault-token',
  'private-key',
  'url-credentials',
  'generic',
  'public-prefix',
] as const;

export type SecretName = (typeof SECRET_NAMES)[number];

const SECRET_TITLES: Record<SecretName, string> = {
  'aws-access-key-id': 'AWS access key ID',
  'github-token': 'GitHub token',
  'github-fine-grained-pat': 'GitHub fine-grained personal access token',
  'gitlab-pat': 'GitLab personal access token',
  'slack-token': 'Slack token',
  'slack-webhook': 'Slack webhook URL',
  'stripe-secret-key': 'Stripe live secret key',
  'stripe-webhook-secret': 'Stripe webhook signing secret',
  'openai-api-key': 'OpenAI API key',
  'anthropic-api-key': 'Anthropic API key',
  'google-api-key': 'Google API key',
  'google-oauth-secret': 'Google OAuth client secret',
  'sendgrid-api-key': 'SendGrid API key',
  'mailgun-api-key': 'Mailgun API key',
  'npm-token': 'npm access token',
  'pypi-token': 'PyPI upload token',
  'digitalocean-token': 'DigitalOcean token',
  'shopify-token': 'Shopify access token',
  'telegram-bot-token': 'Telegram bot token',
  'discord-webhook': 'Discord webhook URL',
  'huggingface-token': 'Hugging Face token',
  'linear-api-key': 'Linear API key',
  'vault-token': 'HashiCorp Vault token',
  'private-key': 'Private key',
  'url-credentials': 'Credentials embedded in a URL',
  generic: 'Possible hardcoded secret',
  'public-prefix': 'Secret exposed through a public variable prefix',
};

const LOWER_SECURITY_SEVERITY: ReadonlySet<SecretName> = new Set(['generic', 'url-credentials']);

const SECRET_HELP =
  'Rotate the credential, remove it from the file and load it from a secret store. ' +
  'For a false positive, add an envguard-ignore comment.';

export function secretRuleId(name: SecretName): SecretRuleId {
  return `secret/${name}`;
}

function findSecretName(id: string): SecretName | undefined {
  return SECRET_NAMES.find((name) => id === `secret/${name}`);
}

export const ALL_RULE_IDS: readonly RuleId[] = [
  ...(Object.keys(CORE_RULES) as CoreRuleId[]),
  ...SECRET_NAMES.map(secretRuleId),
];

export function isRuleId(value: string): value is RuleId {
  return Object.hasOwn(CORE_RULES, value) || findSecretName(value) !== undefined;
}

export function getRuleMeta(id: RuleId): RuleMeta {
  if (Object.hasOwn(CORE_RULES, id)) {
    return { id, ...CORE_RULES[id as CoreRuleId] };
  }
  const name = findSecretName(id);
  if (name === undefined) {
    throw new Error(`Unknown rule: ${id}`);
  }
  return {
    id,
    defaultSeverity: 'error',
    title: SECRET_TITLES[name],
    help: SECRET_HELP,
    securitySeverity: LOWER_SECURITY_SEVERITY.has(name) ? '7.5' : '9.5',
  };
}

export function resolveRuleSetting(
  id: RuleId,
  overrides: Partial<Record<RuleId, RuleSetting>>,
): RuleSetting {
  return overrides[id] ?? getRuleMeta(id).defaultSeverity;
}
