// Run: npm test (or node tools/test.mjs test/hook-phase.test.mjs)
// #461: the hook's `phase` command, run as product-owner and architect run it: Spec Kit's phase skills with
// what a script can work out already written in. Its own file, since most cases spawn a shell or PowerShell.
// The stand-in skills and scripts below have the shape of Spec Kit 1.2.5's; the last tests run the copies
// this repository has installed, so a Spec Kit update that renames a section turns them red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HOOK, FEAT, repo, run, denied } from './hook-helpers.mjs';

const ROOT = path.join(path.dirname(HOOK), '..');
const WIN = process.platform === 'win32';
// The variant a stand-in skill names: PowerShell on Windows, where `bash` on PATH may be WSL's, bash elsewhere.
const setupLine = (name) => (WIN ? `.specify/scripts/powershell/${name}.ps1 -Json` : `.specify/scripts/bash/${name}.sh --json`);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const env = (() => { const e = { ...process.env }; delete e.SPECIFY_FEATURE_DIRECTORY; return e; })();
const phase = (dir, ...a) => spawnSync(process.execPath, [HOOK, 'phase', ...a], { cwd: dir, encoding: 'utf8', env });

const CEREMONY = 'Check if `.specify/extensions.yml` exists in the project root.';
const preChecks = (key) => ['## Pre-Execution Checks', '', '**Check for extension hooks**:', '- ' + CEREMONY,
  '- If it exists, read it and look for entries under the `hooks.' + key + '` key', '- For each executable hook, output a block based on its `optional` flag.', ''];
const postChecks = (key) => ['## Mandatory Post-Execution Hooks', '', '**You MUST complete this section before reporting completion to the user.**', '',
  CEREMONY, '- If it exists, read it and look for entries under the `hooks.' + key + '` key.', ''];
const skillText = (name, phaseName, outline) => ['---', 'name: "' + name + '"', 'user-invocable: true', '---', '', '', '## User Input', '', '$ARGUMENTS', '',
  ...preChecks('before_' + phaseName), '## Outline', '', ...outline, '', ...postChecks('after_' + phaseName),
  '## Done When', '', '- [ ] Extension hooks dispatched or skipped according to the rules in Mandatory Post-Execution Hooks above', ''].join('\n');
const PLAN_SETUP = '1. **Setup**: Run `' + setupLine('setup-plan') + '` from repo root and parse JSON for FEATURE_SPEC, IMPL_PLAN, FEATURE_DIR, BRANCH.';
const TASKS_SETUP = '1. **Setup**: Run `' + setupLine('setup-tasks') + '` from repo root and parse FEATURE_DIR, TASKS_TEMPLATE_CONTENT, TASKS_TEMPLATE, and AVAILABLE_DOCS list.';

// Stand-ins for Spec Kit's scripts, both variants: JSON on stdout, what they did on stderr.
const PS_DIR = "$dir = Join-Path (Resolve-Path \"$PSScriptRoot/../../..\").Path 'specs/001-demo'";
const PS = {
  'setup-plan': ['param([switch]$Json)', PS_DIR, "$plan = Join-Path $dir 'plan.md'",
    'if (Test-Path -LiteralPath $plan) { [Console]::Error.WriteLine("Plan already exists at $plan, skipping template copy") }',
    'else { [System.IO.File]::WriteAllText($plan, "# Plan template`n"); [Console]::Error.WriteLine("Copied plan template to $plan") }',
    "[PSCustomObject]@{ FEATURE_SPEC = (Join-Path $dir 'spec.md'); IMPL_PLAN = $plan; FEATURE_DIR = $dir; BRANCH = '001-demo' } | ConvertTo-Json -Compress"],
  'setup-tasks': ['param([switch]$Json)', PS_DIR,
    "if (-not (Test-Path -LiteralPath (Join-Path $dir 'plan.md'))) { [Console]::Error.WriteLine(\"ERROR: plan.md not found in $dir\"); exit 1 }",
    "[PSCustomObject]@{ FEATURE_DIR = $dir; AVAILABLE_DOCS = @(); TASKS_TEMPLATE = (Join-Path $dir 'tasks-template.md'); TASKS_TEMPLATE_CONTENT = (\"# Tasks: [FEATURE NAME]`n`n- [ ] T001 Tests \" + [char]0x2192 + \" Models`n\") } | ConvertTo-Json -Compress"],
  'create-new-feature': ['param([switch]$Json, [switch]$Timestamp, [string]$ShortName, [Parameter(Position = 0, ValueFromRemainingArguments = $true)][string[]]$Desc)',
    '$root = (Resolve-Path "$PSScriptRoot/../../..").Path', "$num = if ($Timestamp) { '20260101-000000' } else { '002' }", '$name = "$num-$ShortName"',
    '$dir = Join-Path $root "specs/$name"', 'New-Item -ItemType Directory -Path $dir -Force | Out-Null',
    "[System.IO.File]::WriteAllText((Join-Path $dir 'spec.md'), \"# Spec template`n\")",
    "[System.IO.File]::WriteAllText((Join-Path $root '.specify/feature.json'), ('{\"feature_directory\":\"specs/' + $name + '\"}'))",
    '[Console]::Error.WriteLine("# To persist: x")',
    "[PSCustomObject]@{ BRANCH_NAME = $name; SPEC_FILE = (Join-Path $dir 'spec.md'); FEATURE_NUM = $num; DESC = ($Desc -join ' ') } | ConvertTo-Json -Compress"],
};
const SH_DIR = 'dir="$(cd "$(dirname "$0")/../../.." && pwd)/specs/001-demo"';
const SH = {
  'setup-plan': [SH_DIR, 'plan="$dir/plan.md"',
    'if [ -f "$plan" ]; then echo "Plan already exists at $plan, skipping template copy" >&2',
    'else printf \'# Plan template\\n\' > "$plan"; echo "Copied plan template to $plan" >&2; fi',
    'printf \'{"FEATURE_SPEC":"%s","IMPL_PLAN":"%s","FEATURE_DIR":"%s","BRANCH":"001-demo"}\\n\' "$dir/spec.md" "$plan" "$dir"'],
  'setup-tasks': [SH_DIR,
    '[ -f "$dir/plan.md" ] || { echo "ERROR: plan.md not found in $dir" >&2; exit 1; }',
    'printf \'{"FEATURE_DIR":"%s","AVAILABLE_DOCS":[],"TASKS_TEMPLATE":"%s","TASKS_TEMPLATE_CONTENT":"# Tasks: [FEATURE NAME]\\\\n\\\\n- [ ] T001 Tests \u2192 Models\\\\n"}\\n\' "$dir" "$dir/tasks-template.md"'],
  'create-new-feature': ['root="$(cd "$(dirname "$0")/../../.." && pwd)"', 'ts=0; short=; desc=',
    'while [ $# -gt 0 ]; do case "$1" in --json) ;; --timestamp) ts=1 ;; --short-name) short="$2"; shift ;; *) desc="$1" ;; esac; shift; done',
    'num=002; [ "$ts" = 1 ] && num=20260101-000000', 'name="$num-$short"; dir="$root/specs/$name"; mkdir -p "$dir"',
    'printf \'# Spec template\\n\' > "$dir/spec.md"', 'printf \'{"feature_directory":"specs/%s"}\' "$name" > "$root/.specify/feature.json"',
    'echo "# To persist: x" >&2',
    'printf \'{"BRANCH_NAME":"%s","SPEC_FILE":"%s","FEATURE_NUM":"%s","DESC":"%s"}\\n\' "$name" "$dir/spec.md" "$num" "$desc"'],
};

// A Spec Kit repo with the three phase skills and the stand-in scripts; the feature has a spec and no plan yet.
function phaseRepo({ setup = true, extensions, options = {} } = {}) {
  const r = repo();
  fs.rmSync(path.join(r.dir, FEAT, 'plan.md')); fs.rmSync(path.join(r.dir, FEAT, 'tasks.md'));
  r.write('.claude/skills/speckit-specify/SKILL.md', skillText('speckit-specify', 'specify', ['1. **Generate a concise short name** (2-4 words) for the feature.',
    '3. **Create the spec feature directory**: `mkdir -p SPECIFY_FEATURE_DIRECTORY`.', '7. Write the specification to SPEC_FILE.']));
  r.write('.claude/skills/speckit-plan/SKILL.md', skillText('speckit-plan', 'plan', [...(setup ? [PLAN_SETUP, ''] : []), '2. **Load context**: Read FEATURE_SPEC and the constitution.']));
  r.write('.claude/skills/speckit-tasks/SKILL.md', skillText('speckit-tasks', 'tasks', [...(setup ? [TASKS_SETUP, ''] : []), '4. **Generate tasks.md**: Use TASKS_TEMPLATE_CONTENT as the structure.']).replaceAll('\n', '\r\n'));
  for (const [name, body] of Object.entries(PS)) r.write('.specify/scripts/powershell/' + name + '.ps1', body.join('\n') + '\n');
  for (const [name, body] of Object.entries(SH)) r.write('.specify/scripts/bash/' + name + '.sh', '#!/usr/bin/env bash\n' + body.join('\n') + '\n');
  r.write('.specify/init-options.json', JSON.stringify({ script: WIN ? 'ps' : 'sh', feature_numbering: 'sequential', ...options }));
  if (extensions !== undefined) r.write('.specify/extensions.yml', extensions);
  return r;
}
const hookEntry = (command, { optional = true, enabled = true, condition = 'null' } = {}) => ['  - extension: git', '    command: ' + command, '    enabled: ' + enabled,
  '    optional: ' + optional, '    priority: 10', '    prompt: Execute ' + command + '?', '    description: A hook', '    condition: ' + condition];
const extensionsYml = (hooks) => ['installed:', '- git', 'settings:', '  auto_execute_hooks: true', 'hooks:',
  ...Object.entries(hooks).flatMap(([event, entries]) => ['  ' + event + ':', ...entries.flat()]), ''].join('\n');
// One section of one skill in the output, heading to the line before the next heading.
const section = (out, skill, heading) => {
  const from = out.indexOf(heading, out.indexOf('===== ' + skill + ' ====='));
  return out.slice(from, out.indexOf('\n## ', from + 1));
};
const CHECKED = (key) => 'Checked by this command (`hooks.' + key + '` in `.specify/extensions.yml`): ';

test("phase plan runs Spec Kit's two setup scripts and writes what they answered into the skills, in one call", () => {
  const { dir } = phaseRepo();
  const r = phase(dir, 'plan');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = r.stdout;
  assert.match(out, /^speckit-team: phase plan: speckit-plan, then speckit-tasks, as Spec Kit installed them, with what this command did written in\./);
  assert.match(out, /leave the SKILL\.md files unread/);
  assert.equal(fs.readFileSync(path.join(dir, FEAT, 'plan.md'), 'utf8'), '# Plan template\n', "setup-plan's own copy of the template");
  assert.match(out, new RegExp('^1\\. \\*\\*Setup\\*\\*: Done by this command, which ran `' + esc(setupLine('setup-plan')) + '`: FEATURE_SPEC=[^,]*/' + FEAT + '/spec\\.md, IMPL_PLAN=[^,]*/' + FEAT + '/plan\\.md, '
    + 'FEATURE_DIR=[^,]*/' + FEAT + ', BRANCH=001-demo\\. It said: Copied plan template to [^,]*/' + FEAT + '/plan\\.md\\.$', 'm'));
  assert.match(out, new RegExp('^1\\. \\*\\*Setup\\*\\*: Done by this command, which ran `' + esc(setupLine('setup-tasks')) + '`: FEATURE_DIR=[^,]*/' + FEAT + ', '
    + 'AVAILABLE_DOCS=what the plan phase writes \\(this ran before it\\), TASKS_TEMPLATE=[^,]*/' + FEAT + '/tasks-template\\.md, TASKS_TEMPLATE_CONTENT=at the end of this output\\.$', 'm'));
  // The arrow is in Spec Kit's tasks template: Windows PowerShell writes redirected output in the OEM code page,
  // where it is a control character that breaks the JSON, so the command asks for UTF-8.
  assert.ok(out.endsWith('===== TASKS_TEMPLATE_CONTENT (speckit-tasks) =====\n# Tasks: [FEATURE NAME]\n\n- [ ] T001 Tests \u2192 Models\n'), out.slice(-300));
  assert.ok(!out.includes('\\'), 'a path is written with forward slashes, which Read and Git Bash both take');
  assert.ok(!out.includes('\r'), 'a skill checked out with CRLF is printed with LF');
  assert.ok(!/parse (JSON|FEATURE_DIR)/.test(out), 'the instructions to run and parse are replaced by the result');
  assert.ok(out.indexOf('===== speckit-plan =====') < out.indexOf('===== speckit-tasks ====='), 'in the order they are followed');
  for (const kept of ['2. **Load context**: Read FEATURE_SPEC and the constitution.', '4. **Generate tasks.md**: Use TASKS_TEMPLATE_CONTENT as the structure.', '## User Input', '## Done When']) {
    assert.ok(out.includes(kept), 'kept as the skill wrote it: ' + kept);
  }
  assert.ok(!out.includes('user-invocable'), 'the frontmatter is metadata, not an instruction');
  // A second call copies nothing: setup-plan leaves a plan that is there.
  fs.writeFileSync(path.join(dir, FEAT, 'plan.md'), '# Plan, written\n');
  const again = phase(dir, 'plan');
  assert.match(again.stdout, /It said: Plan already exists at [^,]*plan\.md, skipping template copy\./);
  assert.equal(fs.readFileSync(path.join(dir, FEAT, 'plan.md'), 'utf8'), '# Plan, written\n');
});

test('phase plan: with no hook registered each extension-hook section says so in a line, under the heading the skill refers to', () => {
  for (const extensions of [undefined, 'installed: []\nhooks: {}\n', extensionsYml({ before_plan: [], after_tasks: [] })]) {
    const { dir } = phaseRepo({ setup: false, extensions });
    const r = phase(dir, 'plan');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(!r.stdout.includes(CEREMONY), 'the instructions to check are replaced by the result');
    for (const [skill, key] of [['speckit-plan', 'before_plan'], ['speckit-tasks', 'before_tasks']]) {
      assert.equal(section(r.stdout, skill, '## Pre-Execution Checks'), '## Pre-Execution Checks\n\n' + CHECKED(key) + 'no hook to run.\n');
    }
    assert.equal(section(r.stdout, 'speckit-plan', '## Mandatory Post-Execution Hooks'), '## Mandatory Post-Execution Hooks\n\n' + CHECKED('after_plan') + 'no hook to run.\n');
    assert.ok(!r.stdout.includes('note:'), r.stdout);
  }
});

test("phase plan: an optional hook is named once as the user's to run; a disabled one and one with a condition are left out", () => {
  const { dir } = phaseRepo({ setup: false, extensions: extensionsYml({
    before_plan: [hookEntry('speckit.git.commit'), hookEntry('speckit.off.one', { enabled: false, optional: false }), hookEntry('speckit.when.two', { condition: 'config.x is set', optional: false })],
    after_plan: [hookEntry('speckit.git.commit'), hookEntry('speckit.lint.docs')],
  }) });
  const r = phase(dir, 'plan');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(section(r.stdout, 'speckit-plan', '## Pre-Execution Checks'), '## Pre-Execution Checks\n\n' + CHECKED('before_plan') + 'no mandatory hook. '
    + 'Optional, for the user to run, so print no `## Extension Hooks` block: `/speckit-git-commit`.\n');
  assert.match(section(r.stdout, 'speckit-plan', '## Mandatory Post-Execution Hooks'), /no mandatory hook\. Optional, .*: `\/speckit-git-commit`, `\/speckit-lint-docs`\.\n$/);
  assert.ok(!/speckit-off-one|speckit-when-two/.test(r.stdout), 'Spec Kit filters both out');
});

test('phase plan: a mandatory hook after the phase is named to run, with its own instructions printed once', () => {
  const { dir, write } = phaseRepo({ setup: false, extensions: extensionsYml({ after_plan: [hookEntry('speckit.docs.check', { optional: false })],
    after_tasks: [hookEntry('speckit.docs.check', { optional: false }), hookEntry('speckit.x.bare', { optional: false })] }) });
  write('.claude/skills/speckit-docs-check/SKILL.md', '---\nname: speckit-docs-check\n---\n\n# Check the docs\n\nRun the docs check.\n');
  const r = phase(dir, 'plan');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(section(r.stdout, 'speckit-plan', '## Mandatory Post-Execution Hooks'), '## Mandatory Post-Execution Hooks\n\n' + CHECKED('after_plan')
    + 'before you report, run `/speckit-docs-check` (its instructions are at the end of this output) and wait for it.\n');
  assert.match(section(r.stdout, 'speckit-tasks', '## Mandatory Post-Execution Hooks'), /run `\/speckit-docs-check` \(its instructions are at the end of this output\) and `\/speckit-x-bare` and wait for them\.\n$/);
  assert.ok(r.stdout.endsWith('===== /speckit-docs-check (.claude/skills/speckit-docs-check/SKILL.md) =====\n# Check the docs\n\nRun the docs check.\n'), r.stdout.slice(-200));
  assert.equal(r.stdout.split('# Check the docs').length, 2, 'once, though two sections name it');
});

test('phase plan: a mandatory hook before a phase leaves that setup to the agent, since the hook runs first', () => {
  const { dir } = phaseRepo({ extensions: extensionsYml({ before_plan: [hookEntry('speckit.x.first', { optional: false })] }) });
  const r = phase(dir, 'plan');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(path.join(dir, FEAT, 'plan.md')), 'setup-plan did not run');
  assert.match(section(r.stdout, 'speckit-plan', '## Pre-Execution Checks'), /: run `\/speckit-x-first` now and wait for it before the Outline\.\n$/);
  assert.ok(r.stdout.includes(PLAN_SETUP) && r.stdout.includes(TASKS_SETUP), 'both Setup steps stand as the skills wrote them');
  assert.match(r.stdout, new RegExp('^speckit-team: phase plan: note: `' + esc(setupLine('setup-plan')) + "` was not run \\(a mandatory hook runs before it\\): run it yourself, as speckit-plan's Setup step says\\.$", 'm'));
  assert.match(r.stdout, new RegExp('^speckit-team: phase plan: note: `' + esc(setupLine('setup-tasks')) + "` was not run \\(speckit-plan's setup comes first\\)", 'm'));
});

test('phase plan: a setup script that fails is left to the agent with what it said, and the command still exits 0', () => {
  const { dir, write } = phaseRepo();
  write('.specify/scripts/powershell/setup-plan.ps1', '[Console]::Error.WriteLine("ERROR: Failed to resolve feature paths")\nexit 1\n');
  write('.specify/scripts/bash/setup-plan.sh', 'echo "ERROR: Failed to resolve feature paths" >&2\nexit 1\n');
  const r = phase(dir, 'plan');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(PLAN_SETUP) && r.stdout.includes(TASKS_SETUP));
  assert.match(r.stdout, /note: `[^`]*setup-plan[^`]*` was not run \(it exited 1: ERROR: Failed to resolve feature paths\): run it yourself/);
  // No JSON on stdout is a failure too, not an empty result.
  write('.specify/scripts/powershell/setup-plan.ps1', 'Write-Output "FEATURE_DIR: x"\n');
  write('.specify/scripts/bash/setup-plan.sh', 'echo "FEATURE_DIR: x"\n');
  assert.match(phase(dir, 'plan').stdout, /setup-plan[^`]*` was not run \(it printed no JSON object\)/);
  // A script the skill names that is not there.
  fs.rmSync(path.join(dir, '.specify/scripts'), { recursive: true });
  assert.match(phase(dir, 'plan').stdout, /setup-plan[^`]*` was not run \(\.specify\/scripts\/\S+ is not there\)/);
});

test("phase plan: an extensions.yml in a form the reader does not take leaves the skills' own hook checks standing, and says so", () => {
  const flow = 'hooks: { before_plan: [ { extension: git, command: speckit.git.commit, optional: false } ] }\n';
  const folded = extensionsYml({ before_plan: [hookEntry('speckit.git.commit')] }).replace('prompt: Execute speckit.git.commit?', 'prompt: >\n      Execute it?');
  for (const extensions of [flow, folded]) {
    const { dir } = phaseRepo({ extensions });
    const r = phase(dir, 'plan');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.split(CEREMONY).length, 5, 'the four sections are printed as the skills wrote them');
    assert.match(r.stdout, /^speckit-team: phase plan: note: `\.specify\/extensions\.yml` is in a form this command does not read: check the extension hooks yourself, as each skill says\.$/m);
    assert.ok(!fs.existsSync(path.join(dir, FEAT, 'plan.md')), 'no setup while a hook may have to run before it');
    assert.match(r.stdout, /setup-plan[^`]*` was not run \(its extension hooks could not be checked first\)/);
  }
  // A hook that says neither optional: true nor optional: false leaves its one section standing.
  const { dir } = phaseRepo({ setup: false, extensions: extensionsYml({ after_plan: [hookEntry('speckit.git.commit').filter((l) => !l.includes('optional'))] }) });
  const r = phase(dir, 'plan');
  assert.equal(r.stdout.split(CEREMONY).length, 2, r.stdout);
  assert.ok(section(r.stdout, 'speckit-plan', '## Mandatory Post-Execution Hooks').includes(CEREMONY));
});

test("phase specify <short-name> has Spec Kit's create-new-feature make the directory, the spec and feature.json", () => {
  const { dir } = phaseRepo();
  const r = phase(dir, 'specify', 'add-sum');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^speckit-team: phase specify: speckit-specify, as Spec Kit installed it, with what this command did written in\./);
  assert.equal(fs.readFileSync(path.join(dir, 'specs/002-add-sum/spec.md'), 'utf8'), '# Spec template\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.specify/feature.json'), 'utf8')), { feature_directory: 'specs/002-add-sum' });
  assert.match(r.stdout, /^speckit-team: phase specify: made specs\/002-add-sum with its spec\.md \(the spec template\) and \.specify\/feature\.json, by Spec Kit's `\.specify\/scripts\/\S+create-new-feature\.\S+`: /m);
  assert.match(r.stdout, /BRANCH_NAME=002-add-sum, SPEC_FILE=[^,]*\/specs\/002-add-sum\/spec\.md, FEATURE_NUM=002, DESC=add-sum\. Leave out the skill's steps that make them; no git branch was made\.$/m);
  assert.ok(!r.stdout.includes('To persist'), "the script's shell advice is not passed on");
  assert.ok(r.stdout.includes('3. **Create the spec feature directory**'), 'the skill is printed whole but for what was worked out');
  // Timestamp numbering, as speckit-specify reads it from init-options.json, is passed to the script.
  const stamped = phaseRepo({ options: { feature_numbering: 'timestamp' } });
  assert.match(phase(stamped.dir, 'specify', 'add-sum').stdout, /made specs\/20260101-000000-add-sum /);
  const old = phaseRepo({ options: { feature_numbering: undefined, branch_numbering: 'timestamp' } });
  assert.match(phase(old.dir, 'specify', 'add-sum').stdout, /made specs\/20260101-000000-add-sum /);
});

test('phase specify: a mandatory hook first, or no short name, makes nothing and names the one command that does', () => {
  const { dir, write } = phaseRepo({ extensions: extensionsYml({ before_specify: [hookEntry('speckit.git.feature', { optional: false })], after_specify: [hookEntry('speckit.git.commit')] }) });
  write('.claude/skills/speckit-git-feature/SKILL.md', '---\nname: speckit-git-feature\n---\n\n# Create Feature Branch\n\nRun the branch script.\n');
  const before = fs.readFileSync(path.join(dir, '.specify/feature.json'), 'utf8');
  const r = phase(dir, 'specify', 'add-sum');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'specs')), ['001-demo'], 'nothing made');
  assert.equal(fs.readFileSync(path.join(dir, '.specify/feature.json'), 'utf8'), before);
  const create = WIN ? ".specify/scripts/powershell/create-new-feature.ps1 -Json -ShortName 'add-sum' 'add-sum'" : ".specify/scripts/bash/create-new-feature.sh --json --short-name 'add-sum' 'add-sum'";
  assert.ok(r.stdout.includes("speckit-team: phase specify: not made yet (a mandatory hook runs first): after it, in place of the skill's steps that make the feature directory, its spec.md and .specify/feature.json, run `" + create + '` from the repo root.'), r.stdout.slice(0, 900));
  assert.match(section(r.stdout, 'speckit-specify', '## Pre-Execution Checks'), /: run `\/speckit-git-feature` \(its instructions are at the end of this output\) now and wait for it before the Outline\.\n$/);
  assert.ok(r.stdout.endsWith('===== /speckit-git-feature (.claude/skills/speckit-git-feature/SKILL.md) =====\n# Create Feature Branch\n\nRun the branch script.\n'));
  // No short name: the same line, with the name still to choose.
  const bare = phase(phaseRepo().dir, 'specify');
  assert.equal(bare.status, 0, bare.stdout + bare.stderr);
  assert.match(bare.stdout, /phase specify: not made yet \(no short name was given\): in place of the skill's steps .* run `[^`]*'<short-name>' '<short-name>'` from the repo root\.$/m);
  // With no create-new-feature script the skill's own steps stand.
  const none = phaseRepo();
  fs.rmSync(path.join(none.dir, '.specify/scripts'), { recursive: true });
  const plain = phase(none.dir, 'specify', 'add-sum');
  assert.equal(plain.status, 0, plain.stdout + plain.stderr);
  assert.match(plain.stdout, /phase specify: note: no create-new-feature script under `\.specify\/scripts\/`: make the feature directory as the skill says\.$/m);
});

// 011 FR-025: Spec Kit's Codex integration lays the same skills in .agents/skills (measured on Spec Kit 1.2.5,
// 2026-11-29: the text differs in three frontmatter lines and the command prefix). With the host named, the phase
// text comes from there, or from Claude Code's place in a repository set up for both or for Claude Code alone.
test('011 FR-025: with --host codex, phase reads the skills Spec Kit laid for Codex, then Claude Code\'s, and names the Codex integration when neither is there', () => {
  const hosted = (dir, ...a) => spawnSync(process.execPath, [HOOK, '--host', 'codex', 'phase', ...a], { cwd: dir, encoding: 'utf8', env });
  const moved = phaseRepo();
  fs.mkdirSync(path.join(moved.dir, '.agents'));
  fs.renameSync(path.join(moved.dir, '.claude', 'skills'), path.join(moved.dir, '.agents', 'skills'));
  const plain = phase(moved.dir, 'plan');
  assert.equal(plain.status, 1, 'precondition: Claude Code does not read .agents/skills');
  const r = hosted(moved.dir, 'plan');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^speckit-team: phase plan: speckit-plan, then speckit-tasks, as Spec Kit installed them/);
  assert.match(r.stdout, /\*\*Setup\*\*: Done by this command/);
  // A repository set up for Claude Code alone: the same text, from Claude Code's place.
  const claudeOnly = phaseRepo();
  const viaCodex = hosted(claudeOnly.dir, 'plan');
  const twin = phaseRepo();
  const viaClaude = phase(twin.dir, 'plan');
  assert.equal(viaCodex.status, 0, viaCodex.stdout + viaCodex.stderr);
  // Each repo's own folder is taken out by its unique name with whatever path leads to it: on CI's Windows the hook
  // prints the long form of a temp path the test holds in its short form (runneradmin for RUNNER~1).
  const bare = (out, d) => out.replace(new RegExp(`[^\\s\`'"=(,]*${esc(path.basename(d))}`, 'g'), '<repo>');
  assert.equal(bare(viaCodex.stdout, claudeOnly.dir), bare(viaClaude.stdout, twin.dir));
  assert.match(bare(viaCodex.stdout, claudeOnly.dir), /<repo>/, 'the folder was found in the output, so the comparison is of more than the first line');
  // Both there: the host's own wins.
  const both = phaseRepo();
  both.write('.agents/skills/speckit-analyze/SKILL.md', skillText('speckit-analyze', 'analyze', ['1. From the Codex integration.']));
  both.write('.claude/skills/speckit-analyze/SKILL.md', skillText('speckit-analyze', 'analyze', ['1. From the Claude Code integration.']));
  assert.match(hosted(both.dir, 'analyze').stdout, /From the Codex integration/);
  assert.match(phase(both.dir, 'analyze').stdout, /From the Claude Code integration/);
  // Neither: the refusal names the integration this host needs.
  const none = phaseRepo();
  fs.rmSync(path.join(none.dir, '.claude', 'skills', 'speckit-tasks'), { recursive: true });
  const gone = hosted(none.dir, 'plan');
  assert.equal(gone.status, 1);
  assert.equal(gone.stdout, 'speckit-team: phase: .agents/skills/speckit-tasks/SKILL.md is missing: the repo needs `specify init --here --integration codex`.\n');
});

test('phase refuses, exit 1, what it cannot take: a missing skill, another phase, a short name that is not one', () => {
  const { dir } = phaseRepo();
  for (const [a, why] of [[['build'], /phase: takes `specify \[<short-name>\]`, `plan` or `analyze`, not build\./], [[], /phase: takes /], [['plan', 'x'], /phase: takes /],
    [['specify', '-Number'], /the short name is 2 to 4 words of letters and digits joined by hyphens \(user-auth\), not "-Number"\./],
    [['specify', 'add sum'], /not "add sum"/], [['specify', "a';x"], /the short name is/]]) {
    const r = phase(dir, ...a);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, why);
  }
  assert.deepEqual(fs.readdirSync(path.join(dir, 'specs')), ['001-demo'], 'a refused short name reaches no script');
  fs.rmSync(path.join(dir, '.claude/skills/speckit-tasks'), { recursive: true });
  const gone = phase(dir, 'plan');
  assert.equal(gone.status, 1);
  assert.equal(gone.stdout, 'speckit-team: phase: .claude/skills/speckit-tasks/SKILL.md is missing: the repo needs `specify init --here --integration claude`.\n');
  assert.ok(!fs.existsSync(path.join(dir, FEAT, 'plan.md')), 'nothing ran');
  const outside = phase(repo({ speckit: false }).dir, 'plan');
  assert.equal(outside.status, 1);
  assert.match(outside.stdout, /no \.specify\/ in this repository/);
});

test('phase: instructions too long for one Bash output are named by their path instead of printed', () => {
  const { dir, write } = phaseRepo({ setup: false, extensions: extensionsYml({ after_plan: [hookEntry('speckit.big.one', { optional: false })] }) });
  write('.claude/skills/speckit-big-one/SKILL.md', '# Big\n\n' + 'A long line of instructions.\n'.repeat(1200));
  const r = phase(dir, 'plan');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.length < 30000, r.stdout.length + ' characters: Claude Code saves a Bash output over 30,000 to a file');
  assert.ok(r.stdout.endsWith('===== /speckit-big-one (.claude/skills/speckit-big-one/SKILL.md) =====\nNot printed: it would pass what one Bash output holds. Read `.claude/skills/speckit-big-one/SKILL.md`.\n'), r.stdout.slice(-300));
});

test("phase: the planning agents' scope rule lets the command through", () => {
  const { dir } = phaseRepo();
  for (const [agent, rule, command] of [['architect', ['scope', 'only', 'specs/', 'CLAUDE.md'], 'node "' + HOOK + '" phase plan'],
    ['product-owner', ['scope', 'only', 'specs/', '.specify/feature.json'], 'node "' + HOOK + '" phase specify add-sum']]) {
    const out = run(dir, rule, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, agent_type: agent, agent_id: 'a1' });
    assert.ok(!denied(out), JSON.stringify(out));
  }
});

// ---- The Spec Kit this repository has installed: its real skills, scripts, templates and extension hooks. ----
const POWERSHELL = ['pwsh', 'powershell'].some((p) => spawnSync(p, ['-NoProfile', '-Command', 'exit 0']).status === 0);
const SPEC_KIT = ['.specify/scripts', '.specify/templates', '.specify/extensions', '.specify/extensions.yml', '.specify/init-options.json',
  ...['speckit-specify', 'speckit-plan', 'speckit-tasks', 'speckit-git-feature'].map((s) => '.claude/skills/' + s)];
function installedRepo() {
  const r = repo();
  fs.rmSync(path.join(r.dir, FEAT, 'plan.md')); fs.rmSync(path.join(r.dir, FEAT, 'tasks.md'));
  for (const rel of SPEC_KIT) fs.cpSync(path.join(ROOT, rel), path.join(r.dir, rel), { recursive: true });
  return r;
}
const lf = (text) => text.replace(/\r\n/g, '\n');
const installed = (rel) => lf(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const NO_POWERSHELL = /was not run \(no PowerShell \(pwsh or powershell\) on PATH\)/;

test("phase plan on the installed Spec Kit: the two skills without their hook ceremony, the setup run by Spec Kit's own scripts", () => {
  const { dir } = installedRepo();
  const r = phase(dir, 'plan');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = r.stdout;
  assert.ok(out.length < 30000, out.length + ' characters: Claude Code saves a Bash output over 30,000 to a file');
  for (const gone of ['EXECUTE_COMMAND', CEREMONY, 'user-invocable']) assert.ok(!out.includes(gone), 'worked out, so not printed: ' + gone);
  for (const kept of ['### Phase 0: Outline & Research', '### Checklist Format (REQUIRED)', '- [ ] [TaskID] [P?] [Story?] Description with file path', '## Done When']) {
    assert.ok(out.includes(kept), 'kept as Spec Kit wrote it: ' + kept);
  }
  for (const key of ['before_plan', 'after_plan', 'before_tasks', 'after_tasks']) {
    assert.ok(out.includes(CHECKED(key) + 'no mandatory hook. Optional, for the user to run, so print no `## Extension Hooks` block: `/speckit-git-commit`.'), key);
  }
  const files = installed('.claude/skills/speckit-plan/SKILL.md').length + installed('.claude/skills/speckit-tasks/SKILL.md').length;
  const template = installed('.specify/templates/tasks-template.md');
  if (POWERSHELL) {
    assert.ok(!out.includes('note:'), out.slice(0, 600));
    assert.equal(lf(fs.readFileSync(path.join(dir, FEAT, 'plan.md'), 'utf8')), installed('.specify/templates/plan-template.md'), "Spec Kit's own copy of its plan template");
    assert.match(out, /1\. \*\*Setup\*\*: Done by this command, which ran `\.specify\/scripts\/powershell\/setup-plan\.ps1 -Json`: FEATURE_SPEC=[^,]*\/specs\/001-demo\/spec\.md, IMPL_PLAN=/);
    assert.ok(out.trimEnd().endsWith('===== TASKS_TEMPLATE_CONTENT (speckit-tasks) =====\n' + template.trimEnd()), 'the tasks template, from setup-tasks: ' + out.slice(-200));
    // What the agent reads in place of the two files and the template: 8,276 characters less on 2026-11-29.
    assert.ok(out.length <= files + template.length - 8000, out.length + ' characters printed, against ' + files + ' + ' + template.length + ' read before');
  } else {
    assert.match(out, NO_POWERSHELL);
    assert.ok(out.includes('1. **Setup**: Run `.specify/scripts/powershell/setup-plan.ps1 -Json`'), 'the Setup step stands');
    assert.ok(out.length <= files - 8000, out.length + ' characters printed, against ' + files + ' read before');
  }
});

test("phase specify on the installed Spec Kit: the git extension's mandatory branch hook first, then one command; without it the directory is made", () => {
  const { dir } = installedRepo();
  const r = phase(dir, 'specify', 'add-sum');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = r.stdout;
  assert.ok(out.length < 30000, out.length + ' characters');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'specs')), ['001-demo'], 'the branch hook runs before the directory is numbered');
  assert.ok(out.includes("run `.specify/scripts/powershell/create-new-feature.ps1 -Json -ShortName 'add-sum' 'add-sum'` from the repo root."), out.slice(0, 700));
  assert.match(out, /run `\/speckit-git-feature` \(its instructions are at the end of this output\) now and wait for it before the Outline\./);
  assert.ok(out.includes('create-new-feature-branch.ps1 -Json -ShortName'), "speckit-git-feature's instructions, so no second read");
  for (const gone of ['EXECUTE_COMMAND', CEREMONY]) assert.ok(!out.includes(gone), gone);
  for (const kept of ['# Specification Quality Checklist: [FEATURE NAME]', '### Success Criteria Guidelines', '**LIMIT: Maximum 3 [NEEDS CLARIFICATION] markers total**']) assert.ok(out.includes(kept), kept);
  const files = installed('.claude/skills/speckit-specify/SKILL.md').length + installed('.claude/skills/speckit-git-feature/SKILL.md').length;
  // 4,007 characters less on 2026-11-29.
  assert.ok(out.length <= files - 3800, out.length + ' characters printed, against ' + files + ' in the two files read before');
  // Spec Kit 1.x installs the git extension only on request: without it nothing precedes the directory.
  const plain = installedRepo();
  fs.rmSync(path.join(plain.dir, '.specify/extensions.yml'));
  const made = phase(plain.dir, 'specify', 'add-sum');
  assert.equal(made.status, 0, made.stdout + made.stderr);
  if (POWERSHELL) {
    assert.match(made.stdout, /phase specify: made specs\/002-add-sum with its spec\.md \(the spec template\) and \.specify\/feature\.json/);
    assert.equal(lf(fs.readFileSync(path.join(plain.dir, 'specs/002-add-sum/spec.md'), 'utf8')), installed('.specify/templates/spec-template.md'));
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(plain.dir, '.specify/feature.json'), 'utf8'))), ['feature_directory']);
  } else {
    assert.match(made.stdout, /phase specify: note: `[^`]*create-new-feature[^`]*` was not run \(no PowerShell/);
    assert.deepEqual(fs.readdirSync(path.join(plain.dir, 'specs')), ['001-demo']);
  }
});

// ---- #531: phase analyze, for spec-auditor, which edits nothing and so runs no hook ----
const CHECK = WIN ? '.specify/scripts/powershell/check-prerequisites.ps1 -Json -RequireSpec -RequireTasks -IncludeTasks'
  : '.specify/scripts/bash/check-prerequisites.sh --json --require-spec --require-tasks --include-tasks';
const ANALYZE_SETUP = 'Run `' + CHECK + '` once from repo root and parse JSON for FEATURE_DIR and AVAILABLE_DOCS. Derive absolute paths:';
// speckit-analyze's shape in Spec Kit 1.2.5: the check after the analysis is a numbered ### step, not a ## section.
const ANALYZE = ['---', 'name: "speckit-analyze"', '---', '', '## User Input', '', '$ARGUMENTS', '', ...preChecks('before_analyze'),
  '## Execution Steps', '', '### 1. Initialize Analysis Context', '', ANALYZE_SETUP, '', '- SPEC = FEATURE_DIR/spec.md', '',
  '### 4. Detection Passes', '', '#### A. Duplication Detection', '', '- Identify near-duplicate requirements', '',
  '### 9. Check for extension hooks', '', 'After reporting, check if `.specify/extensions.yml` exists in the project root.',
  '- If it exists, read it and look for entries under the `hooks.after_analyze` key', '- ' + CEREMONY, '',
  '## Operating Principles', '', '- **NEVER modify files** (this is read-only analysis)', ''].join('\n');
function analyzeRepo(extensions) {
  const r = phaseRepo({ extensions });
  r.write('.claude/skills/speckit-analyze/SKILL.md', ANALYZE);
  r.write(FEAT + '/plan.md', '# Plan\n'); r.write(FEAT + '/tasks.md', '- [ ] T001 write test\n');
  r.write('.specify/scripts/powershell/check-prerequisites.ps1', ['param([switch]$Json, [switch]$RequireSpec, [switch]$RequireTasks, [switch]$IncludeTasks)', PS_DIR,
    "if (-not ($RequireSpec -and $RequireTasks -and $IncludeTasks)) { [Console]::Error.WriteLine('ERROR: flags'); exit 1 }",
    "[PSCustomObject]@{ FEATURE_DIR = $dir; AVAILABLE_DOCS = @('research.md', 'tasks.md') } | ConvertTo-Json -Compress"].join('\n') + '\n');
  r.write('.specify/scripts/bash/check-prerequisites.sh', ['#!/usr/bin/env bash', SH_DIR,
    '[ "$*" = "--json --require-spec --require-tasks --include-tasks" ] || { echo "ERROR: flags" >&2; exit 1; }',
    'printf \'{"FEATURE_DIR":"%s","AVAILABLE_DOCS":["research.md","tasks.md"]}\\n\' "$dir"'].join('\n') + '\n');
  return r;
}

test("#531: phase analyze prints speckit-analyze with the feature found by Spec Kit's own script and both hook checks made", () => {
  const { dir } = analyzeRepo(extensionsYml({ before_analyze: [hookEntry('speckit.git.commit')], after_analyze: [hookEntry('speckit.git.commit')] }));
  const r = phase(dir, 'analyze');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = r.stdout;
  assert.match(out, /^speckit-team: phase analyze: speckit-analyze, as Spec Kit installed it, with what this command did written in\./);
  assert.ok(!out.includes(CEREMONY), 'both checks are worked out, the ### step too');
  assert.match(out, new RegExp('^Done by this command, which ran `' + esc(CHECK) + '`: FEATURE_DIR=[^,]*/' + FEAT + ', AVAILABLE_DOCS=\\["research\\.md","tasks\\.md"\\]\\.$', 'm'));
  // The auditor edits nothing, so it runs no hook, and its report says nothing of an optional one (#511).
  const said = CHECKED('before_analyze') + 'no mandatory hook. Print no `## Extension Hooks` block and no line about hooks.';
  assert.ok(out.includes('## Pre-Execution Checks\n\n' + said + '\n'), out.slice(0, 900));
  assert.ok(out.includes('### 9. Check for extension hooks\n\n' + CHECKED('after_analyze') + 'no mandatory hook. Print no `## Extension Hooks` block and no line about hooks.\n'), out);
  assert.ok(!out.includes('speckit-git-commit'), 'an optional hook is not named to an agent that would then report it');
  for (const kept of ['#### A. Duplication Detection', '- SPEC = FEATURE_DIR/spec.md', '- **NEVER modify files** (this is read-only analysis)']) assert.ok(out.includes(kept), kept);
});

test('#531: phase analyze names a mandatory hook as not run, prints no instructions for it, and still runs the setup', () => {
  const { dir, write } = analyzeRepo(extensionsYml({ before_analyze: [hookEntry('speckit.x.first', { optional: false })], after_analyze: [hookEntry('speckit.x.last', { optional: false }), hookEntry('speckit.git.commit')] }));
  write('.claude/skills/speckit-x-first/SKILL.md', '# First\n\nRun it.\n');
  const r = phase(dir, 'analyze');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(CHECKED('before_analyze') + 'mandatory, and not yours to run, since you edit nothing: list `/speckit-x-first` in your report as one line, not run.\n'), r.stdout.slice(0, 900));
  assert.ok(r.stdout.includes(CHECKED('after_analyze') + 'mandatory, and not yours to run, since you edit nothing: list `/speckit-x-last` in your report as one line, not run.\n'), r.stdout);
  assert.ok(!r.stdout.includes('# First'), 'no instructions for a hook that is not run');
  assert.match(r.stdout, /Done by this command, which ran `[^`]*check-prerequisites/, 'no hook runs first, so nothing holds the setup back');
  assert.ok(!r.stdout.includes('note:'), r.stdout.slice(0, 500));
});

test('#531: phase analyze on the installed Spec Kit keeps every detection pass and drops the hook ceremony', () => {
  const { dir, write } = installedRepo();
  fs.cpSync(path.join(ROOT, '.claude/skills/speckit-analyze'), path.join(dir, '.claude/skills/speckit-analyze'), { recursive: true });
  write(FEAT + '/plan.md', '# Plan\n'); write(FEAT + '/tasks.md', '- [ ] T001 write test\n');
  const r = phase(dir, 'analyze');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = r.stdout;
  for (const gone of ['EXECUTE_COMMAND', CEREMONY, 'speckit-git-commit']) assert.ok(!out.includes(gone), 'worked out, so not printed: ' + gone);
  for (const kept of ['#### A. Duplication Detection', '#### B. Ambiguity Detection', '#### C. Underspecification', '#### D. Constitution Alignment', '#### E. Coverage Gaps', '#### F. Inconsistency',
    '### 5. Severity Assignment', '### 6. Produce Compact Analysis Report', '**STRICTLY READ-ONLY**']) assert.ok(out.includes(kept), 'kept as Spec Kit wrote it: ' + kept);
  for (const key of ['before_analyze', 'after_analyze']) assert.ok(out.includes(CHECKED(key) + 'no mandatory hook. Print no `## Extension Hooks` block and no line about hooks.'), key);
  const whole = installed('.claude/skills/speckit-analyze/SKILL.md').length;
  if (POWERSHELL) {
    assert.ok(!out.includes('note:'), out.slice(0, 600));
    assert.match(out, /Done by this command, which ran `\.specify\/scripts\/powershell\/check-prerequisites\.ps1 -Json -RequireSpec -RequireTasks -IncludeTasks`: FEATURE_DIR=[^,]*\/specs\/001-demo, AVAILABLE_DOCS=\[/);
  } else {
    assert.match(out, NO_POWERSHELL);
  }
  // 3,977 characters less than the preloaded file in this checkout on 2026-11-29.
  assert.ok(out.length <= whole - 3500, out.length + ' characters printed, against ' + whole + ' preloaded before');
});
