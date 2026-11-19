import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, describeInstall, installerArgs, readInstaller } from '../src/app-update.mjs';

test('only an installer of CIHOF Exhibit is taken, and its version read from its name', () => {
  assert.deepEqual(readInstaller('D:\\CIHOF-display-handoff\\1 Display\\CIHOF-Exhibit-Setup-1.0.1.exe'), { name: 'CIHOF-Exhibit-Setup-1.0.1.exe', version: '1.0.1' });
  assert.equal(readInstaller('/Volumes/NO NAME/cihof-exhibit-setup-2.10.0.exe').version, '2.10.0');
  for (const wrong of ['CIHOF-Staff-Portal-Setup-1.0.0.exe', 'CIHOF-Exhibit-Setup-1.0.0.exe.blockmap', 'setup.exe', 'CIHOF-Exhibit-Setup-1.0.exe', '', null]) {
    assert.match(readInstaller(wrong).problem, /not an installer of CIHOF Exhibit/);
  }
});

test('versions compare by number, not by text', () => {
  assert.equal(compareVersions('1.0.10', '1.0.9'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('1.0.0', '1.1.0'), -1);
  assert.equal(describeInstall('1.0.1', '1.0.0').kind, 'newer');
  assert.equal(describeInstall('1.0.0', '1.0.0').kind, 'same');
  assert.equal(describeInstall('0.9.0', '1.0.0').kind, 'older');
});

test('the installer runs silently and opens the app again', () => {
  assert.deepEqual(installerArgs, ['/S', '--force-run']);
});
