/** T-213: cursor por feed em Source.lastCursor (contratos 1.5.0). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedCursor, withFeedCursor } from './sync';

test('formato antigo (cursor solto) = feed updates; v2 guarda os dois feeds', () => {
  const antigo = { v: 1, day: '2026-12-01' };
  assert.deepEqual(feedCursor(antigo, 'updates'), antigo);
  assert.equal(feedCursor(antigo, 'proposals'), null);
  assert.equal(feedCursor(null, 'updates'), null);
  const v2 = withFeedCursor(antigo, 'proposals', { p: 3 });
  assert.deepEqual(v2, { v: 2, feeds: { updates: antigo, proposals: { p: 3 } } });
  assert.deepEqual(feedCursor(v2, 'updates'), antigo);
  assert.deepEqual(feedCursor(v2, 'proposals'), { p: 3 });
  assert.deepEqual(withFeedCursor(v2, 'proposals', null), { v: 2, feeds: { updates: antigo, proposals: null } });
});
