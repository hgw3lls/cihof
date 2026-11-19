import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

/**
 * Builds the installed exhibit as a desktop app.
 *
 *   npm run package:kiosk-app                  for this computer's system
 *   npm run package:kiosk-app -- --target=win  a Windows installer, from any system
 *   npm run package:kiosk-app -- --target=win-zip   a portable Windows folder, from any system
 *   npm run package:kiosk-app -- --target=mac | linux
 *   npm run package:kiosk-app -- --with-films  carry the films inside the app, as before
 *   npm run package:kiosk-app -- --keep-package  keep the kiosk package it is built from
 *
 * By default the app carries no films, so the installer is small: the display
 * plays them from a folder chosen in its admin panel (a copy of the project's
 * public/media/videos, on the display's own drive). With --with-films it
 * carries all of them, about 20 GB, and needs no folder.
 *
 * It is built from a kiosk package (npm run package:kiosk), which it makes
 * first in release/cihof-kiosk-<revision>/. Once the app is built, that
 * package has served its purpose, so it is removed, unless --keep-package is
 * given or the build fails. Only the package this run wrote is removed; every
 * other package in release/ is left alone. (The packaging step replaces a
 * package of the same release, so one by that name is this run's either way.)
 *
 * Writes to release/app/. Like the kiosk package it carries kiosk-only films,
 * so it is built by hand, on the machine that holds the video files, and never
 * published. The Windows installer and the portable zip both build on any
 * system.
 */

const root = resolve(import.meta.dirname, '..');
const app = join(root, 'apps', 'kiosk-app');
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', ...options });
  if (result.status !== 0) {
    console.error(`\n${command} ${args.join(' ')} failed. Nothing more was built.`);
    process.exit(result.status ?? 1);
  }
};

const argument = process.argv.slice(2).find((a) => a.startsWith('--target='));
const host = { win32: 'win', darwin: 'mac' }[process.platform] ?? 'linux';
const target = argument ? argument.slice('--target='.length) : host;
const builderArgs = {
  // The installer's program file is given its icon and version details.
  // electron-builder does that in JavaScript (resedit), on any system: no
  // Windows or Wine needed. The portable zip leaves it as Electron ships it.
  win: ['--win', 'nsis', '--x64', '-c.win.signAndEditExecutable=true'],
  'win-zip': ['--win', 'zip', '--x64'],
  mac: ['--mac', 'dmg'],
  linux: ['--linux', 'AppImage'],
}[target];
if (!builderArgs) {
  console.error(`--target=${target} is not one of win, win-zip, mac, linux.`);
  process.exit(1);
}

// 1. The exhibit itself: the kiosk build, served at "/".
const withFilms = process.argv.includes('--with-films');
const releases = join(root, 'release');
const packages = () => (existsSync(releases) ? readdirSync(releases).filter((name) => name.startsWith('cihof-kiosk-')) : []);
const started = Date.now();
run(process.execPath, [join(root, 'scripts', 'package-kiosk.mjs'), ...(withFilms ? [] : ['--without-films'])]);
const newest = packages()
  .map((name) => join(releases, name))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
// Written by this run: the packaging step deletes and recreates its folder,
// so this holds even when a package by that name was there before, as after
// a failed build or one run with --keep-package. Only that package is removed.
const madeHere = Boolean(newest) && statSync(newest).mtimeMs >= started - 1000;

// 2. The app's own tools, installed only here and only when needed.
if (!existsSync(join(app, 'node_modules', 'electron-builder'))) run('npm', ['ci'], { cwd: app });
if (!existsSync(join(app, 'node_modules', 'electron', 'dist'))) {
  run(process.execPath, [join(app, 'node_modules', 'electron', 'install.js')], { cwd: app });
}

// 3. Stage and build.
run(process.execPath, [join(app, 'scripts', 'stage.mjs'), `--site=${join(newest, 'site')}`], { cwd: app });
run('npx', ['electron-builder', ...builderArgs], { cwd: app });
// Every source file the app lists as delivered must be in what was built:
// the display exports them, and one missing stops the export.
for (const resources of builtResources(join(releases, 'app'))) {
  const listed = Object.keys(JSON.parse(readFileSync(join(resources, 'content-source', 'content.json'), 'utf8')).source);
  const missing = listed.filter((path) => !existsSync(join(resources, 'content-source', ...path.split('/'))));
  if (missing.length) {
    console.error(`The built app lacks ${missing.length} source file(s) it lists as delivered: ${missing.slice(0, 5).join(', ')}`);
    process.exit(1);
  }
  console.log(`Checked: all ${listed.length} delivered source files are in ${relative(root, resources)}.`);
}
// Beside the installer, so whoever installs it has the guide for that release.
copyFileSync(join(root, 'docs', 'staff-guide.md'), join(releases, 'app', 'STAFF-GUIDE.md'));
copyFileSync(join(root, 'docs', 'sign-off.md'), join(releases, 'app', 'sign-off.md'));
copyFileSync(join(root, 'docs', 'opening-plan.md'), join(releases, 'app', 'opening-plan.md'));
copyFileSync(join(root, 'docs', 'handover-checklist.md'), join(releases, 'app', 'handover-checklist.md'));
cpSync(join(root, 'docs', 'training'), join(releases, 'app', 'training'), { recursive: true });
// What the release holds, films included or not, kept beside the installer.
if (existsSync(join(newest, 'MANIFEST.json'))) copyFileSync(join(newest, 'MANIFEST.json'), join(releases, 'app', 'MANIFEST.json'));

// The app carries the package's site, so the package itself is no longer needed.
if (madeHere && !process.argv.includes('--keep-package')) {
  rmSync(newest, { recursive: true, force: true });
  console.log(`\nRemoved the kiosk package it was built from (${basename(newest)}); pass --keep-package to keep it.`);
} else if (!madeHere) {
  console.log(`\nLeft ${basename(newest)} in place: this build did not write it.`);
}

console.log(`\nKiosk app for ${target} written to ${join(releases, 'app')}`);
console.log(withFilms
  ? 'It carries the films.'
  : 'It carries no films: on the display, choose the films folder in the admin panel (Films).');
console.log(withFilms
  ? 'KIOSK ONLY: it carries kiosk-only films. Never publish it.\n'
  : 'KIOSK ONLY: it carries the films\' kiosk-only captions and transcripts. Never publish it.\n');

/** The resources folders electron-builder wrote: unpacked Windows, Linux, or inside a Mac app. */
function builtResources(out) {
  const found = [];
  for (const name of existsSync(out) ? readdirSync(out) : []) {
    const folder = join(out, name);
    if (existsSync(join(folder, 'resources', 'content-source', 'content.json'))) found.push(join(folder, 'resources'));
    for (const inner of /^mac/.test(name) && statSync(folder).isDirectory() ? readdirSync(folder) : []) {
      const resources = join(folder, inner, 'Contents', 'Resources');
      if (existsSync(join(resources, 'content-source', 'content.json'))) found.push(resources);
    }
  }
  return found;
}
