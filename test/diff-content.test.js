import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diffContent } from '../lib/diff-content.js';

describe('diffContent', () => {
  it('reports identical texts with 100% similarity and no hunks', () => {
    const text = 'Alpha\nBeta\nGamma\n';
    const result = diffContent(text, text);

    assert.equal(result.stats.identical, true);
    assert.equal(result.stats.added, 0);
    assert.equal(result.stats.removed, 0);
    assert.equal(result.stats.changed, 0);
    assert.equal(result.stats.unchanged, 3);
    assert.equal(result.stats.totalOldLines, 3);
    assert.equal(result.stats.totalNewLines, 3);
    assert.equal(result.stats.similarity, 100);
    assert.deepEqual(result.hunks, []);
    assert.equal(result.rowsRendered, 0);
  });

  it('handles nullish and empty inputs safely', () => {
    const emptyBoth = diffContent(null, undefined);
    assert.equal(emptyBoth.stats.identical, true);
    assert.deepEqual(emptyBoth.hunks, []);

    const addedOnly = diffContent('Hello world\n', '');
    assert.equal(addedOnly.stats.identical, false);
    assert.equal(addedOnly.stats.added, 1);
    assert.equal(addedOnly.stats.removed, 0);
    assert.equal(addedOnly.hunks[0].rows[0].kind, 'add');
    assert.equal(addedOnly.hunks[0].rows[0].oldLine, null);
    assert.equal(addedOnly.hunks[0].rows[0].newLine, 1);
  });

  it('treats stagingText as base and localText as target for additions and removals', () => {
    const staging = 'Line 1\nRemoved line\nLine 3\n';
    const local = 'Line 1\nLine 3\nAdded line\n';
    const result = diffContent(local, staging);

    assert.equal(result.stats.identical, false);
    assert.equal(result.stats.removed, 1);
    assert.equal(result.stats.added, 1);
    assert.equal(result.stats.changed, 0);
    assert.equal(result.stats.unchanged, 2);

    const rows = result.hunks[0].rows;
    const delRow = rows.find((r) => r.kind === 'del');
    const addRow = rows.find((r) => r.kind === 'add');
    assert.equal(delRow.oldText, 'Removed line');
    assert.equal(delRow.oldLine, 2);
    assert.equal(delRow.newLine, null);
    assert.equal(addRow.newText, 'Added line');
    assert.equal(addRow.oldLine, null);
    assert.equal(addRow.newLine, 3);
  });

  it('pairs removed and added lines into modified rows with word-level segments', () => {
    const staging = 'Welcome to staging site\n';
    const local = 'Welcome to local site\n';
    const result = diffContent(local, staging);

    assert.equal(result.stats.changed, 1);
    assert.equal(result.stats.added, 0);
    assert.equal(result.stats.removed, 0);

    const modRow = result.hunks[0].rows[0];
    assert.equal(modRow.kind, 'mod');
    assert.equal(modRow.oldLine, 1);
    assert.equal(modRow.newLine, 1);
    assert.deepEqual(modRow.oldSegments, [
      { t: 'Welcome to ', k: 'same' },
      { t: 'staging', k: 'del' },
      { t: ' site', k: 'same' },
    ]);
    assert.deepEqual(modRow.newSegments, [
      { t: 'Welcome to ', k: 'same' },
      { t: 'local', k: 'add' },
      { t: ' site', k: 'same' },
    ]);
  });

  it('pairs unequal change blocks into mod rows plus trailing add or del rows', () => {
    const staging = 'One\nTwo\n';
    const local = 'One modified\nTwo modified\nThree added\n';
    const result = diffContent(local, staging);

    assert.equal(result.stats.changed, 2);
    assert.equal(result.stats.added, 1);
    assert.equal(result.stats.removed, 0);
    assert.deepEqual(
      result.hunks[0].rows.map((r) => r.kind),
      ['mod', 'mod', 'add'],
    );
  });

  it('respects ignoreWhitespace option for leading and trailing whitespace', () => {
    const staging = '  Hello world  \n';
    const local = 'Hello world\n';

    const defaultRes = diffContent(local, staging);
    assert.equal(defaultRes.stats.identical, true);

    const strictRes = diffContent(local, staging, { ignoreWhitespace: false });
    assert.equal(strictRes.stats.identical, false);
    assert.equal(strictRes.stats.changed, 1);
  });

  it('builds separate hunks with 4-line context when changes are far apart and merges nearby changes', () => {
    const baseLines = Array.from({ length: 20 }, (_, i) => `Line ${i + 1}`);
    const staging = baseLines.join('\n') + '\n';

    const farLocalLines = [...baseLines];
    farLocalLines[0] = 'Line 1 changed';
    farLocalLines[19] = 'Line 20 changed';
    const farRes = diffContent(farLocalLines.join('\n') + '\n', staging);

    assert.equal(farRes.hunks.length, 2);
    assert.equal(farRes.hunks[0].oldStart, 1);
    assert.equal(farRes.hunks[0].oldEnd, 5);
    assert.equal(farRes.hunks[0].changes, 1);
    assert.equal(farRes.hunks[1].oldStart, 16);
    assert.equal(farRes.hunks[1].oldEnd, 20);
    assert.equal(farRes.hunks[1].changes, 1);

    const nearLocalLines = [...baseLines];
    nearLocalLines[4] = 'Line 5 changed';
    nearLocalLines[10] = 'Line 11 changed';
    const nearRes = diffContent(nearLocalLines.join('\n') + '\n', staging);

    assert.equal(nearRes.hunks.length, 1);
    assert.equal(nearRes.hunks[0].oldStart, 1);
    assert.equal(nearRes.hunks[0].oldEnd, 15);
    assert.equal(nearRes.hunks[0].changes, 2);
  });

  it('falls back to whole-line segments for very long lines (> 6000 chars)', () => {
    const staging = 'a'.repeat(6005) + '\n';
    const local = 'b'.repeat(6005) + '\n';
    const result = diffContent(local, staging);

    const modRow = result.hunks[0].rows[0];
    assert.equal(modRow.kind, 'mod');
    assert.deepEqual(modRow.oldSegments, [{ t: 'a'.repeat(6005), k: 'del' }]);
    assert.deepEqual(modRow.newSegments, [{ t: 'b'.repeat(6005), k: 'add' }]);
  });

  it('caps segments per modified line at 220', () => {
    const wordsOld = Array.from({ length: 150 }, (_, i) => `w${i} a`).join(' ');
    const wordsNew = Array.from({ length: 150 }, (_, i) => `w${i} b`).join(' ');
    const result = diffContent(wordsNew + '\n', wordsOld + '\n');

    const modRow = result.hunks[0].rows[0];
    assert.equal(modRow.oldSegments.length, 220);
    assert.equal(modRow.newSegments.length, 220);
    assert.equal(modRow.oldSegments[219].k, 'same');
  });

  it('truncates payload rows at 4500', () => {
    const staging = Array.from({ length: 4600 }, (_, i) => `line ${i}`).join('\n') + '\n';
    const local =
      Array.from({ length: 4600 }, (_, i) => (i % 5 === 0 ? `changed ${i}` : `line ${i}`)).join('\n') + '\n';
    const result = diffContent(local, staging);

    assert.equal(result.truncated, true);
    assert.equal(result.rowsRendered, 4500);
    assert.equal(result.hunks.length, 1);
    assert.equal(result.hunks[0].rows.length, 4500);
    assert.equal(result.hunks[0].truncated, true);
  });
});
