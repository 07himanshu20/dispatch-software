"""Address search, routing and weather, backed by free keyless services and cached in Redis.

  * Photon (OpenStreetMap)  - address autocomplete and reverse geocoding
  * OSRM                    - driving routes with alternatives
  * Open-Meteo              - current weather and today's forecast
"""
import logging
import math
import re
from typing import List, Optional

import requests
from pydantic import BaseModel, Field

from config.cachekit import cached, digest

log = logging.getLogger(__name__)

PHOTON = "https://photon.komoot.io"
NOMINATIM = "https://nominatim.openstreetmap.org"  # backup for one-off lookups only, never for as-you-type
OSRM = "https://router.project-osrm.org"
OPEN_METEO = "https://api.open-meteo.com/v1/forecast"
LONDON = (51.5074, -0.1278)
MAX_POINTS = 320

_http = requests.Session()
_http.headers["User-Agent"] = "chauffeur-dispatch/1.0"


class GeoError(Exception):
    pass


def _get(url, params, timeout=8):
    try:
        res = _http.get(url, params=params, timeout=timeout)
        res.raise_for_status()
        return res.json()
    except (requests.RequestException, ValueError) as exc:
        log.warning("map service failed: %s -> %s", url, str(exc)[:200])
        raise GeoError(str(exc)) from exc


# ── Distance helpers ──────────────────────────────────────────────────
def haversine(a, b):
    """Metres between two (lat, lng) points."""
    lat1, lng1, lat2, lng2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def bearing(a, b):
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    dlng = math.radians(b[1] - a[1])
    y = math.sin(dlng) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlng)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def point_along(geometry, fraction):
    """Return ((lat, lng), bearing) at ``fraction`` (0-1) of the way along a polyline."""
    if not geometry:
        return None, 0
    if len(geometry) == 1 or fraction <= 0:
        return tuple(geometry[0]), bearing(geometry[0], geometry[min(1, len(geometry) - 1)])
    if fraction >= 1:
        return tuple(geometry[-1]), bearing(geometry[-2], geometry[-1])
    lengths = [haversine(geometry[i], geometry[i + 1]) for i in range(len(geometry) - 1)]
    target = sum(lengths) * fraction
    for i, seg in enumerate(lengths):
        if target <= seg and seg > 0:
            t = target / seg
            a, b = geometry[i], geometry[i + 1]
            return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), bearing(a, b)
        target -= seg
    return tuple(geometry[-1]), bearing(geometry[-2], geometry[-1])


# ── Address search ────────────────────────────────────────────────────
def _label(props):
    street = " ".join(x for x in (props.get("housenumber"), props.get("street")) if x)
    parts = [props.get("name"), street, props.get("district"), props.get("city") or props.get("county"),
             props.get("postcode"), props.get("country")]
    seen, out = set(), []
    for p in parts:
        if p and p.lower() not in seen:
            seen.add(p.lower())
            out.append(p)
    return ", ".join(out)


def _features(data):
    out, seen = [], set()
    for f in data.get("features", []):
        lng, lat = f["geometry"]["coordinates"][:2]
        props = f.get("properties", {})
        label = _label(props)
        if label and label not in seen:
            seen.add(label)
            out.append({"label": label, "lat": round(lat, 6), "lng": round(lng, 6),
                        "name": props.get("name") or label.split(",")[0],
                        "city": props.get("city") or props.get("county") or "",
                        "country": props.get("country", "")})
    return out


def _nominatim(query, near, limit):
    """Backup address lookup, in the same shape as ``_features``."""
    params = {"q": query, "format": "jsonv2", "addressdetails": 1, "limit": limit, "accept-language": "en"}
    if near:
        params["viewbox"] = f"{near[1] - 1.5},{near[0] + 1},{near[1] + 1.5},{near[0] - 1}"
    out = []
    for row in _get(f"{NOMINATIM}/search", params):
        addr = row.get("address", {})
        label = row.get("display_name", "")
        if label:
            out.append({"label": label, "lat": round(float(row["lat"]), 6), "lng": round(float(row["lon"]), 6),
                        "name": row.get("name") or label.split(",")[0],
                        "city": addr.get("city") or addr.get("town") or addr.get("county") or "",
                        "country": addr.get("country", "")})
    return out


def autocomplete(query, near=LONDON, limit=6, typing=False):
    """Address suggestions for the text typed so far.

    ``typing=True`` marks as-you-type suggestions: those never use the backup service (it does not
    allow that kind of traffic); the website then asks the main service straight from the browser.
    """
    query = " ".join(query.split())
    if len(query) < 3:
        return []
    params = {"q": query, "limit": limit, "lang": "en"}
    if near:  # prefer results close to this point; pass near=None to search the whole world evenly
        params.update(lat=near[0], lon=near[1])
    key = digest("ac", query.lower(), near and (round(near[0], 1), round(near[1], 1)), limit)

    def fetch():
        try:
            return _features(_get(f"{PHOTON}/api/", params))
        except GeoError:
            if typing:
                raise
            return _nominatim(query, near, limit)

    return cached("geo", key, 86400, fetch)


def reverse(lat, lng):
    """Street-level description of a coordinate, e.g. 'Cromwell Road, Kensington'."""
    def fetch():
        try:
            data = _get(f"{PHOTON}/reverse", {"lat": lat, "lon": lng, "lang": "en"}, timeout=5)
        except GeoError:
            return ""
        feats = data.get("features") or []
        if not feats:
            return ""
        p = feats[0].get("properties", {})
        parts = [p.get("street") or p.get("name"), p.get("district") or p.get("locality"), p.get("city")]
        seen, out = set(), []
        for x in parts:
            if x and x not in seen:
                seen.add(x)
                out.append(x)
        return ", ".join(out)

    return cached("geo", digest("rev", round(lat, 3), round(lng, 3)), 3600, fetch) or ""


# ── Routing ───────────────────────────────────────────────────────────
def _thin(coords):
    step = max(1, math.ceil(len(coords) / MAX_POINTS))
    pts = coords[::step]
    if pts[-1] != coords[-1]:
        pts.append(coords[-1])
    return [[round(lat, 5), round(lng, 5)] for lng, lat in pts]


def _shape(route):
    by_road, roads = {}, set()
    for leg in route.get("legs", []):
        for step in leg.get("steps", []):
            names = [n.strip() for n in re.split(r"[;,]", f"{step.get('ref', '')};{step.get('name', '')}") if n.strip()]
            roads.update(names)
            if names:
                by_road[names[0]] = by_road.get(names[0], 0) + step.get("distance", 0)
    main = [name for name, _ in sorted(by_road.items(), key=lambda kv: -kv[1])[:3]]
    return {"summary": "via " + ", ".join(main) if main else "Direct route",
            "distance_m": int(route["distance"]), "duration_s": int(route["duration"]),
            "geometry": _thin(route["geometry"]["coordinates"]), "roads": sorted(roads), "approximate": False}


def _straight_line(points):
    dist = sum(haversine(points[i], points[i + 1]) for i in range(len(points) - 1)) * 1.35
    return {"summary": "Estimated direct route", "distance_m": int(dist), "duration_s": int(dist / 8.3),
            "geometry": [[round(p[0], 5), round(p[1], 5)] for p in points], "roads": [], "approximate": True}


def osrm_routes(points, alternatives=True):
    """Driving routes through ``points`` [(lat, lng), ...]. Falls back to an estimate if OSRM is down."""
    coords = ";".join(f"{lng:.6f},{lat:.6f}" for lat, lng in points)
    params = {"overview": "full", "geometries": "geojson", "steps": "true",
              "alternatives": "3" if alternatives and len(points) == 2 else "false"}

    def fetch():
        try:
            data = _get(f"{OSRM}/route/v1/driving/{coords}", params, timeout=10)
            if data.get("code") != "Ok" or not data.get("routes"):
                raise GeoError(data.get("message", "no route"))
            return [_shape(r) for r in data["routes"]]
        except GeoError as exc:
            log.warning("OSRM unavailable (%s); using a straight-line estimate", exc)
            return None

    return cached("geo", digest("osrm", coords, params["alternatives"]), 900, fetch) or [_straight_line(points)]


def route_options(pickup, dropoff, want=3):
    """The fastest route plus genuinely different alternatives.

    OSRM often returns a single route, so extra options are found by routing through
    points offset to either side of the direct line and keeping the sensible ones.
    """
    routes = [dict(r) for r in osrm_routes([pickup, dropoff])]
    if routes[0]["approximate"]:
        return routes
    best = routes[0]["duration_s"]
    mid = ((pickup[0] + dropoff[0]) / 2, (pickup[1] + dropoff[1]) / 2)
    dlat, dlng = dropoff[0] - pickup[0], dropoff[1] - pickup[1]
    for side in (1, -1):
        if len(routes) >= want:
            break
        via = (mid[0] - dlng * 0.16 * side * math.cos(math.radians(mid[0])),
               mid[1] + dlat * 0.16 * side / max(0.2, math.cos(math.radians(mid[0]))))
        option = osrm_routes([pickup, via, dropoff], alternatives=False)[0]
        distinct = all(option["summary"] != r["summary"] and abs(option["distance_m"] - r["distance_m"]) > 400 for r in routes)
        if not option["approximate"] and distinct and option["duration_s"] <= best * 1.5 + 300:
            routes.append(dict(option))
    return sorted(routes, key=lambda r: r["duration_s"])


class RoutePreference(BaseModel):
    """What a passenger asked for in a free-text route note."""
    via: List[str] = Field(default_factory=list, description="Places or roads the passenger wants to travel through, exactly as written")
    avoid: List[str] = Field(default_factory=list, description="Places or roads the passenger wants to avoid, exactly as written")
    goal: Optional[str] = Field(default=None, description="'fastest', 'shortest' or null")


_VIA = re.compile(r"\b(?:via|through|passing|past|by way of|stop(?:ping)? at|along|using|take(?: the)?)\s+(.+?)(?=\b(?:avoid|avoiding|without|but|not via)\b|[.;]|$)", re.I)
_AVOID = re.compile(r"\b(?:avoid(?:ing)?|without|not via|no|skip(?:ping)?)\s+(?:the\s+)?(.+?)(?=\b(?:via|through|but)\b|[.;]|$)", re.I)


def _split_terms(chunk):
    terms = re.split(r"\s*(?:,|\band\b|\bthen\b|&)\s*", chunk)
    return [re.sub(r"^(?:the)\s+", "", t.strip(" .,'\""), flags=re.I) for t in terms if len(t.strip(" .,")) > 1]


def parse_preference(text, pickup_label="", dropoff_label=""):
    """Turn 'I want to go via Hammersmith avoiding the M25' into structured terms."""
    from common import llm

    text = " ".join((text or "").split())[:300]
    empty = {"via": [], "avoid": [], "goal": None}
    if not text:
        return empty
    result = llm.structured(RoutePreference, (
        "Extract route preferences from a chauffeur passenger's note. Use only words that appear in the note; "
        "never invent places. Do not list the journey's own start or end as a via point.\n"
        f"Start: {pickup_label}\nEnd: {dropoff_label}\nNote: {text}"))
    if result is not None:
        parsed = {"via": list(result.via), "avoid": list(result.avoid), "goal": result.goal}
    else:
        parsed = {"via": [t for m in _VIA.finditer(text) for t in _split_terms(m.group(1))],
                  "avoid": [t for m in _AVOID.finditer(text) for t in _split_terms(m.group(1))], "goal": None}
    lowered = text.lower()
    if parsed["goal"] not in ("fastest", "shortest"):
        parsed["goal"] = "shortest" if "shortest" in lowered else "fastest" if re.search(r"fastest|quickest", lowered) else None

    # Guard against hallucination: keep a term only if every word of it is in the note.
    def grounded(term):
        return bool(term.strip()) and all(w in lowered for w in re.findall(r"[a-z0-9]+", term.lower()))

    for field in ("via", "avoid"):
        parsed[field] = [t.strip() for t in parsed[field] if grounded(t)][:3]
    return parsed


_ROAD_WORDS = re.compile(r"\b(road|street|lane|avenue|way|bridge|tunnel|embankment|circular|motorway|bypass|highway|rd|st)\b", re.I)
_ROAD_REF = re.compile(r"^(the\s+)?[ABM]\d+(\(M\))?$", re.I)


def _is_road(term, routes):
    """True when the term names a road (M4, 'Cromwell Road') rather than a district such as 'Richmond'."""
    if _ROAD_REF.match(term.strip()) or _ROAD_WORDS.search(term):
        return True
    return any(term.strip().lower() == road.lower() for r in routes for road in r["roads"])


def _uses(route, term):
    term = re.sub(r"^the\s+", "", term.strip(), flags=re.I)
    return any(re.search(rf"\b{re.escape(term)}\b", road, re.I) for road in route["roads"])


def plan_routes(pickup, dropoff, preference="", pickup_label="", dropoff_label="", stops=None):
    """Route options between two (lat, lng) points, honouring a free-text preference.

    ``stops`` is an optional list of places ({"label", "lat", "lng"}) the passenger wants to call at,
    in the order they gave them. With stops there is one route: the one that visits them all.

    Returns {"routes": [...], "selected": index, "note": text explaining how the
    preference was applied (or why it could not be)}.
    """
    stops = list(stops or [])
    if stops:
        key = digest("plan-stops", [round(c, 5) for c in (*pickup, *dropoff)], [(round(s["lat"], 5), round(s["lng"], 5)) for s in stops])
        return cached("geo", key, 900, lambda: _plan_through(pickup, dropoff, stops))
    key = digest("plan", [round(c, 5) for c in (*pickup, *dropoff)], (preference or "").lower().strip())
    return cached("geo", key, 900, lambda: _plan(pickup, dropoff, preference, pickup_label, dropoff_label))


def stop_name(stop):
    return stop.get("name") or stop["label"].split(",")[0].strip()


def _plan_through(pickup, dropoff, stops):
    """The single route that calls at every stop, in the passenger's order."""
    route = dict(osrm_routes([pickup, *[(s["lat"], s["lng"]) for s in stops], dropoff], alternatives=False)[0])
    names = [stop_name(s) for s in stops]
    route["label"] = "Via " + ", ".join(names)
    route["via"] = [{"name": n, "lat": s["lat"], "lng": s["lng"]} for n, s in zip(names, stops)]
    route["index"] = 0
    count = "1 stop" if len(stops) == 1 else f"{len(stops)} stops"
    return {"routes": [route], "selected": 0, "note": f"Your route calls at {count} on the way: {', '.join(names)}.",
            "understood": {"via": names, "avoid": [], "goal": None}}


def _plan(pickup, dropoff, preference, pickup_label, dropoff_label):
    routes = route_options(pickup, dropoff)
    for i, r in enumerate(routes):
        r["label"] = "Fastest route" if i == 0 else f"Alternative {i}"
    selected, notes = 0, []
    pref = parse_preference(preference, pickup_label, dropoff_label)

    road_terms = [t for t in pref["via"] if _is_road(t, routes) and any(_uses(r, t) for r in routes)]
    place_terms = [t for t in pref["via"] if t not in road_terms]

    stops, direct = [], haversine(pickup, dropoff)
    midpoint = ((pickup[0] + dropoff[0]) / 2, (pickup[1] + dropoff[1]) / 2)
    for term in place_terms:
        try:
            hits = autocomplete(term, near=midpoint, limit=3)
        except GeoError:
            hits = []
        fit = next((h for h in hits if haversine(pickup, (h["lat"], h["lng"])) + haversine((h["lat"], h["lng"]), dropoff)
                    <= direct * 2.2 + 5000), None)
        if fit:
            stops.append((term, fit))
        else:
            notes.append(f"Could not place “{term}” near this journey, so it was left out.")
    if stops:
        stops.sort(key=lambda s: haversine(pickup, (s[1]["lat"], s[1]["lng"])))
        custom = dict(osrm_routes([pickup, *[(h["lat"], h["lng"]) for _, h in stops], dropoff], alternatives=False)[0])
        custom["label"] = "Your route via " + ", ".join(h["name"] for _, h in stops)
        custom["via"] = [{"name": h["name"], "lat": h["lat"], "lng": h["lng"]} for _, h in stops]
        # Drop a stock alternative that is effectively the same road as the requested one.
        routes = [r for r in routes if not (r["summary"] == custom["summary"] and abs(r["distance_m"] - custom["distance_m"]) < 2500)]
        for i, r in enumerate(routes):
            r["label"] = "Fastest route" if i == 0 else f"Alternative {i}"
        routes.insert(0, custom)
        selected = 0
        notes.insert(0, "Routed via " + ", ".join(h["name"] for _, h in stops) + " as requested.")
    elif road_terms:
        selected = max(range(len(routes)), key=lambda i: sum(_uses(routes[i], t) for t in road_terms))
        notes.append("Selected the route that uses " + ", ".join(road_terms) + ".")

    allowed = [i for i, r in enumerate(routes) if not any(_uses(r, t) for t in pref["avoid"])]
    if pref["avoid"] and allowed and selected not in allowed and not stops:
        selected = allowed[0]
    pool = allowed if (pref["avoid"] and allowed) else list(range(len(routes)))
    if pref["goal"] and not stops and not road_terms:
        metric = "distance_m" if pref["goal"] == "shortest" else "duration_s"
        selected = min(pool, key=lambda i: routes[i][metric])
        notes.append(f"Selected the {pref['goal']} route.")
    for term in pref["avoid"]:  # report what the chosen route really does
        if _uses(routes[selected], term):
            notes.append(f"This route still uses {term}; no available option avoids it.")
        else:
            notes.append(f"Avoids {term}.")
    if preference.strip() and not notes:
        notes.append("No specific road or place was recognised in your note; showing the fastest route.")

    for i, r in enumerate(routes):
        r["index"] = i
    return {"routes": routes, "selected": selected, "note": " ".join(notes), "understood": pref}


# ── Weather ───────────────────────────────────────────────────────────
WMO = {0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
       51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
       61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain",
       71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains", 80: "light showers", 81: "showers",
       82: "heavy showers", 85: "snow showers", 86: "heavy snow showers", 95: "thunderstorm",
       96: "thunderstorm with hail", 99: "thunderstorm with hail"}


def weather(lat, lng):
    """Current conditions and today's range at a coordinate. Raises GeoError if unavailable."""
    def fetch():
        data = _get(OPEN_METEO, {
            "latitude": lat, "longitude": lng, "timezone": "auto", "forecast_days": 1,
            "current": "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation,relative_humidity_2m",
            "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max"})
        cur, daily = data["current"], data.get("daily", {})
        return {"conditions": WMO.get(cur.get("weather_code"), "unknown"),
                "temperature_c": cur.get("temperature_2m"), "feels_like_c": cur.get("apparent_temperature"),
                "wind_kmh": cur.get("wind_speed_10m"), "humidity_pct": cur.get("relative_humidity_2m"),
                "precipitation_mm": cur.get("precipitation"),
                "today_high_c": (daily.get("temperature_2m_max") or [None])[0],
                "today_low_c": (daily.get("temperature_2m_min") or [None])[0],
                "rain_chance_pct": (daily.get("precipitation_probability_max") or [None])[0],
                "observed_at": cur.get("time"), "timezone": data.get("timezone")}

    return cached("geo", digest("wx", round(lat, 2), round(lng, 2)), 600, fetch)
