// TEST MODE ONLY. A tiny in-browser stand-in for Supabase so the app can be tried with NO internet and NO live database.
// It is switched on by START-TEST.bat (VITE_TEST_MODE=1) and only inside `npm run dev`; a production build can never use it.
// Everything lives in memory: refresh the page and the sample data resets. Nothing is ever sent anywhere.

import { SAMPLE_CONTENT, renderReviewer } from './render.js'
import { computeScore, profilePoints } from './challengeLogic.js'
import { makeAlias } from './blindLogic.js'

const ME = 'test-user-1'
const ago = (min) => new Date(Date.now() - min * 60000).toISOString()
const uuid = () => (globalThis.crypto?.randomUUID?.() || 'id-' + Math.random().toString(36).slice(2, 10))

export const TEST_USER = {
  id: ME, email: 'student@aralab.test', aud: 'authenticated', role: 'authenticated',
  user_metadata: { full_name: 'Test Student' }, app_metadata: { provider: 'email' },
}

const SCHOOL = 'Polytechnic University of the Philippines'
const people = [
  { user_id: ME, display_name: 'Test Student', avatar_url: '', onboarded: true, school: SCHOOL, program: 'BS Education', institute: '', bio: 'Testing AraLab on my phone.', weekly_goal: 5, banned: false, ban_reason: '', temp_ban_until: null, student_no: 'S26-000001', show_stats: true, show_contributions: true },
  { user_id: 'u2', display_name: 'Maria Santos', avatar_url: '', onboarded: true, school: SCHOOL, program: 'BS Education', bio: 'Study notes every night.', student_no: 'S26-000002', show_stats: true, show_contributions: true },
  { user_id: 'u3', display_name: 'Juan Dela Cruz', avatar_url: '', onboarded: true, school: 'University of the Philippines Diliman', program: 'BS Biology', bio: '', student_no: 'S26-000003', show_stats: true, show_contributions: true },
  { user_id: 'u5', display_name: 'Paolo Mendoza', avatar_url: '', onboarded: true, school: SCHOOL, program: 'BS Engineering', bio: '', student_no: 'S26-000005', show_stats: true, show_contributions: true },
  { user_id: 'u4', display_name: 'Aira Reyes', avatar_url: '', onboarded: true, school: SCHOOL, program: 'BS Nursing', bio: '', student_no: 'S26-000004', show_stats: true, show_contributions: true },
]

const html = t => `<!doctype html><html><head><title>${t}</title><style>body{font-family:system-ui;padding:20px;line-height:1.5}</style></head><body><h1>${t}</h1><p>Sample reviewer used for testing.</p></body></html>`
const reviewers = [
  ['Professional Education: Principles of Teaching', 'ProfEd', 'ME'], ['General Education: Philippine History', 'GenEd', 'u2'],
  ['Anatomy & Physiology: Cardiovascular system', 'Science', 'u4'], ['Research Methods cheat sheet', 'Research', ME],
].map(([title, subject, owner_id], i) => {
  // v70: sample reviewers carry real content and use the same Study Flow design as the app
  const template = 'studyflow', theme = ['indigo', 'forest', 'sunset', 'indigo'][i], content = { ...SAMPLE_CONTENT, title }
  return { id: 'rv' + (i + 1), title, subject, size: 18000 + i * 4000, added: ago(i === 3 ? 60 * 24 * 8 : 60 * (i + 1) * 5), is_public: true, owner_id: owner_id === 'ME' ? ME : owner_id, removed_at: null, removed_reason: null, text: title.toLowerCase(), html: renderReviewer(content, template, theme), content, template, theme }
})

const notifications = [
  { id: 'n1', user_id: ME, kind: 'comment', text: 'Maria Santos commented on your post: “Thanks for sharing this reviewer!”', ref: 'p1', actor_id: 'u2', read_at: null, created_at: ago(3) },
  { id: 'n2', user_id: ME, kind: 'star', text: 'Aira Reyes starred your reviewer “Research Methods cheat sheet”.', ref: 'rv4', actor_id: 'u4', read_at: null, created_at: ago(42) },
  { id: 'n3', user_id: ME, kind: 'follow', text: 'Juan Dela Cruz started following you.', ref: null, actor_id: 'u3', read_at: null, created_at: ago(190) },
  { id: 'n4', user_id: ME, kind: 'mention', text: 'Maria Santos mentioned you in a post.', ref: 'p1', actor_id: 'u2', read_at: ago(1000), created_at: ago(1500) },
  { id: 'n5', user_id: ME, kind: 'visits', text: 'Your reviewer reached 25 students who studied it.', ref: 'rv4', actor_id: null, read_at: ago(3000), created_at: ago(3200) },
]

const posts = [
  { id: 'p1', user_id: 'u2', body: 'Just finished my Principles of Teaching review. Who wants to study together tonight?', created_at: ago(55), is_anonymous: false, is_pinned: false, is_announcement: false, shared_from: null, anon_alias: null, is_mine: false },
  { id: 'p2', user_id: ME, body: 'Testing the new mobile layout of AraLab.', created_at: ago(300), is_anonymous: false, is_pinned: false, is_announcement: false, shared_from: null, anon_alias: null, is_mine: true },
]

// v93 chat samples: Maria (read, with a shared reviewer) and Aira (2 unread). Sending a message gets a sample reply a moment later.
const chatConvs = [
  { id: 'c1', user_a: ME, user_b: 'u2', created_at: ago(300), last_at: ago(44), last_text: 'Here is the one I used', last_sender: 'u2', status: 'accepted', requester: 'u2' },
  { id: 'c2', user_a: ME, user_b: 'u4', created_at: ago(200), last_at: ago(12), last_text: 'Please 🙏', last_sender: 'u4', status: 'accepted', requester: 'u4' },
  // v97: Juan does not follow you back, so his message waits in Requests (Accept / Decline)
  { id: 'c3', user_a: ME, user_b: 'u3', created_at: ago(30), last_at: ago(28), last_text: 'Hi! Can we study together?', last_sender: 'u3', status: 'request', requester: 'u3' },
]
const chatMsg = (id, conversation_id, sender_id, recipient_id, body, min, read, reviewer_id = null, extra = {}) => ({ id, conversation_id, sender_id, recipient_id, body, reviewer_id, created_at: ago(min), delivered_at: sender_id === ME ? ago(Math.max(0, min - 0.5)) : null, read_at: read ? ago(min - 1) : null, deleted_at: null, ...extra })
const chatMsgs = [
  chatMsg('m1', 'c1', 'u2', ME, 'Hey! Are you studying Principles of Teaching tonight?', 52, true),
  chatMsg('m2', 'c1', ME, 'u2', 'Yes! Just finished my reviewer.', 49, true),
  chatMsg('m3', 'c1', 'u2', ME, 'Here is the one I used', 44, false, 'rv1', { reply_to: 'm2', reply_preview: 'Yes! Just finished my reviewer.', reply_sender: ME }),
  chatMsg('m4', 'c2', 'u4', ME, 'Hi! Can I borrow your Research Methods cheat sheet?', 14, false),
  chatMsg('m5', 'c2', 'u4', ME, 'Please 🙏', 12, false),
  chatMsg('m6', 'c3', 'u3', ME, 'Hi! Can we study together?', 28, false),
]
// v98: sample reactions on a message, so the chips are visible in test mode
const chatReacts = [
  { message_id: 'm3', user_id: ME, emoji: '❤️' },
  { message_id: 'm3', user_id: 'u2', emoji: '😂' },
  { message_id: 'm1', user_id: ME, emoji: '👍' },
]

const seedTables = () => ({
  conversations: chatConvs.map(c => ({ ...c })), messages: chatMsgs.map(m => ({ ...m })), message_reactions: chatReacts.map(r => ({ ...r })),
  profiles: people.map(p => ({ ...p })), reviewers: reviewers.map(r => ({ ...r })), notifications: notifications.map(n => ({ ...n })),
  posts_feed: posts.map(p => ({ ...p })), posts: posts.map(p => ({ ...p })), post_reactions: [{ post_id: 'p1', user_id: 'u3', emoji: 'like' }],
  post_comments_feed: [], post_comments: [], follows: [{ follower: ME, followee: 'u2' }, { follower: 'u2', followee: ME }], school_follows: [],
  reviewer_stats: reviewers.map((r, i) => ({ reviewer_id: r.id, visitors: 12 + i * 7, stars: 2 + i, visitor_faces: [] })),
  state_universities: [{ name: SCHOOL, active: true }, { name: 'University of the Philippines Diliman', active: true }],
  quiz_attempts: [{ user_id: 'u2', reviewer_id: 'rv1', correct: 9, total: 10, seconds: 60, score: 86, points: 17, at: ago(30) }, { user_id: 'u3', reviewer_id: 'rv1', correct: 7, total: 10, seconds: 90, score: 62, points: 12, at: ago(60 * 30) }, { user_id: 'u4', reviewer_id: 'rv1', correct: 10, total: 10, seconds: 45, score: 100, points: 20, at: ago(60 * 24 * 40) }],
  blind_prefs: [], astra_members: [], admins: [], astra_guides: [], reviewer_requests: [], reviewer_flags: [], reviewer_stars: [], reviewer_collection: [], study_log: [], personal_events: [],
})

export function createTestClient() {
  const tables = seedTables(), listeners = []
  const channels = new Map()   // v98: broadcast rooms ("chat-typing-…") for the typing indicator in test mode
  const T = n => (tables[n] ||= [])
  const emit = (table, eventType, nw, old = null) => listeners.filter(l => l.table === table && (l.event === '*' || l.event === eventType)).forEach(l => l.cb({ eventType, new: nw, old, table }))
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  // chat: keep the inbox row fresh (the SQL trigger does this live) and let the sample classmate read and answer
  const chatHook = row => {
    const c = T('conversations').find(x => x.id === row.conversation_id)
    if (c) Object.assign(c, { last_at: row.created_at, last_sender: row.sender_id, last_text: String(row.body || '').trim() ? row.body.slice(0, 80) : 'Shared a reviewer', hidden_a_at: null, hidden_b_at: null })
    if (row.sender_id !== ME) return
    if (c && c.status && c.status !== 'accepted') return      // v97: nobody answers a message request until it is accepted
    const replies = ['Got it, thanks! 👍', 'Sure! Let me check it later tonight.', 'Nice, this helps a lot.', 'Haha okay, see you tomorrow!']
    setTimeout(() => { const mine = T('messages').find(m => m.id === row.id); if (mine && !mine.delivered_at) { mine.delivered_at = new Date().toISOString(); emit('messages', 'UPDATE', { ...mine }) } }, 550)
    setTimeout(() => { const mine = T('messages').find(m => m.id === row.id); if (mine && !mine.read_at) { mine.read_at = new Date().toISOString(); emit('messages', 'UPDATE', { ...mine }) } }, 1500)
    setTimeout(() => {
      const reply = { id: uuid(), conversation_id: row.conversation_id, sender_id: row.recipient_id, recipient_id: ME, body: replies[Math.floor(Math.random() * replies.length)], reviewer_id: null, created_at: new Date().toISOString(), read_at: null, deleted_at: null }
      T('messages').push(reply); chatHook(reply); emit('messages', 'INSERT', { ...reply })
    }, 2200)
  }

  // v97 message requests (same rules as chat_open / chat_before_send in supabase-chat.sql)
  const mutual = (a, b) => T('follows').some(f => f.follower === a && f.followee === b) && T('follows').some(f => f.follower === b && f.followee === a)
  const guardMsg = row => {
    const c = T('conversations').find(x => x.id === row.conversation_id)
    if (!c || (c.status || 'accepted') === 'accepted') return ''
    if (mutual(row.sender_id, row.recipient_id) || c.requester !== row.sender_id) { c.status = 'accepted'; return '' }
    if (c.status === 'declined' || T('messages').some(m => m.conversation_id === c.id && m.sender_id === row.sender_id)) return 'Your message request is waiting. You can send more once they accept.'
    return ''
  }

  // v97 blind chat: pressing Find "matches" a sample stranger after a couple of seconds; the stranger answers and reveals back when you do
  // v98: no identifier form — anyone can be matched with anyone
  const blind = { s: null, queued: 0, msgs: [], reacts: [] }
  const bview = () => (blind.s ? { ...blind.s } : null)
  const bsay = (body, after) => setTimeout(() => { if (blind.s && !blind.s.ended) blind.msgs.push({ id: uuid(), mine: false, body, created_at: new Date().toISOString() }) }, after)

  class Q {
    constructor(t) { this.t = t; this.op = 'select'; this.f = []; this.o = null; this.l = null; this.r = null; this.mode = 'many'; this.head = false }
    select(_c, o = {}) { if (this.op === 'select') this.head = !!o.head; return this }
    insert(p) { this.op = 'insert'; this.p = p; return this }
    update(p) { this.op = 'update'; this.p = p; return this }
    upsert(p, o = {}) { this.op = 'upsert'; this.p = p; this.key = (o.onConflict || 'id').split(',').map(s => s.trim()); return this }
    delete() { this.op = 'delete'; return this }
    eq(c, v) { this.f.push(r => r[c] === v); return this }
    neq(c, v) { this.f.push(r => r[c] !== v); return this }
    in(c, a) { this.f.push(r => a.includes(r[c])); return this }
    is(c, v) { this.f.push(r => (v === null ? r[c] == null : r[c] === v)); return this }
    gte(c, v) { this.f.push(r => r[c] >= v); return this }
    gt(c, v) { this.f.push(r => r[c] > v); return this }
    lte(c, v) { this.f.push(r => r[c] <= v); return this }
    lt(c, v) { this.f.push(r => r[c] < v); return this }
    not(c, op, v) { if (op === 'is') this.f.push(r => (v === null ? r[c] != null : r[c] !== v)); else if (op === 'eq') this.f.push(r => r[c] !== v); return this }
    or() { return this }
    match(o) { this.f.push(r => Object.entries(o).every(([k, v]) => r[k] === v)); return this }
    like(c, v) { return this.ilike(c, v) }
    contains() { return this }
    ilike(c, v) { const s = String(v).replace(/%/g, '').toLowerCase(); this.f.push(r => String(r[c] ?? '').toLowerCase().includes(s)); return this }
    order(c, { ascending = true } = {}) { this.o = [c, ascending]; return this }
    limit(n) { this.l = n; return this }
    range(a, b) { this.r = [a, b]; return this }
    maybeSingle() { this.mode = 'maybe'; return this }
    single() { this.mode = 'single'; return this }
    then(res, rej) { return this.exec().then(res, rej) }
    async exec() {
      const rows = T(this.t), match = r => this.f.every(fn => fn(r))
      const done = (list, count) => this.mode === 'maybe' ? { data: list[0] || null, error: null }
        : this.mode === 'single' ? (list.length ? { data: list[0], error: null } : { data: null, error: { message: 'No rows' } })
        : { data: list, error: null, count }
      if (this.op === 'select') {
        let out = rows.filter(match)
        if (this.o) out = [...out].sort((a, b) => cmp(a[this.o[0]], b[this.o[0]]) * (this.o[1] ? 1 : -1))
        const count = out.length
        if (this.r) out = out.slice(this.r[0], this.r[1] + 1)
        if (this.l != null) out = out.slice(0, this.l)
        return this.head ? { data: null, error: null, count } : done(out.map(r => ({ ...r })), count)
      }
      if (this.op === 'insert' || this.op === 'upsert') {
        const made = []
        for (const p of [].concat(this.p)) {
          const row = { id: uuid(), created_at: new Date().toISOString(), ...p }
          if (this.t === 'messages') { const err = guardMsg(row); if (err) return { data: null, error: { message: err } } }
          const old = this.op === 'upsert' ? rows.find(r => this.key.every(k => r[k] === row[k])) : null
          if (old) { Object.assign(old, p); made.push({ ...old }); emit(this.t, 'UPDATE', { ...old }); continue }
          rows.push(row); made.push({ ...row }); if (this.t === 'messages') chatHook(row); emit(this.t, 'INSERT', { ...row })
        }
        return done(made)
      }
      if (this.op === 'update') { const hit = rows.filter(match); hit.forEach(r => { Object.assign(r, this.p); emit(this.t, 'UPDATE', { ...r }) }); return done(hit.map(r => ({ ...r }))) }
      if (this.op === 'delete') { const hit = rows.filter(match); tables[this.t] = rows.filter(r => !hit.includes(r)); return done(hit) }
    }
  }

  // Auth: always signed in as the test student.
  const session = { user: TEST_USER, access_token: 'test-token' }
  const client = {
    from: t => new Q(t),
    rpc: async (name, args = {}) => {
      if (name === 'chat_open') {
        if (T('chat_blocks').some(b => (b.blocker === ME && b.blocked === args._other) || (b.blocker === args._other && b.blocked === ME))) return { data: null, error: { message: 'You cannot message this student.' } }
        const [a, b] = ME < args._other ? [ME, args._other] : [args._other, ME]
        let c = T('conversations').find(x => x.user_a === a && x.user_b === b)
        if (!c) { const now = new Date().toISOString(); c = { id: uuid(), user_a: a, user_b: b, created_at: now, last_at: now, last_text: '', last_sender: null, status: mutual(ME, args._other) ? 'accepted' : 'request', requester: ME }; T('conversations').push(c) }
        return { data: c.id, error: null }
      }
      if (name === 'chat_accept' || name === 'chat_decline') {
        const c = T('conversations').find(x => x.id === args._conv && x.requester !== ME)
        if (c) c.status = name === 'chat_accept' ? 'accepted' : 'declined'
        return { data: null, error: null }
      }
      if (name === 'blind_find') {
        if (blind.s && !blind.s.ended) return { data: bview(), error: null }
        if (!blind.queued) { blind.queued = Date.now(); return { data: null, error: null } }
        if (Date.now() - blind.queued < 2500) return { data: null, error: null }
        const me_alias = makeAlias()
        let peer_alias = makeAlias(); while (peer_alias === me_alias) peer_alias = makeAlias()
        blind.queued = 0; blind.msgs = []; blind.reacts = []
        blind.s = { id: uuid(), me_alias, peer_alias, i_revealed: false, peer_revealed: false, revealed: false, ended: false, created_at: new Date().toISOString() }
        bsay('Hi! First time here 😅 what are you studying?', 1200)
        return { data: bview(), error: null }
      }
      if (name === 'blind_cancel') { blind.queued = 0; return { data: null, error: null } }
      if (name === 'blind_mine') return { data: blind.s && !blind.s.ended ? bview() : null, error: null }
      if (name === 'blind_session') return { data: blind.s && blind.s.id === args._id ? bview() : null, error: null }
      if (name === 'blind_messages_get') return { data: blind.msgs.filter(m => !args._after || m.created_at > args._after).map(m => ({ ...m })), error: null }
      if (name === 'blind_send') {
        if (!blind.s || blind.s.ended) return { data: null, error: { message: 'This chat has ended' } }
        const rep = args._reply ? blind.msgs.find(x => x.id === args._reply && x.mine) : null
        const m = { id: uuid(), mine: true, body: String(args._body || '').trim(), created_at: new Date().toISOString(), reply_to: rep?.id || null, reply_mine: rep ? true : null, reply_preview: rep ? rep.body.slice(0, 140) : null }
        blind.msgs.push(m); bsay(['Same here! Exams are close 😭', 'Do you have a reviewer for that?', 'Haha true.', 'Nice to meet you!'][Math.floor(Math.random() * 4)], 2200)
        return { data: { ...m }, error: null }
      }
      if (name === 'blind_react') {
        if (!blind.s) return { data: null, error: { message: 'This chat has ended' } }
        const i = blind.reacts.findIndex(r => r.message_id === args._message && r.mine)
        const same = i >= 0 && blind.reacts[i].emoji === args._emoji
        if (i >= 0) blind.reacts.splice(i, 1)
        if (!same) blind.reacts.push({ message_id: args._message, mine: true, emoji: args._emoji })
        return { data: null, error: null }
      }
      if (name === 'blind_reactions_get') return { data: blind.reacts.map(r => ({ ...r })), error: null }
      if (name === 'blind_end' || name === 'blind_block') { if (blind.s) blind.s.ended = true; return { data: null, error: null } }
      if (name === 'blind_reveal') {
        if (blind.s) { blind.s.i_revealed = true; setTimeout(() => { if (blind.s && !blind.s.ended) { blind.s.peer_revealed = true; blind.s.revealed = true } }, 2500) }
        return { data: bview(), error: null }
      }
      if (name === 'blind_peer') return { data: blind.s && blind.s.revealed ? 'u4' : null, error: null }
      if (name === 'blind_report') { if (args._block && blind.s) blind.s.ended = true; return { data: null, error: null } }
      if (name === 'chat_mark_read') {
        T('messages').filter(m => m.conversation_id === args._conv && m.recipient_id === ME && !m.read_at).forEach(m => { m.read_at = new Date().toISOString(); emit('messages', 'UPDATE', { ...m }) })
        return { data: null, error: null }
      }
      if (name === 'chat_report') {
        const m = T('messages').find(x => x.id === args._message && x.recipient_id === ME)
        if (!m) return { data: null, error: { message: 'You can only report messages sent to you' } }
        const ctx = T('messages').filter(x => x.conversation_id === m.conversation_id && x.created_at <= m.created_at && !x.deleted_at).slice(-6).map(x => ({ sender: x.sender_id, body: x.body, reviewer: x.reviewer_id, at: x.created_at }))
        if (!T('chat_reports').some(r => r.reporter === ME && r.message_id === m.id)) T('chat_reports').push({ id: uuid(), reporter: ME, reported: m.sender_id, conversation_id: m.conversation_id, message_id: m.id, reason: args._reason, context: ctx, status: 'open', admin_note: '', created_at: new Date().toISOString() })
        return { data: null, error: null }
      }
      if (name === 'chat_delete_message') {
        const m = T('messages').find(x => x.id === args._id && x.sender_id === ME)
        if (m) { Object.assign(m, { body: '', reviewer_id: null, deleted_at: new Date().toISOString() }); emit('messages', 'UPDATE', { ...m }) }
        return { data: null, error: null }
      }
      if (name === 'submit_quiz_attempt') {   // same rules as the SQL function
        const mine = T('quiz_attempts').filter(r => r.user_id === ME && r.reviewer_id === args._reviewer)
        const best = mine.reduce((m, r) => Math.max(m, r.score), 0), got = mine.reduce((s, r) => s + r.points, 0)
        const score = computeScore({ correct: args._correct, total: args._total, seconds: args._seconds })
        const points = profilePoints({ score, best, awarded: got })
        T('quiz_attempts').push({ user_id: ME, reviewer_id: args._reviewer, correct: args._correct, total: args._total, seconds: args._seconds, score, points, at: new Date().toISOString() })
        return { data: { score, points, best_before: best, best: Math.max(best, score), seconds: args._seconds }, error: null }
      }
      if (name === 'quiz_leaderboard') {
        const d0 = new Date(); d0.setHours(0, 0, 0, 0); const m0 = new Date(d0.getFullYear(), d0.getMonth(), 1)
        const since = args._period === 'today' ? d0 : args._period === 'month' ? m0 : new Date(0)
        const by = {}
        for (const r of T('quiz_attempts').filter(r => r.reviewer_id === args._reviewer && new Date(r.at) >= since)) { const b = (by[r.user_id] ||= { best: r, n: 0 }); b.n++; if (r.score > b.best.score || (r.score === b.best.score && r.seconds < b.best.seconds)) b.best = r }
        const rows = Object.values(by).sort((a, b) => b.best.score - a.best.score || a.best.seconds - b.best.seconds)
        return { data: rows.map((b, i) => { const p = people.find(x => x.user_id === b.best.user_id) || {}; return { rank: i + 1, user_id: b.best.user_id, display_name: p.display_name, avatar_url: '', school: p.school, score: b.best.score, seconds: b.best.seconds, attempts: b.n, is_me: b.best.user_id === ME } }), error: null }
      }
      const d = new Date(), day = i => { const x = new Date(d - i * 864e5); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
      const data = name === 'get_user_stats'
        ? { streak: 3, week: 5400, total: 36000, goal: 5, opened: 4, top_subject: 'ProfEd', today: 900, days: [6, 5, 4, 3, 2, 1, 0].map(i => ({ day: day(i), secs: i % 3 ? 1200 : 2400 })), subjects: [{ subject: 'ProfEd', secs: 18000 }, { subject: 'GenEd', secs: 9000 }] }
        : name === 'get_user_contributions' ? { quiz_points: 12, quiz_attempts: 2, points: 187, seconds: 36000, reviewers: 1, reviewer_points: 50, study_hours: 10, study_points: 100, flags: 1, flag_points: 25 }
        : name === 'school_directory' ? [] : null
      return { data, error: null }
    },
    auth: {
      getSession: async () => ({ data: { session } }),
      getUser: async () => ({ data: { user: TEST_USER }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => { location.reload(); return {} }, signInWithOAuth: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { session }, error: null }), signUp: async () => ({ data: { session, user: TEST_USER }, error: null }),
    },
    storage: { from: bucket => ({
      upload: async () => ({ error: null }), download: async () => ({ data: null, error: { message: 'test mode: no files' } }),
      getPublicUrl: p => ({ data: { publicUrl: `data:image/gif;base64,R0lGODlhAQABAAAAACw=#${bucket}/${p}` } }),
      createSignedUrl: async () => ({ data: { signedUrl: '' }, error: null }), remove: async () => ({ error: null }),
    }) },
    channel: () => { const mine = []; const ch = { on(_t, f, cb) { const l = { table: f.table, event: f.event, cb }; mine.push(l); listeners.push(l); return ch }, subscribe() { return ch }, _mine: mine }; return ch },
    removeChannel: ch => { ch?._mine?.forEach(l => { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1) }) },
  }

  // Console helper: window.__testNotify('Hello') pushes a live notification (shows the toast + bell badge).
  if (typeof window !== 'undefined') window.__testNotify = (text = 'This is a live test notification.', kind = 'comment') => {
    const n = { id: uuid(), user_id: ME, kind, text, ref: 'p1', actor_id: 'u2', read_at: null, created_at: new Date().toISOString() }
    T('notifications').push(n); emit('notifications', 'INSERT', { ...n })
  }
  return client
}
