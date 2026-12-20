/**
 * Which machine stands for a stage. Read from the stage's own words (label and what it
 * does), first match wins, so specific trades come before general ones; the stage's kind
 * is the fallback. Pure keyword rules, so cached maps get their machines without a rebuild.
 */
import type { Stage, StageKind } from '@/lib/learn'
import type { B } from './build'
import { bank, datacenter, port, store, warehouse } from './market'
import { construction, dealer, hospital, town } from './demand'
import { coke, furnace, kiln, mill, power, refinery } from './heavy'
import { assembly, fab, factory, lab } from './make'
import { farm, forest, mine, oilwell } from './raw'

export const MOTIFS = {
  mine, oilwell, farm, forest, coke, furnace, kiln, refinery, mill, power,
  factory, assembly, lab, fab, port, warehouse, store, bank, datacenter,
  construction, town, hospital, dealer,
} satisfies Record<string, (b: B) => void>

export type Motif = keyof typeof MOTIFS

const RULES: [Motif, RegExp][] = [
  ['oilwell', /\b(crude|oil (?:and|&) gas|oilfield|drill|well(?:s|head)?|e&p|exploration)\b/],
  ['coke', /\b(coke|coking|pellet|sinter|beneficiat)\w*/],
  ['mine', /\b(min(?:e|es|ing|er|ers)|ore|coal|bauxite|lithium|quarr|mineral|metallurgical coal)\b/],
  ['forest', /\b(timber|wood|forest|logging|pulp|plywood|lumber)\b/],
  ['farm', /\b(farm|crop|agri|cotton|sugarcane|grain|wheat|rice|dairy|milk|plantation|tea|poultry|seed|harvest|fertili[sz]er users)\b/],
  ['hospital', /\b(hospital|patient|clinic|doctor|healthcare provider|diagnostic|pharmac(?:y|ies)|chemist)\b/],
  ['bank', /\b(bank|lend|loan|nbfc|deposit|insur|payment|wallet|broker|exchange|asset manag|mutual fund|credit|financ)\w*/],
  ['datacenter', /\b(software|it services|cloud|data ?cent|saas|platform|internet|telecom|network|digital|app|technology services|consulting)\b/],
  ['fab', /\b(semiconductor|chip|wafer|foundry|electronic|pcb|component maker|ems)\w*/],
  ['lab', /\b(pharma|api|drug|biotech|formulation|r&d|research|vaccine|lab|specialty chemical|intermediates?)\w*/],
  ['refinery', /\b(refin|petrochem|cracker|distill|chemical|polymer|plastic|lng|gas processing|fertili[sz]er)\w*/],
  ['kiln', /\b(cement|clinker|kiln|lime|glass|ceramic|tiles?|brick)\b/],
  ['furnace', /\b(smelt|furnace|steel ?mak|steelmaking|blast|alumina|aluminium smelt|integrated steel|melt)\w*/],
  ['mill', /\b(rolling|roll(?:ed|s)?|finishing|coil|textile|spinning|weaving|yarn|fabric|paper|sheet|wire|tube|pipe)\w*/],
  ['power', /\b(power|electric(?:ity)?|generation|utility|grid|transmission|renewable|solar|wind|thermal)\b/],
  ['assembly', /\b(assembl|oem|vehicle|automobile|auto(?:motive)?|two-wheeler|tractor|machinery|equipment|engine|appliance|consumer durables|manufactur)\w*/],
  ['port', /\b(port|shipping|freight|logistic|export|import|transport|courier|airline|rail|container)\w*/],
  ['construction', /\b(construct|infrastructure|real estate|housing|builder|developer|road|bridge|project)\w*/],
  ['dealer', /\b(dealer(?:ship)?s?|showroom|car buyers|vehicle buyers)\b/],
  ['store', /\b(retail|store|shop|e-?commerce|supermarket|restaurant|qsr|consumer|fmcg|brand|outlet|mall)\w*/],
  ['warehouse', /\b(distribut|wholesale|stockist|warehous|depot|channel|trader|supply)\w*/],
  ['town', /\b(household|people|cit(?:y|ies)|urban|rural|end (?:user|demand|customer)|population)\w*/],
]

const BY_KIND: Record<StageKind, Motif> = { source: 'mine', process: 'factory', company: 'factory', channel: 'warehouse', customer: 'town' }

export function motifOf(stage: Pick<Stage, 'label' | 'does' | 'kind'>): Motif {
  // The label names the stage; what it does only breaks a tie when the label says nothing.
  for (const text of [stage.label, `${stage.label} ${stage.does}`]) {
    const t = ` ${text.toLowerCase()} `
    const hit = RULES.find(([, re]) => re.test(t))
    if (hit) return hit[0]
  }
  return BY_KIND[stage.kind]
}
