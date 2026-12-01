import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmDefaults, readFilmSettings } from '../src/app/film-settings.ts';

test('an address with no film settings offers captions and transcripts, at full volume', () => {
  assert.deepEqual(readFilmSettings(''), filmDefaults);
});

test('each saved choice is read from the address', () => {
  assert.deepEqual(readFilmSettings('?captions=0&transcripts=0&volume=25'), { captions: false, transcripts: false, volume: 0.25 });
  assert.deepEqual(readFilmSettings('?captions=1&transcripts=1&volume=100'), filmDefaults);
});

test('only an explicit off turns them off; a volume not offered is full volume, never silence', () => {
  assert.deepEqual(readFilmSettings('?captions=no&transcripts=&volume=0'), filmDefaults);
  assert.equal(readFilmSettings('?volume=33').volume, 1);
  assert.equal(readFilmSettings('?volume=-5').volume, 1);
});
