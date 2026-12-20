import { useState } from 'react'
import { Check, Loader2, Square, Volume2, VolumeX, X } from 'lucide-react'
import type { VoiceStatus } from '@/hooks/voice/useVoiceAssistant'
import type { Pending } from '@/hooks/voice/useVoiceActions'
import { HELP_TEXT } from '@/hooks/voice/useVoiceActions'
import { setSpeechOutputEnabled, setWakeWordRequired, speechOutputEnabled, stopSpeaking, wakeWordRequired } from '@/lib/voice/speak'
import VoiceConfirmCard from './VoiceConfirmCard'

interface Props {
  status: VoiceStatus
  transcript: string
  message: string
  pending: Pending | null
  saving: boolean
  supported: boolean
  /** The mic is on (always-on session). */
  active: boolean
  /** Everything heard goes into the open note. */
  dictating: boolean
  shortcut: string
  /** The voice agent's progress, one line per screen it worked on. */
  steps: string[]
  agentRunning: boolean
  onStop: () => void
  onSubmitText: (text: string) => void
  onConfirm: () => void
  onCancel: () => void
  onClose: () => void
}

const STATUS_LABEL: Record<VoiceStatus, string> = {
  idle: 'Ready',
  listening: 'Listening',
  thinking: 'Working',
  confirm: 'Confirm',
  question: 'Question',
  done: 'Done',
  error: 'Not done',
}

const STATUS_COLOR: Record<VoiceStatus, string> = {
  idle: '#8B857A',
  listening: '#B23B2A',
  thinking: '#2C4F7C',
  confirm: '#9A6B12',
  question: '#9A6B12',
  done: '#2F8F5B',
  error: '#B23B2A',
}

/** Live transcript, status and the confirm step for the voice assistant. */
export default function VoicePanel(p: Props) {
  const [typed, setTyped] = useState('')
  const [speakOn, setSpeakOn] = useState(speechOutputEnabled)
  const [wake, setWake] = useState(wakeWordRequired)
  // While the mic is on, a finished command drops back to "Listening".
  const shown: VoiceStatus = p.active && (p.status === 'idle' || p.status === 'done') ? 'listening' : p.status

  const toggleSpeak = () => {
    const next = !speakOn
    setSpeakOn(next)
    setSpeechOutputEnabled(next)
    if (!next) stopSpeaking()
  }

  return (
    <div
      role="dialog"
      data-voice-ui
      aria-label="Voice assistant"
      className="fixed inset-x-3 bottom-[9.5rem] z-50 rounded-xl border border-[#D7D0C2] bg-[#FBF7ED] p-3 shadow-xl sm:inset-x-auto sm:bottom-24 sm:right-6 sm:w-[380px]"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em]" style={{ color: STATUS_COLOR[shown] }}>
          {shown === 'thinking'
            ? <Loader2 className="h-3 w-3 animate-spin" />
            : <span className={`h-2 w-2 rounded-full ${shown === 'listening' ? 'animate-pulse' : ''}`} style={{ background: STATUS_COLOR[shown] }} />}
          {p.dictating && shown !== 'thinking' && shown !== 'confirm' ? 'Dictating' : STATUS_LABEL[shown]}
        </span>
        <div className="flex items-center gap-1">
          <button type="button" onClick={toggleSpeak} aria-label={speakOn ? 'Mute spoken replies' : 'Speak replies'}
            title={speakOn ? 'Mute spoken replies' : 'Speak replies'}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#6F6A60] hover:bg-[#EFE9DA]">
            {speakOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>
          <button type="button" onClick={p.onClose} aria-label="Close voice assistant"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#6F6A60] hover:bg-[#EFE9DA]">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <p className="min-h-[1.5rem] font-mono text-[13px] leading-snug text-[#1C1B17]" aria-live="polite">
        {p.transcript
          ? <>&ldquo;{p.transcript}&rdquo;</>
          : <span className="text-[#8B857A]">{!p.supported ? 'Voice input needs Chrome, Edge or Safari. Type a command instead.'
              : !p.active ? `Tap the mic or ${p.shortcut} to start listening.`
              : wake ? 'Listening. Start with "Alpha", e.g. "Alpha, open TCS".'
              : 'Listening. Say a command, e.g. "open TCS". Other talk is ignored.'}</span>}
      </p>

      {p.message && (
        <p className={`mt-1.5 font-mono text-[11.5px] leading-snug ${p.status === 'error' ? 'text-[#B23B2A]' : 'text-[#3F3C35]'}`} aria-live="polite">
          {p.message}
        </p>
      )}
      {p.steps.length > 0 && (
        <ol className="mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto border-l border-[#D7D0C2] pl-2.5" aria-label="Steps">
          {p.steps.map((line, i) => {
            const current = p.agentRunning && i === p.steps.length - 1
            return (
              <li key={i} className={`flex items-center gap-1.5 font-mono text-[11px] leading-snug ${current ? 'text-[#1C1B17]' : 'text-[#8B857A]'}`}>
                {current ? <Loader2 className="h-3 w-3 flex-none animate-spin text-[#2C4F7C]" /> : <Check className="h-3 w-3 flex-none text-[#2F8F5B]" />}
                {line}
              </li>
            )
          })}
        </ol>
      )}
      {p.agentRunning && (
        <button type="button" onClick={p.onStop}
          className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-[#D7D0C2] px-2 py-1 font-mono text-[11px] text-[#1C1B17] hover:border-[#1C1B17]">
          <Square className="h-3 w-3" /> Stop (or say &ldquo;stop&rdquo;)
        </button>
      )}
      {p.status === 'question' && (
        <p className="mt-1 font-mono text-[10.5px] leading-snug text-[#8B857A]">
          Just say the answer, or type it below. &ldquo;Never mind&rdquo; drops it.
        </p>
      )}

      {p.pending && (
        <div className="mt-2.5">
          <VoiceConfirmCard pending={p.pending} saving={p.saving} onConfirm={p.onConfirm} onCancel={p.onCancel} />
        </div>
      )}

      <form
        className="mt-2.5"
        onSubmit={(e) => { e.preventDefault(); p.onSubmitText(typed); setTyped('') }}
      >
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={p.status === 'question' ? 'Type your answer' : 'Or type a command'}
          aria-label="Type a command"
          className="w-full rounded-lg border border-[#D7D0C2] bg-[#F7F2E6] px-2.5 py-1.5 font-mono text-[12px] text-[#1C1B17] placeholder:text-[#8B857A] focus:border-[#8B857A] focus:outline-none"
        />
      </form>
      {p.supported && (
        <label className="mt-2 flex cursor-pointer items-center gap-1.5 font-mono text-[10.5px] text-[#6F6A60]">
          <input type="checkbox" checked={wake} className="accent-[#1C1B17]"
            onChange={(e) => { setWake(e.target.checked); setWakeWordRequired(e.target.checked) }} />
          Only respond when I start with &ldquo;Alpha&rdquo;
        </label>
      )}
      {p.status === 'idle' && !p.message && (
        <p className="mt-2 font-mono text-[10.5px] leading-snug text-[#8B857A]">{HELP_TEXT}</p>
      )}
    </div>
  )
}
