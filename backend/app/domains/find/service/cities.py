import math
import re

from app.core import text as core_text
from app.domains.find.types import CityDistances

CITIES: dict[str, tuple[float, float]] = {
    "san francisco": (37.7749, -122.4194),
    "sf": (37.7749, -122.4194),
    "oakland": (37.8044, -122.2712),
    "san jose": (37.3382, -121.8863),
    "berkeley": (37.8716, -122.2727),
    "palo alto": (37.4419, -122.143),
    "east palo alto": (37.4688, -122.1411),
    "stanford": (37.4275, -122.1697),
    "mountain view": (37.3861, -122.0839),
    "sunnyvale": (37.3688, -122.0363),
    "santa clara": (37.3541, -121.9552),
    "cupertino": (37.323, -122.0322),
    "menlo park": (37.453, -122.1817),
    "redwood city": (37.4852, -122.2364),
    "san mateo": (37.563, -122.3255),
    "burlingame": (37.5841, -122.3661),
    "san bruno": (37.6305, -122.4111),
    "south san francisco": (37.6547, -122.4077),
    "brisbane": (37.6808, -122.3999),
    "daly city": (37.6879, -122.4702),
    "pacifica": (37.6138, -122.4869),
    "half moon bay": (37.4636, -122.4286),
    "foster city": (37.5585, -122.2711),
    "belmont": (37.5202, -122.2758),
    "san carlos": (37.5072, -122.2605),
    "millbrae": (37.5985, -122.3872),
    "hillsborough": (37.5741, -122.3794),
    "atherton": (37.4613, -122.1977),
    "woodside": (37.4299, -122.2539),
    "portola valley": (37.3841, -122.2352),
    "los altos": (37.3852, -122.1141),
    "los altos hills": (37.3797, -122.1375),
    "los gatos": (37.2358, -121.9624),
    "saratoga": (37.2638, -122.023),
    "campbell": (37.2872, -121.95),
    "milpitas": (37.4323, -121.8996),
    "morgan hill": (37.1305, -121.6544),
    "gilroy": (37.0058, -121.5683),
    "fremont": (37.5485, -121.9886),
    "mission hills": (37.531, -121.935),
    "central park": (37.549, -121.965),
    "newark": (37.5297, -122.0402),
    "union city": (37.5934, -122.0438),
    "hayward": (37.6688, -122.0808),
    "san leandro": (37.7249, -122.1561),
    "castro valley": (37.6941, -122.0864),
    "alameda": (37.7652, -122.2416),
    "emeryville": (37.8313, -122.2852),
    "albany": (37.8869, -122.2978),
    "piedmont": (37.8244, -122.2317),
    "el cerrito": (37.9161, -122.3108),
    "richmond": (37.9358, -122.3478),
    "san pablo": (37.9621, -122.3455),
    "pinole": (38.0044, -122.2989),
    "hercules": (38.0172, -122.2886),
    "dublin": (37.7022, -121.9358),
    "pleasanton": (37.6624, -121.8747),
    "livermore": (37.6819, -121.768),
    "san ramon": (37.7799, -121.978),
    "danville": (37.8216, -121.9999),
    "walnut creek": (37.9101, -122.0652),
    "lafayette": (37.8858, -122.118),
    "orinda": (37.8771, -122.1797),
    "moraga": (37.8349, -122.1297),
    "concord": (37.978, -122.0311),
    "pleasant hill": (37.948, -122.0608),
    "martinez": (38.0194, -122.1341),
    "clayton": (37.941, -121.9358),
    "antioch": (38.0049, -121.8058),
    "pittsburg": (38.028, -121.8847),
    "brentwood": (37.9318, -121.6958),
    "oakley": (37.9974, -121.7125),
    "benicia": (38.0494, -122.1586),
    "vallejo": (38.1041, -122.2566),
    "american canyon": (38.1749, -122.2608),
    "napa": (38.2975, -122.2869),
    "fairfield": (38.2494, -122.04),
    "vacaville": (38.3566, -121.9877),
    "sonoma": (38.2919, -122.458),
    "petaluma": (38.2324, -122.6367),
    "rohnert park": (38.3396, -122.7011),
    "santa rosa": (38.4404, -122.7141),
    "novato": (38.1074, -122.5697),
    "san rafael": (37.9735, -122.5311),
    "san anselmo": (37.9746, -122.5617),
    "fairfax": (37.9871, -122.5889),
    "larkspur": (37.9341, -122.5353),
    "corte madera": (37.9255, -122.5275),
    "mill valley": (37.906, -122.545),
    "sausalito": (37.8591, -122.4853),
    "tiburon": (37.8735, -122.4566),
    "belvedere": (37.8727, -122.4644),
    "santa cruz": (36.9741, -122.0308),
    "scotts valley": (37.0511, -122.0147),
    "capitola": (36.9752, -121.9533),
}

_SUFFIX = re.compile(r"(\s*,\s*(ca|calif\.?|california|usa|us|united states))+$", re.IGNORECASE)
_SPACES = re.compile(r"\s+")


def city_key(city: str | None) -> str | None:
    if city is None:
        return None
    key = _SPACES.sub(" ", _SUFFIX.sub("", core_text.trim(city))).lower()
    return key or None


def _miles(first: tuple[float, float], second: tuple[float, float]) -> float:
    rad = math.pi / 180
    lat1, lng1 = first
    lat2, lng2 = second
    a = math.sin(((lat2 - lat1) * rad) / 2) ** 2 + math.cos(lat1 * rad) * math.cos(lat2 * rad) * math.sin(((lng2 - lng1) * rad) / 2) ** 2
    return 7918 * math.asin(math.sqrt(a))


def distances_from(key: str | None) -> CityDistances:
    here = CITIES.get(key) if key else None
    if here is None:
        return {"keys": [], "miles": []}
    keys = list(CITIES.keys())
    return {"keys": keys, "miles": [_miles(here, CITIES[k]) for k in keys]}
