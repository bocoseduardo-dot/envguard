import type { SecretName } from '../core/catalog.ts';

export interface ProviderRule {
  name: SecretName;
  /** The pattern only runs when one of these appears in the text. */
  keywords: readonly string[];
  /** Global. */
  pattern: RegExp;
  /** The file must also match this. */
  context?: RegExp;
}

/** The token must not continue. */
const B = '(?![A-Za-z0-9_-])';

function rule(
  name: SecretName,
  keywords: readonly string[],
  source: string,
  context?: RegExp,
): ProviderRule {
  const result: ProviderRule = { name, keywords, pattern: new RegExp(source, 'g') };
  if (context !== undefined) result.context = context;
  return result;
}

/** In priority order. */
export const PROVIDER_RULES: readonly ProviderRule[] = [
  rule(
    'aws-access-key-id',
    ['AKIA', 'ASIA', 'ABIA', 'ACCA'],
    String.raw`\b(?:AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}` + B,
  ),
  rule(
    'github-token',
    ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_'],
    String.raw`\bgh[pousr]_[A-Za-z0-9]{36,255}` + B,
  ),
  rule(
    'github-fine-grained-pat',
    ['github_pat_'],
    String.raw`\bgithub_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}` + B,
  ),
  rule('gitlab-pat', ['glpat-'], String.raw`\bglpat-[A-Za-z0-9_-]{20,}`),
  rule('slack-token', ['xox'], String.raw`\bxox[abeoprs]-[A-Za-z0-9-]{20,}`),
  rule(
    'slack-webhook',
    ['hooks.slack.com'],
    String.raw`https://hooks\.slack\.com/(?:services|workflows|triggers)/[A-Za-z0-9+/]{40,}`,
  ),
  rule('stripe-secret-key', ['k_live_'], String.raw`\b[sr]k_live_[A-Za-z0-9]{10,}` + B),
  rule('stripe-webhook-secret', ['whsec_'], String.raw`\bwhsec_[A-Za-z0-9+/]{32,}={0,2}`),
  rule(
    'openai-api-key',
    ['T3BlbkFJ'],
    // Bounded so that long lines cannot cause quadratic backtracking.
    String.raw`\bsk-(?:(?:proj|svcacct|admin)-)?[A-Za-z0-9_-]{20,200}T3BlbkFJ[A-Za-z0-9_-]{20,200}`,
  ),
  rule(
    'anthropic-api-key',
    ['sk-ant-'],
    String.raw`\bsk-ant-[a-z]{3,10}\d{2}-[A-Za-z0-9_-]{80,}`,
  ),
  rule('google-api-key', ['AIza'], String.raw`\bAIza[A-Za-z0-9_-]{35}` + B),
  rule('google-oauth-secret', ['GOCSPX-'], String.raw`\bGOCSPX-[A-Za-z0-9_-]{28}` + B),
  rule(
    'sendgrid-api-key',
    ['SG.'],
    String.raw`\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}` + B,
  ),
  rule('mailgun-api-key', ['key-'], String.raw`\bkey-[0-9a-f]{32}` + B, /mailgun/i),
  rule('npm-token', ['npm_'], String.raw`\bnpm_[A-Za-z0-9]{36}` + B),
  rule('pypi-token', ['pypi-'], String.raw`\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}`),
  rule(
    'digitalocean-token',
    ['dop_v1_', 'doo_v1_', 'dor_v1_'],
    String.raw`\bdo[opr]_v1_[a-f0-9]{64}` + B,
  ),
  rule(
    'shopify-token',
    ['shpat_', 'shpca_', 'shppa_', 'shpss_'],
    String.raw`\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}` + B,
  ),
  rule('telegram-bot-token', [':AA'], String.raw`\b\d{8,10}:AA[A-Za-z0-9_-]{33}` + B),
  rule(
    'discord-webhook',
    ['/api/webhooks/'],
    String.raw`https://(?:ptb\.|canary\.)?discord(?:app)?\.com/api/webhooks/\d{17,20}/[A-Za-z0-9_-]{60,}`,
  ),
  rule('huggingface-token', ['hf_'], String.raw`\bhf_[A-Za-z0-9]{34}` + B),
  rule('linear-api-key', ['lin_api_'], String.raw`\blin_api_[A-Za-z0-9]{40}` + B),
  rule('vault-token', ['hvs.'], String.raw`\bhvs\.[A-Za-z0-9_-]{90,}`),
  rule(
    'private-key',
    ['PRIVATE KEY-----'],
    String.raw`-----BEGIN (?:[A-Z]{2,10} ){0,2}PRIVATE KEY-----(?:\\[rn]|[\s"'+,])*[A-Za-z0-9+/=]{40,}`,
  ),
  // Groups: user, password, host.
  rule(
    'url-credentials',
    ['://'],
    String.raw`[a-z][a-z0-9+.-]{1,20}://([^\s:/@"']{1,100}):([^\s/@"']{3,200})@([^\s/:"'?]+)`,
  ),
];

/** Variable names that suggest a secret value. */
export const SECRET_NAME_HINT =
  /secret|token|password|passwd|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credential/i;

/** Removes anything that looks like a provider secret. */
export function redactSecrets(text: string): string {
  let result = text;
  for (const { pattern } of PROVIDER_RULES) {
    result = result.replace(pattern, '[REDACTED]');
  }
  return result;
}
