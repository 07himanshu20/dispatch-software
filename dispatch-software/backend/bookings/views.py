"""Booking-form helpers for the dispatch desk: price list, address search and route planning."""
from django.conf import settings
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from . import geo, services
from .models import AMENITIES, AMENITY_PRICES, PET_SURCHARGE, VEHICLE_CLASSES
from .serializers import MAX_STOPS, PlaceSerializer


def meta_payload():
    return {
        "brand": settings.BRAND_NAME, "currency": settings.CURRENCY,
        "amenities": [{"key": k, "label": label, "price": float(AMENITY_PRICES.get(k, 0))} for k, label in AMENITIES],
        "vehicle_classes": [{"key": k, "label": v["label"], "example": v["example"], "seats": v["seats"],
                             "suitcases": v["suitcases"], "carry_on": v["carry_on"]}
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
        return Response({"results": geo.autocomplete(request.query_params.get("q", ""), near=_near(request), typing=True)})
    except geo.GeoError:
        return Response({"detail": "Address search is temporarily unavailable.", "results": []},
                        status=status.HTTP_503_SERVICE_UNAVAILABLE)


def checked_stops(data):
    """The stops sent with a route request, validated. An empty list when there are none."""
    raw = data.get("stops") or []
    if not isinstance(raw, list) or len(raw) > MAX_STOPS:
        raise ValidationError({"stops": f"A journey can have up to {MAX_STOPS} stops."})
    form = PlaceSerializer(data=raw, many=True)
    form.is_valid(raise_exception=True)
    return [dict(s) for s in form.validated_data]


def plan_payload(data):
    """Route options with a fare for each, for the chosen party and extras."""
    pickup, dropoff = data["pickup"], data["dropoff"]
    guests = int(data.get("guests") or 1)
    vehicle_class = data.get("vehicle_class") or services.class_for_guests(guests)
    if vehicle_class not in VEHICLE_CLASSES or VEHICLE_CLASSES[vehicle_class]["seats"] < guests:
        vehicle_class = services.class_for_guests(guests)
    amenities = [a for a in data.get("amenities") or [] if a in dict(AMENITIES)]
    plan = geo.plan_routes((pickup["lat"], pickup["lng"]), (dropoff["lat"], dropoff["lng"]),
                           data.get("route_preference") or "", pickup["label"], dropoff["label"], stops=checked_stops(data))
    def fare(route, code):
        return float(services.quote(route["distance_m"], route["duration_s"], code, amenities, bool(data.get("has_pet"))))

    # "fare" is for the chosen (or best-fit) vehicle; "fares" lists every vehicle so the passenger can compare.
    routes = [{**{k: v for k, v in r.items() if k != "roads"}, "fare": fare(r, vehicle_class),
               "fares": {code: fare(r, code) for code in VEHICLE_CLASSES}}
              for r in plan["routes"]]
    return {"routes": routes, "selected": plan["selected"], "note": plan["note"],
            "vehicle_class": vehicle_class, "currency": settings.CURRENCY}


@api_view(["POST"])
def plan_route(request):
    for field in ("pickup", "dropoff"):
        PlaceSerializer(data=request.data.get(field)).is_valid(raise_exception=True)
    return Response(plan_payload(request.data))
