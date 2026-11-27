import test from 'node:test'
import assert from 'node:assert/strict'
import { IDENTITIES, LOOKING, identityLabel, lookingLabel, validPrefs, compatible, makeAlias, ADJECTIVES, ANIMALS, aliasInitial, aliasHue, mergeBlind, lastStamp, revealState } from '../../src/blindLogic.js'

const u = (identity, looking) => ({ identity, looking })

test('identifier is required but has an opt-out; labels', () => {
  assert.deepEqual(IDENTITIES.map(i => i[0]), ['female', 'male', 'private']); assert.deepEqual(LOOKING.map(i => i[0]), ['any', 'female', 'male'])
  assert.equal(identityLabel('private'), 'Prefer not to say'); assert.equal(identityLabel('zzz'), 'Private'); assert.equal(lookingLabel('any'), 'Anyone')
  assert.equal(validPrefs(u('female', 'any')), true); assert.equal(validPrefs(u('', 'any')), false); assert.equal(validPrefs(u('male', 'robots')), false); assert.equal(validPrefs(null), false)
})
test('a match needs both sides to accept each other', () => {
  assert.equal(compatible(u('female', 'male'), u('male', 'female')), true)
  assert.equal(compatible(u('female', 'male'), u('male', 'male')), false)            // he does not want to meet a female
  assert.equal(compatible(u('female', 'female'), u('male', 'any')), false)           // she wants a female
  assert.equal(compatible(u('female', 'any'), u('male', 'any')), true)
  assert.equal(compatible(u('private', 'any'), u('male', 'any')), true)
  assert.equal(compatible(u('private', 'any'), u('male', 'female')), false)          // "prefer not to say" only meets people open to anyone
  assert.equal(compatible(u('private', 'female'), u('female', 'any')), true)
  assert.equal(compatible(null, u('male', 'any')), false)
})
test('nicknames come from the word lists and never leak anything', () => {
  for (let i = 0; i < 30; i++) { const [a, n] = makeAlias().split(' '); assert.ok(ADJECTIVES.includes(a) && ANIMALS.includes(n)) }
  assert.equal(makeAlias(() => 0), 'Blue Fox'); assert.equal(aliasInitial('blue fox'), 'B'); assert.equal(aliasInitial(''), '?')
  assert.equal(aliasHue('Blue Fox'), aliasHue('Blue Fox')); assert.ok(aliasHue('Red Owl') >= 0 && aliasHue('Red Owl') < 360)
})
test('messages merge by id, oldest first', () => {
  const a = { id: '1', created_at: '2026-11-27T10:00:00Z', body: 'a' }, b = { id: '2', created_at: '2026-11-27T10:01:00Z', body: 'b' }
  assert.deepEqual(mergeBlind([b], [a]).map(m => m.id), ['1', '2'])
  assert.equal(mergeBlind([a, b], { ...a, body: 'a2' }).length, 2); assert.equal(mergeBlind([a], { ...a, body: 'a2' })[0].body, 'a2')
  assert.deepEqual(mergeBlind(null, null), []); assert.equal(lastStamp([a, b]), b.created_at); assert.equal(lastStamp([]), null)
})
test('reveal needs both: none, asked, wants, done', () => {
  assert.equal(revealState(null), 'none'); assert.equal(revealState({}), 'none')
  assert.equal(revealState({ i_revealed: true }), 'asked'); assert.equal(revealState({ peer_revealed: true }), 'wants')
  assert.equal(revealState({ i_revealed: true, peer_revealed: true, revealed: true }), 'done')
  assert.equal(revealState({ peer_revealed: true, i_revealed: true }), 'asked')       // both flags without revealed_at yet: still waiting for the database
})
