"""Dispatch-dashboard API: command centre, booking control, fleet, finance and TfL reports."""
import re
import secrets
from datetime import date, timedelta
from decimal import Decimal

from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.db.models import Count, Max, Q, Sum
from django.db.models.functions import TruncDate
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from accounts.models import User
from accounts.permissions import IsDispatchStaff
from bookings import geo, services
from bookings.models import VEHICLE_CLASSES, Booking
from bookings.serializers import BookingCreateSerializer, BookingDetailSerializer, BookingSerializer
from config.cachekit import GLOBAL, bump, cached, digest
from partners.models import ApiKey, Partner
from partners.usage import usage_summary

from .models import (Complaint, CorporateAccount, Driver, DriverPayout, InboundMessage, Invoice, LostProperty, Refund,
                     ServiceFailure, StaffMember, Vehicle)

staff_only = permission_classes([IsDispatchStaff])
S = Booking.Status
VAT_RATE = Decimal("0.20")


def house():
    """Bookings of this operator (Open API tenants' bookings are kept separate)."""
    return Booking.objects.filter(partner__isnull=True)


def money(value):
    return float(value or 0)


def brief(b):
    return {"reference": b.reference, "title": b.passenger_name,
            "subtitle": f"{b.pickup_address.split(',')[0]} → {b.dropoff_address.split(',')[0]}",
            "value": b.get_status_display(), "status": b.status, "at": b.scheduled_at.isoformat(),
            "fare": money(b.fare)}


# ── Command centre ────────────────────────────────────────────────────
def _dashboard():
    today = timezone.localdate()
    month_start = today.replace(day=1)
    qs = house().select_related("driver")
    todays = qs.filter(scheduled_at__date=today)
    pending = qs.filter(status=S.PENDING).order_by("scheduled_at")
    live = qs.filter(status__in=(S.ALLOCATED, *Booking.LIVE)).order_by("scheduled_at")
    done_today = qs.filter(status=S.COMPLETED, completed_at__date=today)
    revenue_today = done_today.aggregate(v=Sum("fare"))["v"]
    revenue_mtd = qs.filter(status=S.COMPLETED, completed_at__date__gte=month_start).aggregate(v=Sum("fare"))["v"]
    drivers = list(Driver.objects.filter(partner__isnull=True).select_related("vehicle").order_by("name"))
    available = [d for d in drivers if d.status == "available"]
    upcoming = qs.filter(status__in=(S.PENDING, S.ALLOCATED), scheduled_at__date__gt=today,
                         scheduled_at__date__lte=today + timedelta(days=7)).order_by("scheduled_at")
    inbox_new = list(InboundMessage.objects.filter(partner__isnull=True, status="new"))
    allocated = qs.filter(status__in=(S.ALLOCATED, *Booking.LIVE), driver__isnull=False).select_related("driver", "vehicle").order_by("scheduled_at")

    kpis = [
        {"key": "today", "label": "Bookings today", "value": todays.count(), "format": "number",
         "hint": f"{todays.filter(status=S.CANCELLED).count()} cancelled", "link": f"/dispatch/bookings?when=today&date_from={today}&date_to={today}",
         "items": [brief(b) for b in todays.order_by("scheduled_at")[:8]]},
        {"key": "upcoming", "label": "Upcoming · next 7 days", "value": upcoming.count(), "format": "number",
         "hint": f"{upcoming.filter(driver__isnull=True).count()} without a driver", "link": f"/dispatch/bookings?when=upcoming&date_from={today + timedelta(days=1)}&date_to={today + timedelta(days=7)}",
         "items": [brief(b) for b in upcoming[:8]]},
        {"key": "pending", "label": "Awaiting allocation", "value": pending.count(), "format": "number",
         "hint": "need a driver", "tone": "warn" if pending.exists() else "ok", "link": "/dispatch/bookings?status=pending",
         "items": [brief(b) for b in pending[:8]]},
        {"key": "live", "label": "Live & allocated", "value": live.count(), "format": "number",
         "hint": f"{qs.filter(status__in=Booking.LIVE).count()} on the road", "link": "/dispatch/bookings?when=live",
         "items": [brief(b) for b in live[:8]]},
        {"key": "completed", "label": "Completed today", "value": done_today.count(), "format": "number",
         "hint": "journeys cleared", "tone": "ok", "link": f"/dispatch/cleared?status=completed&date_from={today}&date_to={today}",
         "items": [brief(b) for b in done_today.order_by("-completed_at")[:8]]},
        {"key": "revenue", "label": "Revenue today", "value": money(revenue_today), "format": "money",
         "hint": f"{settings.CURRENCY} {money(revenue_mtd):,.0f} this month", "link": "/dispatch/finance/report",
         "items": [{**brief(b), "value": f"{b.fare}"} for b in done_today.order_by("-fare")[:8]]},
        {"key": "drivers", "label": "Drivers available", "value": len(available), "format": "number",
         "hint": f"of {len(drivers)} · {sum(d.status == 'on_job' for d in drivers)} on a job", "link": "/dispatch/drivers/roster?status=available",
         "items": [{"title": d.name, "subtitle": str(d.vehicle) if d.vehicle else "No vehicle", "value": d.get_status_display(),
                    "status": d.status} for d in drivers[:10]]},
        {"key": "inbox", "label": "WhatsApp & email", "value": len(inbox_new), "format": "number",
         "hint": "new messages to review" if inbox_new else "nothing waiting", "tone": "warn" if inbox_new else "ok",
         "link": "/dispatch/inbox",
         "items": [{"title": m.sender_name or m.sender_contact or "Unknown sender", "subtitle": " ".join(m.body.split())[:70],
                    "value": m.get_channel_display(), "status": "new", "message": m.id} for m in inbox_new[:8]]},
    ]

    since = today - timedelta(days=13)
    by_day = {r["d"]: r for r in qs.filter(scheduled_at__date__gte=since).annotate(d=TruncDate("scheduled_at")).values("d")
              .annotate(n=Count("id"), revenue=Sum("fare", filter=Q(status=S.COMPLETED)))}
    daily = [{"date": (since + timedelta(days=i)).isoformat(),
              "bookings": by_day.get(since + timedelta(days=i), {}).get("n", 0),
              "revenue": money(by_day.get(since + timedelta(days=i), {}).get("revenue"))} for i in range(14)]
    last30 = qs.filter(scheduled_at__date__gte=today - timedelta(days=29))

    def split(field, labels):
        return [{"key": r[field], "label": labels.get(r[field], r[field]), "count": r["n"]}
                for r in last30.values(field).annotate(n=Count("id")).order_by("-n")]

    top = (last30.filter(status=S.COMPLETED, driver__isnull=False).values("driver__name")
           .annotate(jobs=Count("id"), revenue=Sum("fare")).order_by("-revenue")[:6])
    return {
        "kpis": kpis, "daily": daily, "currency": settings.CURRENCY,
        "by_status": split("status", dict(S.choices)),
        "by_source": split("source", dict(Booking.Source.choices)),
        "by_class": split("vehicle_class", {k: v["label"] for k, v in VEHICLE_CLASSES.items()}),
        "top_drivers": [{"name": r["driver__name"], "jobs": r["jobs"], "revenue": money(r["revenue"])} for r in top],
        "recent": [brief(b) for b in qs.order_by("-created_at")[:10]],
        "allocations": [{"reference": b.reference, "passenger": b.passenger_name, "at": b.scheduled_at.isoformat(),
                         "journey": f"{b.pickup_address.split(',')[0]} → {b.dropoff_address.split(',')[0]}",
                         "driver": b.driver.name, "vehicle": str(b.vehicle) if b.vehicle else "",
                         "status": b.status, "status_label": b.get_status_display(),
                         "accepted": bool(b.driver_accepted_at)} for b in allocated[:12]],
        "allocated_total": allocated.count(),
        "generated_at": timezone.now().isoformat(),
    }


@api_view(["GET"])
@staff_only
def dashboard(request):
    for b in house().filter(status__in=Booking.LIVE):
        services.advance(b)
    return Response(cached(GLOBAL, f"dashboard:{timezone.localdate()}", 30, _dashboard))


# ── Booking control ───────────────────────────────────────────────────
@api_view(["GET", "POST"])
@staff_only
def bookings(request):
    if request.method == "POST":
        form = BookingCreateSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        data = dict(form.validated_data)
        email = (data.get("passenger_email") or "").lower()
        customer = User.objects.filter(email__iexact=email, role="customer").first() if email else None
        if request.data.get("corporate"):
            data["corporate"] = CorporateAccount.objects.filter(pk=request.data["corporate"]).first()
        booking = services.create_booking(data, customer=customer, source=Booking.Source.DISPATCH)
        return Response({"booking": BookingDetailSerializer(booking).data}, status=status.HTTP_201_CREATED)

    for b in house().filter(status__in=Booking.LIVE):
        services.advance(b)
    p = request.query_params
    params = {k: p[k] for k in ("scope", "status", "q", "date_from", "date_to", "source") if p.get(k)}

    def load():
        qs = house().select_related("driver", "vehicle", "customer")
        scope = params.get("scope", "open")
        if scope == "open":
            qs = qs.filter(status__in=Booking.OPEN).order_by("scheduled_at")
        elif scope == "cleared":
            qs = qs.filter(status__in=(S.COMPLETED, S.CANCELLED)).order_by("-scheduled_at")
        if params.get("status"):
            qs = qs.filter(status=params["status"])
        if params.get("source"):
            qs = qs.filter(source=params["source"])
        if params.get("date_from"):
            qs = qs.filter(scheduled_at__date__gte=params["date_from"])
        if params.get("date_to"):
            qs = qs.filter(scheduled_at__date__lte=params["date_to"])
        if params.get("q"):
            t = params["q"]
            qs = qs.filter(Q(reference__icontains=t) | Q(passenger_name__icontains=t) | Q(passenger_phone__icontains=t)
                           | Q(pickup_address__icontains=t) | Q(dropoff_address__icontains=t) | Q(driver__name__icontains=t))
        return BookingSerializer(qs[:400], many=True).data

    rows = cached(("booking", "driver", "vehicle"), digest("dbookings", sorted(params.items())), 60, load)
    return Response({"results": rows, "count": len(rows)})


def _booking(reference):
    return get_object_or_404(house().select_related("driver", "vehicle", "customer"), reference=reference.upper())


@api_view(["GET", "PATCH"])
@staff_only
def booking_detail(request, reference):
    booking = _booking(reference)
    if request.method == "PATCH":
        for f in ("notes", "payment_status", "payment_method"):
            if f in request.data:
                setattr(booking, f, str(request.data[f])[:500])
        booking.save()
    booking = services.advance(booking)
    return Response({"booking": BookingDetailSerializer(booking).data, "tracking": services.snapshot(booking)})


@api_view(["GET"])
@staff_only
def booking_candidates(request, reference):
    """Available drivers for a booking, nearest first."""
    booking = _booking(reference)
    pickup = (booking.pickup_lat, booking.pickup_lng)
    rows = []
    for d in Driver.objects.filter(partner__isnull=True, status="available").select_related("vehicle"):
        v = d.vehicle
        if not v or v.status != "active":
            continue
        km = geo.haversine(pickup, (d.lat, d.lng)) / 1000
        rows.append({"id": d.id, "name": d.name, "rating": float(d.rating), "distance_km": round(km, 1),
                     "eta_min": max(2, round(km / 0.45)), "vehicle": str(v), "vehicle_class": v.vehicle_class,
                     "seats": v.seats, "fits": v.seats >= booking.guests,
                     "class_match": v.vehicle_class == booking.vehicle_class})
    rows.sort(key=lambda r: (not r["fits"], not r["class_match"], r["distance_km"]))
    return Response({"results": rows})


@api_view(["POST"])
@staff_only
def booking_action(request, reference, action):
    booking = _booking(reference)
    try:
        if action == "allocate":
            driver = None
            if request.data.get("driver_id"):
                driver = get_object_or_404(Driver, pk=request.data["driver_id"], partner__isnull=True)
            booking = services.allocate(booking, driver, auto_dispatch=request.data.get("dispatch"))
        elif action == "dispatch":
            booking = services.dispatch(booking)
        elif action == "cancel":
            booking = services.cancel(booking, request.data.get("reason") or "Cancelled by dispatch")
        else:
            return Response({"detail": "Unknown action."}, status=status.HTTP_404_NOT_FOUND)
    except services.BookingError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
    booking = _booking(reference)
    return Response({"booking": BookingDetailSerializer(booking).data, "tracking": services.snapshot(booking)})


@api_view(["GET"])
@staff_only
def fleet(request):
    live = house().filter(status__in=(S.PENDING, S.ALLOCATED, *Booking.LIVE)).select_related("driver", "vehicle", "customer")
    return Response({"drivers": services.fleet_positions(),
                     "bookings": BookingDetailSerializer(live.order_by("scheduled_at")[:60], many=True).data})


# ── Clients ───────────────────────────────────────────────────────────
@api_view(["GET", "POST"])
@staff_only
def clients(request):
    if request.method == "POST":
        return add_client(request)
    term = request.query_params.get("q", "")

    def load():
        qs = User.objects.filter(role="customer").annotate(
            bookings_count=Count("bookings"), last_booking=Max("bookings__scheduled_at"),
            spend=Sum("bookings__fare", filter=Q(bookings__status=S.COMPLETED)))
        if term:
            qs = qs.filter(Q(username__icontains=term) | Q(email__icontains=term) | Q(phone__icontains=term)
                           | Q(first_name__icontains=term) | Q(last_name__icontains=term))
        return [{"id": u.id, "name": u.display_name, "username": u.username, "email": u.email, "phone": u.phone,
                 "id_type_label": u.get_id_type_display() if u.id_type else "", "id_number": u.id_number,
                 "id_verified": bool(u.id_document), "joined": u.date_joined.date().isoformat(),
                 "bookings_count": u.bookings_count, "spend": money(u.spend),
                 "last_booking": u.last_booking.date().isoformat() if u.last_booking else None,
                 "status": "active" if u.is_active else "inactive"}
                for u in qs.order_by("-date_joined")[:500]]

    rows = cached(("user", "booking"), digest("clients", term), 120, load)
    return Response({"results": rows, "count": len(rows)})


def add_client(request):
    """Add a client from the desk. Customer accounts belong to the client app, so we ask it over REST."""
    from common import service

    res = service.forward("POST", "/internal/v1/customers/",
                          json={k: request.data.get(k) for k in ("name", "email", "phone", "address")})
    if res.status_code == status.HTTP_201_CREATED:
        bump("user")  # the Clients screen is cached; show the new client straight away
    return res


# ── Finance ───────────────────────────────────────────────────────────
@api_view(["GET"])
@staff_only
def finance_report(request):
    try:
        days = max(7, min(365, int(request.query_params.get("days", 30))))
    except ValueError:
        days = 30

    def load():
        today = timezone.localdate()
        since = today - timedelta(days=days - 1)
        done = house().filter(status=S.COMPLETED, completed_at__date__gte=since)
        revenue = done.aggregate(v=Sum("fare"))["v"] or Decimal(0)
        invoices = Invoice.objects.filter(issued_on__gte=since)
        open_inv = Invoice.objects.filter(status__in=("sent", "overdue"), archived=False)
        refunds = Refund.objects.filter(status="processed", processed_on__gte=since).aggregate(v=Sum("amount"))["v"] or Decimal(0)
        payouts = DriverPayout.objects.filter(period_end__gte=since).aggregate(v=Sum("net"))["v"] or Decimal(0)
        by_day = {r["d"]: r["v"] for r in done.annotate(d=TruncDate("completed_at")).values("d").annotate(v=Sum("fare"))}
        ageing = {"Not yet due": Decimal(0), "1–30 days": Decimal(0), "31–60 days": Decimal(0), "Over 60 days": Decimal(0)}
        for inv in open_inv:
            late = (today - inv.due_on).days
            bucket = "Not yet due" if late <= 0 else "1–30 days" if late <= 30 else "31–60 days" if late <= 60 else "Over 60 days"
            ageing[bucket] += inv.total

        def split(field, labels=None):
            return [{"label": (labels or {}).get(r[field], str(r[field]).replace("_", " ").capitalize()),
                     "jobs": r["n"], "revenue": money(r["v"])}
                    for r in done.values(field).annotate(n=Count("id"), v=Sum("fare")).order_by("-v")]

        return {
            "days": days, "currency": settings.CURRENCY,
            "totals": {"revenue": money(revenue), "jobs": done.count(),
                       "average_fare": money(revenue / done.count()) if done.count() else 0,
                       "invoiced": money(invoices.aggregate(v=Sum("total"))["v"]),
                       "collected": money(invoices.filter(status="paid").aggregate(v=Sum("total"))["v"]),
                       "outstanding": money(open_inv.aggregate(v=Sum("total"))["v"]),
                       "overdue": money(open_inv.filter(status="overdue").aggregate(v=Sum("total"))["v"]),
                       "refunds": money(refunds), "driver_payouts": money(payouts),
                       "margin": money(revenue - refunds - payouts)},
            "daily": [{"date": (since + timedelta(days=i)).isoformat(), "revenue": money(by_day.get(since + timedelta(days=i)))}
                      for i in range(days)],
            "by_class": split("vehicle_class", {k: v["label"] for k, v in VEHICLE_CLASSES.items()}),
            "by_source": split("source", dict(Booking.Source.choices)),
            "by_payment": split("payment_method"),
            "ageing": [{"label": k, "amount": money(v)} for k, v in ageing.items()],
            "top_clients": [{"name": r["passenger_name"], "jobs": r["n"], "revenue": money(r["v"])}
                            for r in done.values("passenger_name").annotate(n=Count("id"), v=Sum("fare")).order_by("-v")[:8]],
        }

    return Response(cached(GLOBAL, f"finance:{days}:{timezone.localdate()}", 120, load))


@api_view(["GET"])
@staff_only
def billable(request):
    """Completed journeys that have not been invoiced or paid, grouped by client."""
    rows = house().filter(status=S.COMPLETED, payment_status="unpaid").select_related("corporate").order_by("completed_at")
    groups = {}
    for b in rows:
        key = f"c{b.corporate_id}" if b.corporate_id else f"p{b.passenger_email or b.passenger_name}"
        g = groups.setdefault(key, {"key": key, "client_name": b.corporate.name if b.corporate else b.passenger_name,
                                    "client_email": b.corporate.email if b.corporate else b.passenger_email,
                                    "corporate": b.corporate_id, "bookings": [], "subtotal": 0.0})
        g["bookings"].append({"reference": b.reference, "date": b.completed_at.date().isoformat(),
                              "description": f"{b.pickup_address.split(',')[0]} → {b.dropoff_address.split(',')[0]}",
                              "passenger": b.passenger_name, "amount": money(b.fare)})
        g["subtotal"] = round(g["subtotal"] + money(b.fare), 2)
    return Response({"results": sorted(groups.values(), key=lambda g: -g["subtotal"]), "vat_rate": float(VAT_RATE)})


@api_view(["POST"])
@staff_only
@transaction.atomic
def generate_invoice(request):
    refs = [str(r).upper() for r in request.data.get("references") or []]
    rows = list(house().select_for_update().filter(reference__in=refs, status=S.COMPLETED, payment_status="unpaid"))
    if not rows:
        return Response({"detail": "Select at least one un-invoiced completed journey."}, status=status.HTTP_400_BAD_REQUEST)
    if len({(b.corporate_id, b.passenger_email if not b.corporate_id else "") for b in rows}) > 1:
        return Response({"detail": "An invoice can only cover journeys for one client."}, status=status.HTTP_400_BAD_REQUEST)
    first = rows[0]
    corporate = CorporateAccount.objects.filter(pk=first.corporate_id).first()
    today = timezone.localdate()
    subtotal = sum((b.fare for b in rows), Decimal(0))
    vat = (subtotal * VAT_RATE).quantize(Decimal("0.01"))
    seq = Invoice.objects.filter(number__startswith=f"INV-{today.year}-").count() + 1
    number = f"INV-{today.year}-{seq:04d}"
    while Invoice.objects.filter(number=number).exists():
        seq += 1
        number = f"INV-{today.year}-{seq:04d}"
    invoice = Invoice.objects.create(
        number=number, corporate=corporate,
        client_name=corporate.name if corporate else first.passenger_name,
        client_email=corporate.email if corporate else first.passenger_email,
        lines=[{"reference": b.reference, "amount": money(b.fare),
                "description": f"{b.completed_at:%d %b} · {b.pickup_address.split(',')[0]} → {b.dropoff_address.split(',')[0]}"}
               for b in rows],
        subtotal=subtotal, vat=vat, total=subtotal + vat, status="sent", issued_on=today,
        due_on=today + timedelta(days=corporate.payment_terms_days if corporate else 14),
        notes=str(request.data.get("notes") or "")[:255])
    for b in rows:
        b.payment_status = "invoiced"
        b.save(update_fields=["payment_status", "updated_at"])
    return Response({"id": invoice.id, "number": invoice.number, "total": money(invoice.total)}, status=status.HTTP_201_CREATED)


# ── Compliance (TfL private-hire operator reporting) ──────────────────
def _month_starts(n):
    first = timezone.localdate().replace(day=1)
    out = []
    for _ in range(n):
        out.append(first)
        first = (first - timedelta(days=1)).replace(day=1)
    return list(reversed(out))


@api_view(["GET"])
@staff_only
def tfl_summary(request):
    def load():
        today = timezone.localdate()
        months = _month_starts(6)
        rows = []
        for start in months:
            end = (start + timedelta(days=32)).replace(day=1)
            jobs = house().filter(scheduled_at__date__gte=start, scheduled_at__date__lt=end)
            rows.append({"month": start.isoformat(), "label": start.strftime("%b %Y"), "journeys": jobs.count(),
                         "completed": jobs.filter(status=S.COMPLETED).count(),
                         "cancelled": jobs.filter(status=S.CANCELLED).count(),
                         "complaints": Complaint.objects.filter(received_on__gte=start, received_on__lt=end).count(),
                         "service_failures": ServiceFailure.objects.filter(occurred_on__gte=start, occurred_on__lt=end).count(),
                         "lost_property": LostProperty.objects.filter(found_on__gte=start, found_on__lt=end).count()})
        soon = today + timedelta(days=30)
        drivers = Driver.objects.filter(partner__isnull=True)
        expiring = ([{"type": "Driver PCO licence", "name": d.name, "number": d.pco_licence_no, "expires": d.pco_expiry.isoformat(),
                      "status": "expired" if d.pco_expiry < today else "expiring"}
                     for d in drivers if d.pco_expiry and d.pco_expiry <= soon] +
                    [{"type": "Vehicle PHV licence", "name": v.registration, "number": v.phv_licence_no,
                      "expires": v.phv_expiry.isoformat(), "status": "expired" if v.phv_expiry < today else "expiring"}
                     for v in Vehicle.objects.filter(partner__isnull=True) if v.phv_expiry and v.phv_expiry <= soon])
        return {"months": rows, "expiring": sorted(expiring, key=lambda e: e["expires"]),
                "register": {"licensed_drivers": drivers.exclude(status="suspended").count(),
                             "licensed_vehicles": Vehicle.objects.filter(status="active", partner__isnull=True).count(),
                             "staff": StaffMember.objects.filter(status="active").count(),
                             "open_complaints": Complaint.objects.exclude(status="resolved").count(),
                             "open_failures": ServiceFailure.objects.exclude(status="closed").count(),
                             "unreported_failures": ServiceFailure.objects.filter(reported_to_tfl=False).count(),
                             "lost_property_held": LostProperty.objects.filter(status="held").count()}}

    return Response(cached(GLOBAL, f"tfl-summary:{timezone.localdate()}", 300, load))


@api_view(["GET"])
@staff_only
def tfl_weekly(request):
    """The weekly driver-and-vehicle return a London PHV operator uploads to TfL."""
    today = timezone.localdate()
    this_monday = today - timedelta(days=today.weekday())
    try:
        start = date.fromisoformat(request.query_params.get("week", ""))
        start -= timedelta(days=start.weekday())
    except ValueError:
        start = this_monday
    end = start + timedelta(days=7)

    def load():
        jobs = house().filter(scheduled_at__date__gte=start, scheduled_at__date__lt=end).exclude(status=S.CANCELLED)
        per_driver = dict(jobs.values_list("driver_id").annotate(n=Count("id")))
        per_vehicle = dict(jobs.values_list("vehicle_id").annotate(n=Count("id")))
        drivers = [{"name": d.name, "pco_licence_no": d.pco_licence_no,
                    "pco_expiry": d.pco_expiry.isoformat() if d.pco_expiry else None,
                    "journeys": per_driver.get(d.id, 0), "status": d.status}
                   for d in Driver.objects.filter(partner__isnull=True).exclude(status="suspended").order_by("name")]
        vehicles = [{"registration": v.registration, "vehicle": f"{v.make} {v.model}", "phv_licence_no": v.phv_licence_no,
                     "phv_expiry": v.phv_expiry.isoformat() if v.phv_expiry else None,
                     "journeys": per_vehicle.get(v.id, 0), "status": v.status}
                    for v in Vehicle.objects.filter(status="active", partner__isnull=True).order_by("registration")]
        return {"week_start": start.isoformat(), "week_end": (end - timedelta(days=1)).isoformat(),
                "weeks": [(this_monday - timedelta(weeks=i)).isoformat() for i in range(8)],
                "journeys": jobs.count(), "drivers": drivers, "vehicles": vehicles}

    return Response(cached(GLOBAL, f"tfl-weekly:{start}", 300, load))


# ── Open API subscribers ──────────────────────────────────────────────
@api_view(["GET"])
@staff_only
def partner_usage(request):
    partners = Partner.objects.select_related("plan").prefetch_related("keys").order_by("name")
    rows = []
    for p in partners:
        usage = usage_summary(p)
        rows.append({"id": p.id, "name": p.name, "kind": p.get_kind_display(), "status": p.status,
                     "plan": p.plan.name, "price_monthly": money(p.plan.price_monthly), "contact": p.contact_name,
                     "email": p.email, "keys": [{"id": k.id, "label": k.label, "prefix": k.prefix,
                                                 "created_at": k.created_at.isoformat(),
                                                 "last_used_at": k.last_used_at.isoformat() if k.last_used_at else None,
                                                 "revoked": bool(k.revoked_at)} for k in p.keys.all()],
                     "bookings": p.bookings.count(), **usage})
    active = [r for r in rows if r["status"] == "active"]
    return Response({"results": rows, "mrr": round(sum(r["price_monthly"] for r in active), 2),
                     "requests_this_month": sum(r["used"] for r in rows), "currency": settings.CURRENCY})


@api_view(["POST"])
@staff_only
def partner_key_create(request, pk):
    partner = get_object_or_404(Partner, pk=pk)
    key, raw = ApiKey.issue(partner, str(request.data.get("label") or "API key")[:60])
    return Response({"id": key.id, "prefix": key.prefix, "key": raw,
                     "note": "Copy this key now. Only its hash is stored, so it cannot be shown again."},
                    status=status.HTTP_201_CREATED)


@api_view(["POST"])
@staff_only
def partner_key_revoke(request, pk):
    key = get_object_or_404(ApiKey, pk=pk)
    key.revoked_at = key.revoked_at or timezone.now()
    key.save(update_fields=["revoked_at"])
    cache.delete(f"apikey:{key.key_hash}")
    return Response({"id": key.id, "revoked": True})


@api_view(["POST"])
@staff_only
def payment_link_create(request):
    """DEMO payment link for a booking: creates the record; nothing is actually sent."""
    from .models import PaymentLink

    booking = _booking(str(request.data.get("reference") or ""))
    today = timezone.localdate()
    channel = "sms" if request.data.get("channel") == "sms" else "email"
    link = PaymentLink.objects.create(
        booking=booking, token=secrets.token_urlsafe(12)[:16], amount=booking.fare, channel=channel,
        sent_to=booking.passenger_phone if channel == "sms" else (booking.passenger_email or booking.passenger_phone),
        created_on=today, expires_on=today + timedelta(days=7))
    return Response({"id": link.id, "token": link.token, "demo": True}, status=status.HTTP_201_CREATED)
