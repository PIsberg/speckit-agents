// The work folders of the developer tools that remove theirs whole before a run (#566): tools/live-board.mjs and
// docs/media/record.mjs. A folder is taken when it is new, empty, or holds only what a run of that tool writes at its
// top; anything else is refused with nothing removed, so a mistyped path, `.` or the home folder is never wiped.
// tools/full-run.mjs keeps its own twin of the rule (outProblem) for its --out.
import fs from 'node:fs';

// tools/live-board.mjs: setup()'s repo and config, widthFor's probes, the tape, vhs's screens and L6's hashes.
export const LIVE_BOARD_WRITES = ['repo', 'config', 'live.tape', 'frames.txt', 'before.sha', 'after.sha', /^probe-\d+\.(txt|tape)$/];

// docs/media/record.mjs: the scratch repo, the GIFs and screenshots (out), the frames read for the name check, the
// recorded session's temp folder, and each tape's copy, text dump and frames' text.
export const recordWrites = (tapes) => ['repo', 'out', 'frames', 'tmp', ...tapes.flatMap((t) => [`${t}.tape`, `${t}.txt`, `${t}.frames.txt`])];

// null when `dir` may be removed, else why not. `writes` holds names and patterns; `tool` names the tool in the message.
export function workProblem(dir, writes, tool) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) {
    if (e.code === 'ENOENT') return null;
    return e.code === 'ENOTDIR' ? `${dir} is a file, not a folder` : `${dir} cannot be read (${e.code})`;
  }
  const ours = (n) => writes.some((w) => (typeof w === 'string' ? w === n : w.test(n)));
  const other = names.filter((n) => !ours(n)).sort();
  if (!other.length) return null;
  return `${dir} holds ${other.slice(0, 3).join(', ')}${other.length > 3 ? ` and ${other.length - 3} more` : ''}, which no run of ${tool} wrote, `
    + 'and a run starts by removing the folder. Give it a new or empty folder, or one of an earlier run.';
}
