/** The research lifecycle, as the home page's second section tells it (Lifecycle.astro). */
import type { OrbState } from 'thinking-orbs/engine';

export type StepKind = 'research' | 'document' | 'query' | 'track';

export interface Step {
  n: string;
  kind: StepKind;
  verb: string;
  /** The thinking orb's state while this step is on the stage. */
  orb: OrbState;
  title: string;
  body: string;
  tags: string[];
}

export const LIFECYCLE: Step[] = [
  {
    n: '01', kind: 'research', orb: 'searching', verb: 'Research',
    title: 'Know the company beyond the numbers.',
    body: 'Go beyond financial statements. Investigate companies through financial forensics, fundamental analysis and the Thinking Board. Analyse annual reports, concalls, quarterly results and corporate developments to identify accounting anomalies, governance concerns, earnings-quality issues and investment risks.',
    tags: ['Financial Forensics', 'Thinking Board', 'Company Analysis'],
  },
  {
    n: '02', kind: 'document', orb: 'composing', verb: 'Document',
    title: 'Turn individual research into institutional knowledge.',
    body: 'Capture every concall, management meeting, plant visit, broker report and investment thesis. Organise research through analyst logs, company timelines and a central coverage Matrix. Every insight stays connected to the company, its source and the analyst behind it.',
    tags: ['Research Logs', 'Coverage Matrix', 'Company Coverage'],
  },
  {
    n: '03', kind: 'query', orb: 'solving', verb: 'Query',
    title: 'Ask your firm’s collective intelligence.',
    body: 'Your firm’s research should never disappear into folders, inboxes or individual notebooks. Ask questions across internal reports, broker notes, transcripts and historical research. AlphaBoard’s AI-powered Institutional Memory retrieves answers grounded in traceable source documents.',
    tags: ['AI Research Assistant', 'Institutional Memory', 'Source-Cited Answers'],
  },
  {
    n: '04', kind: 'track', orb: 'connecting', verb: 'Track',
    title: 'See what your investment team knows and what it misses.',
    body: 'Monitor company coverage, analyst activity, research freshness and team workflows. Give investment leaders and administrators a unified view of research progress, coverage gaps and team performance.',
    tags: ['Coverage Dashboard', 'Admin Controls', 'Analyst & Team Performance'],
  },
];

/** The orb's state behind the section's opening line, before the first step. */
export const LIFECYCLE_OPEN: OrbState = 'weaving';
