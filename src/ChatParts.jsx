// Pieces shared by the direct messages (Chat.jsx) and the blind chat (BlindChat.jsx).
import { useEffect, useState } from 'react'
import Icon from './Icons'
import { REPORT_REASONS } from './chatLogic'

export function Sheet({ title, onClose, children }) {
  useEffect(() => { const k = e => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  return (
    <div className="ch-sheet-bg" onClick={onClose}>
      <div className="ch-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="ch-sh-h"><b>{title}</b><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={18} /></button></div>
        {children}
      </div>
    </div>
  )
}

export function ReportSheet({ name, onSend, onClose }) {
  const [also, setAlso] = useState(true), [busy, setBusy] = useState(false)
  return (
    <Sheet title="Report this message" onClose={onClose}>
      <small className="ch-sh-sub">Our team sees this message and the few before it. Nothing else from your chat.</small>
      <label className="ch-check"><input type="checkbox" checked={also} onChange={e => setAlso(e.target.checked)} /> Also block {name || 'this student'}</label>
      <div className="ch-sh-list">
        {REPORT_REASONS.map(([k, label]) => (
          <button key={k} type="button" className="ch-row" disabled={busy} onClick={async () => { setBusy(true); await onSend(k, also); setBusy(false) }}><span className="ch-rt"><b>{label}</b></span></button>
        ))}
      </div>
    </Sheet>
  )
}
