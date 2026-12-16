/**
 * The research lifecycle, as the home page's second section tells it (Lifecycle.astro).
 * Each pillar is a title, one line, and two parts: a product pill that links to its page,
 * with either a call to action or a short checklist under it. Keep every claim to what the
 * product pages (data/pages.ts) already say.
 */
import type { OrbState } from 'thinking-orbs/engine';

export type StepKind = 'research' | 'document' | 'query' | 'track';

export interface Part {
  /** The product, shown as a pill that links to its page. */
  pill: string;
  href: string;
  /** A call to action under the pill (links to the same page)... */
  cta?: string;
  /** ...or a checklist of what it covers. */
  checks?: string[];
}

export interface Step {
  n: string;
  kind: StepKind;
  verb: string;
  /** The thinking orb's state while this step is on the stage. */
  orb: OrbState;
  title: string;
  line: string;
  parts: [Part, Part];
}

export const LIFECYCLE: Step[] = [
  {
    n: '01', kind: 'research', orb: 'searching', verb: 'Research',
    title: 'Know the company beyond the numbers.',
    line: 'Investigate companies through financial forensics, fundamental analysis and news flow.',
    parts: [
      { pill: 'Forensics', href: '/product/forensics', cta: 'AI as an expert Chartered Accountant' },
      { pill: 'Thinking Board', href: '/#thinking-board', checks: ['Annual reports', 'Concalls', 'Quarterly results', 'Corporate developments'] },
    ],
  },
  {
    n: '02', kind: 'document', orb: 'composing', verb: 'Document',
    title: 'Turn individual research into institutional knowledge.',
    line: 'Every concall, meeting and thesis, logged to the company it belongs to.',
    parts: [
      { pill: 'Matrix', href: '/product/matrix', cta: 'One record per company, from every analyst' },
      { pill: 'Research Logs', href: '/product/matrix', checks: ['Concalls and AGMs', 'Management 1:1s', 'Plant visits', 'Broker reports'] },
    ],
  },
  {
    n: '03', kind: 'query', orb: 'solving', verb: 'Query',
    title: 'Ask your firm’s collective intelligence.',
    line: 'Ask across everything your firm has read, and get answers with their sources.',
    parts: [
      { pill: 'Institutional Memory', href: '/product/company-brain', cta: 'Answers with numbered sources you can open' },
      { pill: 'AI Research Assistant', href: '/product/company-brain', checks: ['Annual reports and results', 'Broker and sector reports', 'Concall transcripts', 'Your internal notes'] },
    ],
  },
  {
    n: '04', kind: 'track', orb: 'connecting', verb: 'Track',
    title: 'See what your investment team knows and what it misses.',
    line: 'Coverage, analyst activity and research freshness, on one screen.',
    parts: [
      { pill: 'Coverage Dashboard', href: '/product/matrix', cta: 'See the names nobody has touched' },
      { pill: 'Team Performance', href: '/product/matrix', checks: ['Coverage gaps', 'Analyst activity', 'Research freshness', 'Ideas waiting on a PM'] },
    ],
  },
];

/** The orb's state behind the section's opening line, before the first step. */
export const LIFECYCLE_OPEN: OrbState = 'weaving';
