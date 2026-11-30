"""Passenger assistant: a LangGraph agent running Gemini (Vertex AI) over grounded tools.

Graph:   START -> agent -> (tool calls?) -> tools -> agent -> ... -> END

The model never answers from memory about a booking, driver, vehicle position or
the weather. Each of those facts comes from a tool, and each tool asks the
dispatch app for the live answer over REST (see portal/dispatch.py). Tools are
built per request for one owner's rides, so one passenger can never be shown
another passenger's data.

If Gemini is unreachable the same tools are driven by a keyword router, so the
chat keeps answering with accurate (if plainer) replies.
"""
import functools
import json
import re
from datetime import datetime, timezone as dt_timezone
from typing import Annotated, TypedDict

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode, tools_condition

from common import llm
from common.service import PeerUnavailable
from portal import dispatch

KIND_LABELS = {"now": "Book now", "scheduled": "Scheduled"}
ON_THE_ROAD = ("en_route", "arrived", "on_trip")

HISTORY_TURNS = 10
POLICIES = {
    "cancellation": "Free cancellation until the chauffeur is dispatched. A journey that has already started cannot be cancelled.",
    "waiting_time": "15 minutes of complimentary waiting at addresses and 60 minutes at airports, after which waiting is charged per minute.",
    "pets": "Pets are welcome when declared on the booking; a pet surcharge applies and the vehicle is prepared with a protective cover.",
    "amenities": "Bottled water, phone chargers and Wi-Fi are complimentary. Champagne, child seats and smoking vehicles carry a surcharge shown at booking.",
    "payment": "Card bookings are charged when the journey completes. Corporate accounts are invoiced monthly.",
    "changes": "To change a pickup time or address, cancel and re-book from My Bookings, or call the dispatch desk.",
    "contact": "The dispatch desk is available 24/7 from the Help section of the portal.",
}


class State(TypedDict):
    messages: Annotated[list, add_messages]


def system_prompt(focus):
    return f"""You are the passenger assistant for {settings.BRAND_NAME}, a chauffeur company.
Current time: {timezone.now():%A %d %B %Y, %H:%M} UTC. Fares are in {settings.CURRENCY}.
{"The passenger is currently looking at booking " + focus + "." if focus else "The passenger has no booking selected."}

Rules:
- Every fact about bookings, drivers, vehicles, car location, ETA, fares or weather MUST come from a tool result in this conversation. Call the tool again for anything that changes over time (location, ETA, status, weather).
- If a tool returns no data or an error, say so plainly. Never guess, estimate or invent names, registrations, times, places or temperatures.
- When no booking reference is given, call the tool without one; it uses the booking the passenger is viewing, or their most recent active booking.
- Refer to a chauffeur by name or as "they"; never assume gender from a name.
- Answer in two to four friendly sentences. Use plain text, no markdown. Give temperatures in °C.
- You cannot create, change or cancel bookings; tell the passenger which portal section does that.
- For questions unrelated to their travel with us, say briefly that you can only help with their journeys."""


def when(iso, pattern):
    """Format a timestamp from the dispatch app (ISO 8601) in UTC."""
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(dt_timezone.utc).strftime(pattern)


def grounded(fn):
    """If the dispatch app cannot be reached, say so instead of failing (the model must not guess)."""
    @functools.wraps(fn)
    def run(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except PeerUnavailable:
            return {"error": "The dispatch system is not reachable right now, so live booking data is unavailable."}
    return run


def build_tools(rides, focus_reference=None):
    """Tools for one caller. ``rides`` (portal.dispatch.Rides) is the only data they can reach."""

    def find(reference=""):
        return rides.current((reference or "").strip().upper() or (focus_reference or ""))

    def missing(reference):
        return {"error": f"No booking {reference.upper()} on this account." if reference else "This account has no bookings yet."}

    @tool
    @grounded
    def list_my_bookings() -> dict:
        """List the passenger's bookings (reference, status, pickup, drop-off, pickup time)."""
        found = sorted(rides.list(), key=lambda b: b["scheduled_at"], reverse=True)
        rows = [{"reference": b["reference"], "status": b["status_label"], "pickup": b["pickup_address"],
                 "dropoff": b["dropoff_address"], "pickup_time_utc": when(b["scheduled_at"], "%d %b %Y %H:%M")}
                for b in found[:10]]
        return {"bookings": rows, "count": len(found)}

    @tool
    @grounded
    def get_booking_details(reference: str = "") -> dict:
        """Full details of one booking: status, addresses, time, guests, amenities, pet, vehicle class, route, fare, payment."""
        b = find(reference)
        if not b:
            return missing(reference)
        return {"reference": b["reference"], "status": b["status_label"], "pickup": b["pickup_address"],
                "dropoff": b["dropoff_address"], "pickup_time_utc": when(b["scheduled_at"], "%A %d %b %Y %H:%M"),
                "type": KIND_LABELS.get(b["booking_type"], b["booking_type"]), "guests": b["guests"],
                "pet": (b["pet_details"] or "yes") if b["has_pet"] else "none",
                "amenities": b["amenity_labels"] or "none requested",
                "route": b["route_summary"], "distance_km": round(b["distance_m"] / 1000, 1),
                "estimated_journey_minutes": round(b["duration_s"] / 60),
                "fare": f"{b['fare']} {settings.CURRENCY}", "payment_status": b["payment_status"],
                "payment_method": b["payment_method"]}

    @tool
    @grounded
    def get_driver_details(reference: str = "") -> dict:
        """Who the chauffeur is for a booking: name, phone, rating, languages, and the vehicle (make, model, colour, registration)."""
        b = find(reference)
        if not b:
            return missing(reference)
        if not b["driver"]:
            return {"reference": b["reference"], "status": b["status_label"],
                    "driver": None, "note": "No chauffeur has been assigned to this booking yet."}
        d, v = b["driver"], b["vehicle"]
        return {"reference": b["reference"], "status": b["status_label"],
                "driver": {"name": d["name"], "phone": d["phone"], "rating_out_of_5": d["rating"],
                           "languages": d["languages"], "licence": d["pco_licence_no"]},
                "vehicle": v and {"description": v["description"], "registration": v["registration"]}}

    @tool
    @grounded
    def get_car_location(reference: str = "") -> dict:
        """Where the car is right now for a booking, what it is doing, and the ETA. Always call this fresh for location or ETA questions."""
        b = find(reference)
        snap = b and rides.tracking(b["reference"], near=True)
        if not snap:
            return missing(reference)
        out = {"reference": snap["reference"], "status": snap["status_label"], "what_is_happening": snap["phase"],
               "eta": snap["eta_label"] or None, "checked_at_utc": timezone.now().strftime("%H:%M:%S")}
        if snap["position"] and snap["status"] in ON_THE_ROAD:
            out["near"] = snap.get("near") or "location name unavailable"
            out["coordinates"] = snap["position"]
            if snap["status"] == "on_trip":
                out["journey_progress_pct"] = round(snap["progress"] * 100)
        else:
            out["note"] = "The car is not on the road for this booking right now, so there is no live position."
        return out

    @tool
    @grounded
    def get_dropoff_weather(reference: str = "") -> dict:
        """Current weather and today's forecast at the drop-off location of a booking."""
        b = find(reference)
        if not b:
            return missing(reference)
        data, error = dispatch.weather(lat=b["dropoff_lat"], lng=b["dropoff_lng"])
        return {"error": error} if error else {"reference": b["reference"], "location": b["dropoff_address"], **data}

    @tool
    @grounded
    def get_weather_for_place(place: str) -> dict:
        """Current weather for any named city or place (use get_dropoff_weather for a booking's destination)."""
        data, error = dispatch.weather(place=place)
        return {"error": error} if error else data

    @tool
    def get_company_policy(topic: str) -> dict:
        """Company policy text. Topics: cancellation, waiting_time, pets, amenities, payment, changes, contact."""
        key = topic.strip().lower().replace(" ", "_")
        return {"topic": key, "policy": POLICIES[key]} if key in POLICIES else {"available_topics": list(POLICIES)}

    return [list_my_bookings, get_booking_details, get_driver_details, get_car_location,
            get_dropoff_weather, get_weather_for_place, get_company_policy]


def build_graph(tools, focus):
    model = llm.chat_model().bind_tools(tools)
    prompt = SystemMessage(system_prompt(focus))

    def agent(state: State):
        return {"messages": [model.invoke([prompt, *state["messages"]])]}

    graph = StateGraph(State)
    graph.add_node("agent", agent)
    graph.add_node("tools", ToolNode(tools))
    graph.add_edge(START, "agent")
    graph.add_conditional_edges("agent", tools_condition)  # -> "tools" or END
    graph.add_edge("tools", "agent")
    return graph.compile()


# ── Rule-based fallback (same tools, no model) ────────────────────────
def _fallback(message, tools, focus):
    t = {x.name: x for x in tools}
    text = message.lower()
    ref = (re.search(r"\bMC-[A-Z0-9]{6}\b", message.upper()) or [""])[0] if "MC-" in message.upper() else ""
    arg = {"reference": ref}

    if re.search(r"weather|rain|temperature|cold|hot|umbrella|forecast|whether", text):
        w = t["get_dropoff_weather"].invoke(arg)
        if "error" in w:
            return w["error"], ["get_dropoff_weather"]
        return (f"At your drop-off ({w['location']}) it is currently {w['conditions']}, {w['temperature_c']}°C "
                f"(feels like {w['feels_like_c']}°C) with wind at {w['wind_kmh']} km/h. Today's range is "
                f"{w['today_low_c']}–{w['today_high_c']}°C with a {w['rain_chance_pct']}% chance of rain."), ["get_dropoff_weather"]
    if re.search(r"where|location|how far|how long|eta|arriv|track|reach", text):
        c = t["get_car_location"].invoke(arg)
        if "error" in c:
            return c["error"], ["get_car_location"]
        near = f" It is near {c['near']}." if c.get("near") else ""
        eta = f" {c['eta']}." if c.get("eta") else ""
        return f"Booking {c['reference']}: {c['what_is_happening']}.{near}{eta}", ["get_car_location"]
    if re.search(r"driver|chauffeur|who|car\b|vehicle|registration|plate|number", text):
        d = t["get_driver_details"].invoke(arg)
        if "error" in d:
            return d["error"], ["get_driver_details"]
        if not d["driver"]:
            return f"Booking {d['reference']}: {d['note']}", ["get_driver_details"]
        v = d["vehicle"]
        car = f" driving a {v['description']}, registration {v['registration']}" if v else ""
        return (f"Your chauffeur for {d['reference']} is {d['driver']['name']} (rated {d['driver']['rating_out_of_5']}/5)"
                f"{car}. You can reach them on {d['driver']['phone']}."), ["get_driver_details"]
    for topic, words in (("cancellation", "cancel"), ("waiting_time", "wait"), ("pets", "pet|dog|cat"),
                         ("payment", "pay|charge|invoice|refund"), ("amenities", "amenit|water|wifi|champagne"),
                         ("changes", "change|amend|edit"), ("contact", "contact|call|human|agent|help")):
        if re.search(words, text):
            return POLICIES[topic], ["get_company_policy"]
    if re.search(r"booking|ride|trip|journey|fare|price|cost|status|pickup|drop", text):
        b = t["get_booking_details"].invoke(arg)
        if "error" in b:
            return b["error"], ["get_booking_details"]
        return (f"Booking {b['reference']} is {b['status'].lower()}: {b['pickup']} to {b['dropoff']}, pickup "
                f"{b['pickup_time_utc']} UTC, {b['guests']} guest(s), fare {b['fare']} ({b['payment_status']})."), ["get_booking_details"]
    return ("I can tell you who your chauffeur is, where your car is and when it will arrive, the details of your "
            "bookings, the weather at your destination, and our policies. What would you like to know?"), []


# ── Entry point ───────────────────────────────────────────────────────
def chat(message, rides, session_key, focus_reference=None):
    """Answer one message about ``rides`` (a portal.dispatch.Rides). Returns {"reply", "tools_used", "engine"}."""
    message = " ".join(message.split())[:800]
    focus = None
    if focus_reference:
        try:  # only keep the focus if that booking really belongs to this caller
            focus = focus_reference.upper() if rides.get(focus_reference.upper()) else None
        except PeerUnavailable:
            focus = None
    tools = build_tools(rides, focus)
    history_key = f"chat:{session_key}"
    history = cache.get(history_key) or []
    reply, used, engine = "", [], "langgraph+gemini"

    if llm.available():
        try:
            prior = [HumanMessage(t) if role == "user" else AIMessage(t) for role, t in history]
            result = build_graph(tools, focus).invoke({"messages": [*prior, HumanMessage(message)]},
                                                      {"recursion_limit": 12})
            new = result["messages"][len(prior) + 1:]
            used = [m.name for m in new if isinstance(m, ToolMessage)]
            reply = llm.text_of(result["messages"][-1])
        except Exception as exc:  # noqa: BLE001 - fall back rather than fail the chat
            llm.mark_down(exc)
    if not reply:
        reply, used = _fallback(message, tools, focus)
        engine = "rules"

    history = [*history, ("user", message), ("assistant", reply)][-HISTORY_TURNS * 2:]
    cache.set(history_key, history, 3600)
    return {"reply": reply, "tools_used": sorted(set(used)), "engine": engine}


def reset(session_key):
    cache.delete(f"chat:{session_key}")


def debug_dump(result):  # pragma: no cover - handy in a shell
    return json.dumps(result, indent=2, default=str)
