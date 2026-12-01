/**
 * A new version of the app, installed from the admin panel: the same
 * installer staff would run by hand (CIHOF-Exhibit-Setup-<version>.exe),
 * started from the display so that nobody has to reach the Windows desktop
 * or the administrator account to run it.
 *
 * The installer runs silently and is told to open the app again when it is
 * done. Windows asks for the administrator's password first (its prompt is
 * shown above everything, the exhibit included); the installer then closes
 * the running exhibit, installs for every account, and opens it again. If
 * the prompt is refused, nothing changes and the exhibit carries on.
 */

const installerName = /^CIHOF-Exhibit-Setup-(\d+)\.(\d+)\.(\d+)\.exe$/i;

/** The version an installer's file name says it installs, or why it is not one. */
export function readInstaller(path) {
  // Either separator: a Windows path, whatever system reads it.
  const name = String(path ?? '').split(/[\\/]/).pop();
  const match = installerName.exec(name);
  if (!match) return { problem: `${name || 'That file'} is not an installer of CIHOF Exhibit. Choose a file named like CIHOF-Exhibit-Setup-1.0.1.exe.` };
  return { name, version: match.slice(1, 4).map(Number).join('.') };
}

/** -1, 0 or 1 as version `a` is older than, the same as, or newer than `b`. */
export function compareVersions(a, b) {
  const parts = (version) => String(version).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < Math.max(x.length, y.length); index += 1) {
    const difference = (x[index] ?? 0) - (y[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/** What the admin panel says about installing `version` over the `current` one. */
export function describeInstall(version, current) {
  const order = compareVersions(version, current);
  if (order > 0) return { kind: 'newer', text: `Version ${version}, newer than this display's ${current}.` };
  if (order === 0) return { kind: 'same', text: `Version ${version}, the same as this display has: it installs it again.` };
  return { kind: 'older', text: `Version ${version}, older than this display's ${current}: it goes back to it.` };
}

/** The installer's arguments: silent, and open the app again when it is done. */
export const installerArgs = ['/S', '--force-run'];
