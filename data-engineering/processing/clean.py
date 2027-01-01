import re
from datetime import datetime, timedelta, timezone

# Governorate-level cities. Order matters: first match wins.
CITY_KEYWORDS = [
    ("Riyadh", ["riyadh", "الرياض"]),
    ("Jeddah", ["jeddah", "jiddah", "جدة"]),
    ("Dammam", ["dammam", "khobar", "dhahran", "eastern province", "الدمام", "الخبر"]),
    ("Dubai", ["dubai", "دبي"]),
    ("Abu Dhabi", ["abu dhabi", "abudhabi", "أبوظبي", "ابوظبي"]),
    ("Sharjah", ["sharjah", "الشارقة"]),
    ("Alexandria", ["alexandria", "الإسكندرية", "الاسكندرية"]),
    ("Giza", ["giza", "al jizah", "الجيزة", "october", "أكتوبر", "sheikh zayed", "zayed",
              "الشيخ زايد", "dokki", "mohandessin", "smart village"]),
    ("Cairo", ["cairo", "القاهرة", "nasr city", "heliopolis", "maadi", "tagamoa",
               "settlement", "obour", "shorouk", "badr", "new capital", "مدينة نصر"]),
]
OTHER_CITIES = ["mansoura", "port said", "suez", "tanta", "ismailia", "hurghada",
                "sharm", "assiut", "damietta", "fayoum", "luxor", "aswan", "zagazig"]


def normalize_city(raw):
    """'Qesm El Maadi, Cairo, Egypt' -> 'Cairo'; 'Egypt' or empty -> None."""
    if not raw:
        return None
    low = re.split(r"[•|]", str(raw))[0].strip().lower()  # drop '• via LinkedIn' parts
    for city, words in CITY_KEYWORDS:
        if any(w in low for w in words):
            return city
    for w in OTHER_CITIES:
        if w in low:
            return w.title()
    first = low.split(",")[0].strip()
    if first in ("", "egypt", "eg", "مصر", "saudi arabia", "ksa", "united arab emirates", "uae", "السعودية", "الإمارات"):
        return None
    return first.title()


_COUNTRY_NAMES = {
    "EG": ("egypt", "eg", "مصر"),
    "SA": ("saudi arabia", "saudi", "ksa", "sa", "السعودية"),
    "AE": ("united arab emirates", "uae", "emirates", "ae", "الإمارات"),
}


def normalize_country(raw, default=None):
    """'Egypt' -> 'EG', 'Saudi Arabia' -> 'SA', 'UAE' -> 'AE'. Empty -> default. Any other value -> None (unknown)."""
    low = str(raw or "").strip().lower()
    if not low:
        return default
    for code, names in _COUNTRY_NAMES.items():
        if low in names:
            return code
    return None


def parse_iso(s):
    """ISO string -> aware UTC datetime, or None."""
    if not s:
        return None
    try:
        d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def from_unix(ts):
    try:
        return datetime.fromtimestamp(int(ts), tz=timezone.utc)
    except (TypeError, ValueError, OSError):
        return None


_UNITS = {"minute": "minutes", "hour": "hours", "day": "days", "week": "weeks"}
_REL = re.compile(r"(\d+|an?)\+?\s*(minute|hour|day|week|month)s?\s+ago", re.I)


def parse_relative_date(text, ref):
    """'4 hours ago' + scrape time -> datetime; None if not understood."""
    if not text or ref is None:
        return None
    t = str(text).strip().lower()
    if t in ("today", "just now", "posted today") or "just" in t:
        return ref
    if "yesterday" in t:
        return ref - timedelta(days=1)
    m = _REL.search(t)
    if not m:
        return None
    n = 1 if m.group(1).startswith("a") else int(m.group(1))
    unit = m.group(2).lower()
    if unit == "month":
        return ref - timedelta(days=30 * n)
    return ref - timedelta(**{_UNITS[unit]: n})


_AR_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
# (unit, timedelta-days-or-None, stems, dual word)
_AR_UNITS = [
    ("minutes", ("دقيق", "دقائق"), "دقيقتين"),
    ("hours", ("ساع",), "ساعتين"),
    ("days", ("يوم", "أيام", "ايام"), "يومين"),
    ("weeks", ("أسبوع", "اسبوع", "أسابيع", "اسابيع"), "أسبوعين"),
    ("months", ("شهر", "أشهر", "اشهر", "شهور"), "شهرين"),
]


def parse_arabic_relative(text, ref):
    """'قبل ٤ أيام' + fetch time -> datetime (about 1 day precision); None if not understood."""
    if not text or ref is None:
        return None
    t = str(text).translate(_AR_DIGITS).strip()
    if "اليوم" in t or "الآن" in t or "الان" in t:
        return ref
    if "أمس" in t or "امس" in t:
        return ref - timedelta(days=1)
    m = re.search(r"\d+", t)
    for unit, stems, dual in _AR_UNITS:
        if dual in t:
            n = 2
        elif any(s in t for s in stems):
            n = int(m.group()) if m else 1
        else:
            continue
        if unit == "months":
            return ref - timedelta(days=30 * n)
        return ref - timedelta(**{unit: n})
    return None


_COUNTRY_WORDS = [
    ("SA", ["saudi", "ksa", "السعودية", "riyadh", "jeddah", "dammam", "khobar", "الرياض", "جدة", "الدمام"]),
    ("AE", ["united arab emirates", "uae", "emirates", "dubai", "abu dhabi", "sharjah", "ajman",
            "دبي", "أبوظبي", "الإمارات"]),
    ("EG", ["egypt", "مصر", "cairo", "giza", "alexandria", "القاهرة", "الجيزة", "الإسكندرية"]),
]


def country_from_text(text):
    """'Riyadh, Saudi Arabia' -> 'SA'; None when the text names no known country or city."""
    low = str(text or "").lower()
    for code, words in _COUNTRY_WORDS:
        if any(re.search(r"\b" + re.escape(w) + r"\b", low) for w in words):
            return code
    return None


def resolve_country(*texts, fallback=None):
    """First country found in the given texts, else the search country."""
    for t in texts:
        c = country_from_text(t)
        if c:
            return c
    return fallback


def date_with_note(value, ref=None, relative=True):
    """-> (datetime or None, note). note: iso | relative_estimate | missing | unreadable | no_scrape_date."""
    if value is None or str(value).strip() == "":
        return None, "missing"
    d = parse_iso(value)
    if d:
        return d, "iso"
    if relative:
        probe = parse_relative_date(value, ref or datetime(2000, 1, 1, tzinfo=timezone.utc))
        if probe is not None:
            return (probe, "relative_estimate") if ref is not None else (None, "no_scrape_date")
    return None, "unreadable"
