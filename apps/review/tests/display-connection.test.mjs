import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportProblemHelp } from '../server/display-connection.mjs';

test('an export an earlier display app refuses is explained, with what to do', () => {
  const hidden = JSON.stringify({ error: "ENOENT: no such file or directory, stat 'C:\\Program Files\\CIHOF Exhibit\\resources\\content-source\\public\\media\\videos\\.gitkeep'" });
  assert.match(exportProblemHelp(hidden), /Install the current version of CIHOF Exhibit/);
  assert.match(exportProblemHelp(hidden), /\.gitkeep/);
  const lost = JSON.stringify({ error: 'A file of the current version is missing from the display (002040444a7a).' });
  assert.match(exportProblemHelp(lost), /Go back to it/);
  assert.equal(exportProblemHelp(JSON.stringify({ error: 'Something else.' })), 'Something else.');
  assert.equal(exportProblemHelp('not json'), 'not json');
  assert.equal(exportProblemHelp(''), '');
});
