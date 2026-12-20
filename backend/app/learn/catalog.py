"""
The market proxies Learn may tie a raw input to.

The model picks a key from this list or nothing; it never types a ticker. Every symbol
here was checked against Yahoo's chart API to return three years of weekly closes.
"""
from typing import Dict, TypedDict


class Proxy(TypedDict):
    symbol: str
    name: str
    unit: str
    group: str


CATALOG: Dict[str, Proxy] = {
    "brent":       {"symbol": "BZ=F",  "name": "Brent crude",          "unit": "$/bbl",    "group": "energy"},
    "wti":         {"symbol": "CL=F",  "name": "WTI crude",            "unit": "$/bbl",    "group": "energy"},
    "natgas":      {"symbol": "NG=F",  "name": "Natural gas (Henry Hub)", "unit": "$/MMBtu", "group": "energy"},
    "diesel":      {"symbol": "HO=F",  "name": "Diesel / heating oil", "unit": "$/gal",    "group": "energy"},
    "gasoline":    {"symbol": "RB=F",  "name": "Gasoline (RBOB)",      "unit": "$/gal",    "group": "energy"},
    "coal":        {"symbol": "MTF=F", "name": "Thermal coal (Rotterdam)", "unit": "$/t",  "group": "energy"},
    "copper":      {"symbol": "HG=F",  "name": "Copper",               "unit": "$/lb",     "group": "metals"},
    "aluminium":   {"symbol": "ALI=F", "name": "Aluminium",            "unit": "$/t",      "group": "metals"},
    "steel_hrc":   {"symbol": "HRC=F", "name": "Steel (HRC)",          "unit": "$/st",     "group": "metals"},
    "iron_ore":    {"symbol": "TIO=F", "name": "Iron ore 62% Fe",      "unit": "$/t",      "group": "metals"},
    "gold":        {"symbol": "GC=F",  "name": "Gold",                 "unit": "$/oz",     "group": "metals"},
    "silver":      {"symbol": "SI=F",  "name": "Silver",               "unit": "$/oz",     "group": "metals"},
    "platinum":    {"symbol": "PL=F",  "name": "Platinum",             "unit": "$/oz",     "group": "metals"},
    "palladium":   {"symbol": "PA=F",  "name": "Palladium",            "unit": "$/oz",     "group": "metals"},
    "corn":        {"symbol": "ZC=F",  "name": "Corn",                 "unit": "¢/bu",     "group": "agri"},
    "wheat":       {"symbol": "ZW=F",  "name": "Wheat",                "unit": "¢/bu",     "group": "agri"},
    "soybean":     {"symbol": "ZS=F",  "name": "Soybeans",             "unit": "¢/bu",     "group": "agri"},
    "soy_oil":     {"symbol": "ZL=F",  "name": "Soybean oil (edible oils)", "unit": "¢/lb", "group": "agri"},
    "soy_meal":    {"symbol": "ZM=F",  "name": "Soybean meal (feed)",  "unit": "$/st",     "group": "agri"},
    "sugar":       {"symbol": "SB=F",  "name": "Sugar #11",            "unit": "¢/lb",     "group": "agri"},
    "coffee":      {"symbol": "KC=F",  "name": "Coffee (arabica)",     "unit": "¢/lb",     "group": "agri"},
    "rice":        {"symbol": "ZR=F",  "name": "Rough rice",           "unit": "$/cwt",    "group": "agri"},
    "cattle":      {"symbol": "LE=F",  "name": "Live cattle",          "unit": "¢/lb",     "group": "agri"},
    "hogs":        {"symbol": "HE=F",  "name": "Lean hogs",            "unit": "¢/lb",     "group": "agri"},
    "usdinr":      {"symbol": "INR=X", "name": "USD/INR",              "unit": "₹/$",      "group": "fx"},
    "eurinr":      {"symbol": "EURINR=X", "name": "EUR/INR",           "unit": "₹/€",      "group": "fx"},
    "usdcny":      {"symbol": "CNY=X", "name": "USD/CNY",              "unit": "¥/$",      "group": "fx"},
    "us10y":       {"symbol": "^TNX",  "name": "US 10-year yield",     "unit": "%",        "group": "rates"},
}


def prompt_list() -> str:
    """One line per key for the model's system prompt."""
    return "\n".join(f"- {k}: {v['name']} ({v['group']})" for k, v in CATALOG.items())
