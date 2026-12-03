"""Booking lifecycle: pricing, creation, allocation, dispatch, live tracking, cancellation."""
import logging
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from common import service
from config.cachekit import bump
from ops.models import Driver

from . import geo
from .models import AMENITY_PRICES, PET_SURCHARGE, VEHICLE_CLASSES, Booking

log = logging.getLogger(__name__)
S = Booking.Status
ARRIVAL_WAIT_SECONDS = 8


class BookingError(Exception):
    pass


# ── Pricing ───────────────────────────────────────────────────────────
def class_for_guests(guests):
    for code in ("executive", "suv", "mpv"):
        if VEHICLE_CLASSES[code]["seats"] >= guests:
            return code
    return "mpv"


def quote(distance_m, duration_s, vehicle_class, amenities=(), has_pet=False):
    rate = VEHICLE_CLASSES[vehicle_class]
    fare = rate["base"] + rate["per_km"] * Decimal(distance_m) / 1000 + rate["per_min"] * Decimal(duration_s) / 60
    fare = max(fare, rate["minimum"])
    fare += sum((AMENITY_PRICES.get(a, Decimal(0)) for a in amenities), Decimal(0))
    if has_pet:
        fare += PET_SURCHARGE
    return fare.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


# ── Realtime fan-out ──────────────────────────────────────────────────
def broadcast(event, booking):
    """Tell connected dispatch dashboards, and the client booking app, that a booking changed."""
    from .serializers import BookingSerializer

    try:
        data = dict(BookingSerializer(booking).data)
        if booking.partner_id is None:  # Open API tenants' bookings stay out of the house dispatch feed
            async_to_sync(get_channel_layer().group_send)(
                "dispatch", {"type": "booking.event", "event": event, "booking": data})
        if booking.customer_id:  # REST event: the client app pushes it on to the passenger's screen
            service.notify({"type": f"booking.{event}", "reference": booking.reference,
                            "customer_id": booking.customer_id, "booking": data})
    except Exception as exc:  # noqa: BLE001 - realtime is best-effort; the write already succeeded
        log.warning("broadcast failed: %s", exc)


# ── Lifecycle ─────────────────────────────────────────────────────────
def create_booking(data, *, customer=None, partner=None, source=Booking.Source.PORTAL):
    """Create a booking from validated data (see BookingCreateSerializer)."""
    pickup, dropoff = data["pickup"], data["dropoff"]
    guests = data.get("guests", 1)
    vehicle_class = data.get("vehicle_class") or class_for_guests(guests)
    if VEHICLE_CLASSES[vehicle_class]["seats"] < guests:
        vehicle_class = class_for_guests(guests)
    stops = [{"label": s["label"], "lat": s["lat"], "lng": s["lng"]} for s in data.get("stops") or []]
    plan = geo.plan_routes((pickup["lat"], pickup["lng"]), (dropoff["lat"], dropoff["lng"]),
                           data.get("route_preference", ""), pickup["label"], dropoff["label"], stops=stops)
    index = data.get("route_index")
    route = plan["routes"][index if index is not None and 0 <= index < len(plan["routes"]) else plan["selected"]]
    amenities = data.get("amenities", [])
    is_now = data.get("booking_type", "now") == "now"
    booking = Booking.objects.create(
        customer=customer, partner=partner, source=source, corporate=data.get("corporate"),
        passenger_name=data["passenger_name"], passenger_phone=data["passenger_phone"],
        passenger_email=data.get("passenger_email") or (customer.email if customer else ""),
        pickup_address=pickup["label"], pickup_lat=pickup["lat"], pickup_lng=pickup["lng"],
        dropoff_address=dropoff["label"], dropoff_lat=dropoff["lat"], dropoff_lng=dropoff["lng"], stops=stops,
        has_pet=data.get("has_pet", False), pet_details=data.get("pet_details", ""),
        amenities=amenities, guests=guests, vehicle_class=vehicle_class,
        booking_type="now" if is_now else "scheduled",
        scheduled_at=timezone.now() if is_now else data["scheduled_at"],
        route_preference=data.get("route_preference", ""), route_summary=f"{route['label']} · {route['summary']}"[:200],
        route_note=plan["note"][:300], route_geometry=route["geometry"],
        distance_m=route["distance_m"], duration_s=route["duration_s"],
        fare=quote(route["distance_m"], route["duration_s"], vehicle_class, amenities, data.get("has_pet", False)),
        payment_method=data.get("payment_method", "card"), notes=data.get("notes", ""),
    )
    transaction.on_commit(lambda: broadcast("created", booking))
    return booking


def nearest_driver(booking):
    """Closest available driver whose vehicle seats the party (same fleet as the booking)."""
    drivers = Driver.objects.filter(status="available", partner=booking.partner).select_related("vehicle")
    fits = [d for d in drivers if d.vehicle and d.vehicle.status == "active" and d.vehicle.seats >= booking.guests]
    if not fits:
        return None
    pickup = (booking.pickup_lat, booking.pickup_lng)
    same_class = [d for d in fits if d.vehicle.vehicle_class == booking.vehicle_class]
    return min(same_class or fits, key=lambda d: geo.haversine(pickup, (d.lat, d.lng)))


@transaction.atomic
def allocate(booking, driver=None, auto_dispatch=None):
    """Assign a driver (the nearest suitable one if none is given)."""
    booking = Booking.objects.select_for_update(of=("self",)).get(pk=booking.pk)
    if booking.status not in (S.PENDING, S.ALLOCATED):
        raise BookingError(f"A booking that is {booking.get_status_display().lower()} cannot be re-allocated.")
    driver = driver or nearest_driver(booking)
    if driver is None:
        raise BookingError("No available driver with a suitable vehicle right now.")
    if driver.status != "available" and driver.pk != booking.driver_id:
        raise BookingError(f"{driver.name} is not available.")
    if not driver.vehicle:
        raise BookingError(f"{driver.name} has no vehicle assigned.")
    booking.driver, booking.vehicle = driver, driver.vehicle
    booking.status, booking.allocated_at = S.ALLOCATED, timezone.now()
    booking.save()
    if auto_dispatch if auto_dispatch is not None else booking.booking_type == "now":
        return dispatch(booking)
    transaction.on_commit(lambda: broadcast("allocated", booking))
    return booking


@transaction.atomic
def dispatch(booking):
    """Send the allocated driver to the pickup point; live tracking starts here."""
    booking = Booking.objects.select_for_update(of=("self",)).select_related("driver", "vehicle").get(pk=booking.pk)
    if booking.status != S.ALLOCATED or not booking.driver:
        raise BookingError("Allocate a driver before dispatching.")
    driver = booking.driver
    approach = geo.osrm_routes([(driver.lat, driver.lng), (booking.pickup_lat, booking.pickup_lng)], alternatives=False)[0]
    booking.approach_geometry = approach["geometry"]
    booking.approach_duration_s = approach["duration_s"]
    booking.status, booking.dispatched_at = S.EN_ROUTE, timezone.now()
    booking.save()
    driver.status = "on_job"
    driver.save(update_fields=["status"])
    transaction.on_commit(lambda: broadcast("dispatched", booking))
    return booking


@transaction.atomic
def cancel(booking, reason=""):
    booking = Booking.objects.select_for_update(of=("self",)).select_related("driver").get(pk=booking.pk)
    if booking.status in (S.COMPLETED, S.CANCELLED):
        raise BookingError(f"This booking is already {booking.status}.")
    if booking.status == S.ON_TRIP:
        raise BookingError("A journey in progress cannot be cancelled.")
    if booking.driver and booking.driver.status == "on_job":
        booking.driver.status = "available"
        booking.driver.save(update_fields=["status"])
    booking.status, booking.cancelled_at, booking.cancel_reason = S.CANCELLED, timezone.now(), reason[:200]
    booking.save()
    transaction.on_commit(lambda: broadcast("cancelled", booking))
    return booking


# ── Live tracking (simulated vehicle movement) ────────────────────────
def trip_seconds(booking):
    return max(settings.TRACKING_MIN_TRIP_SECONDS,
               min(settings.TRACKING_MAX_TRIP_SECONDS, booking.duration_s / settings.TRACKING_SPEEDUP))


def _phase(booking, now):
    """(status, fraction through that phase) implied by the time since dispatch."""
    elapsed = (now - booking.dispatched_at).total_seconds()
    approach, trip = settings.TRACKING_APPROACH_SECONDS, trip_seconds(booking)
    if elapsed < approach:
        return S.EN_ROUTE, elapsed / approach
    if elapsed < approach + ARRIVAL_WAIT_SECONDS:
        return S.ARRIVED, 1.0
    if elapsed < approach + ARRIVAL_WAIT_SECONDS + trip:
        return S.ON_TRIP, (elapsed - approach - ARRIVAL_WAIT_SECONDS) / trip
    return S.COMPLETED, 1.0


def advance(booking, now=None):
    """Move a live booking to the status its timeline implies. Idempotent and race-safe."""
    if booking.status not in Booking.LIVE or not booking.dispatched_at or booking.driver_controlled:
        return booking  # a driver using the phone app moves the status by hand (see driver_step)
    now = now or timezone.now()
    status, _ = _phase(booking, now)
    if status == booking.status:
        return booking
    start = booking.dispatched_at
    arrived = start + timedelta(seconds=settings.TRACKING_APPROACH_SECONDS)
    trip_start = arrived + timedelta(seconds=ARRIVAL_WAIT_SECONDS)
    fields = {"status": status, "arrived_at": arrived, "updated_at": now}
    if status in (S.ON_TRIP, S.COMPLETED):
        fields["trip_started_at"] = trip_start
    if status == S.COMPLETED:
        fields["completed_at"] = trip_start + timedelta(seconds=trip_seconds(booking))
        if booking.payment_method != "account":
            fields["payment_status"] = "paid"
    # Only the first caller to notice the change performs it.
    changed = Booking.objects.filter(pk=booking.pk, status=booking.status).update(**fields)
    booking.refresh_from_db()
    if changed:
        if status == S.COMPLETED and booking.driver_id:
            Driver.objects.filter(pk=booking.driver_id).update(
                status="available", lat=booking.dropoff_lat, lng=booking.dropoff_lng)
            bump("driver")
        bump("booking")
        broadcast(status, booking)
    return booking


def _fraction(booking, now):
    """How far through the current leg the car is (0-1)."""
    if not booking.driver_controlled:
        return _phase(booking, now)[1]
    if booking.status == S.EN_ROUTE:
        start, span = booking.dispatched_at, settings.TRACKING_APPROACH_SECONDS
    else:
        start, span = booking.trip_started_at or now, trip_seconds(booking)
    # The car eases up just short of the end and waits there for the driver's tap.
    return max(0.0, min(0.97, (now - start).total_seconds() / span))


# ── Driver phone app ──────────────────────────────────────────────────
DRIVER_STEPS = {  # action -> (status it needs, status it sets, timestamp field)
    "arrived": (S.EN_ROUTE, S.ARRIVED, "arrived_at"),
    "onboard": (S.ARRIVED, S.ON_TRIP, "trip_started_at"),
    "complete": (S.ON_TRIP, S.COMPLETED, "completed_at"),
}


@transaction.atomic
def driver_step(booking, action):
    """A tap in the driver app: accept, decline, start, arrived, onboard or complete."""
    booking = Booking.objects.select_for_update(of=("self",)).select_related("driver").get(pk=booking.pk)
    now = timezone.now()
    if action in ("accept", "decline", "start"):
        if booking.status != S.ALLOCATED:
            raise BookingError(f"This job is already {booking.get_status_display().lower()}.")
        if action == "start":
            if booking.driver.status == "suspended":
                raise BookingError("Your account is suspended. Please call the office.")
            Booking.objects.filter(pk=booking.pk).update(driver_controlled=True, driver_accepted_at=booking.driver_accepted_at or now)
            return dispatch(booking)
        if action == "accept":
            booking.driver_controlled, booking.driver_accepted_at = True, now
            booking.save(update_fields=["driver_controlled", "driver_accepted_at", "updated_at"])
            transaction.on_commit(lambda: broadcast("accepted", booking))
            return booking
        booking.driver = booking.vehicle = booking.allocated_at = booking.driver_accepted_at = None
        booking.status, booking.driver_controlled = S.PENDING, False
        booking.save()
        transaction.on_commit(lambda: broadcast("declined", booking))
        return booking
    if action not in DRIVER_STEPS:
        raise BookingError("Unknown action.")
    needs, sets, stamp = DRIVER_STEPS[action]
    if booking.status != needs:
        raise BookingError(f"This job is {booking.get_status_display().lower()}, so that step is not available.")
    booking.status, booking.driver_controlled = sets, True
    setattr(booking, stamp, now)
    if sets == S.COMPLETED:
        if booking.payment_method != "account":
            booking.payment_status = "paid"
        Driver.objects.filter(pk=booking.driver_id).update(status="available", lat=booking.dropoff_lat, lng=booking.dropoff_lng)
        bump("driver")
    booking.save()
    transaction.on_commit(lambda: broadcast(sets, booking))
    return booking


def snapshot(booking, now=None):
    """Where the car is right now, plus ETA. Safe to call for any booking status."""
    now = now or timezone.now()
    booking = advance(booking, now)
    data = {"reference": booking.reference, "status": booking.status,
            "status_label": booking.get_status_display(), "position": None, "bearing": 0,
            "progress": 0.0, "eta_seconds": None, "eta_label": "", "phase": ""}
    pickup = (booking.pickup_lat, booking.pickup_lng)
    if booking.status == S.EN_ROUTE:
        frac = _fraction(booking, now)
        pos, brg = geo.point_along(booking.approach_geometry or [list(pickup)], frac)
        eta = int((1 - frac) * max(booking.approach_duration_s, 60))
        data.update(position=pos, bearing=brg, eta_seconds=eta, phase="Your chauffeur is on the way to the pickup point",
                    eta_label=f"Arriving at pickup in about {max(1, round(eta / 60))} min")
    elif booking.status == S.ARRIVED:
        data.update(position=pickup, phase="Your chauffeur has arrived at the pickup point", eta_seconds=0,
                    eta_label="Waiting at pickup")
    elif booking.status == S.ON_TRIP:
        frac = _fraction(booking, now)
        pos, brg = geo.point_along(booking.route_geometry, frac)
        eta = int((1 - frac) * booking.duration_s)
        data.update(position=pos, bearing=brg, progress=round(frac, 4), eta_seconds=eta,
                    phase="On the way to your destination",
                    eta_label=f"Arriving at destination in about {max(1, round(eta / 60))} min")
    elif booking.status == S.COMPLETED:
        data.update(position=(booking.dropoff_lat, booking.dropoff_lng), progress=1.0, eta_seconds=0,
                    phase="Journey completed", eta_label="Arrived")
    elif booking.status == S.ALLOCATED and booking.driver:
        data.update(position=(booking.driver.lat, booking.driver.lng),
                    phase="A chauffeur is assigned and will set off before your pickup time")
    elif booking.status == S.PENDING:
        data["phase"] = "We are assigning a chauffeur to your booking"
    elif booking.status == S.CANCELLED:
        data["phase"] = "This booking was cancelled"
    if data["position"]:
        data["position"] = {"lat": round(data["position"][0], 6), "lng": round(data["position"][1], 6)}
    return data


def fleet_positions(partner=None):
    """Every driver's current position for the dispatch map."""
    live = {b.driver_id: b for b in Booking.objects.filter(status__in=Booking.LIVE, driver__isnull=False)
            .select_related("driver", "vehicle")}
    out = []
    for d in Driver.objects.filter(partner=partner).select_related("vehicle"):
        entry = {"id": d.id, "name": d.name, "status": d.status, "lat": d.lat, "lng": d.lng, "bearing": 0,
                 "vehicle": str(d.vehicle) if d.vehicle else "", "booking": None, "phase": ""}
        booking = live.get(d.id)
        if booking:
            snap = snapshot(booking)
            if snap["position"]:
                entry.update(lat=snap["position"]["lat"], lng=snap["position"]["lng"], bearing=snap["bearing"])
            entry.update(booking=booking.reference, phase=snap["status_label"], eta_label=snap["eta_label"],
                         status="on_job" if snap["status"] in Booking.LIVE else "available")
        out.append(entry)
    return out
