"""Client-portal API: booking form helpers, bookings and tracking.

This app does not hold ride data. Each endpoint checks who is signed in, then
asks the dispatch app over REST and returns its answer.
"""
from django.core.cache import cache
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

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


@api_view(["GET"])
def places(request):
    q = request.query_params
    return service.forward("GET", BASE + "/places/", timeout=(5, 20),
                           params={k: q[k] for k in ("q", "lat", "lng") if k in q})


@api_view(["POST"])
def plan_route(request):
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
