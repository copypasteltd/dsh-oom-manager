# Project maintenance

- Do not use Docker, WSL or other local virtualization. Close every browser/page/process opened for tests.
- Keep a single requirements/design document at docs/需求文档.md. README.md (English) and README.zh-CN.md are user/developer guides, not split requirement documents.
- After changing behavior, update both READMEs, CHANGELOG.md, supported-version matrix and relevant tests/evidence. Never present mocks, preview metrics, source review or old evidence as an actual installed-host check.
- Preserve real Host authentication and user data. No generic ASAR patch, auto forcekill/GC/heap snapshot, unrestricted executable/argv/env/URL or silent production restart.
- Use Node24+ and pnpm lockfile. Tests involving file identity fail closed on unsupported Node builds.
- Never commit generated official DSH code/archives, private paths/profiles/credentials, live tokens, dumps, node_modules, .local or temporary recordings.
- Keep source changes scoped, review final diff and run relevant tests/build/check before commit. Maintain logical commits; push authorized updates and release notes to origin main at git@github.com:copypasteltd/dsh-oom-manager.git. Do not force push.
