**English** | [繁體中文](DEV-SETUP.md)

# DEV-SETUP — Attaching the full development environment on a new machine

> For maintainers only

The public repo contains only the extension itself and its public documentation. The **test suite** and the **internal docs (including the collaboration rules)**
live in two private repos. After cloning the public repo you have to attach them by hand — otherwise `npm test` has no tests to run
and the collaboration rules can't be read at all.

Why they are separate: the specs, fixtures and per-version records capture a lot of the development process, the number of attempts and the reasoning behind decisions
(the fixtures also contain third-party site HTML), and the author chose not to publish them. **File paths are deliberately kept in place**: once attached,
every relative path, script and test works unchanged; day-to-day there is no difference.

---

## 1. Test suite → `test/`

```bash
git clone git@github.com:jimmysu0309/JRead-test.git test
```

Without it, `npm test` finds no specs. `test/` is an independent repo: the parent repo's `git status`
doesn't see it and `git add -A` won't pick it up — **changes to specs / fixtures must be committed and pushed separately inside `test/`**.

## 2. Internal docs → a second repository overlaid on the root directory

`SPEC.md`, `CHANGELOG.md`, `docs/CHANGELOG-archive.md`, `CLAUDE.md`, `AGENTS.md`,
`.claude/skills/`, `.claude/hooks/`, `.claude/settings.json`, `.claude/settings.local.json`,
`.agents/skills/` (symlinks), the page rounds documents and review reports under `docs/excluded/`, and `tools/batch-page-rounds.sh`:
these **files stay where they are**,
but they are version-controlled by a different repository (`.private-git` is its `.git`, with its work-tree pointing at the same root directory):

```bash
# Run in the JRead repo root (these four lines were tested on 2026-08-07)
git clone --no-checkout https://github.com/jimmysu0309/JRead-docs.git tmpclone
mv tmpclone/.git .private-git && rmdir tmpclone
git --git-dir=.private-git config core.worktree "$(pwd)"
git --git-dir=.private-git checkout main   # restore the tracked files into the work-tree
```

(This deliberately **does not** use `clone --bare`: a bare clone's fetch refspec is
`+refs/heads/*:refs/heads/*`, so once attached there would be no remote-tracking refs such as `origin/main`.
The approach above gives you the configuration of a normal clone.)

For everyday operations always add `--git-dir`:

```bash
git --git-dir=.private-git status --short
git --git-dir=.private-git add -u && git --git-dir=.private-git commit -m "…"
git --git-dir=.private-git push
```

**Adding a new file to this repository requires `git add -f`**: the root `.gitignore` (the public repo's)
applies to this repository too, and it takes precedence over negated exceptions in `.private-git/info/exclude` — without `-f`
nothing gets added and `status` doesn't show it either. Once a file is tracked, ignore rules no longer affect it.

---

## Why this document lives in the public repo

The instructions for attaching the private repositories are written in `CLAUDE.md`, and `CLAUDE.md` itself lives in the private repository — on a new machine,
after cloning the public repo, you can't read it (the safe's manual is locked inside the safe). This document is the spare key hanging outside,
so it has to stay in the public repo, and its content stops at "how to attach".
