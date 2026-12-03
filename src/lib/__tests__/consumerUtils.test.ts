import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAnchorSegments,
// @ts-expect-error Node 24 native TS runner requires .ts extension
} from '../anchorSegments.ts';

function anchorsOf(point: string): string[] {
  return parseAnchorSegments(point)
    .filter((s) => s.isAnchor)
    .map((s) => s.text.trim());
}

test('honors explicit **bold** markers when present', () => {
  const segs = parseAnchorSegments('The **Federal Reserve** cut rates by **0.25%** today.');
  assert.deepEqual(segs, [
    { text: 'The ', isAnchor: false },
    { text: 'Federal Reserve', isAnchor: true },
    { text: ' cut rates by ', isAnchor: false },
    { text: '0.25%', isAnchor: true },
    { text: ' today.', isAnchor: false },
  ]);
});

test('does not blindly bold first two words when there is no punctuated lead-in', () => {
  assert.deepEqual(
    anchorsOf('A new study shows sleep improves memory by 20%.'),
    ['20%.']
  );
});

test('bolds punctuated lead-in phrases', () => {
  assert.deepEqual(
    anchorsOf('According to Reuters, the company will invest $1 billion.'),
    ['According to Reuters,', '$1']
  );
});

test('ignores sentence-initial capitalized words unless they are acronyms', () => {
  assert.deepEqual(
    anchorsOf('Researchers tested the drug. Patients recovered in 14 days.'),
    ['14']
  );
  assert.deepEqual(
    anchorsOf('NASA launched a probe toward Mars.'),
    ['NASA', 'Mars.']
  );
});

test('skips days of the week and months', () => {
  assert.deepEqual(
    anchorsOf('Leaders met in Geneva on Monday in January.'),
    ['Geneva']
  );
});

test('caps non-lead-in anchor spans to at most 3', () => {
  const anchors = anchorsOf(
    'Talks between Google, Microsoft, Meta, Amazon, and Nvidia concluded in 2026.'
  );
  assert.equal(anchors.length, 3);
});
