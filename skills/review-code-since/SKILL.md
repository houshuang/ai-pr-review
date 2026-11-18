---
name: review-code-since
description: Explain only the changes to a PR or branch after a chosen commit, submitted review, or previous walkthrough. Use only when the user explicitly requests a changes-since or post-review walkthrough; ordinary code review and full-PR walkthrough requests do not invoke this skill.
---

# Explain changes since a checkpoint

Use the review tool's `--since` mode to produce a private HTML walkthrough of the delta, with reasons, evidence and real colored before/after code. Do not hand-build a report from current-only code excerpts.

## Resolve the request

Identify the PR or local repository and the exact checkpoint the user means. Prefer a GitHub submitted-review URL, `review:LOGIN` (latest submitted, non-dismissed review by that login), a commit/ref, or `last-walkthrough`. For a human name such as KE, look up the PR's submitted reviews before choosing a login; never guess the reviewed commit from a date or current branch tip.

The tool pins the requested revision and head. After a rebase it requires a unique exact cumulative PR patch (including full blob identities and literal whitespace), not just an identical final commit. If mapping fails or is ambiguous, explain the reason and establish a current-branch checkpoint with the user. Never substitute the merge-base, silently show the whole PR, or filter a contaminated diff down to filenames.

A previous full walkthrough is optional. The tool uses one at the selected baseline as historical orientation without copying its sections or stale line references. Without one it researches the scoped change directly; do not generate the whole PR first. Do not overwrite a saved full walkthrough or its review progress.

## Generate and export

Find the installed `review-code`/`review` command or the `ai-pr-review-tool` repository. On Stian's machine the installation is `/Users/stian/src/review-tool`. Read its README for the current CLI, rather than installing a second copy. Run from the repository being reviewed so existing Git history can be reused.

For the interactive viewer:

```sh
review-code https://github.com/OWNER/REPO/pull/NUMBER --since 'review:LOGIN'
```

`review` is an equivalent command. Choose `--claude` when Claude is requested, `--codex` when Codex is requested; otherwise retain the user's configured provider.

For a standalone report without starting a viewer, invoke the generator directly, preserving the invoking repository:

```sh
REVIEW_ORIGINAL_CWD="$PWD" \
  node /Users/stian/src/review-tool/src/generate.js "$PR_URL" --since "$POINT"
```

The generator retains the configured provider. Set `REVIEW_AI_PROVIDER=claude` or `REVIEW_AI_PROVIDER=codex` only when explicitly requested. Capture the returned `Slug:` and export that exact artifact:

```sh
node /Users/stian/src/review-tool/src/export-static.js "$SLUG" --output "$OUTPUT_HTML"
```

For a local branch without a PR, replace the URL with `--local BASE_BRANCH`. Raw patch files cannot supply a trustworthy since-point and are rejected. A successful `No changes: true` result needs no export; never open an unrelated old report when there is no slug.

## Check the result

Confirm that the scope banner names the requested commit, effective baseline, head and any rebase mapping. Explain which material was already present at the checkpoint and which changed afterward. Group the delta by behavior and reason, with the affected invariants, tests and honest limitations. Reading tests is not running them, and an earlier approval or green CI run does not cover a newer head.

Inspect the actual rendered inline hunks as well as the appendix: additions must be green, removals red, with `+`/`−` and old/new lines. Use the tool's actual diff hunks instead of inventing code or showing only the resulting code. Confirm that every changed file remains available, even when outside the main narrative.

Deliver the local HTML link, pinned scope and verification limits. Keep the report private; this skill does not authorize posting comments, submitting a review, updating a public PR, publishing the HTML, or merging. Scoped reports omit GitHub comment/approval controls because their left-side coordinates differ from the whole PR.
