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

// Windows looks for a program in the current folder before PATH, so a git.exe in the repository would run as git.
process.env.NoDefaultCurrentDirectoryInExePath = '1';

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
const NON_PROD = /^(\.specify|specs|\.claude|\.codex|\.agents|\.github)\/|\.(md|mdx|markdown|rst|adoc|asciidoc)$|^docs\/.*\.txt$|(?:^|\/)(README|CHANGELOG|CHANGES|HISTORY|NEWS|LICENSE|NOTICE|AUTHORS|CONTRIBUTING|COPYING)\.txt$|^\.(gitattributes|gitignore|pre-commit-config\.yaml|gitlab-ci\.yml)$/i;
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
  /^(readonly\s+)?#?['"\w$]+[?!]?\s*:\s*[^=()]+[;,]?$/,
  /^['"\w$]+\??\s*\([^)]*\)\s*:\s*[^={}]+;?$/,
];
// An overload or a class member with no body (#615): no value, and no brace but an object type's or a pattern's. Read on
// the code, where a string is "". Between < and > are types.
const NAME = '(?:(?:get|set)\\s+)?(?:#?[\\w$]+|\\[[\\w$.]+\\]|"")';
const ACCESS = '(?:(?:public|private|protected|static|abstract|override|readonly|declare)\\s+)';
const BODILESS = new RegExp(`^(?:(?:export\\s+)?(?:default\\s+)?function\\s+[\\w$]+\\s*[(<]|constructor\\s*\\(\\s*(?:\\)|\\{|\\.{0,3}[\\w$\\s]+\\??:)|${ACCESS}+${NAME}[?!]?\\s*[(<:;])`);
const CLASS_MEMBER = new RegExp(`^${ACCESS}*${NAME}[?!]?\\s*(?:[(<:;]|$)`);
const noTypeArguments = (l) => { let rest = l; for (let i = 0; i < 4; i++) rest = rest.replace(/<[^<>]*>/g, ''); return rest; };
const noBody = (l) => {
  const rest = noTypeArguments(l.replace(/=>/g, ':')).replace(/\s(is|extends)\s+(?=\{)/g, ':');
  return !endsType(l, 0) && !rest.includes('=') && !/[^\s?:|&(<,[]\s*\{/.test(rest) && /[\w$>)\]}"];?$/.test(rest);
};
// The header of a function, whose parameters are one statement however many lines they take.
const HEADER = /^(((export|default|async)\s+)*function|constructor)\b/;
// So are parameters with a type (`create(id: string,`), which no argument has.
const TYPED_PARAMETER = /^[^(]*\(\s*((public|private|protected|readonly)\s+)*\.{0,3}[\w$]+\??:/;
// What an import or an export names, on one line or at the end of several.
const NAMES = /^((export\s+default|(module\.)?exports(\.[\w$]+)?\s*=)\s*[A-Za-z_$][\w$]*|module\.exports\s*=\s*\{[\w$\s,]*\}|(export\s+(type\s+)?(\*(\s+as\s+[\w$]+)?|\{[\w$\s,]*\})|\})\s*(from\s*('[^']*'|"[^"]*")(\s*(with|assert)\s*\{[^{}]*\})?)?)\s*;?$/;
// The signal each language's stub pass throws, raises or panics with: "not implemented" (also "not yet implemented",
// NotImplementedError, NotImplementedException, unimplemented!()), Kotlin's TODO(), Rust's todo!() and Java's
// UnsupportedOperationException.
const SIGNAL = [/not[\s_-]*(yet[\s_-]*)?implemented|unimplemented/i, /\bTODO\s*\(|\btodo!\s*\(|\bUnsupportedOperationException\b/];
const MODIFIERS = '(?:(?:public|private|protected|internal|export|default|abstract|final|sealed|static|open|data|partial|inner|async|override|suspend|operator|infix|inline|unsafe|indirect|pub(?:\\([\\w:]+\\))?)\\s+)*';
const TYPE_HEADER = new RegExp(`^${MODIFIERS}(class|interface|enum|record|struct|trait|protocol|object|impl)\\s+[\\w$][^=;]*;?$`);
// #617: a body on the line of its type that holds a function's, a static or an init block's, with something in it; or a
// function's after that type (#637). So do a Swift property's, but for a protocol's { get set }, and a Kotlin delegate,
// which calls what it names.
const BODY_IN_BODY = /[{}][^{}]*(\)[^{}(]*|\b(static|init|deinit)\s*)\{\s*[^\s}]/;
const PROPERTY_BODY = /[{}][^{}]*\bvar\s+\w+\s*:[^{};=]*\{(?!\s*(?:(?:get|set|async|throws|mutating|nonmutating)\b\s*)+\})\s*[^\s}]/;
// A Rust enum holds no body, whatever its variants hold.
const RUST_ENUM = /^(pub(\([\w:]+\))?\s+)?enum\s(?!.*\bfn\b)/;
const DELEGATED = /[{}][^{}]*\bby\s+[\w.]/;
// #637: a type on one line whose body has fields with no value, or an enum's members with literal ones.
const FIELDS_ON_LINE = new RegExp(`^${MODIFIERS}(class|interface|record|struct|protocol)\\s+[\\w$][^{}=;]*\\{[^{}()=]*\\}$`);
// A statement that decides or repeats: code when it calls something on the line of its header.
const CONTROL = /^(\}\s*)?(else\s+)?(if|while|for|foreach|switch|using|lock|try|catch|(do|match)(?!\s*\())\b/;
const ANY_DECLARATION = [
  // An interface or a Go struct on one line, whose members have no body and no value.
  new RegExp(`^${MODIFIERS}(interface|trait)\\s+[\\w$][^{}=]*\\{[^{}=]*\\}$`),
  /^type\s+\w+(\[[^\]]*\])?\s+(interface|struct)\s*\{[^{}=]*\}$/,
  /^(pub(\([\w:]+\))?\s+)?(package|import|using|use|namespace|module|mod)\s+[^=()]*;?$/,
  // One character class, no nested quantifier: a Go import block, linear on any input (CodeQL js/redos, #606).
  /^import\s*\([\s\w"./;-]*\)$/,
  /^from\s+[\w.]+\s+import\s+[^=]*$/,
  // Go: `type Size int`, `type Option func(*Bag) error`.
  /^type\s+\w+(\[[^=]*\])?\s+[^={]+$/,
  /^(@[\w.]+|\[[\w.]+)(\(.*\))?\]?$/,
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
// ARGUMENT: one passed to a call or in an array (#611), where a record, shared with the calls inside it, says whether it
// holds a signal, which covers what is passed with it. DECORATOR: what a decorator is given, which describes what is under
// it. CHOSEN: what ends a line before a literal and before no type, an operator or a JSX attribute's brace (#614).
const unclosed = (l) => {
  const at = [];
  for (let i = 0; i < l.length; i++) { if (l[i] === '(') at.push(i); else if (l[i] === ')') at.pop(); }
  return at;
};
// A comma inside < > separates types (Record<string, {), any other one in parentheses arguments.
const laterArgument = (l) => {
  const from = l.endsWith(',') ? unclosed(l).at(-1) : undefined;
  if (from === undefined) return false;
  const rest = l.slice(from).replace(/=>/g, '');
  return rest.split('<').length <= rest.split('>').length;
};
const TS_VALUE = { file: TS_FILE, opens: /^(?!(export\s+)?(declare\s+)?type\s).*(=|=>\s?\(|\breturn|\byield|\bdefault)$/, value: true };
TS_VALUE.nested = TS_VALUE;
const ARGUMENT = { file: TS_FILE, opens: { test: (l) => !/^(export\s+)?(declare\s+)?type\s/.test(l) && (/(\(|(?<!:\s?)\[)$/.test(l) || laterArgument(l)) }, value: true, argument: true };
ARGUMENT.nested = ARGUMENT;
// #615: a type alias, an interface or a declare statement, which hold no runtime code: every line up to its end is the
// type's. GOES_ON: how a line starts, UNFINISHED: how the one before it ends, when the statement goes on at the depth of
// brackets it starts at. BLOCK: one that its closing brace ends, with no semicolon. PARAMS: the type parameters of a
// function or a class, on lines of their own up to the one with the > that closes them.
const TYPED = { all: true, member: /./ };
const TYPE_START = /^(export\s+)?(default\s+)?(type\s+[\w$]+\s*(=|<|$)|interface\s+[\w$]|declare\s+(const|let|var|function|class|abstract|enum|module|namespace|global|type|interface)\b)/;
const TYPE_BLOCK = /^(export\s+)?(default\s+)?(interface|declare\s+(class|abstract|(const\s+)?enum|module|namespace|global|interface))\b/;
const TYPE_PARAMS = /^((export|default|async|abstract)\s+)*(function|class)\s+[\w$]+\s*<$/;
const TYPE_GOES_ON = /^([|&?:=>]|(extends|implements)\b)/;
const TYPE_UNFINISHED = /([=|&?:<,]|=>|[^.\w$](extends|implements))$/;
const AFTER_BRACE = /\s*(;?$|[;>,&|=)])|\[\](?=[>,&|[\])]|$)/y;
// Code after the type on its last line (`}; launch();`), for a line that starts depth brackets deep in it.
const endsType = (l, depth, block) => {
  for (let i = 0; i < l.length; i++) {
    if ('{(['.includes(l[i])) depth++;
    else if ('})]'.includes(l[i])) {
      depth--; AFTER_BRACE.lastIndex = i + 1;
      if (!depth && block && l[i] === '}' && !AFTER_BRACE.test(l)) return true;
    } else if (!depth && l[i] === ';' && i < l.length - 1) return true;
  }
  return false;
};
const CHOSEN = /(\|\||&&|\?\?|=\{)$/;
// A conditional type's condition: an extends that bounds no type parameter (`<T extends Bag>`) and heads no class.
const conditionalType = (l) => {
  if (!/(^|\s)extends(\s|$)/.test(l) || /(^|\s)class\s/.test(l)) return false;
  return /\bextends\b/.test(noTypeArguments(l.replace(/=>/g, '')));
};
// Whether a line has the ? of a conditional, for the depth it starts at and the one it ends at, given the first before it.
const askedAt = (l, before) => {
  const open = [before];
  for (let i = 0; i < l.length; i++) {
    if ('{(['.includes(l[i])) open.push(false);
    else if ('})]'.includes(l[i])) { if (open.length > 1) open.pop(); }
    else if (l[i] === '?' && (/\s/.test(l[i - 1] ?? ' ') || /[\s{[]/.test(l[i + 1] ?? ' '))) open[open.length - 1] = true;
  }
  return [open[0], open.at(-1)];
};
// The parenthesis a line leaves open is a call's: a name stands before it, and it holds no parameter's default.
const inCall = (l) => {
  const at = unclosed(l).at(-1);
  return at !== undefined && /[\w$>)\]]$/.test(l.slice(0, at)) && !/(=>|\b(return|yield|if|while|for|switch))$/.test(l.slice(0, at)) && !/[^=!<>]=(?![=>])/.test(l.slice(at));
};
const DECORATOR = { file: TS_FILE, opens: { test: (l) => l.includes('@') && unclosed(l).some((i) => /@[\w.]+(<[^()]*>)?$/.test(l.slice(Math.max(0, i - 80), i))) }, all: true };
// No parenthesis: `enum status next(enum status s)` is a C function. Kotlin's enum, which may have a constructor, is KT_ENUM.
const ENUM = new RegExp(`^${MODIFIERS}((declare|const)\\s+)*enum\\s+[\\w$][^=;()]*$`);
const KT_ENUM = new RegExp(`^${MODIFIERS}enum\\s+class\\s+\\w[^=;]*$`);
// #610: what an enum member may be set to: a string (a template with nothing in it, and in Kotlin, whose plain strings
// are templates, a string with no $), a number or a shifted one, true, false or null. A name or a call is computed, and
// stays code.
const literal = (not = '') => `(?:"(?:[^"${not}\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`[^\`$\\\\]*\`|(?:[Tt]rue|[Ff]alse|null)\\b|[-~]?\\d[\\w.]*(?:\\s*<<\\s*\\d+)?)`;
const LITERAL = literal();
const constants = (set) => `[\\w$]+${set}(?:\\s*,\\s*[\\w$]+${set})*\\s*[,;]?`;
const WITH_VALUE = constants(`(?:\\s*=\\s*${LITERAL})?`);
const ENUM_ON_LINE = new RegExp(`^${MODIFIERS}((declare|const)\\s+)*enum\\s+[\\w$][^{}=;()]*\\{\\s*${WITH_VALUE}\\s*\\}$`);
// A Swift enum's case, with what it holds or a literal; and a type's other name, in the languages that have a word for it.
const SWIFT_CASE = '\\w+(?:\\s*\\((?:[^()=]|\\([^()=]*\\))*\\)|\\s*=\\s*' + LITERAL + ')?';
const ALIAS = { file: /\.(rs|go|kts?|swift|scala)$/, line: new RegExp(`^${MODIFIERS}(type|typealias|associatedtype)\\s+\\w[^=;{}]*(=[^;]*)?;?$`) };
const withArgs = (one) => constants(`(?:\\s*\\(\\s*(?:${one}(?:\\s*,\\s*${one})*)?\\s*\\))?`);
const PY_MEMBER = 'pass|\\.\\.\\.|(?!(?:else|try|finally)\\b)\\w+\\s*:\\s*[^=()]+';
// A Python method with no body to signal from, a Protocol's or one under @abstractmethod (#610): its three dots, on the
// def's line or under it, are none.
const PROTOCOL = { file: /\.py$/, opens: /^class\s.*[(,]\s*([\w.]+\.)?Protocol\s*[[,)]/, member: new RegExp(`^(?:${PY_MEMBER})$`) };
const ABSTRACT_DEF = { member: /^(async\s+)?def\s+\w+\s*\(.*\)\s*(->\s*[^:]+)?:\s*\.\.\.$/ };
const ABSTRACT_BODY = { member: /^\.\.\.$/ };
// A Go block in parentheses, whose lines are read one by one: the only ones that hold no code.
const GO_BLOCK = /^(import|const)\s*\($/;
// A class, or a class expression, whose own brace is the one that follows: every bracket of its header is closed, and
// its body has not been (`reg(class A {}, function () {`).
const opensClass = (l) => {
  const header = /(?:^|[\s(=,:?[])class((?:\s+[\w$][^;=]*)?)$/.exec(l)?.[1];
  if (header === undefined) return false;
  let depth = 0;
  for (const c of noTypeArguments(header.replace(/=>/g, ''))) {
    depth += '{(['.includes(c) ? 1 : '})]'.includes(c) ? -1 : 0;
    if (c === '}' && !depth) return false;
  }
  return depth === 0;
};
const BODIES = [
  { file: /\.go$/, opens: /\bstruct$/, member: /^[\w.*,[\]{}<>\s-]+(\bfunc\s*\([^=]*)?(`[^`]*`|"[^"]*")?$/ },
  { file: /\.go$/, opens: /\binterface$/, member: /^(\w+\s*\([^=]*|[\w.*~|[\],\s]+)$/ },
  RUST_FIELDS,
  { file: /\.go$/, opens: /^import\s*\($/, member: /^([\w.]+\s+)?("[^"\s]*"|`[^`\s]*`)$/ },
  // A const block that enumerates: iota, the bare names that repeat it, and a literal of a type the package names. A
  // value of no type or a built-in one (`Rate = 0.25`, `Max int = 3`) is a number the code works with, not a member.
  { file: /\.go$/, opens: /^const\s*\($/, member: new RegExp(`^(?:\\w+|\\w+(?:\\s+[\\w.]+)?\\s*=[\\d\\s<+*()-]*\\biota\\b[\\d\\s<+*()-]*|\\w+\\s+(?!(?:u?int\\d*|uintptr|float\\d+|complex\\d+|string|bool|byte|rune|any|error)\\b)\\w+\\s*=\\s*${LITERAL})$`) },
  { file: /\.rs$/, opens: new RegExp(`^${RUST_PUB}enum\\s[^;]*$`), member: new RegExp(`^\\w+\\s*(\\([^=]*\\)|\\{[^=]*\\}|=\\s*${LITERAL})?,?$`), nested: RUST_FIELDS },
  { file: /\.py$/, opens: /^class\s.*[(,]\s*([\w.]+\.)?(Enum|IntEnum|StrEnum|Flag|IntFlag)\s*[,)]/, member: new RegExp(`^(?:${PY_MEMBER}|\\w+\\s*=\\s*(?:${LITERAL}|(?:enum\\.)?auto\\(\\)))$`) },
  PROTOCOL,
  { file: JS_FILE, opens: /^module\.exports\s*=$/, member: /^[\w$]+(\s*,\s*[\w$]+)*,?$/, value: true },
  { file: JS_FILE, opens: /^(import(\s+type)?(\s+[\w$]+\s*,)?|export(\s+type)?)$/, member: /^(type\s+)?[\w$]+(\s+as\s+[\w$]+)?(\s*,\s*(type\s+)?[\w$]+(\s+as\s+[\w$]+)?)*,?$/ },
  // Nothing in a class body runs but a value, a body and a computed name.
  { file: JS_FILE, opens: { test: opensClass }, code: true, member: { test: (l) => CLASS_MEMBER.test(l) && noBody(l) } },
  { file: /\.py$/, opens: /^class\s/, member: new RegExp(`^(?:${PY_MEMBER})$`) },
  DECORATOR,
  TS_VALUE,
  ARGUMENT,
  // Constants with arguments need a constructor that stores them, or the enum does not load: its header has no return
  // type, and its lines store a parameter under its own name.
  { file: /\.java$/, opens: ENUM, member: new RegExp(`^(?:${withArgs(LITERAL)}|[\\w$<>[\\]?,.\\s]+\\s[\\w$]+;)$`),
    nested: { header: /^(private\s+)?[\w$]+\s*\([^=]*\)$/, member: /^this\.([\w$]+)\s*=\s*\1;$/ } },
  { file: /\.kts?$/, opens: KT_ENUM, member: new RegExp(`^${withArgs(literal('$'))}$`) },
  { file: /\.swift$/, opens: ENUM, member: new RegExp(`^(?:indirect\\s+)?case\\s+${SWIFT_CASE}(?:\\s*,\\s*${SWIFT_CASE})*$`) },
  { file: /./, opens: ENUM, member: new RegExp(`^${WITH_VALUE}$`) },
  { file: /\.(java|cs)$/, opens: new RegExp(`^${MODIFIERS}(class|record|struct)\\s+[\\w$][^=;]*$`), member: /^[\w$<>[\]?,.\s]+\s[\w$]+;$/ },
];
// #610: the lines of one file without their comments, strings read over as many lines as they hold: line(raw, first)
// gives the text, and the code, where a string is "" so that nothing in it opens, closes or ends anything. within: the
// line starts inside a string. first: a string that starts the line is a Python docstring, left out of both. No line is
// read more than a fixed number of times, whatever it holds. ended() is false when a string or a comment did not end, or
// when one ended inside what it interpolates (`"${if (open) "}" else ""}"`), whose quotes are not followed.
const TOKEN = /"""|'''|r#+"|["'`]|\/\*|\/\/|\/|#/g;
// A regular expression in JavaScript, and the end of the code it can follow (after a value, / divides).
const REGEXP = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\/[a-z]*/y;
const BEFORE_REGEXP = /(?:^|[(,=:[!&|?{;]|=>|\b(?:return|typeof|case))\s*$/;
const CHARACTER = /'(?:\\[^']{1,9}|\\'|[^'\\])'/y;
function scanner(file) {
  const is = (ext) => new RegExp(`\\.(${ext})$`, 'i').test(file);
  const py = is('py'); const js = JS_FILE.test(file); const rs = is('rs'); const cs = is('cs');
  const slashes = !is('py|rb|sh|bash|ya?ml|toml');
  const hashes = !js && !rs && !cs && !is('go|java|kts?|c|cc|cpp|cxx|h|hpp|swift|scala|dart|groovy');
  const characters = rs || cs || is('go|java|kts?|c|cc|cpp|cxx|h|hpp|swift|scala');
  const triples = py || cs || is('java|kts?|swift|scala|dart|groovy');
  const nests = rs || is('kts?|swift|scala');
  // What starts an interpolation in a string, and the brackets it is between.
  const [starts, opener, closer] = is('swift') ? ['\\(', '(', ')'] : cs ? ['{', '{', '}'] : ['${', '{', '}'];
  const interpolates = js || cs || is('kts?|swift|scala|dart|groovy');
  let level = 0; let cut = false;
  // What closes the string or comment the lines are in, whether a backslash escapes it, and whether it is kept.
  let close = null; let escapes = false; let kept = false;
  const end = (s, from) => {
    for (let at = s.indexOf(close, from); at >= 0; at = s.indexOf(close, at + 1)) {
      let n = 0; while (escapes && at - n > from && s[at - n - 1] === '\\') n++;
      if (n % 2 === 0) return at + close.length;
    }
    return -1;
  };
  // Where the comment the lines are in ends: in some languages one holds others.
  const endComment = (s, from) => {
    const marks = /\/\*|\*\//g; marks.lastIndex = from;
    for (let m = marks.exec(s); m; m = marks.exec(s)) {
      if (m[0] === '*/') { if (--level === 0) return marks.lastIndex; } else if (nests) level++;
    }
    return -1;
  };
  // The brackets open in the interpolation the string is in, 0 outside one: a brace of the text itself is none.
  let held = 0; let inserts = false;
  const hold = (part) => {
    if (!inserts) return;
    for (let k = 0; k < part.length; k++) {
      if (held) held += part[k] === opener ? 1 : part[k] === closer ? -1 : 0;
      else if (cs && part.startsWith('{{', k)) k++;
      else if (part.startsWith(starts, k)) { held = 1; k += starts.length - 1; }
    }
  };
  const line = (s, first) => {
    const within = close !== null && kept; let doc = false; let text = ''; let code = ''; let i = 0; let apostrophe = true; let regexp = js; let tail = '';
    const plain = (to) => { text += s.slice(i, to); code += s.slice(i, to); tail = (tail + s.slice(Math.max(i, to - 40), to)).slice(-40); i = to; };
    const string = () => { code += '""'; tail = '""'; };
    while (i < s.length) {
      if (close) {
        const to = close === '*/' ? endComment(s, i) : end(s, i);
        const part = s.slice(i, to < 0 ? s.length : to);
        if (kept) { text += part; hold(to < 0 ? part : part.slice(0, -close.length)); }
        if (to < 0) break;
        if (held) cut = true;
        held = 0;
        i = to; close = null;
        continue;
      }
      TOKEN.lastIndex = i;
      const m = TOKEN.exec(s);
      plain(m ? m.index : s.length);
      if (!m) break;
      const t = m[0]; const before = s[i - 1] ?? ' ';
      if (t[0] === '/' && regexp && BEFORE_REGEXP.test(tail)) {
        REGEXP.lastIndex = i;
        const m = REGEXP.exec(s);
        if (m) { text += m[0]; string(); i += m[0].length; continue; }
        regexp = t.length > 1;
      }
      if (t === '/') { plain(i + 1); continue; }
      if (t === '//') { if (slashes && before !== ':') break; plain(i + 2); continue; }
      if (t === '#') { if (hashes && (py || /\s/.test(before))) break; plain(i + 1); continue; }
      if (t === '/*') { if (slashes) { i += 2; close = '*/'; level = 1; escapes = false; kept = false; } else plain(i + 2); continue; }
      if (t[0] === "'" && characters) { CHARACTER.lastIndex = i; const c = CHARACTER.exec(s); if (c) { text += c[0]; string(); i += c[0].length; } else plain(i + 1); continue; }
      const raw = t.startsWith('r#');
      if (raw && !rs) { plain(i + 1); continue; }
      const triple = t.length === 3 && !raw && triples;
      const open = raw || triple ? t : t[0];
      const verbatim = cs && open === '"' && /@\$?$/.test(s.slice(Math.max(0, i - 2), i));
      close = raw ? `"${'#'.repeat(t.length - 2)}` : open;
      escapes = !raw && !verbatim && !(open === '`' && !js);
      held = 0;
      inserts = interpolates && (js ? open === '`' : !cs || /\$@?$/.test(s.slice(Math.max(0, i - 2), i)));
      kept = !(first && py && /^\s*[rRuU]?$/.test(text));
      if (!kept) { doc = true; text = ''; code = ''; }
      const to = end(s, i + open.length);
      if (to < 0 && !(triple || raw || verbatim || open === '`' || (rs && open === '"'))) {
        // No string: an apostrophe, or one that the next line continues, whose rest is no code.
        close = null; kept = true;
        if (open === "'" && !py && apostrophe) { apostrophe = false; plain(i + 1); continue; }
        text += s.slice(i); string();
        break;
      }
      if (kept) { text += s.slice(i, i + open.length); string(); }
      i += open.length;
    }
    return { text: text.trim(), code: code.trim(), within, doc };
  };
  return { line, ended: () => close === null && !cut };
}
// The stack of blocks the lines of one file sit in, innermost last: read(code, indent) gives the type body the line is
// in, or null, then moves the stack past it. A block is open between its brackets, or in Python while the lines are
// indented deeper than the one that opened it. Inside parentheses a line is in no type's body: it goes on what opened
// them, but for the lines of Go's import and const blocks. even() is false when a bracket closed what it did not open, or none.
const CLOSES = { '}': '{', ')': '(', ']': '[' };
const CONTINUES = /^(implements|extends|permits|where)\s/;
const BOUNDS = { member: /^[^{};]*[{;]?$/ };
function blocks(file, whole) {
  const py = /\.py$/.test(file); const go = /\.go$/.test(file); const rs = /\.rs$/.test(file);
  const ts = TS_FILE.test(file);
  const stack = []; const asks = []; let header = null; let abstract = false; let even = true; let bounds = false;
  const bodyOf = (l) => BODIES.find((b) => b.file.test(file) && b.opens.test(l)) ?? null;
  const nestedIn = (body, l) => (body?.nested && (body.nested.header?.test(l) ?? true) ? body.nested : null);
  // What a ( or a [ that ends a line holds: values in a value, and in a call its record alone, since a signature's
  // parameters start the same way.
  const within = (body) => (body?.all || (body?.value && !body.argument) ? body : body?.call ? { call: body.call } : null);
  // The type statement a line is in: at, the depth of brackets it starts at, and last, its line before this one. Known
  // only in a file that is read whole.
  let typing = null;
  const inType = (l) => {
    // A line that is all string goes on with what it is in.
    if (!l) return !!typing;
    if (typing && stack.length <= typing.at) {
      const opens = typing.block && l[0] === '{' && !/[};]$/.test(typing.last);
      const goesOn = typing.params || opens || TYPE_GOES_ON.test(l) || TYPE_UNFINISHED.test(typing.last);
      if (stack.length < typing.at || !goesOn) typing = null;
    }
    if (!typing && TYPE_START.test(l)) typing = { at: stack.length, block: TYPE_BLOCK.test(l) };
    else if (!typing && TYPE_PARAMS.test(l)) typing = { at: stack.length, params: true, open: 0 };
    if (typing?.params) {
      // The > that closes them ends the reading there: a < after it compares.
      for (const c of l.replace(/=>/g, '')) { typing.open += c === '<' ? 1 : c === '>' ? -1 : 0; if (c === '>' && typing.open <= 0) { typing = null; break; } }
    }
    if (typing && endsType(l, stack.length - typing.at, typing.block)) typing = null;
    if (typing) typing.last = l;
    return !!typing;
  };
  // The conditional a line is in, kept for each depth of brackets, since its branches may start lines of their own: type
  // when it chooses between types, asked once its ? was read, last the line's end, which tells whether the next goes on.
  const askedIn = (l) => {
    const at = Math.max(0, stack.length - /^[)\]}]*/.exec(l)[0].length); const was = asks[at];
    const goesOn = !l || /^[?:)\]}|&>.+*/%"'`-]/.test(l) || /[=+*/&|<>?:%^!~-]/.test(was?.last ?? '');
    const [here, inner] = askedAt(l.replace(/[{([]$/, ''), goesOn && !!was?.asked);
    const ask = { type: conditionalType(l) || (goesOn && (was?.type ?? true)), last: l ? l.slice(-1) : was?.last };
    asks[at] = { ...ask, asked: here };
    return { ...ask, asked: inner };
  };
  // A literal an operator or a conditional chooses: an argument when it is in a call.
  const chosenBy = (before, inside, ask) => {
    if (!ts || !(CHOSEN.test(before) || (ask?.asked && !ask.type && /(\?|(^|\s):)$/.test(before)))) return null;
    return inside?.call || inCall(before) ? ARGUMENT : TS_VALUE;
  };
  // What a line opens: all it holds in a decorator is the decorator's, and the literals of one call share its record.
  const openedBy = (before, inside, signals, ask) => {
    if (inside?.all) return inside;
    const body = bodyOf(before) ?? chosenBy(before, inside, ask) ?? nestedIn(inside, before);
    const own = inside?.value && (!inside.argument || !body?.value) ? inside : body;
    return own?.argument ? { ...own, call: inside?.call ?? { signals } } : own;
  };
  const read = (l, indent, signals = false) => {
    if (py) while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const typed = ts && whole && inType(l);
    const around = stack.at(-1)?.body ?? null;
    // Code after a type on its last line is not in it.
    const inside = around === TYPED && !typed ? null : around;
    if (py) {
      const none = /^(async\s+)?def\s/.test(l) && (abstract || inside === PROTOCOL);
      abstract = l.startsWith('@') && (abstract || /^@([\w.]+\.)?abstractmethod$/.test(l));
      if (/[:{[(]$/.test(l)) stack.push({ indent, body: l.endsWith(':') ? (none ? ABSTRACT_BODY : bodyOf(l)) : null });
      return none ? ABSTRACT_DEF : inside;
    }
    if (signals && inside?.call) inside.call.signals = true;
    const opens = l.endsWith('{');
    const before = opens ? l.slice(0, -1).trimEnd() : l;
    // A brace on a line of its own, or after the rest of a header, opens what the line before it named (C#, Java).
    // A Rust header goes on through its where clause, up to the brace or the semicolon after the bounds (#612).
    const bound = bounds || (rs && /^where\b/.test(before));
    bounds = bound && !l.includes('{') && !l.endsWith(';');
    const ask = ts && l.length <= LONG ? askedIn(l) : null;
    const opened = typed ? TYPED : before && !bound && !CONTINUES.test(before) ? (before.length > LONG ? null : openedBy(before, inside, signals, ask)) : header ?? (inside?.value ? inside : null);
    const block = go && GO_BLOCK.test(l);
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (c === '{' || c === '(' || c === '[') stack.push({ c, body: i < l.length - 1 ? null : c === '{' || block ? opened : within(opened) });
      else if (CLOSES[c] && stack.pop()?.c !== CLOSES[c]) even = false;
    }
    // What a line leaves open goes on with its conditional.
    if (ask) asks[stack.length - (/[{([]$/.test(l) ? 1 : 0)] = ask;
    // The parenthesis the call's literal is in, when it is not the line's last bracket: a signal may follow the literal.
    const call = opened?.call && stack.at(/[{([]$/.test(l) ? -2 : -1);
    if (call?.c === '(' && !call.body) call.body = { call: opened.call };
    header = opens ? null : opened;
    return bound ? BOUNDS : typed ? TYPED : inside;
  };
  return { read, even: () => even && (py || !stack.length) };
}
// A type and a name before the parenthesis, and no word of an expression or a query, whose object may have its braces below.
const HEADED = /^(?![^(]*\b(new|select|using|out|in|is|when|where|orderby|and|or|var|switch|fixed)\b)[^;]*$/;
const CALL = /^(?:(?:await|void|new|return)\s+)*[\w$.]+(?:<[^()]*>)?\(/;
// null when the commit is a stub, or what it adds that is none, worded for the finding: the first added line that is
// not a stub's, quoted, or that no line of it is.
const LONG = 2000;
// The statements a file's rows (a line, and whether the commit adds it) put in it, one line each where they span several,
// with the type body each is in. whole: the rows are the whole file (#610), and the lines that were there tell which type
// an added one is in; otherwise each run of added lines is read alone, in no type but its own. sound: the strings ended
// and the brackets added up, so the types were read as the language reads them.
function statements(file, rows, whole) {
  const kind = { ts: TS_FILE.test(file), js: JS_FILE.test(file), go: /\.go$/.test(file), py: /\.py$/.test(file), rs: /\.rs$/.test(file), alias: ALIAS.file.test(file) };
  const added = []; let at = 0; let scan = scanner(file); let stack = blocks(file, whole); let open = null; let depth = 0;
  // The end of the line of code before, and a Python def whose body has not come yet. A line that starts inside a string
  // has no indentation of its own, so it closes no Python block.
  let last = whole ? ':' : ''; let def = null;
  const flush = () => {
    if (!open) return;
    const { l, code, indent } = open; const long = l.length > LONG;
    const body = stack.read(code, indent, !long && SIGNAL.some((re) => re.test(l)));
    // A def given a docstring and nothing else returns None: it signals nothing.
    if (def?.hollow && indent <= def.indent) added.push({ ...def, silent: true });
    def = kind.py && open.added && body !== ABSTRACT_DEF && /^(async\s+)?def\s.*:$/.test(code) ? { ...open } : null;
    // A line that goes on the statement before it is no member, but for a Go constraint's (`~int |`) and the bounds of a
    // Rust header, which may end in a >.
    const goesOn = !kind.py && /[=+*/&|<>?:%^!~.-]$/.test(last) && !(kind.go && last === '|');
    at++;
    if (open.added) added.push({ ...open, at, long, body: long || (goesOn && body !== BOUNDS && body !== TYPED) ? null : body });
    last = code.slice(-1);
    open = null; depth = 0;
  };
  for (const row of rows) {
    if (!whole && !row.added) { flush(); scan = scanner(file); stack = blocks(file); def = null; last = ''; continue; }
    const { text, code, within, doc } = scan.line(row.text, whole && !open && last === ':');
    if (doc) { last = ''; if (def && row.added) def.hollow = true; }
    if (!text || (!kind.py && text[0] === '#' && !(kind.js && /^#[\w$]/.test(text))) || (!whole && /^\*/.test(text))) continue;
    // Lines that were there are joined apart from the added ones, so that neither carries the other.
    if (open && open.added !== row.added) flush();
    open = open ? { ...open, l: `${open.l} ${text}`, code: `${open.code} ${code}`, n: open.n + 1 } : { ...kind, l: text, code, within, added: row.added, n: 1, indent: within ? Infinity : row.text.search(/\S/) };
    for (const c of code) depth += c === '(' ? 1 : c === ')' ? -1 : 0;
    depth = Math.max(0, depth);
    // A line that opens a block ends the join, so a callback's body is read line by line, as before #606. A join opens
    // only on a line that ends inside its parentheses: a whole statement with a ( in a string stands alone, so a signal
    // on it does not cover the lines after it. No join grows past LONG.
    if (!depth || /\{$/.test(code) || (open.n >= 8 && !(kind.js && (HEADER.test(open.code) || (kind.ts && TYPED_PARAMETER.test(open.code))))) || open.l.length > LONG || (open.n === 1 && (!/[(,]$/.test(code) || (kind.go && GO_BLOCK.test(code))))) flush();
  }
  flush();
  if (def?.hollow && whole) added.push({ ...def, silent: true });
  // What the next statement tells of one, when the commit adds both: a call given an empty object or function (empty), and
  // a Java or C# method's header, which has its brace on a line of its own (headed).
  added.forEach((x, i) => {
    const next = added[i + 1];
    if (!next || next.at !== x.at + 1) return;
    x.empty = kind.js && CALL.test(x.code) && !TYPED_PARAMETER.test(x.code) && x.code.endsWith('{') && unclosed(x.code).length > 0 && /^\}+\)+[;,]?$/.test(next.code);
    x.headed = /\.(cs|java)$/.test(file) && next.code === '{' && HEADED.test(x.code);
  });
  return { added, sound: scan.ended() && stack.even() };
}
// git show gives each file whole, or its hunks alone when that is more than 64 MB.
function notStub(repo, hash, prodFiles) {
  const show = (context) => spawnSync('git', [...PLAIN_PATHS, 'show', '--format=', context, hash, '--', ...prodFiles], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let r = show('-U100000000'); const whole = r.status === 0;
  if (!whole) r = show('-U0');
  if (r.status !== 0) return 'nothing git show could read';
  const files = []; let hunk = false;
  for (const raw of (r.stdout ?? '').split(/\r?\n/)) {
    if (raw.startsWith('diff --git ')) hunk = false;
    // git ends a path that has a space with a tab.
    else if (!hunk && raw.startsWith('+++ ')) files.push({ file: raw.slice(4).replace(/\t$/, ''), rows: [] });
    else if (raw.startsWith('@@')) { hunk = true; files.at(-1).rows.push({ text: '', added: false }); }
    else if (hunk && /^[+ ]/.test(raw)) files.at(-1).rows.push({ text: raw.slice(1), added: raw[0] === '+' });
  }
  const lines = files.flatMap(({ file, rows }) => {
    const read = whole ? statements(file, rows, true) : null;
    return (read?.sound ? read : statements(file, rows, false)).added;
  });
  const signal = ({ l }) => SIGNAL.some((re) => re.test(l));
  // A pattern (`if let Some(x) = o {`) and a compiler's condition (`#available(`) call nothing.
  const runs = (code) => CONTROL.test(code) && /[\w$>]\(/.test(code.replace(CONTROL, '').replace(/\blet\s[^=]*=|(?<![\w$.])#\w+\(/g, ''));
  const structure = ({ l, code, go, js, body, empty }) => !empty && (body?.code || !runs(code)) && (/\{$/.test(l) || (go && GO_BLOCK.test(l)) || (/^[{}()[\];,]+$/.test(l) && !(js && l.startsWith('()'))) || (/\{\s*\}$/.test(l) && !l.includes('=')));
  const declaration = ({ l, code, ts: t, js: j, rs, alias, body, headed }) => {
    // Code after a type on one line with it.
    if (t && TYPE_START.test(code) && endsType(code, 0, TYPE_BLOCK.test(code))) return false;
    return body?.member?.test(body.code ? code : l) || (t && (!body?.value || body.call?.signals) && (DECLARATION.some((re) => re.test(l)) || (BODILESS.test(code) && noBody(code)))) || (j && NAMES.test(l)) || ANY_DECLARATION.some((re) => re.test(l)) || (alias && ALIAS.line.test(code)) || ENUM_ON_LINE.test(l) || ((TYPE_HEADER.test(l) || FIELDS_ON_LINE.test(code)) && ((rs && RUST_ENUM.test(code)) || !BODY_IN_BODY.test(code)) && !PROPERTY_BODY.test(code) && !DELEGATED.test(code) && !(j && endsType(code, 0, true))) || (!j && SIGNATURE.test(headed ? `${l};` : l));
  };
  // No stub line is this long (a minified file, a line of data, joined lines of it): code, and no pattern runs on it,
  // since several are quadratic on a line they do not match. A line inside a string is data.
  const bad = lines.find((x) => x.long || x.silent || x.within || !(signal(x) || structure(x) || declaration(x)));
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
  const r = spawnSync('git', [...PLAIN_PATHS, 'log', '--reverse', '--no-merges', '--name-only', '--format=%x00%H%n%s', `--ancestry-path=${start}`, range], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return cantTell(`git log failed (${(r.stderr ?? r.error?.message ?? '').trim().split(/\r?\n/)[0]}); --ancestry-path=<commit> needs git 2.38`);
  const isProd = (f) => !isTest(f) && !NON_PROD.test(f);
  const commits = (r.stdout ?? '').split('\0').filter(Boolean).map((c) => {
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
  const log = spawnSync('git', [...PLAIN_PATHS, 'log', '--reverse', '--full-diff', '--pickaxe-all', '--relative', '--name-only', '--format=%x00%H', '-G', `\\[[xX]\\][[:space:]]+${id}([^0-9A-Za-z_]|$)`, '--', tasksFile], opts);
  if (log.status !== 0) return { files: [], committed: false };
  const [hash, ...inCommit] = (log.stdout ?? '').split('\0').filter(Boolean)[0]?.split(/\r?\n/).filter(Boolean) ?? [];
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

