// v86: install AraLab on the phone's home screen. <InstallBanner/> floats once on phones; <InstallButton/> lives in Settings.
import { useEffect, useState } from 'react'
import Icon from './Icons'
import { installState, isStandalone, promptInstall, subscribeInstall } from './installApp'

const KEY = 'rl-install-hide'
const hiddenNow = () => { try { const t = Number(localStorage.getItem(KEY) || 0); return t && Date.now() - t < 14 * 864e5 } catch { return false } }   // hidden for 14 days
const useInstall = () => { const [, tick] = useState(0); useEffect(() => subscribeInstall(() => tick(n => n + 1)), []); return installState() }

function IosSteps({ onClose }) {
  return (
    <div className="ins-steps" role="dialog" aria-label="Install AraLab on iPhone or iPad">
      <ol>
        <li>Open AraLab in <b>Safari</b>.</li>
        <li>Tap the <b>Share</b> button <span aria-hidden="true">(the square with an arrow)</span>.</li>
        <li>Scroll and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      </ol>
      <button type="button" className="btn" onClick={onClose}>Got it</button>
    </div>
  )
}

export function InstallButton({ toast }) {
  const st = useInstall(), [steps, setSteps] = useState(false)
  if (st === 'installed') return <small className="mute">AraLab is installed on this device.</small>
  const go = async () => {
    if (st === 'prompt') return void (await promptInstall())
    if (st === 'ios') return setSteps(s => !s)
    toast?.('Open your browser menu (⋮) and choose “Install app” or “Add to Home screen”.')
  }
  return (<>
    <button type="button" className="btn" onClick={go}><Icon name="download" size={16} /> Install AraLab</button>
    {steps && <IosSteps onClose={() => setSteps(false)} />}
  </>)
}

export default function InstallBanner() {
  const st = useInstall(), [hide, setHide] = useState(hiddenNow), [steps, setSteps] = useState(false)
  const phone = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 820px)').matches
  if (hide || isStandalone() || !phone || st === 'installed' || st === 'manual') return null      // only when we can actually help: one-tap prompt or iOS steps
  const close = () => { try { localStorage.setItem(KEY, String(Date.now())) } catch { /* ignore */ } setHide(true) }
  const go = async () => { if (st === 'prompt') { const r = await promptInstall(); if (r === 'accepted') close() } else setSteps(true) }
  return (
    <div className="ins-banner clay" role="region" aria-label="Install AraLab">
      <span className="ins-ic"><Icon name="sparkles" size={20} /></span>
      <span className="ins-txt"><b>Install AraLab</b><small>Open it from your home screen, full screen, like an app.</small></span>
      <button type="button" className="btn pri" onClick={go}>Install</button>
      <button type="button" className="icon-btn" aria-label="Not now" title="Not now" onClick={close}><Icon name="x" size={15} /></button>
      {steps && <IosSteps onClose={() => setSteps(false)} />}
    </div>
  )
}
