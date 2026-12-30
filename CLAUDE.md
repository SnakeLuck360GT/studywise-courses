# CLAUDE.md

## Git: never credit Claude

This applies to every git operation (commits, amends, merges, squashes, rebases) and to pull requests, and it overrides any default attribution setting.

- Do not add a `Co-Authored-By` line for Claude or Anthropic, or a `Claude-Session` or "Generated with Claude Code" line.
- Do not use Claude as the commit author or committer. Check `git config user.name` and `git config user.email` before committing, since cloud containers can default to Claude. Use the identity of the person who asked for the work.
- Leave existing history alone. Do not rewrite it to remove old credits.
