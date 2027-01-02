"""
Grouping and labelling.

A story is one event as several outlets report it: items about a shared stock whose
headlines say nearly the same thing, within two days, are one story.

The label is a first pass from the headline's words, with no model and no cost:
    attention     results, guidance, ratings, orders, deals, management exits, pledges,
                  regulators, fund-raises, sharp price moves
    interesting   analyst views, targets, expansion, launches, partnerships, dividends
    general       everything else, and market wraps that merely list the stock
Phase 3 replaces this with a model's judgement and a measured price reaction.
"""
import re
from datetime import datetime, timedelta
from typing import Dict, Iterable, List, Optional, Set, Tuple

TIER_RANK = {"general": 0, "interesting": 1, "attention": 2}
STORY_WINDOW = timedelta(hours=48)

_STOP = {
    "the", "and", "for", "with", "from", "that", "this", "into", "after", "over", "its", "has", "have",
    "are", "was", "were", "will", "say", "says", "said", "news", "live", "today", "update", "updates",
    "share", "shares", "stock", "stocks", "ltd", "limited", "india", "what", "why", "how", "amid",
}


def words(title: str) -> Set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", (title or "").lower()) if len(w) > 2 and w not in _STOP}


def same_story(a: str, b: str) -> bool:
    """Headlines that share most of their meaningful words."""
    wa, wb = words(a), words(b)
    if not wa or not wb:
        return False
    overlap = len(wa & wb)
    return overlap / len(wa | wb) >= 0.5 or (overlap >= 4 and overlap / min(len(wa), len(wb)) >= 0.8)


# Market wraps: the stock is one of many named, so the item is general whatever it says.
_WRAP = re.compile(
    r"stocks to (watch|buy)|stocks in (news|focus)|top (gainers|losers)|market (live|wrap|highlights|today)"
    r"|sensex|nifty (today|live|ends|closes|opens)|closing bell|opening bell|buzzing stocks|hot stocks"
    r"|trade setup|stock picks|shares to buy|stocks that|\bmulti-?baggers?\b", re.I)

_RULES: List[Tuple[str, str, re.Pattern]] = [
    ("attention", "Results", re.compile(
        r"\bq[1-4]\b|quarterly|results?\b|earnings|net profit|\bprofit (rises|falls|jumps|drops|up|down|declines|grows|surges|slumps)"
        r"|\brevenue (rises|falls|up|down|grows|declines)|\bebitda\b|\bpat\b", re.I)),
    ("attention", "Guidance", re.compile(r"guidance|\bguides?\b|outlook (cut|raised|lowered)|profit warning|forecasts? (cut|raised)", re.I)),
    ("attention", "Rating change", re.compile(
        r"downgrade|upgrade|credit rating|rating (cut|raised|action)|\b(crisil|icra|care ratings|moody'?s|fitch|s&p)\b", re.I)),
    ("attention", "Order win", re.compile(
        r"\border(s)?\b.*\b(worth|win|wins|bag|bags|secures|receives)|\b(wins?|won|bags?|bagged|secures?|receives?|bags?)\b.*\b(orders?|contracts?|projects?|deals?)\b"
        r"|\bcontract (worth|win)", re.I)),
    ("attention", "Deal", re.compile(r"acqui(re|res|sition)|merger|demerger|takeover|stake (sale|buy)|buys stake|sells stake|block deal|bulk deal|open offer", re.I)),
    ("attention", "Management change", re.compile(
        r"resign|steps down|quits|appoint(s|ed)? (new )?(ceo|cfo|md|chairman)|\b(ceo|cfo|md|auditor) (exit|quits|resigns)|auditor", re.I)),
    ("attention", "Promoter action", re.compile(r"pledge|promoter(s)? (sell|sells|buy|buys|raise|cut)", re.I)),
    ("attention", "Regulatory", re.compile(r"\bsebi\b|\brbi\b.*(penalty|action|curbs?)|penalty|\bfine[ds]?\b|raid|probe|fraud|show cause|\bnclt\b|insolvency|default", re.I)),
    ("attention", "Fund-raise", re.compile(r"\bqip\b|rights issue|fund ?rais|raises? (rs|₹|\$|inr)|\bncd\b|preferential (issue|allotment)|buyback", re.I)),
    ("attention", "Price move", re.compile(
        r"(shares?|stock) (crash|plunge|tank|slump|soar|surge|zoom|skyrocket|rally|jump|sink)|52-week (high|low)|record high|(upper|lower) circuit", re.I)),
    ("interesting", "Price move", re.compile(
        r"(shares?|stock) (drops?|falls?|rises?|gains?|climbs?|slips?|declines?|ends?|closes?|trades?)\b", re.I)),
    ("interesting", "Analyst view", re.compile(r"target price|\btarget\b|brokerage|analysts?|\b(buy|sell|hold|neutral|overweight|underweight)\b rating|initiates coverage|\bcall\b", re.I)),
    ("interesting", "Business update", re.compile(
        r"expan(d|sion)|capacity|launch|plant|capex|partnership|tie-?up|\bmou\b|joint venture|\bjv\b|collaborat|new (product|facility)|enters", re.I)),
    ("interesting", "Dividend", re.compile(r"dividend|bonus issue|stock split|record date", re.I)),
]


def label(title: str, summary: Optional[str] = None) -> Tuple[str, str]:
    """(tier, reason) from the headline, with the summary as a second look."""
    if _WRAP.search(title or ""):
        return "general", "Market roundup"
    for text in (title or "", summary or ""):
        for tier, reason, rule in _RULES:
            if rule.search(text):
                return tier, reason
    return "general", "News"


def higher(a: str, b: str) -> str:
    return a if TIER_RANK.get(a, 0) >= TIER_RANK.get(b, 0) else b


def _when(iso: Optional[str]) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(iso) if iso else None
    except ValueError:
        return None


def find_story(item: Dict, tickers: Iterable[str], stories: List[Dict]) -> Optional[Dict]:
    """The recent story this item belongs to, if any: a shared stock, a close headline,
    and published within the story window of it."""
    mine = set(tickers)
    at = _when(item.get("published_at"))
    for story in stories:
        if not mine & set(story.get("tickers") or []):
            continue
        when = _when(story.get("published_at"))
        if at and when and abs(at - when) > STORY_WINDOW:
            continue
        if same_story(item["title"], story["title"]):
            return story
    return None
