// speckit-agents: managed by install.mjs. Edit the source repo and reinstall, not this copy.
// The drift check: finished test tasks against the tests as they are now, with no model. Run on every
// feature by `node tools/drift.mjs`, and on the active feature by speckit-team.mjs beside it when
// spec-gatekeeper reports APPROVED (#228). Node standard library only, like the hook.
//
// A ticked task in specs/<feature>/tasks.md that names a test file and cites requirement IDs (FR-001)
// drifted when that file is gone, or when none of its test files holds a cited ID any more:
// test-writer puts each ID in a test's name or a comment. Its test files are those it names and those that came with its
// tick (#606; in a shallow clone, where those cannot be told, the ID is reported as unchecked). Only a task that says it writes tests, before
// the first file it names, counts; a docs task that names a test file to point at it does not. Success
// criteria (SC-) are not promised there and are not looked for. In a git repo a path git never tracked is an example input or a path
// inside a subproject, not a file the task built, and is skipped; in a shallow clone, where that cannot be told, the
// task is reported as unchecked (#572). An ID is matched as text, line by line: a line
// that names a feature by its number (`009 T010 FR-008 ...`, `specs/009-x`) holds the ID for that
// feature only, and a line naming no feature holds it for any (#212). So in tests that name no feature,
// the same ID of another feature in the same file still hides drift: a pass is not proof. The drift report of
// google/elephant-goldfish-model (docs/designs/drift_report.md) compares specs with code the same way.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// The hook's test lanes decide what a test file is with these and .specify/test-paths; held equal to
// the hook's by test/drift.test.mjs.
const TEST_PATTERNS = [
  /(^|\/)(test|tests|__tests__|testing|testdata|test-data|fixtures|e2e|spec)\//i,
  /(^|\/)src\/(it|integrationTest|testFixtures)\//,
  /(^|\/)test_[^/]*\.py$/,
  /_test\.(go|py|rs|exs|dart|c|cc|cpp)$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(Test|Tests|IT|Spec)\.(java|kt|kts|groovy|scala|cs)$/,
  /_spec\.rb$/,
  /Tests?\.swift$/,
];
const TASK = /^\s*[-*]\s+\[([ xX])\]\s+(T\d+)\b/;
// A requirement ID: any number of digits and an optional letter for a sub-requirement (FR-001, FR-1001, FR-001a; #371).
const IDS = /\bFR-\d+[a-z]?\b/g;
const HAS_ID = /\bFR-\d+[a-z]?\b/;
// What spec.md defines as a requirement (#371): the ID in bold, its colon outside or inside (`**FR-001**:`,
// `**FR-001:**`), or a list item that opens with the ID and a colon (`- FR-001: ...`, `1. FR-001: ...`).
const DEFINED = [/\*\*(FR-\d+[a-z]?):?\*\*/g, /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(FR-\d+[a-z]?)[ \t]*:/gm];
// A repo-relative path with a directory and an extension, as tasks name files.
const PATHS = /[\w.@-]+(?:\/[\w.@-]+)+\.\w+/g;
// A test task says so in its opening words, before the first file it names, parenthesis or colon
// ("Tests in `test/x.test.mjs`", "Contract test for ... in"); a docs or measurement task names test
// files only to point at them ("Docs in the same change (FR-014): ... held by `test/x.test.mjs`").
const writesTests = (text) => /\btests?\b/i.test(text.split(/[(:]/)[0].split(PATHS)[0]);

const readOr = (f, d) => { try { return fs.readFileSync(f, 'utf8'); } catch { return d; } };

// A `!` line takes the paths it matches out, after every pattern that adds (#372), as in the hook. A line that is no
// regex is the hook's to report; here it is skipped.
function testPatterns(repo) {
  const add = [...TEST_PATTERNS]; const drop = [];
  for (const l of readOr(path.join(repo, '.specify', 'test-paths'), '').split(/\r?\n/).map((x) => x.trim())) {
    if (!l || l.startsWith('#')) continue;
    const src = l.startsWith('!') ? l.slice(1).trim() : l;
    try { if (src) (l.startsWith('!') ? drop : add).push(new RegExp(src)); } catch { /* the hook names it */ }
  }
  return (rel) => add.some((re) => re.test(rel)) && !drop.some((re) => re.test(rel));
}

// Each task with the lines that continue it, up to the next task, heading or blank line.
function tasksOf(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = TASK.exec(line);
    if (m) out.push({ id: m[2], done: m[1] !== ' ', text: line });
    else if (!line.trim() || /^#/.test(line)) out.push(null);
    else if (out.at(-1)) out.at(-1).text += `\n${line}`;
  }
  return out.filter(Boolean);
}

// Every feature under specs/, or with `feature` (a repo-relative directory such as specs/001-sum) that one
// feature alone, wherever it is; then specs/ need not exist, and a feature without tasks.md checks nothing.
export function drift(repo, { feature: only = null, spec = false, testFirst = false } = {}) {
  const specs = path.join(repo, 'specs');
  const hasSpecs = fs.existsSync(specs);
  if (!only && !hasSpecs) throw new Error(`no specs/ in ${repo}`);
  const dirs = only ? [only.replace(/\\/g, '/').replace(/\/+$/, '')]
    : fs.readdirSync(specs).sort().map((f) => `specs/${f}`);
  const isTest = testPatterns(repo);
  const taskText = new Map(dirs.map((dir) => [dir, readOr(path.join(repo, `${dir}/tasks.md`), null)]));
  // #342: every test path a finished test task names that is not on disk, asked of git in one call, not one each.
  const missing = [...new Set([...taskText.values()].filter((t) => t !== null)
    .flatMap((text) => tasksOf(text).filter((t) => t.done && writesTests(t.text)).flatMap((t) => t.text.match(PATHS) ?? []))
    .filter((rel) => isTest(rel) && !fs.existsSync(path.join(repo, rel))))];
  const everTracked = trackedOf(repo, missing);
  // Outside a git repo every missing path counts, since nothing tells a built file from an example.
  const tracked = (rel) => !everTracked || everTracked.seen.has(rel);
  // #572: a shallow clone lacks the history before its boundary, so a test file deleted before it looks never
  // committed. Nothing there tells it from an example input, so such a path leaves its task unchecked, not passed.
  const shallow = everTracked?.shallow === true;
  const problems = []; const unchecked = []; let features = 0; let tasks = 0;
  // A feature's number is its folder's leading digits. A line names one when that number stands alone,
  // once requirement and story IDs (FR-001, SC-006, US3-1) are taken out: FR-001 does not name 001.
  const number = (f) => /^(\d+)-/.exec(f)?.[1] ?? null;
  const known = [...new Set([...(hasSpecs ? fs.readdirSync(specs) : []), ...dirs.map((d) => path.posix.basename(d))].map(number).filter(Boolean))];
  // #333: one RegExp per feature number, compiled once rather than once per line read.
  const knownRe = known.map((n) => [n, new RegExp(`(?<![\\w.])${n}(?!\\d)`)]);
  const namedIn = (line) => {
    const bare = line.replace(/\b[A-Z]{1,4}\d*-\d+[a-z]?(?:-\d+)?\b/g, ' ');
    return knownRe.filter(([, re]) => re.test(bare)).map(([n]) => n);
  };
  for (const dir of dirs) {
    const feature = path.posix.basename(dir);
    const file = `${dir}/tasks.md`;
    const text = taskText.get(dir);
    if (text === null) continue;
    features++;
    // #543: a task line whose ID has anything after its digits (T026b) is no task to TASK, here or in the hook's
    // readers: it would be read as more text of the task before it, and its "No test:" would excuse that task's IDs.
    for (const line of text.split(/\r?\n/)) {
      const odd = /^\s*[-*]\s+\[[ xX]\]\s+(T\d+[A-Za-z_]\w*)/.exec(line)?.[1];
      if (odd) problems.push(`${file} ${odd}: a task ID is T and digits only; this line is read as part of the task before it, by every check. Give it a number of its own.`);
    }
    // #299: an ID any task of the feature excuses is owed by no test task of it, as at spec level.
    const all = tasksOf(text);
    const excused = new Set(all.flatMap((t) => [...excusedBy(t.text)]));
    for (const t of all.filter((x) => x.done && writesTests(x.text))) {
      const named = [...new Set(t.text.match(PATHS) ?? [])].filter(isTest);
      const tests = named.filter((rel) => fs.existsSync(path.join(repo, rel)) || tracked(rel));
      const ids = [...new Set(t.text.match(IDS) ?? [])].filter((id) => !excused.has(id));
      // Only a task the check would read: one with IDs left to hold, as below.
      if (shallow && ids.length) {
        for (const rel of named.filter((x) => !tests.includes(x))) {
          unchecked.push(`${file} ${t.id}: can't tell whether ${rel} was ever committed: shallow clone, whose history stops at its boundary; run git fetch --unshallow to check it`);
        }
      }
      if (!tests.length || !ids.length) continue;
      tasks++;
      const present = tests.filter((rel) => fs.existsSync(path.join(repo, rel)));
      for (const rel of tests) if (!present.includes(rel)) problems.push(`${file} ${t.id}: ${rel} is gone`);
      if (!present.length) continue;
      const held = present.map((rel) => readOr(path.join(repo, rel), '')).join('\n');
      const heldLines = held.split(/\r?\n/);
      // #606: read only for an ID the named files do not hold for this feature, once per task.
      let tick = null;
      const tickOf = () => {
        if (!tick) {
          const w = tickedWith(repo, file, t.id, isTest);
          const files = w.files.filter((rel) => !present.includes(rel));
          tick = { ...w, files, lines: files.map((rel) => readOr(path.join(repo, rel), '')).join('\n').split(/\r?\n/) };
        }
        return tick;
      };
      const forFeature = (l) => { const named = namedIn(l); return !named.length || named.includes(number(feature)); };
      for (const id of ids) {
        const idRe = new RegExp(`\\b${id}\\b`);
        let holding = heldLines.filter((l) => idRe.test(l));
        if (holding.some(forFeature)) continue;
        // Another feature's line with the same ID number in a named file does not stand in the way of the tick's files.
        const more = tickOf();
        holding = [...holding, ...more.lines.filter((l) => idRe.test(l))];
        if (holding.some(forFeature)) continue;
        if (more.shallow) {
          unchecked.push(`${file} ${t.id}: can't tell which test files came with its tick, so whether one holds ${id}: shallow clone, whose history stops at its boundary; run git fetch --unshallow to check it`);
          continue;
        }
        const nor = more.files.length ? `, nor in ${more.files.join(', ')}, ${more.committed ? 'committed with its tick' : 'changed with its uncommitted tick'}` : '';
        problems.push(holding.length ? `${file} ${t.id}: ${id} is in none of ${present.join(', ')}${nor && `${nor},`} for ${feature} (only on lines naming another feature)`
          : `${file} ${t.id}: ${id} is in none of ${present.join(', ')}${nor}`);
      }
    }
  }
  if (spec) {
    for (const dir of dirs) {
      const s = specDrift(repo, dir, { isTest, namedIn, number });
      problems.push(...s.problems);
      if (s.unchecked) unchecked.push(s.unchecked);
    }
  }
  // One feature's commits: the check needs a feature to know where its history starts (#580).
  if (testFirst && only) {
    const order = commitOrder(repo, dirs[0], isTest);
    if (order.unchecked) unchecked.push(order.unchecked); else problems.push(...order.problems);
  }
  return { features, tasks, problems, unchecked };
}

// #486: Constitutional Principle I (Test-First) in git history: when the feature's commits (#580: from the commit that
// added its spec.md) modify production files, a test-only commit must precede the first non-stub production commit.
const NON_PROD = /^(\.specify|specs|\.claude|\.github)\/|\.(md|mdx|markdown|rst|adoc|asciidoc)$|^docs\/.*\.txt$|(?:^|\/)(README|CHANGELOG|CHANGES|HISTORY|NEWS|LICENSE|NOTICE|AUTHORS|CONTRIBUTING|COPYING)\.txt$|^\.(gitattributes|gitignore|pre-commit-config\.yaml|gitlab-ci\.yml)$/i;
// A stub: commit is no production code when every code line it adds is a not-implemented signal, an opening or closing
// brace, or a declaration with no runtime body. In a TypeScript file that is a type or interface, a declare line, or a
// property or method signature (#581): a stub pass that only declares types cannot carry the signal, as feature 013's
// `stub: T001` (types/index.d.ts only) showed. In any file (#606) it is an import, package, using, namespace or mod line,
// an annotation or attribute, a type's or a function's header, a member that leads with an access modifier and has no
// value and no body (a field, a header whose brace is on the next line), a val, var or let with a type and no value, a
// C# auto-property, or, outside JavaScript and TypeScript, where a line of that shape is a call, a signature with no
// body, as a Java, Kotlin, C#, Python, Go or Rust stub pass writes them. A signature or a signal over several lines is
// read as one line: a line that ends with ( or , inside its parentheses is joined with the next ones until they close
// (at most 8 lines, never past a line that opens a block, and a parenthesis in a double-quoted string is not counted).
// Runtime code, in any file, still counts. A member that only the type around it tells from code is read by that type's
// body (#608, BODIES below), also when the type was there before the commit (#610). An enum member may have a literal
// value or literal arguments (#610). Not read as a stub: a field with a value, or an enum member with a computed one.
// Paths as they are, where git would quote one that is not ASCII ("src/b\303\244gs.go"), which names no file.
const PLAIN_PATHS = ['-c', 'core.quotePath=false'];
const TS_FILE = /\.[cm]?tsx?$/;
const JS_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION = [
  /^(export\s+)?(default\s+)?(declare\s+)?(type|interface)\s+[\w$]/,
  /^(export\s+)?declare\s/,
  /^(readonly\s+)?['"\w$]+\??\s*:\s*[^=()]+[;,]?$/,
  /^['"\w$]+\??\s*\([^)]*\)\s*:\s*[^={}]+;?$/,
];
// The signal each language's stub pass throws, raises or panics with: "not implemented" (also "not yet implemented",
// NotImplementedError, NotImplementedException, unimplemented!()), Kotlin's TODO(), Rust's todo!() and Java's
// UnsupportedOperationException.
const SIGNAL = [/not[\s_-]*(yet[\s_-]*)?implemented|unimplemented/i, /\bTODO\s*\(|\btodo!\s*\(|\bUnsupportedOperationException\b/];
const MODIFIERS = '(?:(?:public|private|protected|internal|export|default|abstract|final|sealed|static|open|data|partial|inner|async|override|pub(?:\\([\\w:]+\\))?)\\s+)*';
const ANY_DECLARATION = [
  /^(pub(\([\w:]+\))?\s+)?(package|import|using|use|namespace|module|mod)\s+[^=()]*;?$/,
  // One character class, no nested quantifier: a Go import block, linear on any input (CodeQL js/redos, #606).
  /^import\s*\([\s\w"./;-]*\)$/,
  /^from\s+[\w.]+\s+import\s+[^=]*$/,
  // Go: `type Size int`, `type Option func(*Bag) error`.
  /^type\s+\w+(\[[^=]*\])?\s+[^={]+$/,
  /^(@[\w.]+|\[[\w.]+)(\(.*\))?\]?$/,
  new RegExp(`^${MODIFIERS}(class|interface|enum|record|struct|trait|object|impl)\\s+[\\w$][^=;]*;?$`),
  /^(async\s+)?def\s+\w+\s*\(.*\)\s*(->\s*[^:]+)?:$/,
  // A Python class whose header has a keyword (`metaclass=ABCMeta`), which the pattern above refuses for its =.
  /^class\s+\w+\s*\([^()]*\):$/,
  new RegExp(`^${MODIFIERS}(fun|func|fn)\\s+[\\w$<>.]+\\s*\\([^=]*\\)(\\s*(:|->)\\s*[^={]+)?;?$`),
  // A member that leads with an access modifier: no statement of any language starts that way.
  /^(?=(?:public|private|protected|internal|static|final|abstract|override|virtual|sealed|readonly)\s)([\w$<>[\]?,.@]+\s+)+[\w$]+(\s*\([^=]*\)(\s*throws\s+[\w.,\s]+)?)?;?$/,
  new RegExp(`^${MODIFIERS}(lateinit\\s+)?(val|var|let)\\s+[\\w$]+\\s*:\\s*[^=(){}\\s][^=(){}]*;?$`),
  /^[\w$<>[\]?,.\s]+\{\s*(?:(?:(?:public|private|protected|internal)\s+)?(?:get|set|init);\s*)+\}$/,
];
// A signature with no body and no modifier (`int size(List<String> bags);`). In JavaScript and TypeScript, which have
// none in that form, the same shape is a call (`void launch(1);`, `export default createApp(config);`).
const SIGNATURE = /^(?!(return|throw|new|await|yield|else|case|do|delete|typeof|goto|puts|print|echo|raise|assert|not)\b)([\w$<>[\]?,.@]+\s+)+[\w$]+\s*\([^=]*\)\s*(throws\s+[\w.,\s]+)?;$/;
// #608: the type bodies whose members look like code outside them (`width: w,` is a line of a Rust struct literal,
// `launch(x)` a call in Go, `SMALL,` an array element): the files, the line that opens the body, without its brace, and
// the members. nested is the body an opening line inside this one starts when it opens no type of its own (the fields of
// a Rust enum's variant), where header, when the body has one, is what that line must look like. value: no type but a
// literal, whose lines are no members. The first entry that fits is taken.
const RUST_PUB = '(?:pub(?:\\([\\w:]+\\))?\\s+)?';
const RUST_FIELDS = { file: /\.rs$/, opens: new RegExp(`^${RUST_PUB}(struct|union)\\s[^;]*$`), member: new RegExp(`^${RUST_PUB}(r#)?\\w+\\s*:.+$`) };
// A literal assigned, returned or exported in TypeScript: its `width: 55,` has the shape of a type's property (#581).
const TS_VALUE = { file: TS_FILE, opens: /^(?!(export\s+)?(declare\s+)?type\s).*(=|=>\s*\(|\breturn|\bdefault)$/, value: true };
TS_VALUE.nested = TS_VALUE;
const ENUM = new RegExp(`^${MODIFIERS}((declare|const)\\s+)*enum\\s+[\\w$][^=;]*$`);
// #610: what an enum member may be set to: a string (a template with nothing in it), a number or a shifted one. A name
// or a call is computed, and stays code.
const LITERAL = `(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`[^\`$\\\\]*\`|[-~]?\\d[\\w.]*(?:\\s*<<\\s*\\d+)?)`;
const constants = (set) => `[\\w$]+${set}(?:\\s*,\\s*[\\w$]+${set})*\\s*[,;]?`;
const WITH_VALUE = constants(`(?:\\s*=\\s*${LITERAL})?`);
const WITH_ARGS = constants(`(?:\\s*\\(\\s*(?:${LITERAL}(?:\\s*,\\s*${LITERAL})*)?\\s*\\))?`);
const PY_MEMBER = 'pass|\\.\\.\\.|(?!(?:else|try|finally)\\b)\\w+\\s*:\\s*[^=()]+';
// A Go block in parentheses, whose lines are read one by one: the only ones that hold no code.
const GO_BLOCK = /^(import|const)\s*\($/;
const BODIES = [
  { file: /\.go$/, opens: /\bstruct$/, member: /^[\w.*,[\]{}<>\s-]+(\bfunc\s*\([^=]*)?(`[^`]*`|"[^"]*")?$/ },
  { file: /\.go$/, opens: /\binterface$/, member: /^(\w+\s*\([^=]*|[\w.*~|[\],\s]+)$/ },
  RUST_FIELDS,
  { file: /\.go$/, opens: /^import\s*\($/, member: /^([\w.]+\s+)?("[^"\s]*"|`[^`\s]*`)$/ },
  // A const block that enumerates: iota, the bare names that repeat it, and a literal of a named type. A value with no
  // type (`Rate = 0.25`) names a number the code works with, not a member.
  { file: /\.go$/, opens: /^const\s*\($/, member: new RegExp(`^(?:\\w+|\\w+(?:\\s+[\\w.]+)?\\s*=[\\d\\s<+*()-]*\\biota\\b[\\d\\s<+*()-]*|\\w+\\s+[\\w.]+\\s*=\\s*${LITERAL})$`) },
  { file: /\.rs$/, opens: new RegExp(`^${RUST_PUB}enum\\s[^;]*$`), member: new RegExp(`^\\w+\\s*(\\([^=]*\\)|\\{[^=]*\\}|=\\s*${LITERAL})?,?$`), nested: RUST_FIELDS },
  { file: /\.py$/, opens: /^class\s.*[(,]\s*([\w.]+\.)?(Enum|IntEnum|StrEnum|Flag|IntFlag)\s*[,)]/, member: new RegExp(`^(?:${PY_MEMBER}|\\w+\\s*=\\s*(?:${LITERAL}|(?:enum\\.)?auto\\(\\)))$`) },
  // A Protocol's or an abstract class's method has no body to signal from: its three dots are one, on the def's line or under it.
  { file: /\.py$/, opens: /^class\s.*[(,]\s*(metaclass\s*=\s*)?([\w.]+\.)?(Protocol|ABC|ABCMeta)\s*[[,)]/, member: new RegExp(`^(?:${PY_MEMBER}|(?:async\\s+)?def\\s+\\w+\\s*\\(.*\\)\\s*(?:->\\s*[^:]+)?:\\s*\\.\\.\\.)$`),
    nested: { header: /^(async\s+)?def\s/, member: /^\.\.\.$/ } },
  { file: /\.py$/, opens: /^class\s/, member: new RegExp(`^(?:${PY_MEMBER})$`) },
  TS_VALUE,
  // Constants with arguments need a constructor that stores them, or the enum does not load: its header has no return
  // type, and its lines store a parameter under its own name.
  { file: /\.java$/, opens: ENUM, member: new RegExp(`^(?:${WITH_ARGS}|[\\w$<>[\\]?,.\\s]+\\s[\\w$]+;)$`),
    nested: { header: /^(private\s+)?[\w$]+\s*\([^=]*\)$/, member: /^this\.([\w$]+)\s*=\s*\1;$/ } },
  { file: /\.kts?$/, opens: ENUM, member: new RegExp(`^${WITH_ARGS}$`) },
  { file: /./, opens: ENUM, member: new RegExp(`^${WITH_VALUE}$`) },
  { file: /\.(java|cs)$/, opens: new RegExp(`^${MODIFIERS}(class|record|struct)\\s+[\\w$][^=;]*$`), member: /^[\w$<>[\]?,.\s]+\s[\w$]+;$/ },
];
// The stack of blocks the lines of one file sit in, innermost last: read(line, indent) gives the type body the line is
// in, or null, then moves the stack past it. A block is open between its braces (none counted in a string or a
// character), in Go's import and const blocks between their parentheses, or in Python while the lines are indented
// deeper than the one that opened it, a literal's bracket included.
function blocks(file) {
  const py = /\.py$/.test(file); const go = /\.go$/.test(file);
  // A single quote opens a string in JavaScript, a character (or a Rust lifetime) elsewhere.
  const quoted = JS_FILE.test(file) ? /"(?:\\.|[^"\\])*"|`[^`]*`|'(?:\\.|[^'\\])*'/g : /"(?:\\.|[^"\\])*"|`[^`]*`|'(?:\\.|[^'\\])'/g;
  const stack = []; let header = null;
  const nestedIn = (body, l) => (body?.nested && (body.nested.header?.test(l) ?? true) ? body.nested : null);
  const bodyOf = (l) => BODIES.find((b) => b.file.test(file) && b.opens.test(l)) ?? null;
  return (l, indent) => {
    if (py) while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const inside = stack.at(-1)?.body ?? null;
    if (py) { if (/[:{[(]$/.test(l)) stack.push({ indent, body: l.endsWith(':') ? bodyOf(l) ?? nestedIn(inside, l) : null }); return inside; }
    if (go && GO_BLOCK.test(l)) { stack.push({ paren: true, body: bodyOf(l) }); return inside; }
    if (l === ')' && stack.at(-1)?.paren) { stack.pop(); return inside; }
    const bare = l.replace(quoted, '""');
    const before = bare.replace(/\s*\{$/, '');
    // A brace on a line of its own opens what the line before it named (C#).
    const opened = before ? bodyOf(before) ?? nestedIn(inside, before) : header;
    for (let i = 0; i < bare.length; i++) {
      if (bare[i] === '{') stack.push({ body: i === bare.length - 1 ? opened : null });
      else if (bare[i] === '}') stack.pop();
    }
    header = bare === before ? opened : null;
    return inside;
  };
}
// null when the commit is a stub, or what it adds that is none, worded for the finding: the first added line that is
// not a stub's, quoted, or that no line of it is.
// git show gives each file whole (#610), not its changed lines alone: the lines that were there tell which type an added
// one is in, and only the added ones are judged.
const LONG = 2000;
const WHOLE_FILE = '-U100000000';
function notStub(repo, hash, prodFiles) {
  const r = spawnSync('git', [...PLAIN_PATHS, 'show', '--format=', WHOLE_FILE, hash, '--', ...prodFiles], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return 'nothing git show could read';
  const lines = []; let file = ''; let kind = {}; let hunk = false; let read = blocks(''); let open = null; let depth = 0;
  // Python: the last line of code read, and the quotes that close the docstring the lines are in.
  let last = ':'; let doc = null;
  const flush = () => {
    if (open) {
      // A line not read moves no block, so what follows it is in none that is known.
      const long = open.l.length > LONG;
      const body = long ? null : read(open.l, open.indent);
      if (long) read = blocks(file);
      if (open.added) lines.push({ ...open, long, body });
    }
    open = null; depth = 0;
  };
  // What a Python line holds after the docstring it opens, is in or closes: a string is one only as a block's first line.
  const pastDocstring = (text) => {
    let from = 0;
    if (!doc) {
      if (!last.endsWith(':')) return text;
      if (/^[rRuU]?("(?:[^"\\]|\\.)+"|'(?:[^'\\]|\\.)+')$/.test(text)) { last = ''; return ''; }
      const m = /^[rRuU]?("""|''')/.exec(text);
      if (!m) return text;
      doc = m[1]; from = m[0].length; last = '';
    }
    const end = text.indexOf(doc, from);
    if (end < 0) return '';
    doc = null;
    return text.slice(end + 3).trim();
  };
  const parens = (l) => { const bare = l.replace(/"(?:\\.|[^"\\])*"/g, '""'); return (bare.match(/\(/g) ?? []).length - (bare.match(/\)/g) ?? []).length; };
  for (const raw of (r.stdout ?? '').split(/\r?\n/)) {
    if (raw.startsWith('diff --git ')) { flush(); hunk = false; continue; }
    // git ends a path that has a space with a tab.
    if (!hunk && raw.startsWith('+++ ')) {
      file = raw.replace(/\t$/, ''); kind = { ts: TS_FILE.test(file), js: JS_FILE.test(file), go: /\.go$/.test(file), py: /\.py$/.test(file) };
      read = blocks(file); last = ':'; doc = null;
      continue;
    }
    if (raw.startsWith('@@')) { hunk = true; continue; }
    if (!hunk || !/^[+ ]/.test(raw)) continue;
    const added = raw[0] === '+';
    const text = raw.slice(1).trim();
    const l = (kind.py ? pastDocstring(text) : text).replace(/\s(\/\/|#).*$/, '').trim();
    if (!l || /^(\/\/|\/\*|\*|#)/.test(l)) continue;
    last = l;
    // Lines that were there are joined apart from the added ones, so that neither carries the other.
    if (open && open.added !== added) flush();
    // No stub line is this long (a minified file, a line of data, joined lines of it): code, and no pattern runs on it, since several are
    // quadratic on a line they do not match (0.9 MB with an unclosed quote took the string pattern below 5 minutes).
    if (l.length > LONG) { flush(); open = { l, added }; flush(); continue; }
    open = open ? { ...open, l: `${open.l} ${l}`, n: open.n + 1 } : { l, ...kind, added, n: 1, indent: raw.slice(1).search(/\S/) };
    depth = Math.max(0, depth + parens(l));
    // A line that opens a block ends the join, so a callback's body is read line by line, as before #606. A join opens
    // only on a line that ends inside its parentheses: a whole statement with a ( in a string stands alone, so a signal
    // on it does not cover the lines after it.
    if (!depth || /\{$/.test(l) || open.n >= 8 || (open.n === 1 && (!/[(,]$/.test(l) || (kind.go && GO_BLOCK.test(l))))) flush();
  }
  flush();
  const signal = ({ l }) => SIGNAL.some((re) => re.test(l));
  const structure = ({ l, go }) => /\{$/.test(l) || (go && GO_BLOCK.test(l)) || /^[{}()[\];,]+$/.test(l) || (/\{\s*\}$/.test(l) && !l.includes('='));
  const declaration = ({ l, ts: t, js: j, body }) => body?.member?.test(l) || (t && !body?.value && DECLARATION.some((re) => re.test(l))) || ANY_DECLARATION.some((re) => re.test(l)) || (!j && SIGNATURE.test(l));
  const bad = lines.find((x) => x.long || !(signal(x) || structure(x) || declaration(x)));
  if (bad) return `"${bad.l.length > 80 ? `${bad.l.slice(0, 77)}...` : bad.l}"`;
  return lines.some((x) => signal(x) || declaration(x)) ? null : 'no not-implemented signal and no declaration';
}
// The commits at a shallow clone's boundary, none in a whole clone; null outside a git repo.
function boundaryOf(repo) {
  const rp = spawnSync('git', ['rev-parse', '--git-dir', '--is-shallow-repository', '--git-path', 'shallow'], { cwd: repo, encoding: 'utf8' });
  if (rp.status !== 0) return null;
  const [, isShallow, shallowFile] = (rp.stdout ?? '').split(/\r?\n/).map((l) => l.trim());
  return new Set(isShallow === 'true' ? readOr(path.resolve(repo, shallowFile ?? ''), '').split(/\s+/).filter(Boolean) : []);
}
// { problems }, or { unchecked } when the history it reads reaches a shallow clone's boundary (#578), where the answer
// would follow the depth (a false finding at depth 2, nothing read at 1), or when no commit adds the feature's spec.md
// (#580), or when git cannot read the range. A repo made shallow by an unrelated fetch, whose HEAD history is whole, is
// checked. Only commits descending from the spec's commit are read: a branch merged in that does not hold it is not the
// feature's (#582).
function commitOrder(repo, label, isTest) {
  const boundary = boundaryOf(repo);
  if (!boundary) return { problems: [] };
  const atBoundary = { unchecked: `${label}: Test-first check: can't tell: the history it reads stops at a shallow clone's boundary; run git fetch --unshallow to check it` };
  // #580: the feature's own commits, from the one that added its spec.md (the oldest such, should it have been deleted
  // and added again; --follow finds it through a renamed feature folder), not the whole history: code committed before
  // the team is no finding. The spec's own commit is read too, so tests committed with the spec count, and code
  // committed with it is a finding; a spec added in the root commit leaves that commit out, as the check always did.
  const spec = `${label}/spec.md`;
  const adds = spawnSync('git', ['log', '--follow', '--diff-filter=A', '--format=%H', '--', spec], { cwd: repo, encoding: 'utf8' });
  const start = (adds.stdout ?? '').trim().split(/\s+/).filter(Boolean).at(-1);
  if (start && boundary.has(start)) return atBoundary;
  if (!start) return { unchecked: `${label}: Test-first check: can't tell: no commit adds ${spec}, so nothing says where the feature starts; commit the spec to check it` };
  const hasParent = spawnSync('git', ['rev-parse', '--verify', '-q', `${start}^`], { cwd: repo, encoding: 'utf8' }).status === 0;
  const range = `${start}${hasParent ? '^' : ''}..HEAD`;
  const cantTell = (why) => ({ unchecked: `${label}: Test-first check: can't tell: ${why}` });
  // A shallow clone: whatever the range reaches past its boundary, the feature's own commits included, is unknown.
  if (boundary.size) {
    const all = spawnSync('git', ['rev-list', range], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (all.status !== 0) return cantTell(`git rev-list failed (${(all.stderr ?? '').trim().split(/\r?\n/)[0]})`);
    if ((all.stdout ?? '').split(/\s+/).some((h) => boundary.has(h))) return atBoundary;
  }
  // #582: only commits that descend from the spec's commit are the feature's. A branch merged into the feature after
  // its spec (main, for a fix), or the feature merged into main, brings commits that do not, and they are left out; a
  // branch cut from the feature, as an implementer's worktree is, descends from it and counts. One git call, however
  // many merges; --ancestry-path=<commit> needs git 2.38.
  const r = spawnSync('git', [...PLAIN_PATHS, 'log', '--reverse', '--no-merges', '--name-only', '--format=@@%H%n%s', `--ancestry-path=${start}`, range], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return cantTell(`git log failed (${(r.stderr ?? r.error?.message ?? '').trim().split(/\r?\n/)[0]}); --ancestry-path=<commit> needs git 2.38`);
  const isProd = (f) => !isTest(f) && !NON_PROD.test(f);
  const commits = (r.stdout ?? '').split('@@').filter(Boolean).map((c) => {
    const [hash, subject, ...files] = c.split(/\r?\n/).filter(Boolean);
    const why = /^stub:/i.test(subject ?? '') && files.some(isProd) ? notStub(repo, hash, files.filter(isProd)) : undefined;
    return { hash, subject: subject ?? '', why, files: why === null ? files.filter((f) => !isProd(f)) : files };
  });
  const prod = commits.findIndex((c) => c.files.some(isProd));
  if (prod < 0) return { problems: [] };
  const test = commits.findIndex((c) => c.files.some(isTest) && !c.files.some(isProd));
  if (test >= 0 && test < prod) return { problems: [] };
  // #606: which commit, and for a stub: one, the line that made it code, so the finding says what to look at.
  const c = commits[prod];
  const code = c.files.filter(isProd);
  const at = `${c.hash.slice(0, 7)} "${c.subject}" (${code.slice(0, 3).join(', ')}${code.length > 3 ? ` and ${code.length - 3} more` : ''})`;
  const stubWhy = typeof c.why === 'string' ? `; its stub: subject was not read as a stub: it adds ${c.why}, and a stub: commit holds only signatures, imports and bodies that signal not implemented` : '';
  return { problems: [`${label}: Test-first check: ${test < 0 ? 'production code was committed without a test commit apart from it' : 'production code was committed before the first test commit'} (constitution I: commit failing tests before production code): ${at}${stubWhy}`] };
}

// #606: the test files that came with a task's tick, which may hold its IDs in a file the task does not name (test-writer's
// new test class): { files, committed } with those of the oldest commit that adds the ticked line, or, while no commit
// has, the test files changed or added in the working tree; no files outside git. The line is matched as TASK reads it:
// any space after the box, and the ID whole (T100 is not T1000). --relative keeps names relative to repo when it is a
// subdirectory, as in trackedOf. { shallow } when that commit is a shallow clone's boundary: git shows it adding every
// file of the tree, so every test file would count. Three git calls at most, made only for an ID the named files lack.
function tickedWith(repo, tasksFile, id, isTest) {
  const opts = { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
  const log = spawnSync('git', [...PLAIN_PATHS, 'log', '--reverse', '--full-diff', '--pickaxe-all', '--relative', '--name-only', '--format=@@%H', '-G', `\\[[xX]\\][[:space:]]+${id}([^0-9A-Za-z_]|$)`, '--', tasksFile], opts);
  if (log.status !== 0) return { files: [], committed: false };
  const [hash, ...inCommit] = (log.stdout ?? '').split('@@').filter(Boolean)[0]?.split(/\r?\n/).filter(Boolean) ?? [];
  let files = inCommit;
  if (hash) {
    if (boundaryOf(repo)?.has(hash)) return { files: [], shallow: true };
  } else {
    const changed = spawnSync('git', [...PLAIN_PATHS, 'diff', '--relative', '--name-only', 'HEAD'], opts);
    const added = spawnSync('git', [...PLAIN_PATHS, 'ls-files', '--others', '--exclude-standard'], opts);
    files = [changed, added].flatMap((r) => (r.status === 0 ? (r.stdout ?? '').split(/\r?\n/).filter(Boolean) : []));
  }
  return { files: [...new Set(files)].filter((rel) => isTest(rel) && fs.existsSync(path.join(repo, rel))).sort(), committed: Boolean(hash) };
}

// #465: the requirements a feature's spec.md defines that no test task of its tasks.md cites (a task that writes tests and
// names a test file) and no task excuses with `No test: <reason>`, read from those two files alone, before any test exists.
// Sorted IDs; none without spec.md or tasks.md.
export function planned(repo, dir) {
  const spec = readOr(path.join(repo, dir, 'spec.md'), null);
  const tasks = readOr(path.join(repo, dir, 'tasks.md'), null);
  if (spec === null || tasks === null) return [];
  const defined = [...new Set(DEFINED.flatMap((re) => [...spec.matchAll(re)].map((m) => m[1])))];
  const isTest = testPatterns(repo);
  const all = tasksOf(tasks);
  const excused = new Set(all.flatMap((t) => [...excusedBy(t.text)]));
  const cited = new Set(all.filter((t) => writesTests(t.text) && (t.text.match(PATHS) ?? []).some(isTest)).flatMap((t) => t.text.match(IDS) ?? []));
  return defined.filter((id) => !excused.has(id) && !cited.has(id)).sort();
}

// The paths of rels that some commit on any ref ever touched, and whether the clone is shallow (#572), or null outside a
// git repo; with no rels, no git call and an empty set. One `git log` for
// all of them (#342; a call per path cost 150 to 190 ms each on Windows). --no-renames lists a renamed-away
// path under its old name too; --relative keeps names relative to repo when it is a subdirectory.
function trackedOf(repo, rels) {
  const seen = new Set();
  if (!rels.length) return { seen, shallow: false };
  // One call answers both: the git dir on line 1, then true or false.
  const rp = spawnSync('git', ['rev-parse', '--git-dir', '--is-shallow-repository'], { cwd: repo, encoding: 'utf8' });
  if (rp.status !== 0) return null;
  const shallow = (rp.stdout ?? '').split(/\r?\n/)[1]?.trim() === 'true';
  // Chunked, so that a long list stays under Windows' command line limit.
  for (let i = 0; i < rels.length; i += 200) {
    const r = spawnSync('git', ['log', '--all', '--no-renames', '--relative', '--format=', '--name-only', '-z', '--', ...rels.slice(i, i + 200)],
      { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    for (const name of (r.stdout ?? '').split(/[\0\n]/)) if (name) seen.add(name);
  }
  return { seen, shallow };
}

// The IDs a task's `No test: <reason>` excuses: the last one before it, in its own clause or the one before
// ("FR-007 (No test: a process rule)", "Docs for FR-003 in `README.md`. No test: prose"), and any its
// reason names. Not the task's other IDs: a test task citing FR-001, FR-002, FR-007 (No test: ...) still
// owes FR-001 and FR-002 their tests, at task and at spec level. Both levels take the excuses of every
// task of the feature together, so one written on the implementation task holds for the test task too.
export function excusedBy(text) {
  const out = new Set();
  for (const m of text.matchAll(/\bNo test:/g)) {
    const clauses = text.slice(0, m.index).split(/[.;]\s+/);
    const last = clauses.at(-1).match(IDS) ?? (clauses.length > 1 ? clauses.at(-2).match(IDS) : null) ?? [];
    if (last.length) out.add(last.at(-1));
    const rest = text.slice(m.index + m[0].length);
    const end = rest.search(/\)|\.(\s|$)|\n/);
    for (const id of (end < 0 ? rest : rest.slice(0, end)).match(IDS) ?? []) out.add(id);
  }
  return out;
}

// #235: every requirement spec.md defines (`**FR-001**`) held by some test file of the repo on a line that
// names the feature by its number, since every feature has an FR-001; test-writer names tests that way.
// A requirement no test can hold is excused only by a task's `No test: <reason>` (excusedBy), which the
// architect writes and the user approves at the tasks stop. Test files are git's (tracked or not ignored),
// or outside git every file under the repo but node_modules and dot folders. A spec that names FR IDs but
// defines none in a form DEFINED reads is not passed in silence: `unchecked` says so (#371).
function specDrift(repo, dir, { isTest, namedIn, number }) {
  const none = { problems: [], unchecked: null };
  const text = readOr(path.join(repo, dir, 'spec.md'), null);
  if (text === null) return none;
  const feature = path.posix.basename(dir);
  const num = number(feature);
  const defined = [...new Set(DEFINED.flatMap((re) => [...text.matchAll(re)].map((m) => m[1])))];
  if (!defined.length) {
    const named = [...new Set(text.match(IDS) ?? [])];
    if (!named.length) return none;
    const list = named.length > 5 ? `${named.slice(0, 5).join(', ')} and ${named.length - 5} more` : named.join(', ');
    return { problems: [], unchecked: `${dir}/spec.md names ${list} but defines none the check reads (\`- **FR-001**: ...\`, \`- **FR-001:** ...\` or \`- FR-001: ...\`), so none of its requirements was checked against the tests` };
  }
  if (!num) return none;
  const excused = new Set(tasksOf(readOr(path.join(repo, dir, 'tasks.md'), '')).flatMap((t) => [...excusedBy(t.text)]));
  // #333: only a line with an FR ID can hold a requirement, so every other line skips namedIn.
  const lines = testFiles(repo).filter(isTest).flatMap((rel) => readOr(path.join(repo, rel), '').split(/\r?\n/))
    .filter((l) => HAS_ID.test(l) && namedIn(l).includes(num));
  const problems = defined.filter((id) => { const re = new RegExp(`\\b${id}\\b`); return !excused.has(id) && !lines.some((l) => re.test(l)); })
    .map((id) => `${dir}/spec.md ${id}: no test names it with ${num} (put "${num} ${id}" in a test's name or a comment, or give a task that cites it "No test: <reason>")`);
  return { problems, unchecked: null };
}

function testFiles(repo) {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status === 0) return r.stdout.split('\0').filter((f) => f && !f.split('/').some((s) => s === 'node_modules' || s.startsWith('.')));
  const out = [];
  const walk = (rel) => {
    let entries;
    try { entries = fs.readdirSync(path.join(repo, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(child); else if (e.isFile()) out.push(child);
    }
  };
  walk('');
  return out;
}

