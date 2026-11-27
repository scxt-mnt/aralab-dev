// Chat (v93): direct messages. v97 adds message requests (a Requests tab) and the Blind tab (BlindChat.jsx). Inbox on the left (or the whole screen on a phone), conversation on the right
// (or a full-screen page on a phone). Reviewers can be shared into a conversation as a card.
// Data: chatApi.js (needs supabase-chat.sql; test mode has sample conversations). Pure helpers: chatLogic.js.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Avatar from './UserAvatar'
import Icon from './Icons'
import { RowsSkeleton } from './Skeleton'
import { Sheet, ReportSheet } from './ChatParts'
import { useIsOnline, useLastSeen } from './presence'
import { lastSeenText } from './lastSeen'
import { chatState, onChatEvent, listConversations, loadMessages, openChat, sendMessage, markRead, deleteMessage, watchConversation, getPerson, searchPeople, followedPeople, blockedIds, blockUser, unblockUser, reportMessage, getConversation, acceptRequest, declineRequest, reactMessage, typingChannel, deleteConversation } from './chatApi'
import { MAX_LEN, REACTIONS, badgeText, canSend, clean, deliveredId, dropReaction, groupByDay, isIncomingRequest, mergeMany, mergeMessage, mergeReaction, previewText, reactionsFor, replyPreview, seenId, splitConversations, timeLabel, waitingForAccept } from './chatLogic'
import BlindChat from './BlindChat'

const coarse = () => { try { return window.matchMedia('(pointer: coarse)').matches } catch { return false } }

// recent chats + people you follow, or a search by name / student ID; blocked students are left out
function PeoplePicker({ me, title, onPick, onClose, children = null }) {
  const [q, setQ] = useState(''), [rows, setRows] = useState(null), [base, setBase] = useState(null), [blocked, setBlocked] = useState(() => new Set())
  useEffect(() => {
    let live = true
    Promise.all([listConversations(me).catch(() => []), followedPeople(me).catch(() => []), blockedIds(me).catch(() => new Set())]).then(([c, f, b]) => {
      if (!live) return
      const seen = new Set(), out = []
      for (const p of [...c.map(x => x.other), ...f]) if (p?.user_id && !seen.has(p.user_id)) { seen.add(p.user_id); out.push(p) }
      setBlocked(b); setBase(out)
    })
    return () => { live = false }
  }, [me])
  useEffect(() => {
    if (q.trim().length < 2) { setRows(null); return }
    let live = true
    const t = setTimeout(() => searchPeople(me, q).then(r => live && setRows(r)).catch(() => live && setRows([])), 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, me])
  const list = (rows ?? base)?.filter(p => !blocked.has(p.user_id)) ?? null
  return (
    <Sheet title={title} onClose={onClose}>
      <label className="ch-search"><Icon name="search" size={16} /><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search a student by name or ID" aria-label="Search students" /></label>
      {children}
      <small className="ch-sh-sub">{rows ? 'Results' : 'Recent chats and people you follow'}</small>
      <div className="ch-sh-list">
        {list === null && <p className="ch-note">Loading…</p>}
        {list && !list.length && <p className="ch-note">{rows ? 'No students found.' : 'Search for a classmate by name.'}</p>}
        {(list || []).map(p => (
          <button key={p.user_id} type="button" className="ch-row" onClick={() => onPick(p)}>
            <Avatar person={p} size={44} />
            <span className="ch-rt"><b>{p.display_name || 'Student'}</b><small>{p.school || 'No school yet'}</small></span>
          </button>
        ))}
      </div>
    </Sheet>
  )
}

function NewChat({ me, onPick, onClose }) { return <PeoplePicker me={me} title="New message" onPick={onPick} onClose={onClose} /> }

// v94: "Send in chat" from the Library (reviewer menu and the reader's options): pick a classmate, they get the reviewer as a card
export function SendToChat({ me, item, toast, onClose }) {
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const send = async p => {
    if (busy) return
    setBusy(true)
    try {
      const conv = await openChat(p.user_id)
      await sendMessage({ conv, me, to: p.user_id, body: clean(note), reviewerId: item.id })
      toast(`Sent to ${p.display_name || 'your classmate'}.`); onClose()
    } catch (e) { toast(e.message); setBusy(false) }
  }
  return (
    <PeoplePicker me={me} title="Send in chat" onPick={send} onClose={onClose}>
      <small className="ch-sh-sub">“{item.title}” is sent as a card they can open.</small>
      <textarea className="ch-note-in" value={note} onChange={e => setNote(e.target.value)} placeholder="Add a message (optional)" rows={2} maxLength={500} aria-label="Optional message" />
    </PeoplePicker>
  )
}

function ReviewerPicker({ items, me, onPick, onClose }) {
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (items || []).filter(i => !i.removed_at && (!s || `${i.title} ${i.subject || ''}`.toLowerCase().includes(s)))
      .sort((a, b) => (b.owner_id === me) - (a.owner_id === me)).slice(0, 40)
  }, [items, q, me])
  return (
    <Sheet title="Share a reviewer" onClose={onClose}>
      <label className="ch-search"><Icon name="search" size={16} /><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search reviewers" aria-label="Search reviewers" /></label>
      <small className="ch-sh-sub">Anything you typed in the message box is sent with it.</small>
      <div className="ch-sh-list">
        {!list.length && <p className="ch-note">No reviewers found.</p>}
        {list.map(i => (
          <button key={i.id} type="button" className="ch-row" onClick={() => onPick(i.id)}>
            <span className="ch-rv-ic"><Icon name="book" size={20} /></span>
            <span className="ch-rt"><b>{i.title}</b><small>{i.subject}{i.owner_id === me ? ' · yours' : ''}</small></span>
          </button>
        ))}
      </div>
    </Sheet>
  )
}

function ReviewerCard({ rv, onOpen }) {
  if (!rv) return <div className="ch-rv gone"><Icon name="book" size={18} /><span>This reviewer is no longer available.</span></div>
  return (
    <div className="ch-rv">
      <span className="ch-rv-ic"><Icon name="book" size={20} /></span>
      <span className="ch-rt"><b>{rv.title}</b><small>{rv.subject}</small></span>
      <button type="button" className="ch-rv-go" onClick={e => { e.stopPropagation(); onOpen(rv.id) }}>Open</button>
    </div>
  )
}

function Bubble({ m, mine, rv, seen, delivered, open, acts, chips, otherName, onToggle, onHold, onReact, onReply, onCopy, onDelete, onReport, onJump, onOpenReviewer }) {
  const hold = useRef(null), held = useRef(false)
  useEffect(() => () => clearTimeout(hold.current), [])
  const startHold = () => { held.current = false; clearTimeout(hold.current); hold.current = setTimeout(() => { held.current = true; try { navigator.vibrate?.(10) } catch { /* phones only */ } onHold() }, 380) }
  const endHold = () => clearTimeout(hold.current)
  if (m.deleted_at) return <div className={`ch-b ${mine ? 'mine' : 'theirs'} gone`} id={`msg-${m.id}`}><span className="ch-bub">Message deleted</span></div>
  const time = new Date(m.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <div className={`ch-b ${mine ? 'mine' : 'theirs'}${acts ? ' picked' : ''}`} id={`msg-${m.id}`}>
      {acts && (
        <div className="ch-acts" role="group" aria-label="Message actions">
          <div className="ch-acts-bar">
            {REACTIONS.map(e => <button key={e} type="button" className={chips.some(c => c.emoji === e && c.mine) ? 'on' : ''} aria-pressed={chips.some(c => c.emoji === e && c.mine)} onClick={() => onReact(e)} aria-label={`React with ${e}`}>{e}</button>)}
          </div>
          <div className="ch-acts-row">
            <button type="button" onClick={onReply}><Icon name="reply" size={15} /> Reply</button>
            <button type="button" onClick={onCopy}><Icon name="copy" size={15} /> Copy</button>
            {mine
              ? <button type="button" className="dng" onClick={onDelete}><Icon name="trash" size={15} /> Delete</button>
              : <button type="button" className="dng" onClick={onReport}><Icon name="flag" size={15} /> Report</button>}
          </div>
        </div>
      )}
      <div className="ch-bub"
        onPointerDown={e => { if (e.pointerType === 'mouse' && e.button !== 0) return; startHold() }}
        onPointerUp={endHold} onPointerLeave={endHold} onPointerCancel={endHold}
        onContextMenu={e => { e.preventDefault(); onHold() }}
        onClick={e => { e.stopPropagation(); if (held.current) { held.current = false; return } onToggle() }}>
        {m.reply_to && (
          <button type="button" className="ch-quote" onClick={e => { e.stopPropagation(); onJump(m.reply_to) }}>
            <b>{m.reply_sender === m.sender_id ? otherName : 'You'}</b>
            <span>{m.reply_preview || 'Message'}</span>
          </button>
        )}
        {m.reviewer_id && <ReviewerCard rv={rv} onOpen={onOpenReviewer} />}
        {m.body && <p>{m.body}</p>}
      </div>
      {chips.length > 0 && (
        <div className="ch-chips">
          {chips.map(c => <button key={c.emoji} type="button" className={c.mine ? 'on' : ''} aria-pressed={c.mine} onClick={() => onReact(c.emoji)} aria-label={`${c.emoji}${c.count > 1 ? `, ${c.count}` : ''}`}>{c.emoji}{c.count > 1 && <b>{c.count}</b>}</button>)}
        </div>
      )}
      {(open || seen || delivered) && <small className="ch-meta">{open ? time : ''}{open && (seen || delivered) ? ' · ' : ''}{seen ? 'Seen' : delivered ? 'Delivered' : ''}</small>}
      {open && mine && <button type="button" className="ch-del" onClick={onDelete}><Icon name="trash" size={14} /> Delete</button>}
      {open && !mine && <button type="button" className="ch-del" onClick={onReport}><Icon name="flag" size={14} /> Report</button>}
    </div>
  )
}

function Thread({ me, conv, other, info, items, toast, onBack, onOpenProfile, onOpenReviewer, onSent }) {
  const [msgs, setMsgs] = useState(null), [more, setMore] = useState(false), [text, setText] = useState(''), [busy, setBusy] = useState(false), [pick, setPick] = useState(false), [sel, setSel] = useState(null)
  const [blocked, setBlocked] = useState(false), [menu, setMenu] = useState(false), [report, setReport] = useState(null)
  const [reacts, setReacts] = useState([]), [acts, setActs] = useState(null), [replyTo, setReplyTo] = useState(null)   // v98
  const [typing, setTyping] = useState(0)   // v98: last "typing…" signal from the other student (0 = not typing)
  const [meta, setMeta] = useState({ status: info?.status || 'accepted', requester: info?.requester || null })   // v97: message request state
  const refreshMeta = useCallback(() => { getConversation(conv).then(i => { if (i) setMeta({ status: i.status || 'accepted', requester: i.requester || null }) }).catch(() => {}) }, [conv])
  useEffect(() => { refreshMeta() }, [refreshMeta])
  const end = useRef(null), box = useRef(null), ta = useRef(null), readT = useRef(null), typingRef = useRef(null), typingT = useRef(null)
  const online = useIsOnline(other.user_id), lastSeen = useLastSeen(other.user_id)
  const first = (other.display_name || 'them').split(' ')[0]
  const peerTyping = typing > 0 && Date.now() - typing < 3500

  // v98: Messenger-style "typing…" over a Realtime broadcast (nothing is saved); the dots clear 3.5 s after the last signal
  useEffect(() => {
    const c = typingChannel('chat-typing-' + conv, me, () => {
      setTyping(Date.now())
      clearTimeout(typingT.current)
      typingT.current = setTimeout(() => setTyping(0), 3500)
    })
    typingRef.current = c
    return () => { clearTimeout(typingT.current); typingRef.current = null; c.stop(); setTyping(0) }
  }, [conv, me])
  useEffect(() => { let live = true; blockedIds(me).then(b => live && setBlocked(b.has(other.user_id))).catch(() => {}); return () => { live = false } }, [me, other.user_id])

  const markSoon = useCallback(() => { clearTimeout(readT.current); readT.current = setTimeout(() => { markRead(conv).catch(() => {}) }, 350) }, [conv])

  useEffect(() => {
    let live = true
    loadMessages(conv).then(({ rows, reactions, more: m }) => { if (!live) return; setMsgs(rows); setReacts(reactions || []); setMore(m); markSoon() }).catch(e => { if (live) { toast(e.message); setMsgs([]) } })
    return () => { live = false; clearTimeout(readT.current) }
  }, [conv, toast, markSoon])

  // new message from the other person, and read receipts / deletes
  useEffect(() => onChatEvent(e => { if (e.type === 'message' && e.message.conversation_id === conv) { setMsgs(l => mergeMessage(l || [], e.message)); markSoon(); refreshMeta() } }), [conv, markSoon, refreshMeta])
  // v98: the other student's reaction appears live; DELETE only carries message_id/user_id with "replica identity full"
  useEffect(() => watchConversation(conv,
    row => setMsgs(l => (l ? mergeMessage(l, row) : l)),
    (type, row) => setReacts(l => (type === 'DELETE' ? dropReaction(l, row.message_id, row.user_id) : mergeReaction(l, row)))
  ), [conv])
  // coming back to the app: catch up on anything a dropped connection missed
  useEffect(() => {
    const f = () => { if (document.hidden) return; refreshMeta(); loadMessages(conv).then(({ rows, reactions }) => { setMsgs(l => mergeMany(l || [], rows)); setReacts(reactions || []); markSoon() }).catch(() => {}) }
    document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f)
  }, [conv, markSoon, refreshMeta])

  const lastId = msgs?.length ? msgs[msgs.length - 1].id : null
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [lastId])
  useEffect(() => { const t = ta.current; if (!t) return; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 130) + 'px' }, [text])

  const older = async () => {
    const first = msgs?.[0]; if (!first) return
    const h = box.current?.scrollHeight || 0
    try {
      const r = await loadMessages(conv, first.created_at)
      setMsgs(l => mergeMany(l || [], r.rows)); setReacts(l => (r.reactions || []).reduce(mergeReaction, l)); setMore(r.more)
      requestAnimationFrame(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight - h })
    } catch (e) { toast(e.message) }
  }

  const send = async reviewerId => {
    const body = clean(text)
    if (busy || !canSend(body, reviewerId)) return
    setBusy(true)
    try {
      const m = await sendMessage({ conv, me, to: other.user_id, body, reviewerId, reply: replyTo })
      setMsgs(l => mergeMessage(l || [], m)); setText(''); setPick(false); setReplyTo(null); onSent()
      ta.current?.focus({ preventScroll: true })
    } catch (e) { toast(e.message) } finally { setBusy(false) }
  }

  const del = async m => {
    if (!window.confirm('Delete this message?')) return
    try { await deleteMessage(m.id); setMsgs(l => mergeMessage(l || [], { ...m, body: '', reviewer_id: null, deleted_at: new Date().toISOString() })); setSel(null); setActs(null); onSent() } catch (e) { toast(e.message) }
  }

  // v98: one reaction per student per message; tapping the same emoji again removes it
  const react = async (m, emoji) => {
    if (m.deleted_at) return
    const mine = reactionsFor(reacts, m.id, me).find(c => c.mine)?.emoji
    const next = mine === emoji ? null : emoji
    setReacts(l => (next ? mergeReaction(l, { message_id: m.id, user_id: me, emoji: next }) : dropReaction(l, m.id, me)))
    try { await reactMessage({ messageId: m.id, me, emoji, current: mine }) }
    catch (e) {
      toast(e.message)
      setReacts(l => (mine ? mergeReaction(l, { message_id: m.id, user_id: me, emoji: mine }) : dropReaction(l, m.id, me)))
    }
  }
  const copyMsg = async m => {
    setActs(null)
    try { await navigator.clipboard.writeText(m.body || ''); toast('Copied.') } catch { toast('Could not copy this message.') }
  }
  const startReply = m => { setActs(null); setSel(null); setReplyTo(m); setTimeout(() => ta.current?.focus({ preventScroll: true }), 30) }
  // jump to the quoted message (if it is in the loaded page), like tapping a reply in Messenger
  const jump = id => {
    setActs(null); setSel(null)
    const el = document.getElementById('msg-' + id)
    if (!el) return toast('That message is further up — load earlier messages to see it.')
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('ch-hit'); setTimeout(() => el.classList.remove('ch-hit'), 1400)
  }

  const groups = useMemo(() => groupByDay(msgs || []), [msgs])
  const seen = useMemo(() => seenId(msgs || [], me), [msgs, me])
  const delivered = useMemo(() => deliveredId(msgs || [], me), [msgs, me])

  const toggleBlock = async () => {
    setMenu(false)
    try {
      if (blocked) { await unblockUser(me, other.user_id); setBlocked(false); toast(`${first} unblocked.`) }
      else {
        if (!window.confirm(`Block ${other.display_name || 'this student'}? They will not be able to message you.`)) return
        await blockUser(me, other.user_id); setBlocked(true); toast(`${first} blocked.`)
      }
    } catch (e) { toast(e.message) }
  }
  const sendReport = async (reason, alsoBlock) => {
    try {
      await reportMessage(report.id, reason)
      if (alsoBlock) { await blockUser(me, other.user_id); setBlocked(true) }
      toast('Reported. Our team will review it.'); setReport(null)
    } catch (e) { toast(e.message) }
  }

  // v97: the student who GOT a request accepts or declines it; the one who SENT it waits after the first message
  const incoming = isIncomingRequest(meta, me), waiting = waitingForAccept(meta, me, msgs)
  const accept = async () => {
    try { await acceptRequest(conv); setMeta(m => ({ ...m, status: 'accepted' })); onSent(); toast(`You can now chat with ${first}.`) } catch (e) { toast(e.message) }
  }
  const decline = async () => {
    if (!window.confirm(`Decline ${other.display_name || 'this student'}'s request? They will not be told.`)) return
    try { await declineRequest(conv); toast('Request declined.'); onSent(); onBack() } catch (e) { toast(e.message) }
  }
  const blockFromRequest = async () => {
    if (!window.confirm(`Block ${other.display_name || 'this student'}? They will not be able to message you.`)) return
    try { await blockUser(me, other.user_id); await declineRequest(conv).catch(() => {}); setBlocked(true); onSent(); toast(`${first} blocked.`) } catch (e) { toast(e.message) }
  }
  // v98: Messenger-style "Delete chat" (hides it for me only; a new message brings it back)
  const removeChat = async () => {
    setMenu(false)
    if (!window.confirm(`Delete your chat with ${other.display_name || 'this student'}? It disappears from your inbox. A new message will bring it back.`)) return
    try { await deleteConversation(conv); toast('Chat deleted.'); onSent(); onBack() } catch (e) { toast(e.message) }
  }

  return (
    <section className="ch-thread" aria-label={`Conversation with ${other.display_name}`}>
      <header className="ch-th">
        <button type="button" className="ch-back" onClick={onBack} aria-label="Back to messages"><Icon name="back" size={20} /></button>
        <button type="button" className="ch-who" onClick={() => onOpenProfile(other.user_id)}>
          <Avatar person={other} size={42} />
          <span><b>{other.display_name || 'Student'}</b><small>{peerTyping ? <span className="ch-typing-lbl">typing<i /><i /><i /></span> : online ? 'Active now' : (lastSeenText(lastSeen) || other.school || 'AraLab student')}</small></span>
        </button>
        <button type="button" className="ch-back" onClick={() => setMenu(true)} aria-label="Conversation options" aria-haspopup="dialog"><Icon name="more" size={20} /></button>
      </header>
      <div className="ch-msgs" ref={box} onClick={() => { setSel(null); setActs(null) }}>
        {more && <button type="button" className="ch-older" onClick={older}>Load earlier messages</button>}
        {msgs === null && <p className="ch-note">Loading…</p>}
        {msgs && !msgs.length && <p className="ch-note">No messages yet. Say hi to {first} 👋</p>}
        {groups.map(g => (
          <div key={g.label + g.items[0].id}>
            <div className="ch-day"><span>{g.label}</span></div>
            {g.items.map(m => (
              <Bubble key={m.id} m={m} mine={m.sender_id === me} rv={(items || []).find(i => i.id === m.reviewer_id)} seen={seen === m.id} delivered={delivered === m.id}
                open={sel === m.id} acts={acts === m.id} chips={reactionsFor(reacts, m.id, me)} otherName={first}
                onToggle={() => { setActs(null); setSel(s => (s === m.id ? null : m.id)) }}
                onHold={() => { setSel(m.id); setActs(m.id) }}
                onReact={e => react(m, e)} onReply={() => startReply(m)} onCopy={() => copyMsg(m)}
                onJump={jump} onDelete={() => del(m)} onReport={() => { setSel(null); setActs(null); setReport(m) }} onOpenReviewer={onOpenReviewer} />
            ))}
          </div>
        ))}
        {peerTyping && <div className="ch-typing" aria-label={`${first} is typing`}><i /><i /><i /></div>}
        <div ref={end} />
      </div>
      {blocked
        ? <footer className="ch-blocked"><span>You blocked {first}.</span><button type="button" onClick={toggleBlock}>Unblock</button></footer>
        : incoming ? (
          <footer className="ch-req" role="group" aria-label="Message request">
            <p><b>{other.display_name || 'This student'}</b> sent you a message request. You do not follow each other, so it waits here until you accept.</p>
            <div><button type="button" className="btn pri" onClick={accept}>Accept</button><button type="button" className="btn" onClick={decline}>Decline</button><button type="button" className="btn" onClick={blockFromRequest}>Block</button></div>
          </footer>
        ) : waiting ? <footer className="ch-blocked"><span>Message request sent. You can send more once {first} accepts.</span></footer>
        : (
        <div className="ch-compose-wrap">
        {replyTo && (
          <div className="ch-reply-bar">
            <div><b>{replyTo.sender_id === me ? 'You' : first}</b><span>{replyPreview(replyTo.body)}</span></div>
            <button type="button" className="ch-ic sm" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><Icon name="x" size={16} /></button>
          </div>
        )}
        <footer className="ch-compose">
        <button type="button" className="ch-ic" onClick={() => setPick(true)} aria-label="Share a reviewer"><Icon name="clip" size={20} /></button>
        <textarea ref={ta} rows={1} value={text} maxLength={MAX_LEN} placeholder={replyTo ? `Reply to ${replyTo.sender_id === me ? 'yourself' : first}…` : 'Message…'} aria-label="Message"
          onChange={e => { setText(e.target.value); if (e.target.value.trim()) typingRef.current?.send() }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !coarse()) { e.preventDefault(); send() } }} />
        <button type="button" className="ch-send" onClick={() => send()} disabled={busy || !canSend(text)} aria-label="Send"><Icon name="send" size={20} /></button>
        </footer>
        </div>
        )}
      {pick && <ReviewerPicker items={items} me={me} onPick={id => send(id)} onClose={() => setPick(false)} />}
      {menu && (
        <Sheet title={other.display_name || 'Options'} onClose={() => setMenu(false)}>
          <div className="ch-sh-list">
            <button type="button" className="ch-row" onClick={() => { setMenu(false); onOpenProfile(other.user_id) }}><Icon name="user" size={20} /><span className="ch-rt"><b>View profile</b></span></button>
            <button type="button" className="ch-row" onClick={removeChat}><Icon name="trash" size={20} /><span className="ch-rt"><b>Delete chat</b><small>Only for you. A new message brings it back.</small></span></button>
            <button type="button" className="ch-row" onClick={toggleBlock}><Icon name="alert" size={20} /><span className="ch-rt"><b>{blocked ? 'Unblock' : 'Block'} {first}</b><small>{blocked ? 'They can message you again.' : 'They will not be able to message you.'}</small></span></button>
          </div>
        </Sheet>
      )}
      {report && <ReportSheet name={other.display_name} onSend={sendReport} onClose={() => setReport(null)} />}
    </section>
  )
}

function ConvRow({ c, me, on, onOpen, onMenu }) {
  const hold = useRef(null), held = useRef(false)
  useEffect(() => () => clearTimeout(hold.current), [])
  const start = () => { held.current = false; clearTimeout(hold.current); hold.current = setTimeout(() => { held.current = true; try { navigator.vibrate?.(10) } catch { /* phones only */ } onMenu() }, 420) }
  const end = () => clearTimeout(hold.current)
  return (
    <button type="button" className={`ch-row${on ? ' on' : ''}${c.unread ? ' unread' : ''}`}
      onPointerDown={e => { if (e.pointerType === 'mouse' && e.button !== 0) return; start() }}
      onPointerUp={end} onPointerLeave={end} onPointerCancel={end}
      onContextMenu={e => { e.preventDefault(); onMenu() }}
      onClick={() => { if (held.current) { held.current = false; return } onOpen() }}>
      <Avatar person={c.other} size={48} />
      <span className="ch-rt"><b>{c.other.display_name || 'Student'}</b><small>{previewText(c, me)}</small></span>
      <span className="ch-rm"><time>{timeLabel(c.last_at)}</time>{c.unread > 0 && <i className="ch-badge" aria-label={`${c.unread} unread`}>{badgeText(c.unread)}</i>}</span>
    </button>
  )
}

export default function Chat({ me, active, items, toast, startWith, blindJump, onOpenProfile, onOpenReviewer }) {
  const [convs, setConvs] = useState(null), [err, setErr] = useState(''), [view, setView] = useState(null)
  const [filter, setFilter] = useState(''), [only, setOnly] = useState('all'), [picking, setPicking] = useState(false), [mode, setMode] = useState('chats')   // chats | requests | blind
  const [rowMenu, setRowMenu] = useState(null)   // v98: long-press / right-click / "Delete chat" on an inbox row
  const timer = useRef(null)
  // v98: the match toast's "Open chat" button lands directly on the Find a buddy pane
  useEffect(() => { if (blindJump) { setMode('blind'); setView(null) } }, [blindJump])

  const load = useCallback(async () => {
    try { setConvs(await listConversations(me)); setErr('') } catch (e) { setErr(e.message); setConvs(c => c || []) }
  }, [me])
  const later = useCallback(() => { clearTimeout(timer.current); timer.current = setTimeout(load, 500) }, [load])
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => { if (active) load() }, [active, load])
  useEffect(() => onChatEvent(e => { if (e.type === 'message' || e.type === 'read') later() }), [later])

  const openWith = useCallback(async person => {
    try {
      const id = await openChat(person.user_id), info = await getConversation(id).catch(() => null)
      setPicking(false); setMode(m => (m === 'blind' ? 'chats' : m)); setView({ id, other: person, status: info?.status || 'accepted', requester: info?.requester || null })
    } catch (e) { toast(e.message) }
  }, [toast])
  // "Message" on a profile opens (or creates) the conversation. Students who follow each other chat straight away; otherwise it is a request.
  useEffect(() => { if (startWith?.id) getPerson(startWith.id).then(openWith) }, [startWith, openWith])
  const switchMode = m => { setMode(m); setView(null) }

  // a conversation on screen hides the Quick start button and tells App not to toast for it
  useEffect(() => {
    const on = active && !!view && mode !== 'blind'
    chatState.openConv = on ? view.id : null
    document.body.classList.toggle('chat-open', on)
    return () => { chatState.openConv = null; document.body.classList.remove('chat-open') }
  }, [active, view, mode])

  const split = useMemo(() => splitConversations(convs || [], me), [convs, me])
  const shown = useMemo(() => {
    const s = filter.trim().toLowerCase()
    return split.main.filter(c => (only === 'all' || c.unread > 0) && (!s || (c.other.display_name || '').toLowerCase().includes(s)))
  }, [split, only, filter])
  const unreadN = split.main.filter(c => c.unread > 0).length
  const reqN = split.requests.length
  const removeChat = async c => {
    setRowMenu(null)
    if (!window.confirm(`Delete your chat with ${c.other.display_name || 'this student'}? It disappears from your inbox. A new message will bring it back.`)) return
    try {
      await deleteConversation(c.id)
      setConvs(l => (l || []).filter(x => x.id !== c.id))
      if (view?.id === c.id) setView(null)
      toast('Chat deleted.')
    } catch (e) { toast(e.message) }
  }
  const openRow = c => setView({ id: c.id, other: c.other, status: c.status || 'accepted', requester: c.requester || null })
  const row = c => (
    <ConvRow key={c.id} c={c} me={me} on={view?.id === c.id} onOpen={() => openRow(c)} onMenu={() => setRowMenu(c)} />
  )
  const head = (
    <>
      <div className="ch-top">
        <div><small>{mode === 'blind' ? 'Meet someone new' : mode === 'requests' ? 'People you do not follow back' : 'Direct messages'}</small><h2>{mode === 'blind' ? 'Find a buddy' : mode === 'requests' ? 'Requests' : 'Messages'}</h2></div>
        {mode === 'chats' && <button type="button" className="ch-round" onClick={() => setPicking(true)} aria-label="New message"><Icon name="plus" size={20} /></button>}
      </div>
      <div className="ch-modes" role="tablist" aria-label="Chat sections">
        <button type="button" role="tab" aria-selected={mode === 'chats'} className={mode === 'chats' ? 'on' : ''} onClick={() => switchMode('chats')}>Chats</button>
        <button type="button" role="tab" aria-selected={mode === 'requests'} className={mode === 'requests' ? 'on' : ''} onClick={() => switchMode('requests')}>Requests{reqN > 0 && <i className="ch-badge" aria-label={`${reqN} requests`}>{badgeText(reqN)}</i>}</button>
        <button type="button" role="tab" aria-selected={mode === 'blind'} className={`buddy${mode === 'blind' ? ' on' : ''}`} onClick={() => switchMode('blind')}><Icon name="ghost" size={16} /> Find a buddy</button>
      </div>
    </>
  )

  if (mode === 'blind') return <BlindChat me={me} active={active} head={head} toast={toast} onOpenProfile={onOpenProfile} onMessage={id => getPerson(id).then(openWith)} />

  return (
    <div className={`chat${view ? ' has-open' : ''}`}>
      <section className="ch-list" aria-label="Messages">
        {head}
        {mode === 'chats' && (
          <>
            <button type="button" className="ch-buddy" onClick={() => switchMode('blind')}>
              <span className="ch-buddy-ic" aria-hidden="true"><Icon name="ghost" size={22} /></span>
              <span className="ch-buddy-tx"><b>Find a study buddy</b><small>Get matched with a classmate you don’t know yet. Anonymous until you both reveal.</small></span>
              <span className="ch-buddy-go" aria-hidden="true">Start <Icon name="chevron" size={15} /></span>
            </button>
            <div className="ch-tabs" role="tablist" aria-label="Filter messages">
              <button type="button" role="tab" aria-selected={only === 'all'} className={only === 'all' ? 'on' : ''} onClick={() => setOnly('all')}>All</button>
              <button type="button" role="tab" aria-selected={only === 'unread'} className={only === 'unread' ? 'on' : ''} onClick={() => setOnly('unread')}>Unread{unreadN > 0 ? ` (${unreadN})` : ''}</button>
            </div>
            <label className="ch-search"><Icon name="search" size={16} /><input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Search your chats" aria-label="Search your chats" /></label>
          </>
        )}
        {err && <p className="ch-err" role="alert">{err}</p>}
        <div className="ch-rows">
          {convs === null && <RowsSkeleton count={4} label="Loading messages" />}
          {mode === 'chats' && convs && !shown.length && !err && (
            <div className="ch-none">
              <Icon name="message" size={30} />
              <b>{only === 'unread' || filter ? 'Nothing here' : 'No messages yet'}</b>
              <small>{only === 'unread' || filter ? 'Try another filter.' : 'Message a classmate, share a reviewer, or meet someone new.'}</small>
              {!filter && only === 'all' && <>
                <button type="button" className="btn pri" onClick={() => setPicking(true)}>New message</button>
                <button type="button" className="btn" onClick={() => switchMode('blind')}><Icon name="ghost" size={16} /> Find a buddy</button>
              </>}
            </div>
          )}
          {mode === 'chats' && shown.map(row)}
          {mode === 'requests' && convs && !split.requests.length && !err && (
            <div className="ch-none">
              <Icon name="mail" size={30} />
              <b>No message requests</b>
              <small>When someone you do not follow back messages you, it waits here until you accept.</small>
            </div>
          )}
          {mode === 'requests' && split.requests.map(row)}
        </div>
        {picking && <NewChat me={me} onPick={openWith} onClose={() => setPicking(false)} />}
        {rowMenu && (
          <Sheet title={rowMenu.other.display_name || 'Chat'} onClose={() => setRowMenu(null)}>
            <div className="ch-sh-list">
              <button type="button" className="ch-row" onClick={() => { const c = rowMenu; setRowMenu(null); openRow(c) }}><Icon name="message" size={20} /><span className="ch-rt"><b>Open chat</b></span></button>
              <button type="button" className="ch-row" onClick={() => removeChat(rowMenu)}><Icon name="trash" size={20} /><span className="ch-rt"><b>Delete chat</b><small>Only for you. A new message brings it back.</small></span></button>
            </div>
          </Sheet>
        )}
      </section>
      {active && view
        ? <Thread key={view.id} me={me} conv={view.id} other={view.other} info={view} items={items} toast={toast} onBack={() => setView(null)} onOpenProfile={onOpenProfile} onOpenReviewer={onOpenReviewer} onSent={later} />
        : <div className="ch-pane-empty"><Icon name="message" size={34} /><b>Pick a conversation</b><small>{mode === 'requests' ? 'Open a request to accept or decline it.' : 'Or press + to message a classmate.'}</small></div>}
    </div>
  )
}
