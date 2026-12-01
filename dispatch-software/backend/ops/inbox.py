"""Bookings that arrive by WhatsApp or email.

A message lands here (pushed by a webhook, or pasted by the operator), the operator opens it,
Gemini turns the free text into a booking card, the operator corrects anything and confirms.
Nothing is booked until a person presses Confirm.
"""
import logging
import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from pydantic import BaseModel, Field
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from accounts.models import User
from accounts.permissions import IsDispatchStaff
from bookings import geo, services
from bookings.models import VEHICLE_CLASSES, Booking
from bookings.serializers import BookingCreateSerializer, BookingDetailSerializer
from common import llm

from .models import InboundMessage

log = logging.getLogger(__name__)
LOCAL = ZoneInfo("Europe/London")  # messages say "9am": that is UK time for a UK operator
staff_only = permission_classes([IsDispatchStaff])


# ── Storing and announcing a message ──────────────────────────────────
def payload(msg, full=False):
    data = {"id": msg.id, "channel": msg.channel, "channel_label": msg.get_channel_display(),
            "sender_name": msg.sender_name, "sender_contact": msg.sender_contact, "subject": msg.subject,
            "preview": " ".join(msg.body.split())[:140], "received_at": msg.received_at.isoformat(),
            "status": msg.status, "booking": msg.booking.reference if msg.booking_id else None}
    if full:
        data.update(body=msg.body, parsed=msg.parsed)
    return data


def receive(*, channel, body, sender_name="", sender_contact="", subject="", external_id="", partner=None):
    """Save an incoming message and tell every open dispatch dashboard about it."""
    body = (body or "").strip()
    if not body:
        raise ValueError("The message has no text.")
    channel = channel if channel in dict(InboundMessage.CHANNELS) else "whatsapp"
    if external_id:
        again = InboundMessage.objects.filter(partner=partner, external_id=external_id[:120]).first()
        if again:  # providers retry deliveries; keep one copy
            return again
    msg = InboundMessage.objects.create(
        partner=partner, channel=channel, body=body[:6000], sender_name=sender_name.strip()[:120],
        sender_contact=sender_contact.strip()[:160], subject=subject.strip()[:200], external_id=external_id[:120])
    if partner is None:
        try:
            async_to_sync(get_channel_layer().group_send)("dispatch", {
                "type": "inbox.event", "message": payload(msg),
                "unread": InboundMessage.objects.filter(partner__isnull=True, status="new").count()})
        except Exception as exc:  # noqa: BLE001 - the message is saved; the live nudge is best-effort
            log.warning("inbox broadcast failed: %s", exc)
    return msg


# ── Reading the message ───────────────────────────────────────────────
class BookingRequest(BaseModel):
    """What a passenger asked for, pulled out of a free-text message."""
    is_booking_request: bool = Field(description="False if the message is not asking for a ride at all")
    passenger_name: str = Field("", description="Who will travel. Empty if not stated")
    passenger_phone: str = Field("", description="Passenger mobile number exactly as written. Empty if not stated")
    passenger_email: str = Field("", description="Empty if not stated")
    pickup: str = Field("", description="Pickup place as a searchable address, e.g. 'Heathrow Terminal 5' or 'The Savoy, Strand, London'")
    dropoff: str = Field("", description="Drop-off place as a searchable address")
    date: str = Field("", description="Pickup date as YYYY-MM-DD. Empty if not stated")
    time: str = Field("", description="Pickup time, 24-hour HH:MM. Empty if not stated")
    asap: bool = Field(False, description="True only if they want the car now or as soon as possible")
    guests: int = Field(1, description="Number of passengers, 1 if not stated")
    vehicle_class: str = Field("", description="One of executive, luxury, suv, mpv. Empty if no preference is stated")
    flight_number: str = Field("", description="e.g. BA117. Empty if none")
    notes: str = Field("", description="Anything else the driver or office should know (luggage, child seat, meet and greet...). One or two short sentences")


PHONE = re.compile(r"(\+?\d[\d ()\-]{8,18}\d)")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
TIME = re.compile(r"\b(\d{1,2})(?::|\.)?(\d{2})?\s*(am|pm)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b", re.I)
MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}
DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
CLASS_WORDS = [("mpv", r"v[- ]?class|mpv|people carrier|minivan|7[- ]seat"), ("suv", r"suv|range rover|4x4"),
               ("luxury", r"s[- ]?class|luxury|first class|7 series"), ("executive", r"e[- ]?class|executive|saloon|sedan|business class")]


def _rule_date(text, today):
    low = text.lower()
    if "day after tomorrow" in low:
        return today + timedelta(days=2)
    if "tomorrow" in low or "tmrw" in low:
        return today + timedelta(days=1)
    if "today" in low or "tonight" in low:
        return today
    month = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*"
    m = re.search(rf"\b(?P<d>\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?{month}\.?(?:\s+(?P<y>\d{{4}}))?", low) \
        or re.search(rf"\b{month}\.?\s+(?P<d>\d{{1,2}})(?:st|nd|rd|th)?(?:,?\s+(?P<y>\d{{4}}))?", low)
    if m:
        name = next(g for g in m.groups() if g in MONTHS)
        try:
            when = today.replace(year=int(m.group("y") or today.year), month=MONTHS[name], day=int(m.group("d")))
            return when if m.group("y") or when >= today else when.replace(year=today.year + 1)
        except ValueError:
            return None
    m = re.search(r"\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b", low)  # UK order: day/month
    if m:
        try:
            year = int(m.group(3) or today.year)
            return today.replace(year=year + 2000 if year < 100 else year, month=int(m.group(2)), day=int(m.group(1)))
        except ValueError:
            return None
    for i, name in enumerate(DAYS):
        if re.search(rf"\b{name[:3]}[a-z]*\b", low):
            return today + timedelta(days=(i - today.weekday()) % 7 or 7)
    return None


def _rule_time(text):
    for m in TIME.finditer(text):
        if m.group(3):
            hour, minute = int(m.group(1)) % 12 + (12 if m.group(3).lower() == "pm" else 0), int(m.group(2) or 0)
        else:
            hour, minute = int(m.group(4)), int(m.group(5))
        if hour < 24 and minute < 60:
            return f"{hour:02d}:{minute:02d}"
    return ""


def by_rules(msg, today):
    """Pattern matching, for when Gemini is not reachable. Finds less, never invents."""
    text = msg.body
    flat = " ".join(text.split())
    grab = lambda pattern: (re.search(pattern, text, re.I | re.M) or [None, ""])[1].strip(" .,;")  # noqa: E731
    pickup = grab(r"^\s*(?:pick[- ]?up|collect(?:ion)?|from)\s*(?:address|point|location)?\s*[:\-]\s*(.+)$")
    dropoff = grab(r"^\s*(?:drop[- ]?off|drop|destination|going to|to)\s*(?:address|point|location)?\s*[:\-]\s*(.+)$")
    if not (pickup and dropoff):
        m = re.search(r"\bfrom\s+(.+?)\s+to\s+(.+?)(?=\s+(?:on|at|for|tomorrow|today|tonight|this|next|around|by)\b|[.,;\n]|$)", flat, re.I)
        if m:
            pickup, dropoff = pickup or m.group(1), dropoff or m.group(2)
    guests = re.search(r"\b(\d)\s*(?:passengers?|people|persons?|pax|guests?|adults?|of us)\b", flat, re.I)
    flight = re.search(r"\b([A-Z]{2}\s?\d{2,4})\b", text)
    phone = PHONE.search(text)
    email = EMAIL.search(text)
    when = _rule_date(flat, today)
    return BookingRequest(
        is_booking_request=bool(pickup or dropoff), passenger_name=grab(r"^\s*(?:name|passenger)\s*[:\-]\s*(.+)$"),
        passenger_phone=phone.group(1) if phone else "", passenger_email=email.group(0) if email else "",
        pickup=pickup, dropoff=dropoff, date=when.isoformat() if when else "", time=_rule_time(flat),
        asap=bool(re.search(r"\b(asap|right now|straight away|immediately|as soon as possible)\b", flat, re.I)),
        guests=int(guests.group(1)) if guests else 1,
        vehicle_class=next((code for code, words in CLASS_WORDS if re.search(rf"\b(?:{words})\b", flat, re.I)), ""),
        flight_number=flight.group(1).replace(" ", "") if flight else "", notes="")


PROMPT = """You read booking requests sent to a UK chauffeur company by {channel}.
Today is {weekday} {today}. Local time is {now}. Dates are day-first (UK). Resolve words like "tomorrow" or "Friday" to a real date in the future.
Extract only what the message says. Leave a field empty rather than guessing. Do not invent phone numbers or names.
For pickup and drop-off give a clean address that a map search will find (expand "LHR T5" to "Heathrow Terminal 5", "LGW" to "Gatwick Airport").

Sender name: {sender_name}
Sender contact: {sender_contact}
Subject: {subject}
Message:
\"\"\"
{body}
\"\"\"
"""


def _place(text, near=geo.LONDON):
    text = (text or "").strip()
    if len(text) < 3:
        return None
    try:
        hits = geo.autocomplete(text, near=near, limit=1)
        if not hits and "," in text:  # "The Savoy, Strand, London" -> "The Savoy London"
            hits = geo.autocomplete(text.split(",")[0] + " London", near=near, limit=1)
    except Exception as exc:  # noqa: BLE001 - address search is an outside service
        log.warning("inbox place lookup failed: %s", exc)
        return None
    return {k: hits[0][k] for k in ("label", "lat", "lng")} if hits else None


def understand(msg):
    """Turn a message into a draft booking: the 'parsed' JSON kept on the message."""
    now = timezone.now().astimezone(LOCAL)
    today = now.date()
    found = llm.structured(BookingRequest, PROMPT.format(
        channel=msg.get_channel_display(), weekday=today.strftime("%A"), today=today.isoformat(), now=now.strftime("%H:%M"),
        sender_name=msg.sender_name or "(not given)", sender_contact=msg.sender_contact or "(not given)",
        subject=msg.subject or "(none)", body=msg.body[:4000]))
    engine = "gemini"
    if found is None:
        found, engine = by_rules(msg, today), "rules"

    # The sender's own details fill the gaps: a WhatsApp number is a phone, an email sender is an email.
    contact = msg.sender_contact.strip()
    phone = found.passenger_phone.strip() or (contact if msg.channel == "whatsapp" or (contact and "@" not in contact) else "")
    email = found.passenger_email.strip() or (contact if "@" in contact else "")
    name = found.passenger_name.strip() or msg.sender_name.strip()

    pickup = _place(found.pickup)
    dropoff = _place(found.dropoff, near=(pickup["lat"], pickup["lng"]) if pickup else geo.LONDON)

    scheduled_at, booking_type, day, clock = None, "scheduled", None, None
    if found.asap and not found.date:
        booking_type = "now"
    else:
        try:
            day = datetime.strptime(found.date, "%Y-%m-%d").date() if found.date else None
            clock = datetime.strptime(found.time, "%H:%M").time() if found.time else None
        except ValueError:
            day = clock = None
        if clock and not day:  # "at 6pm" with no date means the next time it is 6pm
            day = today if clock > (now + timedelta(minutes=15)).time() else today + timedelta(days=1)
        if day and clock:
            scheduled_at = datetime.combine(day, clock, tzinfo=LOCAL).isoformat()

    guests = max(1, min(7, found.guests or 1))
    vehicle_class = found.vehicle_class if found.vehicle_class in VEHICLE_CLASSES else ""
    if not vehicle_class or VEHICLE_CLASSES[vehicle_class]["seats"] < guests:
        vehicle_class = services.class_for_guests(guests)
    notes = " ".join(p for p in (f"Flight {found.flight_number}." if found.flight_number else "", found.notes.strip()) if p)

    draft = {
        "engine": engine, "is_booking_request": bool(found.is_booking_request),
        "passenger_name": name, "passenger_phone": phone, "passenger_email": email,
        "pickup": pickup, "pickup_text": found.pickup, "dropoff": dropoff, "dropoff_text": found.dropoff,
        "booking_type": booking_type, "scheduled_at": scheduled_at, 
        # The same moment as wall-clock values, for a form: "9am" in the message stays 09:00 on screen.
        "day": day.isoformat() if day else "", "clock": clock.strftime("%H:%M") if clock else "",
        "guests": guests, "vehicle_class": vehicle_class, "vehicle_class_label": VEHICLE_CLASSES[vehicle_class]["label"],
        "flight_number": found.flight_number, "notes": notes[:500], "estimate": None,
    }
    if pickup and dropoff:
        try:
            plan = geo.plan_routes((pickup["lat"], pickup["lng"]), (dropoff["lat"], dropoff["lng"]), "", pickup["label"], dropoff["label"])
            route = plan["routes"][plan["selected"]]
            draft["estimate"] = {"distance_m": route["distance_m"], "duration_s": route["duration_s"],
                                 "fare": float(services.quote(route["distance_m"], route["duration_s"], vehicle_class))}
        except Exception as exc:  # noqa: BLE001 - the estimate is a nicety
            log.warning("inbox estimate failed: %s", exc)
    draft["missing"] = missing(draft)
    return draft


def missing(draft):
    """Plain names of what the operator still has to fill in before this can be booked."""
    out = []
    if not draft.get("passenger_name"):
        out.append("passenger name")
    if not draft.get("passenger_phone"):
        out.append("mobile number")
    if not draft.get("pickup"):
        out.append("pickup address")
    if not draft.get("dropoff"):
        out.append("drop-off address")
    if draft.get("booking_type") != "now" and not draft.get("scheduled_at"):
        out.append("pickup date and time")
    return out


# ── Dispatch dashboard endpoints ──────────────────────────────────────
def desk():
    return InboundMessage.objects.filter(partner__isnull=True).select_related("booking")


@api_view(["GET", "POST"])
@staff_only
def inbox(request):
    if request.method == "POST":  # "paste a message": the operator copies a chat or email in by hand
        channel = request.data.get("channel") or "whatsapp"
        try:
            msg = receive(channel=channel, body=str(request.data.get("body") or ""),
                          sender_name=str(request.data.get("sender_name") or ""),
                          sender_contact=str(request.data.get("sender_contact") or ""),
                          subject=str(request.data.get("subject") or ""))
        except ValueError as exc:
            return Response({"detail": str(exc), "field": "body"}, status=status.HTTP_400_BAD_REQUEST)
        return Response(payload(msg, full=True), status=status.HTTP_201_CREATED)
    qs = desk()
    state = request.query_params.get("status")
    if state in dict(InboundMessage.STATES):
        qs = qs.filter(status=state)
    return Response({"results": [payload(m) for m in qs[:200]], "unread": desk().filter(status="new").count()})


@api_view(["GET"])
@staff_only
def inbox_detail(request, pk):
    return Response(payload(get_object_or_404(desk(), pk=pk), full=True))


@api_view(["POST"])
@staff_only
def inbox_parse(request, pk):
    """Read the message into a booking card. Kept on the message, so reopening is instant."""
    msg = get_object_or_404(desk(), pk=pk)
    if msg.parsed is None or request.data.get("force"):
        msg.parsed = understand(msg)
        msg.save(update_fields=["parsed"])
    return Response(payload(msg, full=True))


@api_view(["POST"])
@staff_only
def inbox_convert(request, pk):
    """The operator pressed Confirm: make the real booking from the (possibly edited) card."""
    msg = get_object_or_404(desk(), pk=pk)
    if msg.status == "converted" and msg.booking_id:
        return Response({"detail": f"This message is already booked as {msg.booking.reference}."}, status=status.HTTP_409_CONFLICT)
    form = BookingCreateSerializer(data=request.data)
    form.is_valid(raise_exception=True)
    data = dict(form.validated_data)
    email = (data.get("passenger_email") or "").lower()
    customer = User.objects.filter(email__iexact=email, role="customer").first() if email else None
    with transaction.atomic():
        booking = services.create_booking(data, customer=customer, source=msg.channel)
        msg.status, msg.booking, msg.handled_at = "converted", booking, timezone.now()
        msg.save(update_fields=["status", "booking", "handled_at"])
    return Response({"message": payload(msg, full=True), "booking": BookingDetailSerializer(booking).data,
                     "unread": desk().filter(status="new").count()}, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@staff_only
def inbox_dismiss(request, pk):
    msg = get_object_or_404(desk(), pk=pk)
    if msg.status == "converted":
        return Response({"detail": "This message has already been booked."}, status=status.HTTP_409_CONFLICT)
    msg.status = "new" if request.data.get("restore") else "dismissed"
    msg.handled_at = None if msg.status == "new" else timezone.now()
    msg.save(update_fields=["status", "handled_at"])
    return Response({"message": payload(msg, full=True), "unread": desk().filter(status="new").count()})


# ── What the different senders post to the webhook ────────────────────
def normalise(data):
    """Accept our own simple shape, or the native shape of the common WhatsApp / email providers.

    Returns a list of keyword dicts for receive().
    """
    get = lambda *keys: next((str(data.get(k)) for k in keys if data.get(k)), "")  # noqa: E731
    if isinstance(data.get("entry"), list):  # Meta WhatsApp Cloud API
        out = []
        for entry in data["entry"]:
            for change in entry.get("changes", []):
                value = change.get("value", {})
                names = {c.get("wa_id"): c.get("profile", {}).get("name", "") for c in value.get("contacts", [])}
                for m in value.get("messages", []):
                    text = m.get("text", {}).get("body") or m.get("button", {}).get("text") or ""
                    if text:
                        out.append({"channel": "whatsapp", "body": text, "sender_name": names.get(m.get("from"), ""),
                                    "sender_contact": "+" + str(m.get("from", "")).lstrip("+"), "external_id": m.get("id", "")})
        return out
    if str(data.get("From", "")).startswith("whatsapp:"):  # Twilio WhatsApp
        return [{"channel": "whatsapp", "body": get("Body"), "sender_name": get("ProfileName"),
                 "sender_contact": get("From").replace("whatsapp:", ""), "external_id": get("MessageSid", "SmsMessageSid")}]
    if data.get("TextBody") or data.get("body-plain") or (data.get("text") and data.get("from")):  # Postmark / Mailgun / SendGrid
        sender = get("From", "from", "sender")
        m = re.match(r"\s*\"?([^\"<]*)\"?\s*<([^>]+)>", sender)
        return [{"channel": "email", "body": get("TextBody", "stripped-text", "body-plain", "text"),
                 "sender_name": get("FromName") or (m.group(1).strip() if m else ""),
                 "sender_contact": m.group(2) if m else sender, "subject": get("Subject", "subject"),
                 "external_id": get("MessageID", "Message-Id", "message-id")}]
    return [{"channel": get("channel") or "whatsapp", "body": get("body", "text", "message"),
             "sender_name": get("sender_name", "from_name", "name"),
             "sender_contact": get("sender_contact", "from", "phone", "email"), "subject": get("subject"),
             "external_id": get("external_id", "id")}]
