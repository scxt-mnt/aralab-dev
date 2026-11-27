import test from 'node:test'
import assert from 'node:assert/strict'
import { REPORT_REASONS, reasonLabel, clean, canSend, previewText, timeLabel, dayLabel, groupByDay, mergeMessage, mergeMany, unreadByConv, seenId, otherId, badgeText, MAX_LEN } from '../../src/chatLogic.js'

const NOW = new Date(2026, 10, 23, 15, 0, 0)
const at = (daysAgo, h = 9) => new Date(2026, 10, 23 - daysAgo, h, 0, 0).toISOString()

test('otherId picks the other person of the pair', () => {
  const c = { user_a: 'a', user_b: 'b' }
  assert.equal(otherId(c, 'a'), 'b')
  assert.equal(otherId(c, 'b'), 'a')
})

test('clean trims, collapses blank lines and caps the length', () => {
  assert.equal(clean('  hi  \n\n\n\nthere  '), 'hi\n\nthere')
  assert.equal(clean(null), '')
  assert.equal(clean('x'.repeat(MAX_LEN + 50)).length, MAX_LEN)
})

test('a message needs text or a reviewer', () => {
  assert.equal(canSend('   ', null), false)
  assert.equal(canSend('hi', null), true)
  assert.equal(canSend('', 'rv1'), true)
})

test('inbox preview says You: for my own last message and has a friendly empty state', () => {
  assert.equal(previewText({ last_text: 'See you', last_sender: 'me' }, 'me'), 'You: See you')
  assert.equal(previewText({ last_text: 'See you', last_sender: 'u2' }, 'me'), 'See you')
  assert.match(previewText({ last_text: '' }, 'me'), /Say hi/)
})

test('day labels: Today, Yesterday, then a date', () => {
  assert.equal(dayLabel(at(0), NOW), 'Today')
  assert.equal(dayLabel(at(1), NOW), 'Yesterday')
  assert.ok(!['Today', 'Yesterday'].includes(dayLabel(at(5), NOW)))
  assert.equal(timeLabel(at(1), NOW), 'Yesterday')
  assert.equal(timeLabel('', NOW), '')
})

test('groupByDay keeps order and starts a new group per day', () => {
  const g = groupByDay([{ id: 1, created_at: at(1, 8) }, { id: 2, created_at: at(1, 20) }, { id: 3, created_at: at(0, 9) }], NOW)
  assert.deepEqual(g.map(x => [x.label, x.items.length]), [['Yesterday', 2], ['Today', 1]])
})

test('mergeMessage dedupes by id (realtime + send result), updates in place and sorts', () => {
  let l = []
  l = mergeMessage(l, { id: 'b', created_at: at(0, 10), body: 'two' })
  l = mergeMessage(l, { id: 'a', created_at: at(0, 9), body: 'one' })
  l = mergeMessage(l, { id: 'b', created_at: at(0, 10), body: 'two', read_at: 'x' })
  assert.deepEqual(l.map(m => m.id), ['a', 'b'])
  assert.equal(l[1].read_at, 'x')
  assert.equal(mergeMessage(l, null), l)
  assert.equal(mergeMany([], [{ id: 1, created_at: 'a' }, { id: 1, created_at: 'a' }]).length, 1)
})

test('unread counts per conversation', () => {
  assert.deepEqual(unreadByConv([{ conversation_id: 'c1' }, { conversation_id: 'c1' }, { conversation_id: 'c2' }]), { c1: 2, c2: 1 })
})

test('Seen sits under my newest message only when it was read, and ignores deleted ones', () => {
  const m = (id, sender_id, read_at = null, deleted_at = null) => ({ id, sender_id, read_at, deleted_at })
  assert.equal(seenId([m(1, 'me', 'r'), m(2, 'u2')], 'me'), 1)
  assert.equal(seenId([m(1, 'me', 'r'), m(2, 'me')], 'me'), null)
  assert.equal(seenId([m(1, 'me', 'r'), m(2, 'me', null, 'd')], 'me'), 1)
  assert.equal(seenId([m(1, 'u2')], 'me'), null)
})

test('badge text caps at 99+', () => {
  assert.equal(badgeText(7), '7')
  assert.equal(badgeText(250), '99+')
})

test('report reasons match the database check constraint', () => {
  assert.deepEqual(REPORT_REASONS.map(r => r[0]), ['spam', 'harassment', 'inappropriate', 'other'])
  assert.equal(reasonLabel('harassment'), 'Harassment or bullying')
  assert.equal(reasonLabel('zzz'), 'zzz')
})

test('a blocked conversation says Blocked in the inbox', () => {
  assert.equal(previewText({ last_text: 'hi', last_sender: 'u2', blocked: true }, 'me'), 'Blocked')
})
