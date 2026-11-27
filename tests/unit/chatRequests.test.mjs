import test from 'node:test'
import assert from 'node:assert/strict'
import { isRequest, isIncomingRequest, isOutgoingRequest, splitConversations, waitingForAccept, previewText } from '../../src/chatLogic.js'

const ME = 'me', c = (id, o = {}) => ({ id, status: 'accepted', requester: 'x', last_text: 'hi', last_sender: 'x', ...o })

test('old conversations (no status) are normal chats', () => {
  const old = { id: 'o', last_text: 'hello', last_sender: 'u2' }
  assert.equal(isRequest(old), false); assert.equal(isIncomingRequest(old, ME), false)
  assert.deepEqual(splitConversations([old], ME).main.map(x => x.id), ['o'])
})
test('a request someone sent me goes to Requests, not the main list', () => {
  const r = c('r', { status: 'request', requester: 'u3' }), ok = c('a'), { main, requests } = splitConversations([r, ok], ME)
  assert.deepEqual(requests.map(x => x.id), ['r']); assert.deepEqual(main.map(x => x.id), ['a'])
  assert.equal(isIncomingRequest(r, ME), true); assert.equal(isOutgoingRequest(r, ME), false)
})
test('a request I sent stays in my main list (pending or declined, I am never told)', () => {
  const pending = c('p', { status: 'request', requester: ME }), declined = c('d', { status: 'declined', requester: ME })
  const { main, requests } = splitConversations([pending, declined], ME)
  assert.deepEqual(main.map(x => x.id).sort(), ['d', 'p']); assert.equal(requests.length, 0)
  assert.equal(isOutgoingRequest(pending, ME), true)
})
test('a request I declined disappears for me', () => {
  const gone = c('g', { status: 'declined', requester: 'u3' })
  const { main, requests } = splitConversations([gone], ME)
  assert.equal(main.length, 0); assert.equal(requests.length, 0)
})
test('the sender of a request gets one message until it is accepted', () => {
  const out = { status: 'request', requester: ME }
  assert.equal(waitingForAccept(out, ME, []), false)
  assert.equal(waitingForAccept(out, ME, [{ sender_id: ME }]), true)
  assert.equal(waitingForAccept(out, ME, [{ sender_id: 'u3' }]), false)               // only THEIR message so far: I may still send my first
  assert.equal(waitingForAccept({ status: 'declined', requester: ME }, ME, []), true)
  assert.equal(waitingForAccept({ status: 'accepted', requester: ME }, ME, [{ sender_id: ME }, { sender_id: ME }]), false)
  assert.equal(waitingForAccept({ status: 'request', requester: 'u3' }, ME, [{ sender_id: ME }]), false)
})
test('inbox preview marks requests I sent', () => {
  assert.equal(previewText(c('p', { status: 'request', requester: ME, last_sender: ME, last_text: 'Hello' }), ME), 'Request sent · You: Hello')
  assert.equal(previewText(c('a', { last_sender: ME, last_text: 'Hello' }), ME), 'You: Hello')
  assert.equal(previewText(c('b', { status: 'request', requester: 'u3', last_text: 'Hi' }), ME), 'Hi')
  assert.equal(previewText({ blocked: true }, ME), 'Blocked')
})
