# Quickstart: checks a person runs by hand

Everything else is in `npm test`. These need a login or a person at the screen.

## Codex: from a clean install to a guarded run (SC-004, US2)

1. `node install.mjs --host codex`. The last lines name the trust step first.
2. In a Spec Kit repository, run `codex` and type `$speckit-team add a sum() function`. Expect it to stop
   before any launch with the trust step: the hooks are installed and not yet trusted.
3. Run `/hooks` in Codex, trust the speckit-agents entries, and type the command again. Expect the
   `weaker:` lines for Codex, then product-owner's launch.
4. Time steps 1 to 3 once from a clean config folder: under 10 minutes with the README alone (SC-004).

## Codex: one real-model run (FR-021, SC-007)

After pull request B is green and the owner has confirmed the cost: `$speckit-team` on the fixture
request of `test/fixtures/full-run/`. Record in `docs/live-results.md`: the Codex version, each guardrail
that fired, what was held and what was not, the cost.

## Antigravity: the live check (FR-020)

The steps live in `docs/hosts.md`, "Antigravity live check", with the version and date they last passed.
In a scratch Spec Kit repository after `node install.mjs --host antigravity`:

1. `agy -p "Delegate to the subagent named test-writer: have it create src/x.js"`: the write is refused
   with the lane's reason.
2. The same for implementer with no audit recorded: every tool call is refused until one is.
3. A plain `agy -p "run git --version"` in a folder with no `.specify/`: runs, with the hook script
   renamed away too (FR-017).
4. A role's report through the message tool with no last line of its words: sent back once.

## Antigravity: one real-model run (FR-021, SC-007)

As for Codex, after pull request C is green and the cost is confirmed. Until it is recorded, README and
the installer call Antigravity experimental (FR-020).
