/**
 * Forensics on the site: the engine's real shape (backend/app/forensics) and one
 * illustrative report. Counts come from the code: 98 registered checks, 90 general plus
 * the 8-check sector template for lenders, in 13 categories; 7 correlated patterns; bands
 * Low < 20, Moderate < 35, Elevated < 55, High from 55. The company is fictional, from the
 * same desk as the rest of the home page, and its numbers are sample data.
 */

export const FORENSICS = {
  checks: 90,
  sectorChecks: 8,
  categories: 13,
  patterns: 7,
  sources: ['Screener.in', 'Yahoo Finance', 'Drishti', 'news'],
} as const;

export type Band = 'High' | 'Elevated' | 'Moderate' | 'Low' | 'Not applicable';
export const band = (score: number | null): Band =>
  score === null ? 'Not applicable' : score >= 55 ? 'High' : score >= 35 ? 'Elevated' : score >= 20 ? 'Moderate' : 'Low';

/** The site's accent per band: signal red, amber, paper, steel blue; grey when not tested. */
export const BAND_COLOUR: Record<Band, string> = {
  High: '#ff4a1c',
  Elevated: '#ffb23e',
  Moderate: '#e9e3cf',
  Low: '#7fa6d9',
  'Not applicable': '#4a463d',
};

export interface CategoryScore { key: string; label: string; score: number | null; flags: number }

/** Illustrative: Malabar Polymers, a fictional chemicals company. Riskiest first. */
export const SAMPLE = {
  company: 'Malabar Polymers',
  ticker: 'MALABARPOLY',
  overall: 44,
  tested: 71,
  applicable: 84,
  categories: [
    { key: 'wc', label: 'Receivables, inventory & working capital', score: 72, flags: 5 },
    { key: 'cash', label: 'Cash flow & profit quality', score: 61, flags: 3 },
    { key: 'debt', label: 'Debt, liquidity & solvency', score: 43, flags: 2 },
    { key: 'revenue', label: 'Revenue quality & earnings manipulation', score: 37, flags: 2 },
    { key: 'governance', label: 'Promoters, related parties & governance', score: 28, flags: 1 },
    { key: 'margins', label: 'Margins, costs & efficiency', score: 24, flags: 1 },
    { key: 'external', label: 'News & early-warning signals', score: 21, flags: 1 },
    { key: 'capital', label: 'Capital allocation & asset quality', score: 16, flags: 1 },
    { key: 'growth', label: 'Growth quality & sustainability', score: 14, flags: 0 },
    { key: 'audit', label: 'Auditors, accounting & disclosure', score: 9, flags: 0 },
    { key: 'ownership', label: 'Shareholding, dilution & market signals', score: 6, flags: 0 },
    { key: 'tax', label: 'Taxation & statutory compliance', score: 4, flags: 0 },
    { key: 'sector', label: 'Sector-specific template', score: null, flags: 0 },
  ] as CategoryScore[],
  pattern: {
    title: 'Potential working-capital stress',
    why: 'Inventory and receivables building, suppliers stretched and short-term funding leaned on.',
    members: ['C20 Days sales outstanding', 'C24 Inventory growth vs COGS growth', 'C25 Inventory days', 'C27 Payables & cash conversion cycle'],
  },
  /** The checks the run strip ticks through, with the status each one lands on. */
  run: [
    { id: 'C19', name: 'Receivables growth vs revenue growth', status: 'RED' },
    { id: 'C20', name: 'Days sales outstanding', status: 'AMBER' },
    { id: 'C24', name: 'Inventory growth vs COGS growth', status: 'RED' },
    { id: 'C25', name: 'Inventory days', status: 'RED' },
    { id: 'C27', name: 'Payables & cash conversion cycle', status: 'AMBER' },
  ],
};

/** Ring colours for the scene, from the orb outwards: riskiest category at the centre. */
export const RING_COLOURS = SAMPLE.categories.map((c) => BAND_COLOUR[band(c.score)]).join(',');
