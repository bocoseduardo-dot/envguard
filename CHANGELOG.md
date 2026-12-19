# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-19

Initial release.

### Added

- `envguard check` command, with `--staged`, `--strict`, `--quiet`, `--no-color`, `--output`, `--cwd`, and `--config`.
- `envguard generate example` command, with `--stdout`, `--update`, and `--force`. It writes variable names only, never values or comments.
- Four report formats: `pretty`, `json`, `sarif` (2.1.0, for GitHub code scanning), and `github` (workflow annotations).
- Code analysis with `oxc-parser`. Detects `process.env`, `import.meta.env`, `Bun.env`, and `Deno.env.get()`, including destructuring, aliases, and `in` checks.
- Drift rules that compare code, the example file, and local env files.
- Syntax, duplicate-key, and portability checks for env files.
- Git checks for local env files that are tracked or not ignored.
- Self-contained secret detection with about 25 provider rules, a Shannon-entropy check for generic names, credentials in URLs, private keys, and public-prefix exposure.
- Inline suppression with `envguard-ignore` and `envguard-ignore-next-line`.
- Configuration file `envguard.config.json`, with `ignore`, `ignoreVars`, `publicPrefixes`, `exampleFile`, and per-rule severities.
- Exit codes `0`, `1`, and `2`, documented in the README.
- Requirement: Node.js 24.8.0 or later.

[Unreleased]: https://github.com/bocoseduardo-dot/envguard/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/bocoseduardo-dot/envguard/releases/tag/v0.1.0
