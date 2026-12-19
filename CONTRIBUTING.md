# Contributing to envguard

Thanks for your interest in envguard. Bug reports, rule proposals, and pull requests are welcome.

## Requirements

- Node.js **24.8.0** or later. The project runs TypeScript directly, so no build step is needed during development.
- npm (it ships with Node.js).
- Git.

## Setup

```bash
git clone https://github.com/bocoseduardo-dot/envguard.git
cd envguard
npm install
```

## Scripts

| Command | What it does |
|---|---|
| `npm run typecheck` | Type-checks `src/` and `test/` with `tsc`. |
| `npm test` | Runs the test suite with the Node.js test runner. |
| `npm run build` | Compiles `src/` into `dist/`. |
| `npm run dev -- check` | Runs the CLI from source. |

Before opening a pull request, run all three of `npm run typecheck`, `npm test`, and `npm run build`. Each must pass with no errors or warnings.

Run envguard on itself as well:

```bash
node dist/cli.js check --strict
```

## Code guidelines

- Use ES modules and relative imports that end in `.ts`.
- Keep the code compatible with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`, and `verbatimModuleSyntax`.
- Use `Map` and `Set` for any collection keyed by user input. Never use plain objects, because keys such as `__proto__` or `constructor` can behave unexpectedly.
- Never call a shell. Use `execFile` or `execFileSync` with an argument list.
- Never put a secret value into a finding, a log line, or an error message. Findings are built with `createFinding`, which applies redaction.
- Avoid regular expressions with nested unbounded quantifiers. Bound repetition counts, and skip very long lines.

## Adding a secret rule

Secret rules live in two places:

1. `src/secrets/rules.ts` contains the provider patterns, in priority order.
2. `src/core/catalog.ts` contains the rule name, its title, and its security severity.

For each new rule:

1. Add the name to `SECRET_NAMES` in `src/core/catalog.ts` and to `SECRET_TITLES`.
2. Add a `rule(...)` entry in `PROVIDER_RULES` with a list of `keywords`. A rule runs only when one of its keywords appears in the file, which keeps scans fast.
3. Use a bounded quantifier, for example `{20,200}` rather than `+`, wherever the token format allows it.
4. Add a positive test and a negative test.

### Tests must not contain real tokens

Test fixtures must never contain a complete token in the format of a real provider. GitHub push protection and other scanners will block the commit, and a real-looking token in the history is a leak.

Build the token at runtime from parts that do not match on their own:

```ts
const token = ['gh', 'p_', '0123456789ab'.repeat(3)].join('');
```

Fake values must also get past the allowlist when a test expects a finding. The allowlist treats runs of eight or more identical characters, such as `aaaaaaaa`, as placeholders and never reports them. Mix the characters, as the example above does, so that a positive test really exercises the rule.

Keep the parts split until the moment they are used, so the literal never appears in the source.

## Pull requests

- Keep each pull request focused on one change.
- Describe what changed and why. For a new rule, include an example of the text it detects, written with placeholders.
- Add an entry under `## [Unreleased]` in `CHANGELOG.md`.
- Make sure the CI workflow passes on Node.js 24 and 26.

## Reporting security issues

Do not open a public issue for a security problem in envguard. Use a private security advisory on the GitHub repository instead.
