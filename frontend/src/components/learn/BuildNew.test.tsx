import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const clerk = vi.hoisted(() => ({ isSignedIn: false, signIn: {} as Record<string, unknown> }))
const learn = vi.hoisted(() => ({ pollLearn: vi.fn(), startLearn: vi.fn() }))
vi.mock('@clerk/clerk-react', () => ({
  useUser: () => ({ isLoaded: true, isSignedIn: clerk.isSignedIn }),
  SignInButton: ({ children, ...p }: { children: React.ReactNode }) => { clerk.signIn = p; return children },
}))
vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/lib/learn', async (real) => ({ ...(await real<object>()), ...learn }))
vi.mock('./LearnSearch', () => ({ default: () => null }))
import CompanyFinder from './CompanyFinder'
import LearnView from './LearnView'

let root: Root, box: HTMLElement
beforeEach(() => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never
  box = document.body.appendChild(document.createElement('div')); root = createRoot(box)
})
afterEach(() => { act(() => root.unmount()); box.remove() })

const type = (text: string) => {
  const input = box.querySelector('input')!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
  act(() => { input.dispatchEvent(new Event('input', { bubbles: true })) })
}
const finder = () => act(() => root.render(<MemoryRouter><CompanyFinder companies={[]} to={(s) => `/learn/${s}`} /></MemoryRouter>))
const BUILDER = '/command-center?view=learn&s=Acme%20%26%20Sons'

it('signed out, asks for a sign-in and keeps the company through it', () => {
  clerk.isSignedIn = false
  finder(); type('Acme & Sons')
  expect(box.textContent).toContain('Sign in to build it')
  expect(clerk.signIn).toMatchObject({ forceRedirectUrl: BUILDER, signUpForceRedirectUrl: BUILDER })
})
it('signed in, goes straight to the builder', () => {
  clerk.isSignedIn = true
  finder(); type('Acme & Sons')
  expect(box.querySelector(`a[href="${BUILDER}"]`)).not.toBeNull()
})
it('the builder starts a build for a company that has no map yet', async () => {
  learn.pollLearn.mockRejectedValue(new Error('No map for that stock yet.'))
  learn.startLearn.mockResolvedValue({ symbol: 'ACME.NS', status: 'running', progress: [], map: null, error: null })
  await act(async () => { root.render(<MemoryRouter initialEntries={[BUILDER]}><LearnView /></MemoryRouter>) })
  expect(learn.startLearn).toHaveBeenCalledExactlyOnceWith('Acme & Sons', false)
  expect(box.querySelector('[aria-busy]')).not.toBeNull()
})
