#!/usr/bin/env node
// Checks every feature's finished test tasks against the tests as they are now, with no model:
//
//   node tools/drift.mjs [repo]
//
// One line per problem and per task it could not check (a spec defining no FR it reads, #371; a missing path a
// shallow clone cannot place, #572), then the counts. Exit 0 without either, 1 with any, 2 when the repo has no specs/.
// The check itself is hooks/speckit-drift.mjs, which the installed hook also runs on the active feature
// when spec-gatekeeper reports APPROVED (#228); what counts as drift is described there.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drift } from '../hooks/speckit-drift.mjs';

export { drift };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  let spec = false; let feature = null; let repoArg = '.';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--spec') spec = true;
    else if (argv[i] === '--feature') feature = argv[++i] ?? null;
    else repoArg = argv[i];
  }
  let r;
  try { r = drift(path.resolve(repoArg), { feature, spec }); } catch (e) { console.error(`drift: ${e.message}`); process.exit(2); }
  for (const p of r.problems) console.log(p);
  for (const u of r.unchecked ?? []) console.log(u);
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const total = r.problems.length + (r.unchecked?.length ?? 0);
  const found = [r.problems.length ? n(r.problems.length, 'problem') : null, r.unchecked?.length ? `${r.unchecked.length} unchecked` : null].filter(Boolean);
  console.log(`${n(r.tasks, 'test task')} in ${n(r.features, 'feature')} checked, ${total ? found.join(', ') : 'no drift'}`);
  process.exit(total ? 1 : 0);
}
