"""Client-portal API: booking form helpers, bookings and tracking.

This app does not hold ride data. Each endpoint checks who is signed in, then
asks the dispatch app over REST and returns its answer.
"""
from django.core.cache import cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from accounts.views import too_many
from common import service

from .dispatch import BASE, Rides


@api_view(["GET"])
@permission_classes([AllowAny])
def meta(request):
    """Price list and options for the booking form. Changes rarely, so keep it for five minutes."""
    data = cache.get("meta")
    if data is None:
        res = service.forward("GET", BASE + "/meta/")
        if res.status_code != 200:
            return res
        data = res.data
        cache.set("meta", data, 300)
    return Response(data)


def _visitor_over_limit(request, bucket, per_minute):
    """Visitors who are not signed in get a per-minute allowance on the open endpoints."""
    if request.user.is_authenticated:
        return False
    visitor = (request.META.get("HTTP_X_FORWARDED_FOR") or request.META.get("REMOTE_ADDR") or "?").split(",")[0].strip()
    return too_many(f"{bucket}:{visitor}", per_minute, 60)


@api_view(["GET"])
@permission_classes([AllowAny])
def places(request):
    """Address suggestions. Open to visitors so the homepage booking box works; limited per visitor."""
    if _visitor_over_limit(request, "places", 40):
        return Response({"detail": "Too many searches. Please wait a moment."}, status=429)
    q = request.query_params
    return service.forward("GET", BASE + "/places/", timeout=(5, 20),
                           params={k: q[k] for k in ("q", "lat", "lng") if k in q})


@api_view(["POST"])
@permission_classes([AllowAny])
def plan_route(request):
    """Routes and fixed fares. Open to visitors: the account is only asked for just before payment."""
    if _visitor_over_limit(request, "plan", 12):
        return Response({"detail": "Too many searches. Please wait a moment."}, status=429)
    return service.forward("POST", BASE + "/routes/plan/", json=request.data)


@api_view(["GET", "POST"])
def bookings(request):
    rides = Rides.of_customer(request.user)
    if request.method == "POST":
        return rides.forward("POST", "/bookings/", json=request.data)
    return rides.forward("GET", "/bookings/")


@api_view(["GET"])
def booking_detail(request, reference):
    return Rides.of_customer(request.user).forward("GET", f"/bookings/{reference}/")


@api_view(["POST"])
def booking_cancel(request, reference):
    return Rides.of_customer(request.user).forward("POST", f"/bookings/{reference}/cancel/",
                                                   json={"reason": request.data.get("reason", "")})
