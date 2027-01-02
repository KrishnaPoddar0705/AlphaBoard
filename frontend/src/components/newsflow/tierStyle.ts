import type { Tier } from '@/lib/newsflow/feed'

/** Colours per label, shared by the cards and the counts strip. */
export const TIER_STYLE: Record<Tier, { bar: string; text: string; chip: string; label: string }> = {
  attention: { bar: 'bg-[#C2412D]', text: 'text-[#7A1F14]', chip: 'border-[#E3B3A8] bg-[#FBEDE8]', label: 'Needs attention' },
  interesting: { bar: 'bg-[#C0841A]', text: 'text-[#8A5A0E]', chip: 'border-[#E6CF9F] bg-[#FBF3E1]', label: 'Interesting' },
  general: { bar: 'bg-[#C9C1AF]', text: 'text-[#6F6A60]', chip: 'border-[#D7D0C2] bg-[#F4EFE3]', label: 'General' },
}
