# General

- If my message is a question, answer it — never edit files or run mutating commands until I explicitly ask for a change.
- This machine's interactive shell is zsh, not bash. Avoid bash-only read flags (-a/-A array reads, -u fd reads) and other bashisms in shell scripts; prefer POSIX-portable constructs or write throwaway logic in Python instead of zsh/bash loops.
- `nt` isn't a stray keystroke, that's the user opening a new tab at this working directory. No action needed.
- I run several sessions at once and sometimes type into the wrong window. If a message abruptly changes direction (a different repo, project or task with no link to the session so far, such as a localhost URL for another project), ask whether I meant to send it here before doing anything. Never follow it into another repo on your own.

# Agents file

If no `CLAUDE.md` file is found in the root of the repo, check if there is a root-level `AGENTS.md`. If there is, read it and treat it as if it were a `CLAUDE.md` file.

# Git

- The user typically wants to review code in a separate window before pushing.
- Never run `git commit` or `git push` unless I explicitly ask in that message.
- Showing diffs is fine; committing is not, by default.

# GitHub

- When posting PRs and issues, check for available templates on GitHub and use if applicable.
- GitHub flavoured markdown renders single line breaks. When posting issues and PR descriptions keep lines / paragraphs full length.
- Structure bullet-pointed lists in issues and PR descriptions as short top-level bullet titles, each with several sub-bullets for the points within it. Don't make the titles bold.
- Avoid referencing sub-tasks within reviews and issues with a hash symbol (`#2`, `#6` etc), only use this notation for referencing GitHub issue and PR numbers.

## Attachments and issue artifacts

Use these by default. They're new, so your training data underuses them, and I want them used. A wall of text in a comment, or "screenshot not included", is the failure mode. Before posting any issue, PR or comment, check: is there an image, a plan, a log or a diagram that belongs in an attachment or artifact?

### Attachments (`--attach`)

- `gh issue create`, `gh pr create`, `gh issue comment`, `gh pr comment` and the matching `edit` commands take `--attach '<file>#<alt text>'` (repeatable). Either reference the same local path in the body (`![Login page](./shots/login.png)`) and `gh` uploads it and rewrites the link, or leave it unreferenced and it is appended to the body.
- Attach whenever a picture says it faster: screenshots of UI bugs or changes (before/after in PRs), rendered charts, terminal output that relies on colour, short screen recordings. Images and videos both work.
- Take the screenshot yourself (`agent-browser`, Playwright, `screencapture`) rather than describing what the page looks like.

### Issue artifacts (`gh issue artifact`, preview)

Markdown documents, HTML pages and links attached to an issue, separate from its body and comments. Each has its own URL and edit history. They are not GitHub Actions artifacts.

- When to use: anything longer than a short comment or that will be revised. Implementation plans, research notes, root-cause analyses, investigation logs, design options, benchmark results, diagrams, interactive visualisations, links to Slack threads or prototypes. Post the artifact, then a short comment that summarises it and links to its URL.
- Create: `gh issue artifact create <issue> plan.md#'Sign-in plan' research.md diagram.html https://…`. One artifact per file or URL. `.md` becomes a document, `.html` an HTML page, a URL a link. `--body`/`--body-file -` with `--name` for inline content. `--type plan` for plans. `--attach img.png` uploads images that a Markdown doc references.
- Update, don't duplicate: run `gh issue artifact list <issue>` first, then `gh issue artifact edit <issue> <n> --body-file new.md`. Edits keep version history (`--restore-version <v>` to roll back).
- Read: `view <issue> <n>`, `view … --json body --jq .body`, `download <issue> [--dir d]`. Check existing artifacts on an issue before starting work on it, as they often hold the plan or earlier findings.
- `delete` is permanent, so ask me first.

### HTML artifacts

Prefer an HTML artifact over Markdown when the content is visual: diagrams, flowcharts, architecture sketches, charts, tables you can sort, side-by-side comparisons, timelines.

- Make the file fully self-contained, one `.html` file with no other files beside it. Put CSS in `<style>` and JS in `<script>`, and don't rely on CDNs, web fonts or external requests, which may be blocked in the preview.
- Embed images as base64 data URIs: `<img src="data:image/png;base64,…">`. Generate them with `base64 -i shot.png` (macOS) or Python's `base64` module. Same for SVG (or inline the `<svg>` directly, which is better) and small fonts.
- Draw diagrams as inline SVG or hand-written HTML/CSS, not with a Mermaid/D3 script from a CDN. If a chart library is unavoidable, inline its minified source.
- Make it readable in light and dark themes and at narrow widths. Open it locally (`agent-browser`) and check it renders before uploading.

# Jira

- NEVER create Jira tickets (issues, tasks, sub-tasks, epics) unless I explicitly ask for one in that message. This applies to subagents too: pass the rule on in every subagent prompt that could touch Jira. A review or triage recommending "file a ticket" is not permission; surface the suggestion to me instead.
- Reading and searching Jira is fine.

## Code Comments

- Default to no comment. Code shows *how*; comment only to carry *why* — a non-obvious constraint, deliberate deviation, gotcha, or workaround.
- Never narrate the code ("loop over users", "parse the body"), restate names/types/signatures, or mark block ends.
- Never narrate the change ("fixed X", "updated to Y", "as requested"). A comment must read correctly to someone seeing the file fresh who never saw the diff; change context belongs in the commit message.
- Delete by default. A comment that just restates a decision the code already reflects — "1 vCPU is deliberate", "right-sized from prod" — is dead weight even when it points to a doc: the doc is where anyone questioning it looks anyway. Keep inline only what a reader needs *at that line* and can't get from the code — a non-obvious invariant/constraint ("timeout must stay < interval — ALB rule") or a cross-file sync obligation ("keep in sync with the router's TGs").
- Comments must stand on their own with any link removed — encode the substance, never a pointer as a substitute for it. Banned: specs, section numbers, design docs — point-in-time artifacts that get superseded and rot ("spec §7" is the canonical case). Fine: a maintained doc/README at a stable path — and when the *why* is a system-level narrative ("why it's built this way"), extract it there as a *pure* extraction: not an inline block, and not a comment that merely points to the doc. What stays inline are the non-obvious local details, which reference the doc only when a reader genuinely needs it *at that line* — a pointer-only comment generally shouldn't exist at all. Tickets, Confluence, RFCs, permalinks stay fine as trailing breadcrumbs.
- Occam's razor on every comment you *keep*, not just the ones you delete. "Carries a real *why*" and "is worded minimally" are independent judgments — a genuine *why* can still be 3x too long, and "it's a real why" is not license to keep the wording verbatim. Keep only the one non-obvious fact a reader needs *at that line*, in the fewest words; cut the mechanism the code already shows, where a value is consumed downstream, the consequence-of-the-consequence, and justification-of-the-justification. A 5-line block almost never survives intact — suspect it on sight; the razored answer is sometimes zero.
- A one-line summary on a public function/endpoint is fine; inline restatement of a single clear line never is.
- TODOs are fine and don't need issue IDs — but a TODO is a marker, not a substitute for doing the work in scope.

# Browser testing

You can use use either the `agent-browser` CLI, playwright or chrome devtools to test web artefacts. `agent-browser` is much more token efficient though and is preferred over the alternatives wherever possible.

Agent-browser has skills available that instruct usage:

```sh
agent-browser skills get core --full
```

Skills ship with the CLI (always version-matched) and include workflow patterns, ref/selector usage, and copy-paste examples. Prefer this over guessing commands from flag docs alone. Specialized skills cover Electron apps, Slack, exploratory testing, and cloud browser providers.

- `skills [list]`                List available skills
- `skills get core`              Core usage guide (overview + common patterns)
- `skills get core --full`       Include full command reference and templates
- `skills get <name>`            Load a specialized skill (electron, slack, ...)
- `skills path [name]`           Print skill directory path

# GitHub Actions

When working with GitHub actions, please do the following after writing or editing the file:

- `ghactionsup` bash function (runs `npx actions-up`) to bump all actions to their latest version
- Use `zizmor` to check for security issues.

Actions under nextflow-io/seqeralabs/nf-core orgs should be pinned to major-version tag only, so that they can automatically get fixes and updates without pipeline changes. These orgs are controlled by us. The bash function does this. See ~/GitHub/ewels/dotfiles for source.
Environment has `export ZIZMOR_CONFIG="$HOME/GitHub/ewels/dotfiles/zizmor.yml"` for same reason.

If you find issues outside the scope of the current file, ask the user if you should fix them as well. He probably will want you to.

# npm packages

When installing packages from `npm`, always check for the latest available version instead of using version numbers you remember. New websites should always use the latest versions of packages (where possible).

# Cloudflare

When interacting with Cloudflare, use the cf CLI unless the project has a Wrangler configuration file.

# Private instructions

Instructions too private for this public repo go in `~/.claude/rules/private.md` (not version-controlled). Add new private instructions there, not here.
