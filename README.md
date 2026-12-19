# envguard

Audit your `.env` files before they reach production.

`envguard` checks three things that usually drift apart:

- **Your `.env` files.** Syntax problems, duplicate keys, and syntax that some loaders read differently.
- **Your code and your example file.** Variables that the code reads but the example file does not document, and documented variables that nothing uses.
- **Your secrets.** Known provider token formats, credentials in URLs, private keys, and high-entropy values under suspicious names, including values exposed through public prefixes such as `NEXT_PUBLIC_` or `VITE_`.

It is a single CLI with no network access. It never sends your values anywhere, and it never prints them.

## Features

- **Real code analysis.** JavaScript and TypeScript files are parsed with [`oxc-parser`](https://www.npmjs.com/package/oxc-parser), so comments and strings do not cause false positives. It understands `process.env`, `import.meta.env`, `Bun.env`, `Deno.env.get()`, destructuring with aliases and defaults, and `in` checks.
- **Self-contained secret detection.** About 25 high-confidence provider rules, a Shannon-entropy check for generic names, and an allowlist for placeholders and templates. No API calls, so no key is ever tested against a live service.
- **Staged-only mode.** `--staged` checks only the lines you are about to commit, and reads file contents from the git index, not from the working tree.
- **Strict redaction.** Findings never contain values, prefixes, lengths, or fragments. Fingerprints are hashes of the rule, path and key, never of the secret.
- **CI-ready output.** `pretty` for people, `json` for tooling, `sarif` 2.1.0 for GitHub code scanning, and `github` for workflow annotations.
- **Example file generation.** `envguard generate example` creates or updates a `.env.example` with variable names only. It never copies values or comments.

## Requirements

- Node.js **24.8.0** or later.
- Git, optional. Without git, `envguard` scans the directory tree. `--staged` requires git.

## Installation

```bash
npm install --save-dev @bocoseduardo-dot/envguard
```

Or run it without installing:

```bash
npx @bocoseduardo-dot/envguard check
```

Once installed, the binary is called `envguard`.

## Quick start

```bash
# Check the project in the current directory
envguard check

# Create an example file from the variables your code reads
envguard generate example

# Fail on high-confidence warnings too
envguard check --strict
```

A typical report:

```
.env.example
  12:1     warning  "LEGACY_FLAG" is documented but never used                    drift/unused
src/db.ts
  4:14     error    "INTERNAL_ONLY" is used in code but missing from .env.example  drift/undocumented

How to fix
  drift/undocumented: Add the variable to the example env file (envguard generate example --update).
  drift/unused: Remove it from the example env file, or add it to ignoreVars.

1 error, 1 warning
3 files scanned
```

Each finding points at the place where the problem is. An undocumented variable is reported where the code reads it. An unused variable is reported in the example file where it is documented.

## Command reference

### `envguard check`

```
envguard check [--staged] [--strict] [--format pretty|json|sarif|github]
               [--output <file>] [--quiet] [--no-color]
               [--cwd <dir>] [--config <file>]
```

| Option | Description |
|---|---|
| `--staged` | Check only the lines added to the git index. Reads file contents from the index. Project-wide rules (unused variables, missing local variables, undocumented local variables, and the git ignore check) are not evaluated. The tracked-file check still runs. |
| `--strict` | Also fail on high-confidence warnings. Severities are not changed; only the exit code is affected. |
| `--format <name>` | Report format: `pretty` (default), `json`, `sarif`, or `github`. |
| `--output <file>` | Write the report to a file instead of stdout. Parent directories are created. Colors are disabled. |
| `--quiet` | Hide warnings from the report. The exit code does not change. |
| `--no-color` | Disable colors. Colors are also disabled when `NO_COLOR` is set or stdout is not a terminal. |
| `--cwd <dir>` | Project directory. Other paths are relative to it. |
| `--config <file>` | Config file. Default: `envguard.config.json`. A file passed here must exist. |

### `envguard generate example`

```
envguard generate example [--output <file>] [--stdout] [--update | --force]
                          [--cwd <dir>] [--config <file>]
```

| Option | Description |
|---|---|
| `--output <file>` | Target file. Default: `exampleFile` from the config, then an existing example file, then `.env.example`. Local env files are refused. |
| `--stdout` | Print the result instead of writing it. Cannot be combined with `--output`. |
| `--update` | Append the variables that are missing from an existing file. Existing lines are not changed. |
| `--force` | Regenerate the file, replacing its content. Cannot be combined with `--update`. |

Without `--update` or `--force`, an existing file is never overwritten.

### Other commands

```
envguard --help | -h
envguard --version | -v
```

### Exit codes

| Code | Meaning |
|---|---|
| `0` | No blocking findings. |
| `1` | Blocking findings: at least one `error`, or, with `--strict`, a high-confidence warning. |
| `2` | Usage error, invalid configuration, or internal error. |

Errors are written to stderr. Stack traces appear only with `ENVGUARD_DEBUG=1`.

## Configuration

Create `envguard.config.json` at the root of your project. The file is optional.

```json
{
  "exampleFile": ".env.example",
  "ignore": ["test/fixtures/**", "docs/**"],
  "ignoreVars": ["DEBUG", "FEATURE_*"],
  "publicPrefixes": ["NEXT_PUBLIC_", "VITE_", "PUBLIC_"],
  "rules": {
    "drift/unused": "off",
    "env/portability": "error",
    "secret/generic": "warning"
  }
}
```

| Key | Description |
|---|---|
| `exampleFile` | Path of the example file, relative to the project. `null` or absent means autodetection. |
| `ignore` | Glob patterns of files to skip. |
| `ignoreVars` | Variable names to exclude from drift checks. Use an exact name, or a prefix ending in `*`. |
| `publicPrefixes` | Prefixes whose variables end up in client-side bundles. Default: `NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `PUBLIC_`, `NUXT_PUBLIC_`, `EXPO_PUBLIC_`, `GATSBY_`. |
| `rules` | Per-rule severity: `"error"`, `"warning"`, or `"off"`. |

The `$schema` key is accepted, so you can point an editor at your own schema. Version 0.1.0 does not ship a schema file.

An unknown key, rule, or severity is a configuration error, and the command exits with `2`.

The example file is autodetected in this order: `.env.example`, `.env.sample`, `.env.template`, `.env.dist`.

## Suppressing a finding

Add a comment to silence one finding. The comment goes on the reported line, or on the line above it when you use `envguard-ignore-next-line`.

A variable that is read in code but intentionally left out of the example file:

```js
const key = process.env.INTERNAL_ONLY; // envguard-ignore drift/undocumented
```

A documented variable that is read by a tool envguard cannot see, such as a compiled binary:

```dotenv
# envguard-ignore-next-line drift/unused
EXTERNAL_TOOL_TOKEN_PATH=
```

Omit the rule name to suppress every rule on that line. Use suppressions sparingly: each one is a decision that a finding does not apply.

## Rules

| Rule | Default | Meaning |
|---|---|---|
| `drift/undocumented` | error | Read in code, missing from the example file. Reported at the code that reads it. |
| `drift/missing-example` | error | Code reads variables, but no example file exists. |
| `drift/unused` | warning | Documented in the example file, never used. Reported in the example file. |
| `drift/missing-local` | warning | Documented, but not defined in `.env` or `.env.local`. |
| `drift/undocumented-local` | warning | Defined in a local env file, missing from the example file. |
| `env/syntax` | warning | Invalid line, or a quote that is never closed. |
| `env/duplicate-key` | warning | The same key is defined more than once. The last definition wins. |
| `env/portability` | warning | Syntax that env loaders read differently, such as `#` without a preceding space. |
| `code/parse-error` | warning | A source file could not be parsed, so its variables may be missed. |
| `git/env-tracked` | warning | A local env file is tracked by git. |
| `git/env-not-ignored` | warning | A local env file is not ignored by git. |
| `secret/<provider>` | error | A token in a known provider format. Covers AWS, GitHub, GitLab, Slack, Stripe, OpenAI, Anthropic, Google, SendGrid, npm, PyPI, DigitalOcean, Shopify, Telegram, Discord, Hugging Face, Linear, and Vault. |
| `secret/private-key` | error | A PEM private key block. |
| `secret/url-credentials` | error | A password embedded in a URL, except for local and development hosts. |
| `secret/generic` | error | A high-entropy value under a name such as `token`, `password`, or `secret`. |
| `secret/public-prefix` | error | A secret placed in a variable that a public prefix exposes to the browser. |

Run `envguard check --format json` to see the exact list of findings in a project.

## Examples

### GitHub Actions

This workflow runs the check on every pull request, uploads SARIF results to code scanning, and shows annotations on the changed lines.

```yaml
name: envguard

on:
  pull_request:

permissions:
  contents: read
  security-events: write

jobs:
  envguard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 24
      - name: Run envguard (annotations)
        run: npx --yes @bocoseduardo-dot/envguard check --strict --format github
      - name: Run envguard (SARIF)
        if: always()
        run: npx --yes @bocoseduardo-dot/envguard check --format sarif --output envguard.sarif
      - name: Upload SARIF
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: envguard.sarif
```

Add `--strict` to the annotation step only if you want high-confidence warnings to fail the job.

### Pre-commit hook

With [husky](https://typicode.github.io/husky/) or any hook manager, run the staged check before each commit:

```sh
#!/bin/sh
npx envguard check --staged
```

`--staged` reads the content that is about to be committed, so it catches secrets even when the working tree has already been fixed. Only the lines you add are checked, so existing findings do not block new commits.

## Security

- **Values never leave your machine or appear in output.** Findings, reports, and error messages contain names, positions, and rule identifiers only.
- **No network access.** Detection is local. Keys are not verified against provider APIs.
- **Fingerprints do not reveal secrets.** They are hashes of the rule, the path, and the variable name.
- **Templates and placeholders are not reported.** Values such as `changeme`, `your_api_key`, or `${DATABASE_URL}` are allowed.
- **Rotate what has been exposed.** A finding means the value may already be in your git history. Removing it from the file is not enough: rotate the credential.

To report a security issue in envguard itself, please open a private security advisory on the GitHub repository rather than a public issue.

## Limitations

- Dynamic access such as `process.env[name]` cannot be resolved. Those reads are reported as uncertain, and `drift/unused` is downgraded to a low-confidence warning.
- Entropy detection can produce false positives. Use `envguard-ignore` or the `rules` setting to handle them.
- Files that fail to parse are reported, and their variables may be missed.
- Version 0.1.0 is a command-line tool. It has no public JavaScript API.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Eduardo
