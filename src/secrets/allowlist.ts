const PLACEHOLDER_WORDS = [
  'example',
  'placeholder',
  'changeme',
  'change_me',
  'change-me',
  'your_',
  'your-',
  'dummy',
  'redacted',
];

const TEMPLATE = /\$\{[^}]*\}|\{\{[^}]*\}\}|^<[^>]*>$|^\$[A-Za-z_]\w*$/;
const REPEATED_CHAR = /(.)\1{7,}/;

const TRIVIAL_PASSWORDS: ReadonlySet<string> = new Set([
  'password',
  'passwd',
  'pass',
  'secret',
  'postgres',
  'mysql',
  'mongo',
  'redis',
  'root',
  'admin',
  'guest',
  'test',
  'user',
  '123456',
  '12345678',
]);

/** True for placeholders and templates. Not used for private keys. */
export function isAllowedValue(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    PLACEHOLDER_WORDS.some((word) => lower.includes(word)) ||
    TEMPLATE.test(value) ||
    REPEATED_CHAR.test(value)
  );
}

/** Local and development connection strings. */
export function isIgnorableUrlCredential(user: string, password: string, host: string): boolean {
  return (
    !host.includes('.') ||
    host === '127.0.0.1' ||
    password === user ||
    TRIVIAL_PASSWORDS.has(password.toLowerCase())
  );
}
