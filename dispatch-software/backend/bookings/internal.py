"""Internal REST API for the client booking app.

The client booking app never reads or writes ride data in the database itself.
Everything it needs about rides — prices, routes, bookings, tracking — it asks
for here, and this app remains the single owner of that data.

Every request must carry the shared service secret (see shared/common/service.py)
and says whose rides it is asking about:

    ?customer_id=<id>                 a signed-in passenger of the client portal
    ?partner_id=<id>[&only=<ref>]     an Open API subscriber (used by the AI assistant)
"""
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from accounts.models import User
from common.service import IsPeerService
from config.cachekit import bump

from . import geo, services
from .models import Booking
from .serializers import BookingCreateSerializer, BookingDetailSerializer, BookingSerializer, PlaceSerializer
from .views import meta_payload, plan_payload


def peer_api(*methods):
    """An endpoint only the sister app may call (no user login; shared secret instead)."""
    def wrap(fn):
        fn.authentication_classes = []
        fn.permission_classes = [IsPeerService]
        return api_view(list(methods))(fn)
    return wrap


def _int(value, name):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise ValidationError({"detail": f"{name} must be a number."}) from None


def _rides(request):
    """The bookings this request is allowed to see."""
    q = request.query_params
    qs = Booking.objects.select_related("driver", "vehicle", "customer")
    if q.get("customer_id"):
        return qs.filter(customer_id=_int(q["customer_id"], "customer_id"))
    if q.get("partner_id"):
        qs = qs.filter(partner_id=_int(q["partner_id"], "partner_id"))
        return qs.filter(reference=q["only"].upper()) if q.get("only") else qs
    raise ValidationError({"detail": "Say whose rides: customer_id or partner_id."})


def _tracking(request, booking):
    snap = services.snapshot(booking)
    if request.query_params.get("near") and snap["position"] and snap["status"] in Booking.LIVE:
        snap["near"] = geo.reverse(snap["position"]["lat"], snap["position"]["lng"])
    return snap


# ── Booking form helpers ──────────────────────────────────────────────
@peer_api("GET")
def meta(request):
    return Response(meta_payload())


@peer_api("GET")
def places(request):
    q = request.query_params
    try:
        near = (float(q["lat"]), float(q["lng"]))
    except (KeyError, ValueError):
        near = geo.LONDON
    try:
        limit = max(1, min(_int(q.get("limit", 6), "limit"), 10))
        return Response({"results": geo.autocomplete(q.get("q", ""), near=near, limit=limit, typing=True)})
    except geo.GeoError:
        return Response({"detail": "Address search is temporarily unavailable.", "results": []},
                        status=status.HTTP_503_SERVICE_UNAVAILABLE)


@peer_api("POST")
def plan_route(request):
    for field in ("pickup", "dropoff"):
        PlaceSerializer(data=request.data.get(field)).is_valid(raise_exception=True)
    return Response(plan_payload(request.data))


@peer_api("GET")
def weather(request):
    """Weather at ?lat=&lng=, or at a named ?place=."""
    q = request.query_params
    try:
        if q.get("place"):
            hits = geo.autocomplete(q["place"], near=None, limit=1)
            if not hits:
                return Response({"detail": f"Could not find a place called {q['place']}."}, status=status.HTTP_404_NOT_FOUND)
            return Response({"location": hits[0]["label"], **geo.weather(hits[0]["lat"], hits[0]["lng"])})
        return Response(geo.weather(float(q["lat"]), float(q["lng"])))
    except (KeyError, ValueError):
        return Response({"detail": "Give lat and lng, or place."}, status=status.HTTP_400_BAD_REQUEST)
    except geo.GeoError:
        return Response({"detail": "The weather service is unavailable right now."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


# ── Bookings ──────────────────────────────────────────────────────────
@peer_api("GET", "POST")
def bookings(request):
    if request.method == "POST":
        customer = get_object_or_404(User, pk=_int(request.query_params.get("customer_id"), "customer_id"),
                                     role=User.Role.CUSTOMER, is_active=True)
        form = BookingCreateSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        booking = services.create_booking(form.validated_data, customer=customer)
        return Response({
            "booking": BookingDetailSerializer(booking).data,
            # DEMO: confirmations are not actually sent; the portal shows this as a confirmation pop-up.
            "notifications": {"demo": True, "email": booking.passenger_email, "sms": booking.passenger_phone},
        }, status=status.HTTP_201_CREATED)
    rows = [services.advance(b) if b.status in Booking.LIVE else b for b in _rides(request)[:200]]
    return Response({"results": BookingSerializer(rows, many=True).data})


@peer_api("GET")
def booking_detail(request, reference):
    booking = services.advance(get_object_or_404(_rides(request), reference=reference.upper()))
    return Response({"booking": BookingDetailSerializer(booking).data, "tracking": _tracking(request, booking)})


@peer_api("GET")
def booking_tracking(request, reference):
    booking = get_object_or_404(_rides(request), reference=reference.upper())
    return Response(_tracking(request, booking))


@peer_api("POST")
def booking_cancel(request, reference):
    booking = get_object_or_404(_rides(request), reference=reference.upper())
    try:
        booking = services.cancel(booking, request.data.get("reason") or "Cancelled by customer")
    except services.BookingError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
    return Response({"booking": BookingSerializer(booking).data})


# ── Events from the client app ────────────────────────────────────────
@peer_api("POST")
def events(request):
    """The client app tells us a customer account was created or changed."""
    kind = request.data.get("type", "")
    if kind.startswith("customer."):
        bump("user")  # the Clients screens are cached; show the change straight away
    return Response({"received": kind})
