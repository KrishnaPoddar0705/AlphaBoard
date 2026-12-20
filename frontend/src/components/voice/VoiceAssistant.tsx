import { useEffect, useRef, useState } from 'react'
import { useUser } from '@clerk/clerk-react'
import { Mic } from 'lucide-react'
import { useVoiceAssistant } from '@/hooks/voice/useVoiceAssistant'
import { speechSupported } from '@/hooks/voice/useSpeechRecognition'
import VoicePanel from './VoicePanel'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const SHORTCUT = isMac ? 'Option+V' : 'Alt+V'

/** Mounted in the app layout; renders only for a signed-in user. */
export default function VoiceAssistantGate() {
  const { user, isLoaded } = useUser()
  if (!isLoaded || !user) return null
  return <VoiceAssistant />
}

/**
 * The floating mic. Tap it (or Option/Alt+V) and it stays on, across pages, until you
 * tap it again, close the panel or press Esc. Only commands said to the app run; see
 * lib/voice/gate.ts. Navigation and opening stocks run instantly in the browser; writes
 * show a preview to confirm.
 */
function VoiceAssistant() {
  const v = useVoiceAssistant()
  const [open, setOpen] = useState(false)
  const [supported] = useState(speechSupported)
  // Latest values for the window key listener, which is bound once.
  const live = useRef(v)
  useEffect(() => { live.current = v })

  const close = () => { v.reset(); setOpen(false) }

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'KeyV' && e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()           // Option+V would otherwise type a character
        if (e.repeat || !speechSupported()) return
        if (live.current.active) { live.current.reset(); setOpen(false) }
        else { setOpen(true); live.current.startSession() }
      } else if (e.key === 'Escape' && (live.current.active || live.current.status !== 'idle')) {
        live.current.reset()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [])

  const onClick = () => {
    if (!supported) { setOpen((o) => !o); return }
    if (v.active) { close(); return }
    setOpen(true)
    v.startSession()
  }

  return (
    <>
      {open && (
        <VoicePanel
          status={v.status}
          transcript={v.transcript}
          message={v.message}
          pending={v.pending}
          saving={v.saving}
          supported={supported}
          active={v.active}
          dictating={v.dictating}
          shortcut={SHORTCUT}
          onSubmitText={v.submitText}
          onConfirm={() => void v.confirm()}
          onCancel={v.cancel}
          onClose={close}
        />
      )}
      {/* Above the Command Center's mobile "+" button (bottom-5, sm:hidden). */}
      <button
        type="button"
        onClick={onClick}
        aria-label={supported ? (v.active ? 'Stop listening' : `Start listening (${SHORTCUT})`) : 'Voice command (type a command)'}
        aria-pressed={v.active}
        title={supported ? (v.active ? 'Listening: tap to stop' : `Voice commands: tap or ${SHORTCUT}`) : 'Voice input is not supported in this browser'}
        className={[
          'fixed bottom-[5.5rem] right-5 z-50 flex h-12 w-12 touch-none select-none items-center justify-center rounded-full border shadow-lg transition-transform active:scale-95 sm:bottom-6 sm:right-6',
          v.active
            ? 'border-[#B23B2A] bg-[#B23B2A] text-[#F7F2E6]'
            : 'border-[#1C1B17] bg-[#FBF7ED] text-[#1C1B17] hover:bg-[#EFE9DA]',
          supported ? '' : 'opacity-70',
        ].join(' ')}
      >
        <Mic className={`h-5 w-5 ${v.active ? 'animate-pulse' : ''}`} />
      </button>
    </>
  )
}
