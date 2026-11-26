"""Client-portal API: address search, route planning, bookings and tracking."""
from django.conf import settings
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from . import geo, services
from .models import AMENITIES, AMENITY_PRICES, PET_SURCHARGE, VEHICLE_CLASSES, Booking
from .serializers import BookingCreateSerializer, BookingDetailSerializer, BookingSerializer, PlaceSerializer


def meta_payload():
    return {
        "brand": settings.BRAND_NAME, "currency": settings.CURRENCY,
        "amenities": [{"key": k, "label": label, "price": float(AMENITY_PRICES.get(k, 0))} for k, label in AMENITIES],
        "vehicle_classes": [{"key": k, "label": v["label"], "example": v["example"], "seats": v["seats"]}
                            for k, v in VEHICLE_CLASSES.items()],
        "pet_surcharge": float(PET_SURCHARGE),
    }


@api_view(["GET"])
@permission_classes([AllowAny])
def meta(request):
    return Response(meta_payload())


def _near(request):
    try:
        return float(request.query_params["lat"]), float(request.query_params["lng"])
    except (KeyError, ValueError):
        return geo.LONDON


@api_view(["GET"])
def places(request):
    try:
        return Response({"results": geo.autocomplete(request.query_params.get("q", ""), near=_near(request))})
    except geo.GeoError:
        return Response({"detail": "Address search is temporarily unavailable.", "results": []},
                        status=status.HTTP_503_SERVICE_UNAVAILABLE)


def plan_payload(data):
    """Route options with a fare for each, for the chosen party and extras."""
    pickup, dropoff = data["pickup"], data["dropoff"]
    guests = int(data.get("guests") or 1)
    vehicle_class = data.get("vehicle_class") or services.class_for_guests(guests)
    if vehicle_class not in VEHICLE_CLASSES or VEHICLE_CLASSES[vehicle_class]["seats"] < guests:
        vehicle_class = services.class_for_guests(guests)
    amenities = [a for a in data.get("amenities") or [] if a in dict(AMENITIES)]
    plan = geo.plan_routes((pickup["lat"], pickup["lng"]), (dropoff["lat"], dropoff["lng"]),
                           data.get("route_preference") or "", pickup["label"], dropoff["label"])
    routes = [{**{k: v for k, v in r.items() if k != "roads"},
               "fare": float(services.quote(r["distance_m"], r["duration_s"], vehicle_class, amenities, bool(data.get("has_pet"))))}
              for r in plan["routes"]]
    return {"routes": routes, "selected": plan["selected"], "note": plan["note"],
            "vehicle_class": vehicle_class, "currency": settings.CURRENCY}


@api_view(["POST"])
def plan_route(request):
    for field in ("pickup", "dropoff"):
        PlaceSerializer(data=request.data.get(field)).is_valid(raise_exception=True)
    return Response(plan_payload(request.data))


def _mine(request):
    return Booking.objects.filter(customer=request.user).select_related("driver", "vehicle", "customer")


@api_view(["GET", "POST"])
def bookings(request):
    if request.method == "POST":
        form = BookingCreateSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        booking = services.create_booking(form.validated_data, customer=request.user)
        return Response({
            "booking": BookingDetailSerializer(booking).data,
            # DEMO: confirmations are not actually sent; the portal shows this as a confirmation pop-up.
            "notifications": {"demo": True, "email": booking.passenger_email, "sms": booking.passenger_phone},
        }, status=status.HTTP_201_CREATED)
    rows = [services.advance(b) if b.status in Booking.LIVE else b for b in _mine(request)[:200]]
    return Response({"results": BookingSerializer(rows, many=True).data})


@api_view(["GET"])
def booking_detail(request, reference):
    booking = get_object_or_404(_mine(request), reference=reference.upper())
    booking = services.advance(booking)
    return Response({"booking": BookingDetailSerializer(booking).data, "tracking": services.snapshot(booking)})


@api_view(["POST"])
def booking_cancel(request, reference):
    booking = get_object_or_404(_mine(request), reference=reference.upper())
    try:
        booking = services.cancel(booking, request.data.get("reason") or "Cancelled by customer")
    except services.BookingError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
    return Response({"booking": BookingSerializer(booking).data})
