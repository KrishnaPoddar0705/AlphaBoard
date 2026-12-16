"""
Disclosure and news screening: which filings, concall notes and articles mention the
events a check is looking for (an auditor resigning, a rating downgrade, a default).

This is keyword screening, and the report says so. A hit means "this item mentions it
-- read it", not "it happened": a headline can say "no default" or report a rumour.
That is why a hit alone is never more than AMBER unless it is a Tier-1 filing using
unambiguous language, and why confidence follows the source tier.
"""
import re
from dataclasses import dataclass
from typing import List, Optional, Sequence

from .fin import EvidenceItem


@dataclass(frozen=True)
class Rule:
    pattern: str
    # Language serious enough that a Tier-1 hit is RED rather than AMBER.
    severe: bool = False

    def matches(self, text: str) -> bool:
        return re.search(self.pattern, text, re.I) is not None


# check id -> rules. Patterns are deliberately specific: "resign" alone would match
# every routine independent-director change.
RULES = {
    "C09": [Rule(r"revenue recognition|change in .{0,20}accounting polic")],
    "C34": [Rule(r"\bdefault(ed|s)?\b.{0,40}(payment|interest|loan|debenture|ncd|repay)", True),
            Rule(r"\b(SMA[- ]?[012]|NPA|non[- ]performing asset)\b"),
            Rule(r"covenant (breach|waiver)|one[- ]time restructuring|\bOTS\b|delay(ed)? in (payment|servicing) of", True)],
    "C35": [Rule(r"corporate guarantee|bill discounting|factoring|supply chain financ|securitis")],
    "C57": [Rule(r"resign\w*.{0,60}\b(CFO|chief financial officer|CEO|chief executive|managing director|company secretary|compliance officer)\b"),
            Rule(r"\b(CFO|chief financial officer|CEO|chief executive|managing director)\b.{0,60}resign")],
    "C59": [Rule(r"whistle[- ]?blow"), Rule(r"forensic audit", True),
            Rule(r"\bfraud\b|diversion of funds|siphon", True)],
    "C60": [Rule(r"qualified opinion|audit qualification|impact of audit qualification"),
            Rule(r"adverse opinion|disclaimer of opinion", True),
            Rule(r"going concern", True), Rule(r"emphasis of matter")],
    "C64": [Rule(r"resign\w*.{0,60}(statutory )?auditor|auditor.{0,60}resign", True),
            Rule(r"change (in|of) (statutory )?auditor")],
    "C65": [Rule(r"change in (accounting )?(policy|estimate)|useful life|revis\w+ (the )?estimate")],
    "C67": [Rule(r"restat\w+|prior[- ]period (error|item)|revised (financial )?results", True),
            Rule(r"delay(ed)? in (submission|filing) of (financial )?results|non[- ]?submission", True)],
    "C70": [Rule(r"(income[- ]tax|GST|tax) (demand|notice|search|raid|survey)|show[- ]cause notice|tax (dispute|litigation)")],
    "C73": [Rule(r"transfer pricing")],
    "C75": [Rule(r"pledg\w*|encumbr\w*|invocation")],
    "C77": [Rule(r"\bwarrants?\b|preferential (allotment|issue)|\bESOP|convertible")],
    "C78": [Rule(r"monitoring agency|utili[sz]ation of (issue )?proceeds|deviation .{0,30}proceeds", False)],
    "C79": [Rule(r"insider trading|\bPIT\b regulation|bulk deal|block deal|price manipulation")],
    "C80": [Rule(r"acqui(re|sition)|amalgamation|\bmerger\b|scheme of arrangement")],
    "C86": [Rule(r"downgrad\w+|outlook.{0,40}negative|negative outlook|rating watch|credit watch|issuer not cooperating|\bINC\b", True),
            Rule(r"upgrad\w+|outlook.{0,40}positive")],
    "C87": [Rule(r"\bSEBI\b.{0,60}(order|penalt|notice|probe|investigat|ban)", True),
            Rule(r"\bNCLT\b|\bNCLAT\b|insolvency|\bIBC\b|\bCIRP\b", True),
            Rule(r"enforcement directorate|\bED\b raid|\bCBI\b|\bSFIO\b", True),
            Rule(r"\bCCI\b.{0,40}(penalt|order|probe)|penalt(y|ies) (imposed|levied)")],
    "C88": [Rule(r"(contract|order) (cancel|terminat)\w*|loss of (a )?(key|major) customer|customer .{0,30}insolven")],
}

# Positive language in a rating item, which must not be counted as a warning.
RATING_POSITIVE = re.compile(r"upgrad\w+|outlook.{0,20}positive|reaffirm\w*.{0,30}stable", re.I)


@dataclass
class Hit:
    item: EvidenceItem
    severe: bool


def scan(check_id: str, corpus: Sequence[EvidenceItem]) -> List[Hit]:
    rules = RULES.get(check_id) or []
    out: List[Hit] = []
    for item in corpus:
        text = f"{item.title} {item.summary or ''}"
        matched = [r for r in rules if r.matches(text)]
        if not matched:
            continue
        severe = any(r.severe for r in matched)
        if check_id == "C86" and RATING_POSITIVE.search(text) and not re.search(r"downgrad|negative", text, re.I):
            severe = False
        out.append(Hit(item, severe))
    return out


def classify(hits: List[Hit], scanned: int) -> tuple[str, str, Optional[str]]:
    """(status, confidence, note) from a check's hits.

    Nothing scanned -> NOT_TESTABLE: silence from sources we never read is not a pass.
    Nothing found in what was scanned -> GREEN at Low confidence (absence of a mention
    in news and filings we could reach is weak evidence).
    """
    if scanned == 0:
        return "NOT_TESTABLE", "Low", "No filings, concall notes or news could be retrieved to screen."
    if not hits:
        return "GREEN", "Low", f"No mention found across {scanned} filings, concall notes and articles screened."
    tier1_severe = [h for h in hits if h.severe and h.item.tier == 1]
    if tier1_severe:
        return "RED", "Medium", None
    if any(h.severe for h in hits):
        return "AMBER", "Low", None
    return "AMBER", "Medium" if any(h.item.tier == 1 for h in hits) else "Low", None
