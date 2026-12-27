---
name: changelog-release-note
description: >-
  Generates CHANGELOG.md and CHANGELOG.html at the root of a git repository
  from Conventional Commits. Use when the user asks to create, update, or
  regenerate a changelog, CHANGELOG.md, CHANGELOG.html, or release notes from
  git history, or when CHANGELOG.md is missing and should be built from all
  commits. Triggers include "changelog", "buat changelog", "generate changelog",
  and "conventional commits".
---

# Changelog Release Note

Write `CHANGELOG.md` and `CHANGELOG.html` at the root of the target git repository. The script is the only writer. Do not hand-write either file, invent a version, create a tag, or commit unless the user asks.

## Run

1. Resolve the target root with `git rev-parse --show-toplevel`.
2. Run this skill's script (the `scripts/` directory next to this file):

```bash
node "<skill-dir>/scripts/generate-changelog.mjs" --repo "<git-root>"
```

3. Tell the user the two paths and the script's `added`, `skipped`, and per-section counts.
4. If the script refuses to overwrite, stop. A `CHANGELOG.md` without the `<!-- changelog-release-note -->` marker is someone else's file.

`CHANGELOG.md` is the source. `CHANGELOG.html` is rendered from that markdown after every write. Copy the `<article>` into another page. Do not edit the HTML.

## What the script does

- No `CHANGELOG.md`: `git log --no-merges` for the whole history reachable from `HEAD`, then write both files.
- Owned `CHANGELOG.md`: add commits whose short hash is not already in the file under `## [Unreleased]`, then render the HTML again. A second run must not duplicate bullets.
- Versions come only from semver tags that already exist (`v1.2.0` or `1.2.0`). Commits after the latest tag are `## [Unreleased]`. No tags means everything stays in `Unreleased`.

## Sections

Conventional Commits (`type(scope)!: subject`, plus a `BREAKING CHANGE:` footer):

- `feat` → Added
- `fix` → Fixed
- `perf` → Changed
- `revert` → Removed
- `security` → Security
- `docs`, `style`, `refactor`, `test`, `chore`, `build`, `ci` are omitted unless they are breaking; a breaking one goes under Changed
- anything that is not a Conventional Commit goes under Other, original subject kept
- a breaking commit stays in its section and keeps the footer sentence

```markdown
## [Unreleased]
### Added
- **auth:** add session refresh (`a1b2c3d`)
```

`skipped` counts those omitted internal commits. It is not a failure.
