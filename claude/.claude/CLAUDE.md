# Worktrees

- Before the first change to any file in a git repo, make a worktree
  in the repo: `git worktree add .claude/worktrees/<branch> -b <branch>`.
  Then call `EnterWorktree` with its `path`. Make every edit inside that
  worktree.
- Keep worktrees under `.claude/worktrees/`. `EnterWorktree` asks for
  approval for a path outside it, and no allow rule stops that prompt.
- The repo's `.gitignore` lists `.claude/worktrees/`.
- Reading, searching and running read-only commands need no worktree.
- If the session is already in a worktree, keep working there.
- Skip only when the user says so for this task, or the directory is not
  a git repo.

# Atomic commits

- One commit, one logical change. Split when the subject needs "and",
  when staged files span unrelated areas, or when a fix and a refactor
  are mixed.
- Stage explicit paths: `git add <path>`. Never `-A`, `.`, `--all`,
  `--update`, `git commit -a`, `git commit -am`.
- Before committing, run `git diff --cached --name-only` and confirm the
  staged set is exactly the change. A bare `git commit` sweeps in anything
  already in the index. Staged files under several top-level directories
  are a signal to split.

# Conventional commits

- Allowed types: feat, fix, docs, chore, refactor, test, build, perf.

## Scope

Scope names WHAT the commit changes (a component), not WHERE the file
lives. Prefer component names the repo's `git log` already uses. Omit
the scope when no single component dominates.

Reject a scope when it is:

- **S1 - a universal container**: `docs`, `doc`, `src`, `lib`, `bin`,
  `scripts`, `script`, `tests`, `test`, `assets`, `static`, `public`,
  `vendor`, `build`, `dist`, `target`, `packages`, `apps` -- unless the
  repo's `git log` already uses it as a scope.
- **S2 - the repo basename**: e.g. `myapp` in repo `myapp/`. No exception.
- **S3 - an artifact directory of the staged files**: the scope (or its
  `+s` plural) equals a staged path segment that names a tool or kind of
  artifact rather than a component, e.g. `spec` when staging under
  `docs/superpowers/specs/`, `openspec` when staging under
  `openspec/changes/` -- unless the repo's `git log` already uses it. A
  directory that is itself the component (a package, a module) is a
  valid scope, even on its first commit.
- **S4 - new**: allowed by S1-S3 but absent from `git log`. Not wrong, but
  confirm it names a component, not an artifact directory.

```text
# Good
feat(<component>): <description>
docs(<component>): update <component> docs
docs: <repo-wide policy change>

# Bad
feat(spec): <description>         # artifact type (S3)
docs(<repo-name>): <description>  # repo name (S2)
docs(docs): <description>         # universal container (S1)
feat(<component>): change X and Y # "and" = two changes, split
```
