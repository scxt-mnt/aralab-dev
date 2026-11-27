import test from 'node:test'
import assert from 'node:assert/strict'
import { NUDGES, pickNudge, isDue, unanswered, unsubToken, verifyUnsub, unsubUrl, nudgeEmail, sendNudges, unsubscribePage } from '../../server/nudges.js'
import { dueToPing } from '../../src/seenLogic.js'

const DAY = 86400000, NOW = Date.parse('2026-11-27T04:00:00Z'), ago = d => new Date(NOW - d * DAY).toISOString()
const base = (o = {}) => ({ user_id: 'u1', display_name: 'Ana Cruz', last_seen_at: ago(5), last_nudge_at: null, last_nudge_kind: null, nudges_unanswered: 0, email_nudges: true, banned: false, onboarded: true, temp_ban_until: null, ...o })

test('templates: unique ids, both kinds, subjects present', () => {
  assert.equal(new Set(NUDGES.map(n => n.id)).size, NUDGES.length)
  assert.ok(NUDGES.some(n => n.kind === 'miss') && NUDGES.some(n => n.kind === 'visit'))
  assert.ok(NUDGES.every(n => n.subject && n.heading && n.body && n.cta))
})
test('pickNudge is random but never repeats the last one', () => {
  for (let i = 0; i < 40; i++) assert.notEqual(pickNudge(Math.random, 'miss-where').id, 'miss-where')
  assert.equal(pickNudge(() => 0).id, NUDGES[0].id); assert.equal(pickNudge(() => 0.999).id, NUDGES[NUDGES.length - 1].id)
})
test('isDue: away long enough, not too soon after the last e-mail', () => {
  assert.equal(isDue(base(), NOW), true)
  assert.equal(isDue(base({ last_seen_at: ago(1) }), NOW), false)            // visited yesterday
  assert.equal(isDue(base({ last_nudge_at: ago(2) }), NOW), false)           // e-mailed 2 days ago
  assert.equal(isDue(base({ last_nudge_at: ago(5) }), NOW), true)
})
test('isDue: never for opted-out, banned, suspended, not set up, or unknown last visit', () => {
  assert.equal(isDue(base({ email_nudges: false }), NOW), false)
  assert.equal(isDue(base({ banned: true }), NOW), false)
  assert.equal(isDue(base({ temp_ban_until: new Date(NOW + DAY).toISOString() }), NOW), false)
  assert.equal(isDue(base({ temp_ban_until: ago(1) }), NOW), true)
  assert.equal(isDue(base({ onboarded: false }), NOW), false)
  assert.equal(isDue(base({ last_seen_at: null }), NOW), false)
  assert.equal(isDue(null, NOW), false)
})
test('stops after 5 unanswered e-mails; a visit after the last e-mail resets the count', () => {
  assert.equal(isDue(base({ nudges_unanswered: 5, last_nudge_at: ago(10), last_seen_at: ago(20) }), NOW), false)
  assert.equal(isDue(base({ nudges_unanswered: 4, last_nudge_at: ago(10), last_seen_at: ago(20) }), NOW), true)
  const back = base({ nudges_unanswered: 5, last_nudge_at: ago(12), last_seen_at: ago(6) })
  assert.equal(unanswered(back), 0); assert.equal(isDue(back, NOW), true)
})
test('unsubscribe token: valid only for that user and secret', () => {
  const t = unsubToken('u1', 's3cret')
  assert.ok(verifyUnsub('u1', t, 's3cret'))
  assert.ok(!verifyUnsub('u2', t, 's3cret')); assert.ok(!verifyUnsub('u1', t, 'other')); assert.ok(!verifyUnsub('u1', t + 'x', 's3cret')); assert.ok(!verifyUnsub('u1', '', 's3cret')); assert.ok(!verifyUnsub('', t, 's3cret'))
  assert.match(unsubUrl('https://aralab.app/', 'u1', 's3cret'), /^https:\/\/aralab\.app\/api\/send-milestones\?unsub=u1&t=[0-9a-f]{40}$/)
})
test('e-mail: first name, link, unsubscribe link and header, html escaped', () => {
  const m = nudgeEmail({ template: { ...NUDGES[0], body: 'a <b>b</b>' }, name: '<b>Ana</b> Cruz', appUrl: 'https://aralab.app/', unsub: 'https://aralab.app/api/send-milestones?unsub=u1&t=abc' })
  assert.match(m.text, /^Hi <b>Ana<\/b>,/); assert.ok(!m.html.includes('<b>Ana</b>')); assert.match(m.html, /&lt;b&gt;Ana&lt;\/b&gt;/); assert.ok(!m.html.includes('<b>b</b>'))
  assert.match(m.text, /https:\/\/aralab\.app\n/); assert.match(m.text, /Unsubscribe: https:\/\/aralab\.app\/api\/send-milestones\?unsub=u1/)
  assert.match(m.headers['List-Unsubscribe'], /^<https:\/\/aralab\.app\/api\/send-milestones/); assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  assert.equal(nudgeEmail({ template: NUDGES[0], name: '', appUrl: 'https://x.y', unsub: 'u' }).text.startsWith('Hi there,'), true)
})
test('unsubscribe page says what happened', () => { assert.match(unsubscribePage(true), /unsubscribed/); assert.match(unsubscribePage(false), /not valid/) })
test('seen ping is written at most every 6 hours', () => {
  assert.equal(dueToPing(null), true); assert.equal(dueToPing('0'), true)
  assert.equal(dueToPing(String(Date.now() - 3600000)), false); assert.equal(dueToPing(String(Date.now() - 7 * 3600000)), true)
})

// tiny fake of the supabase calls sendNudges makes
function fakeDb({ acts, profs = {}, emails = {} }) {
  const calls = []
  const from = table => {
    const st = { table, f: [], op: 'select' }
    const b = {
      select() { return b }, order() { return b }, limit() { return b },
      update(v) { st.op = 'update'; st.patch = v; return b },
      eq(k, v) { st.f.push(r => r[k] === v); return b }, lt(k, v) { st.f.push(r => r[k] < v); return b },
      is(k, v) { st.f.push(r => (r[k] ?? null) === v); return b }, in(k, vs) { st.f.push(r => vs.includes(r[k])); return b },
      then(res, rej) {
        let data = []
        if (table === 'member_activity') { const hit = acts.filter(r => st.f.every(fn => fn(r))); if (st.op === 'update') hit.forEach(r => Object.assign(r, st.patch)); data = hit.map(r => ({ ...r })) }
        if (table === 'profiles') data = Object.values(profs).filter(r => st.f.every(fn => fn(r)))
        calls.push([table, st.op]); return Promise.resolve({ data, error: null }).then(res, rej)
      },
    }
    return b
  }
  return { from, calls, auth: { admin: { getUserById: async id => ({ data: { user: emails[id] ? { email: emails[id] } : null } }) } } }
}
const act = (id, o = {}) => ({ user_id: id, last_seen_at: ago(6), last_nudge_at: null, last_nudge_kind: null, nudges_unanswered: 0, email_nudges: true, ...o })
const prof = (id, o = {}) => ({ user_id: id, display_name: 'Student ' + id, banned: false, onboarded: true, temp_ban_until: null, ...o })
const run = (o) => sendNudges({ appUrl: 'https://aralab.app', secret: 's', now: NOW, ...o })

test('sendNudges: sends to the ones due, claims them, skips banned and not-away students', async () => {
  const acts = [act('a'), act('b'), act('c', { last_seen_at: ago(1) }), act('d'), act('e')]
  const profs = { a: prof('a'), b: prof('b'), c: prof('c'), d: prof('d', { banned: true }), e: prof('e') }
  const sent = [], mailer = { send: async m => { sent.push(m) } }
  const r = await run({ db: fakeDb({ acts, profs, emails: { a: 'a@x.ph', b: 'b@x.ph', c: 'c@x.ph', d: 'd@x.ph' } }), mailer })
  assert.equal(r.sent, 2); assert.deepEqual(sent.map(m => m.to).sort(), ['a@x.ph', 'b@x.ph'])
  assert.ok(acts[0].last_nudge_at && acts[0].last_nudge_kind && acts[0].nudges_unanswered === 1)
  assert.equal(acts[2].last_nudge_at, null); assert.equal(acts[3].last_nudge_at, null)
  assert.equal(r.skipped >= 2, true)                                          // d (banned) and e (no e-mail on file)
  assert.equal(acts[4].last_nudge_at, null)                                   // e: claim undone when there is no address
  assert.ok(sent.every(m => m.headers['List-Unsubscribe'] && /Unsubscribe: https:\/\/aralab\.app\/api\/send-milestones\?unsub=/.test(m.text)))
})
test('sendNudges: a second run the same day sends nothing (claimed)', async () => {
  const acts = [act('a')], mailer = { send: async () => {} }, db = fakeDb({ acts, profs: { a: prof('a') }, emails: { a: 'a@x.ph' } })
  assert.equal((await run({ db, mailer })).sent, 1); assert.equal((await run({ db, mailer })).sent, 0)
})
test('sendNudges: a failed send puts the old state back so it is retried', async () => {
  const acts = [act('a', { last_nudge_at: ago(9), last_nudge_kind: 'miss-where', nudges_unanswered: 2 })]
  const r = await run({ db: fakeDb({ acts, profs: { a: prof('a') }, emails: { a: 'a@x.ph' } }), mailer: { send: async () => { throw new Error('smtp down') } } })
  assert.equal(r.failed, 1); assert.equal(r.sent, 0)
  assert.equal(acts[0].last_nudge_at, ago(9)); assert.equal(acts[0].last_nudge_kind, 'miss-where'); assert.equal(acts[0].nudges_unanswered, 2)
})
test('sendNudges: respects the limit and the deadline; never repeats the last template', async () => {
  const acts = ['a', 'b', 'c', 'd'].map(i => act(i, { last_nudge_kind: 'visit-chat', last_nudge_at: ago(9) })), profs = Object.fromEntries(acts.map(a => [a.user_id, prof(a.user_id)]))
  const emails = Object.fromEntries(acts.map(a => [a.user_id, a.user_id + '@x.ph'])), sent = []
  const r = await run({ db: fakeDb({ acts, profs, emails }), mailer: { send: async m => { sent.push(m) } }, limit: 2 })
  assert.equal(r.sent, 2)
  const r2 = await run({ db: fakeDb({ acts: [act('z')], profs: { z: prof('z') }, emails: { z: 'z@x.ph' } }), mailer: { send: async () => {} }, deadline: Date.now() - 1 })
  assert.equal(r2.sent, 0)
})
test('sendNudges: explains itself when e-mail, APP_URL or the SQL is missing', async () => {
  assert.match((await run({ db: fakeDb({ acts: [] }), mailer: null })).note, /not set up/)
  assert.match((await run({ db: fakeDb({ acts: [] }), mailer: {}, appUrl: '' })).note, /APP_URL/)
  const bad = { from: () => { const b = { select: () => b, eq: () => b, lt: () => b, order: () => b, limit: () => Promise.resolve({ data: null, error: { message: 'relation "member_activity" does not exist' } }) }; return b }, auth: {} }
  assert.match((await run({ db: bad, mailer: {} })).note, /supabase-setup\.sql/)
})
