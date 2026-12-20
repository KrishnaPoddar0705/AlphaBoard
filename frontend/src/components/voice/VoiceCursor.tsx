import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ghost } from '@/lib/voice/agent/ghost'

/**
 * The voice agent's ghost cursor: glides to each button or field it works on, outlines
 * it, ripples on the click, and says what it is doing. The clicks and keystrokes are
 * real events on the real elements (lib/voice/agent/perform.ts); this only shows them.
 * Decorative (aria-hidden, no pointer events); the panel announces progress in words.
 */
export default function VoiceCursor() {
  const s = useSyncExternalStore(ghost.subscribe, ghost.get)
  if (typeof document === 'undefined') return null
  const ease = 'cubic-bezier(.22,.61,.36,1)'

  return createPortal(
    <div data-voice-ui aria-hidden className="pointer-events-none fixed inset-0 z-[2147483000]">
      <style>{`@keyframes vc-ripple{0%{transform:translate(-50%,-50%) scale(.3);opacity:.55}100%{transform:translate(-50%,-50%) scale(1.6);opacity:0}}`}</style>
      {s.target && s.visible && (
        <div className="absolute rounded-md"
          style={{
            left: s.target.x - 3, top: s.target.y - 3, width: s.target.w + 6, height: s.target.h + 6,
            boxShadow: '0 0 0 2px #2C4F7C, 0 0 0 6px rgba(44,79,124,.14)',
            transition: `all 220ms ${ease}`,
          }} />
      )}
      <div className="absolute left-0 top-0"
        style={{
          transform: `translate3d(${s.x}px, ${s.y}px, 0)`,
          transition: `transform ${s.ms}ms ${ease}, opacity 250ms ease`,
          opacity: s.visible ? 1 : 0,
        }}>
        <span key={s.presses} className="absolute left-0 top-0 h-9 w-9 rounded-full bg-[#2C4F7C]"
          style={{ animation: s.presses ? 'vc-ripple 520ms ease-out forwards' : 'none', opacity: 0 }} />
        <svg width="20" height="22" viewBox="0 0 18 20" className="relative -ml-[2px] -mt-[1px] drop-shadow-[0_4px_10px_rgba(28,27,23,0.35)]">
          <path d="M1.5 1.5 L16 10 L9.2 11.4 L6 18.2 Z" fill="#1C1B17" stroke="#FBF7ED" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
        {s.label && (
          <span className="absolute left-5 top-5 max-w-[260px] truncate whitespace-nowrap rounded-full bg-[#1C1B17] px-2.5 py-[3px] font-mono text-[10.5px] text-[#F7F2E6] shadow-md">
            {s.label}
          </span>
        )}
      </div>
    </div>,
    document.body,
  )
}
