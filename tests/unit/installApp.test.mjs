import test from 'node:test'
import assert from 'node:assert/strict'
import { isIos, installState } from '../../src/installApp.js'

test('isIos detects iPhone, iPad and iPadOS-as-Mac', () => {
  assert.equal(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 5), true)
  assert.equal(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), true)
  assert.equal(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), false)
  assert.equal(isIos('Mozilla/5.0 (Linux; Android 14)', 5), false)
})
test('installState falls back to manual outside a browser', () => {
  assert.equal(installState(), 'manual')
})
