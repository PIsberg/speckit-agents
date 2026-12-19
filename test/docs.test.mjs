// Run: npm test (or node tools/test.mjs test/docs.test.mjs)
// The docs an agent reads here point into each other: the README into docs/, docs/ back into the
// README, CLAUDE.md into both. A moved or renamed heading breaks such a link without a word, and the
// reader lands at the top of a 100 KB file. Every relative link must name a file that exists and, with
// an anchor, a heading in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// docs/ and its subject folders (docs/architecture/), not docs/media/, which holds recordings and a demo feature.
const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? (e.name === 'media' ? [] : walk(`${dir}/${e.name}`)) : e.name.endsWith('.md') ? [`${dir}/${e.name}`] : []));
const DOCS = ['README.md', 'CLAUDE.md', ...walk('docs')];
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
// The files a doc links to, relative to the repository, without their anchors.
const linked = (doc) => new Set([...read(doc).replace(/```[\s\S]*?```/g, '').matchAll(/\]\(([^)\s#]+)(#[^)\s]*)?\)/g)]
  .filter(([, t]) => !/^(https?:|mailto:)/.test(t)).map(([, t]) => path.posix.normalize(path.posix.join(path.posix.dirname(doc), t))));

// GitHub's heading anchors: lower case, punctuation but - and _ dropped, each space a hyphen.
const slug = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N}\- _]/gu, '').replace(/ /g, '-');
function anchors(file) {
  let fence = false;
  const out = new Set();
  for (const line of fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n')) {
    if (/^```/.test(line)) fence = !fence;
    const m = !fence && /^#{1,6} (.+)$/.exec(line);
    if (m) out.add(slug(m[1]));
  }
  return out;
}

// Recordings the README embeds that were never made, each with its issue. Once one exists, its entry
// must go, so the list cannot hide a file that went missing later.
const NOT_RECORDED = {};

test('every relative link in README.md, CLAUDE.md and docs/ names a file that exists, and a heading in it', () => {
  for (const [file, issue] of Object.entries(NOT_RECORDED)) {
    assert.ok(!fs.existsSync(path.join(ROOT, file)), `${file} exists now: remove it from NOT_RECORDED (${issue})`);
  }
  const broken = [];
  let checked = 0;
  for (const doc of DOCS) {
    const text = fs.readFileSync(path.join(ROOT, doc), 'utf8').replace(/```[\s\S]*?```/g, '');
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:)/.test(target)) continue;
      const [rel, anchor] = target.split('#');
      const file = rel ? path.posix.normalize(path.posix.join(path.posix.dirname(doc), rel)) : doc;
      checked++;
      if (file in NOT_RECORDED) continue;
      if (!fs.existsSync(path.join(ROOT, file))) { broken.push(`${doc}: ${target} (no file ${file})`); continue; }
      if (anchor && file.endsWith('.md') && !anchors(file).has(anchor)) broken.push(`${doc}: ${target} (no heading #${anchor} in ${file})`);
    }
  }
  assert.ok(checked > 100, `only ${checked} links found: the pattern no longer matches the docs`);
  assert.deepEqual(broken, []);
});

// CLAUDE.md loads into every session here, so it stays an index: one line per subject, each subject in its own
// file under docs/. A subject pasted back into it, or a doc it does not point to, fails here.
test('CLAUDE.md is an index: short, and it links every file in docs/', () => {
  const index = read('CLAUDE.md');
  const own = index.split('<!-- SPECKIT START -->')[0];
  assert.ok(own.split('\n').length <= 80, `CLAUDE.md has ${own.split('\n').length} lines before Spec Kit's block; the subjects belong in docs/`);
  const links = linked('CLAUDE.md');
  const missing = fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => /\.(md|html)$/.test(f)).map((f) => `docs/${f}`).filter((f) => !links.has(f));
  assert.deepEqual(missing, [], 'docs CLAUDE.md does not link');
  for (const f of ['README.md', 'docs/HARNESS.md', 'docs/TESTING.md', 'docs/GLOSSARY.md', 'docs/CAPABILITIES.md', 'docs/INVARIANTS.md']) assert.ok(links.has(f), `CLAUDE.md links ${f}`);
});

test('docs/architecture.md is an index of docs/architecture/: it links every file there and holds no subject itself', () => {
  const subjects = fs.readdirSync(path.join(ROOT, 'docs/architecture')).filter((f) => f.endsWith('.md')).map((f) => `docs/architecture/${f}`);
  assert.ok(subjects.length >= 4, `only ${subjects.length} subjects in docs/architecture/`);
  const links = linked('docs/architecture.md');
  assert.deepEqual(subjects.filter((f) => !links.has(f)), [], 'subjects docs/architecture.md does not link');
  assert.doesNotMatch(read('docs/architecture.md'), /^##+ /m, 'a section in the index is a subject that belongs in docs/architecture/');
});

// The table said eight roles while agents/ held nine, and nothing noticed (load-tester was missing).
test("docs/architecture/pipeline.md's role table gives every agent, with its shipped color and model", () => {
  const rows = new Map([...read('docs/architecture/pipeline.md').matchAll(/^\| \[`([a-z-]+)`\]\(\.\.\/\.\.\/agents\/\1\.md\) \| (\w+) \| (\w+) \|/gm)]
    .map(([, role, color, model]) => [role, `${color} ${model}`]));
  const agents = new Map(fs.readdirSync(path.join(ROOT, 'agents')).filter((f) => f.endsWith('.md')).map((f) => {
    const t = read(`agents/${f}`);
    return [f.slice(0, -3), `${/^color: (\w+)/m.exec(t)[1]} ${/^model: (\w+)/m.exec(t)[1]}`];
  }));
  assert.deepEqual(Object.fromEntries([...rows].sort()), Object.fromEntries([...agents].sort()));
});

// CLAUDE.md and the README's layout table each listed the hook's modes, and both had fallen behind the script.
test('docs/CAPABILITIES.md names every mode the hook runs, and no other', () => {
  const modes = [...new Set([...read('hooks/speckit-team.mjs').matchAll(/mode === '(\w+)'/g)].map((m) => m[1]))].sort();
  const section = read('docs/CAPABILITIES.md').split(/^## /m).find((s) => s.startsWith('Hook modes'));
  assert.ok(section, 'docs/CAPABILITIES.md has a "Hook modes" section');
  const listed = [...new Set([...section.matchAll(/^\| `(\w+)/gm)].map((m) => m[1]))].sort();
  assert.deepEqual(listed, modes);
});

// The license is stated in five files, and GitHub reads only LICENSE. A workflow badge whose file was renamed
// shows "no status" or a broken image, and nothing else notices.
test('LICENSE, the manifests and the README all say MIT, and every workflow badge names a workflow', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')), 'the repository has a LICENSE file');
  const license = read('LICENSE');
  assert.match(license, /^MIT License\n\nCopyright \(c\) \d{4} \S/);
  assert.match(license, /Permission is hereby granted, free of charge[\s\S]*THE SOFTWARE IS PROVIDED "AS IS"/);
  assert.equal(JSON.parse(read('package.json')).license, 'MIT', 'package.json');
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].license, 'MIT', 'package-lock.json');
  assert.equal(JSON.parse(read('mods/speckit-board/.claude-plugin/plugin.json')).license, 'MIT', "the board mod's plugin.json");
  const readme = read('README.md');
  assert.match(readme, /\[!\[License: MIT\]\(https:\/\/img\.shields\.io\/badge\/License-MIT-[^)]+\)\]\(LICENSE\)/, 'the README badge links LICENSE');
  const badges = [...readme.matchAll(/actions\/workflows\/([\w.-]+)\/badge\.svg/g)].map(([, f]) => f);
  assert.ok(badges.length >= 2, `only ${badges.length} workflow badges found in the README`);
  assert.deepEqual(badges.filter((f) => !fs.existsSync(path.join(ROOT, '.github', 'workflows', f))), [], 'badges of workflows that do not exist');
});
