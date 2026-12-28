import { SignInButton, useUser } from '@clerk/clerk-react'
import { Hammer } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useIsMobile } from '@/hooks/use-mobile'

/**
 * Any listed company can be taken apart, not only the ones that are ready. A build costs an AI
 * call, so it needs an account: signed in, this opens the builder on what was typed; signed out,
 * it asks for a sign-in and lands there afterwards with the company still filled in.
 */
export default function BuildNew({ query }: { query: string }) {
  const { isSignedIn } = useUser()
  const phone = useIsMobile()
  const what = query.trim().slice(0, 80)
  const to = `/command-center?view=learn&s=${encodeURIComponent(what)}`
  const look = 'flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-[13.5px] text-[#1C1B17] hover:bg-[#F4EFE3]'
  const body = (
    <>
      <span className="flex h-[26px] w-[26px] flex-none items-center justify-center rounded-md border border-[#D7D0C2] text-[#A3370F]"><Hammer className="h-3.5 w-3.5" aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">Build a new teardown for “{what}”</span>
        {!isSignedIn && <span className="block text-[11.5px] text-[#6F6A60]">Any listed company. Sign in to build it.</span>}
      </span>
    </>
  )
  if (isSignedIn) return <Link to={to} className={look}>{body}</Link>
  return (
    <SignInButton mode="modal" forceRedirectUrl={to} signUpForceRedirectUrl={to} oauthFlow={phone ? 'redirect' : 'auto'}>
      <button type="button" className={look}>{body}</button>
    </SignInButton>
  )
}
