// Shared by live-board.test.mjs and media.test.mjs (#592): node arguments that start a script as if on Windows with the
// given vhs on PATH, so the refusal of vhs 2.0.0 there is tested on every system. Windows starts only an .exe without
// a shell, and no small one prints a vhs version, so the preload answers `vhs --version` itself.
export function windowsWithVhs(version) {
  const preload = `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
Object.defineProperty(process, 'platform', { value: 'win32' });
const real = cp.execFileSync;
cp.execFileSync = (file, ...rest) => (file === 'vhs' ? ${JSON.stringify(`vhs version ${version}\n`)} : real(file, ...rest));
syncBuiltinESMExports();`;
  return ['--import', `data:text/javascript,${encodeURIComponent(preload)}`];
}
