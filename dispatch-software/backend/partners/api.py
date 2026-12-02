"""Dispatch Open API (v1) — the subscription product.

Every endpoint is authenticated with ``X-API-Key`` and scoped to the calling
subscriber: a subscriber only ever sees its own bookings and its own drivers.
"""
from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_field, inline_serializer
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from bookings import geo, services
from bookings.models import VEHICLE_CLASSES, Booking
from bookings.serializers import BookingCreateSerializer, PlaceSerializer
from bookings.views import plan_payload
from common import service
from django.http import HttpResponse
from ops import inbox
from ops.models import Driver, InboundMessage, Vehicle

from .auth import ActiveSubscription, ApiKeyAuthentication, InboundKeyAuthentication
from .models import Plan
from .usage import usage_summary


# ── Schemas ───────────────────────────────────────────────────────────
class ErrorSerializer(serializers.Serializer):
    detail = serializers.CharField()


class PlaceResultSerializer(PlaceSerializer):
    name = serializers.CharField()
    city = serializers.CharField()
    country = serializers.CharField()


class QuoteRequestSerializer(serializers.Serializer):
    pickup = PlaceSerializer()
    dropoff = PlaceSerializer()
    guests = serializers.IntegerField(min_value=1, max_value=7, default=1)
    vehicle_class = serializers.ChoiceField(choices=sorted(VEHICLE_CLASSES), required=False)
    amenities = serializers.ListField(child=serializers.CharField(), default=list)
    has_pet = serializers.BooleanField(default=False)
    route_preference = serializers.CharField(required=False, allow_blank=True, max_length=300,
                                             help_text="Free text, e.g. 'via Hammersmith, avoid the M25'")


class RouteSerializer(serializers.Serializer):
    index = serializers.IntegerField()
    label = serializers.CharField()
    summary = serializers.CharField()
    distance_m = serializers.IntegerField()
    duration_s = serializers.IntegerField()
    fare = serializers.FloatField()
    approximate = serializers.BooleanField()
    geometry = serializers.ListField(child=serializers.ListField(child=serializers.FloatField()),
                                     help_text="Polyline as [[lat, lng], ...]")


class QuoteResponseSerializer(serializers.Serializer):
    routes = RouteSerializer(many=True)
    selected = serializers.IntegerField(help_text="Index of the route that best matches route_preference")
    note = serializers.CharField(help_text="How the route preference was applied")
    vehicle_class = serializers.CharField()
    currency = serializers.CharField()


class PublicDriverSerializer(serializers.ModelSerializer):
    vehicle = serializers.SerializerMethodField()

    class Meta:
        model = Driver
        fields = ["id", "name", "phone", "email", "pco_licence_no", "status", "rating", "lat", "lng", "languages", "vehicle"]

    @extend_schema_field(inline_serializer("DriverVehicle", {
        "registration": serializers.CharField(), "make": serializers.CharField(), "model": serializers.CharField(),
        "colour": serializers.CharField(), "vehicle_class": serializers.CharField(), "seats": serializers.IntegerField()}, allow_null=True))
    def get_vehicle(self, obj):
        v = obj.vehicle
        return v and {"registration": v.registration, "make": v.make, "model": v.model, "colour": v.colour,
                      "vehicle_class": v.vehicle_class, "seats": v.seats}


class DriverCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    phone = serializers.CharField(max_length=32)
    email = serializers.EmailField(required=False, allow_blank=True)
    pco_licence_no = serializers.CharField(max_length=20, required=False, allow_blank=True)
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lng = serializers.FloatField(min_value=-180, max_value=180)
    vehicle_registration = serializers.CharField(max_length=12)
    vehicle_make = serializers.CharField(max_length=40)
    vehicle_model = serializers.CharField(max_length=40)
    vehicle_colour = serializers.CharField(max_length=24, default="Black")
    vehicle_class = serializers.ChoiceField(choices=sorted(VEHICLE_CLASSES), default="executive")
    vehicle_seats = serializers.IntegerField(min_value=1, max_value=8, default=3)


class DriverUpdateSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=["available", "off_duty"], required=False)
    lat = serializers.FloatField(min_value=-90, max_value=90, required=False)
    lng = serializers.FloatField(min_value=-180, max_value=180, required=False)


class PublicBookingSerializer(serializers.ModelSerializer):
    status_label = serializers.CharField(source="get_status_display")
    driver = PublicDriverSerializer()

    class Meta:
        model = Booking
        fields = ["reference", "status", "status_label", "passenger_name", "passenger_phone", "passenger_email",
                  "pickup_address", "pickup_lat", "pickup_lng", "dropoff_address", "dropoff_lat", "dropoff_lng",
                  "has_pet", "pet_details", "amenities", "guests", "vehicle_class", "booking_type", "scheduled_at",
                  "route_preference", "route_summary", "route_note", "distance_m", "duration_s", "fare",
                  "payment_status", "driver", "allocated_at", "dispatched_at", "completed_at", "cancelled_at", "created_at"]


class AllocateSerializer(serializers.Serializer):
    driver_id = serializers.IntegerField(required=False, help_text="Omit to allocate the nearest suitable available driver")
    dispatch = serializers.BooleanField(required=False, help_text="Send the driver to pickup immediately. Defaults to true for 'now' bookings.")


class CancelSerializer(serializers.Serializer):
    reason = serializers.CharField(required=False, allow_blank=True, max_length=200)


class PositionSerializer(serializers.Serializer):
    lat = serializers.FloatField()
    lng = serializers.FloatField()


class TrackingSerializer(serializers.Serializer):
    reference = serializers.CharField()
    status = serializers.CharField()
    status_label = serializers.CharField()
    position = PositionSerializer(allow_null=True)
    bearing = serializers.FloatField()
    progress = serializers.FloatField(help_text="0-1 share of the journey completed")
    eta_seconds = serializers.IntegerField(allow_null=True)
    eta_label = serializers.CharField()
    phase = serializers.CharField()


class ChatRequestSerializer(serializers.Serializer):
    reference = serializers.CharField(help_text="The passenger's booking; the assistant can only see this booking")
    message = serializers.CharField(max_length=800)
    session_id = serializers.CharField(max_length=64, required=False, help_text="Keeps conversation memory across calls")


class ChatResponseSerializer(serializers.Serializer):
    reply = serializers.CharField()
    tools_used = serializers.ListField(child=serializers.CharField(), help_text="Data sources the answer was grounded in")
    engine = serializers.CharField()


class PlanSerializer(serializers.ModelSerializer):
    class Meta:
        model = Plan
        fields = ["code", "name", "audience", "price_monthly", "monthly_quota", "rate_per_minute", "features"]


class DailyUsageSerializer(serializers.Serializer):
    date = serializers.DateField()
    requests = serializers.IntegerField()


class UsageSerializer(serializers.Serializer):
    subscriber = serializers.CharField()
    plan = serializers.CharField()
    status = serializers.CharField()
    used = serializers.IntegerField()
    quota = serializers.IntegerField()
    remaining = serializers.IntegerField()
    used_pct = serializers.FloatField()
    rate_per_minute = serializers.IntegerField()
    daily = DailyUsageSerializer(many=True)


ERRORS = {401: ErrorSerializer, 429: ErrorSerializer}


# ── Base view ─────────────────────────────────────────────────────────
class PartnerView(APIView):
    authentication_classes = [ApiKeyAuthentication]
    permission_classes = [ActiveSubscription]

    @property
    def partner(self):
        return self.request.user.partner

    def bookings(self):
        return Booking.objects.filter(partner=self.partner).select_related("driver", "driver__vehicle", "vehicle")

    def booking(self, reference):
        return get_object_or_404(self.bookings(), reference=reference.upper())

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        quota = getattr(request, "quota", None)
        if quota:
            response["X-RateLimit-Limit"] = quota["limit_minute"]
            response["X-RateLimit-Remaining"] = quota["remaining_minute"]
            response["X-Quota-Limit"] = quota["quota"]
            response["X-Quota-Remaining"] = quota["remaining_month"]
        return response


def conflict(exc):
    return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)


# ── Endpoints ─────────────────────────────────────────────────────────
class PlansView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    @extend_schema(tags=["Subscription"], summary="List subscription plans", auth=[], responses=PlanSerializer(many=True))
    def get(self, request):
        return Response(PlanSerializer(Plan.objects.all(), many=True).data)


class UsageView(PartnerView):
    @extend_schema(tags=["Subscription"], summary="Your plan, quota and recent usage", responses={200: UsageSerializer, **ERRORS})
    def get(self, request):
        p = self.partner
        return Response({"subscriber": p.name, "plan": p.plan.name, "status": p.status, **usage_summary(p)})


class PlacesView(PartnerView):
    @extend_schema(tags=["Places & quotes"], summary="Address autocomplete",
                   description="Suggestions for the text a passenger has typed so far (minimum 3 characters).",
                   parameters=[OpenApiParameter("q", str, required=True, description="Text typed so far"),
                               OpenApiParameter("lat", float, description="Bias results towards this latitude"),
                               OpenApiParameter("lng", float, description="Bias results towards this longitude")],
                   responses={200: inline_serializer("PlacesResponse", {"results": PlaceResultSerializer(many=True)}), **ERRORS})
    def get(self, request):
        try:
            near = (float(request.query_params["lat"]), float(request.query_params["lng"]))
        except (KeyError, ValueError):
            near = geo.LONDON
        try:
            return Response({"results": geo.autocomplete(request.query_params.get("q", ""), near=near, typing=True)})
        except geo.GeoError:
            return Response({"detail": "Address search is temporarily unavailable."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


class QuoteView(PartnerView):
    @extend_schema(tags=["Places & quotes"], summary="Route options and fares",
                   description="Returns up to four driving routes with a fare for each. A free-text "
                               "`route_preference` is interpreted and the best-matching route is flagged in `selected`.",
                   request=QuoteRequestSerializer, responses={200: QuoteResponseSerializer, **ERRORS})
    def post(self, request):
        form = QuoteRequestSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        return Response(plan_payload(form.validated_data))


class BookingsView(PartnerView):
    @extend_schema(tags=["Bookings"], summary="List your bookings",
                   parameters=[OpenApiParameter("status", str, description="Filter by status, e.g. pending"),
                               OpenApiParameter("limit", int, description="1-200, default 50")],
                   responses={200: inline_serializer("BookingList", {"results": PublicBookingSerializer(many=True)}), **ERRORS})
    def get(self, request):
        qs = self.bookings()
        if request.query_params.get("status"):
            qs = qs.filter(status=request.query_params["status"])
        try:
            limit = max(1, min(200, int(request.query_params.get("limit", 50))))
        except ValueError:
            limit = 50
        rows = [services.advance(b) if b.status in Booking.LIVE else b for b in qs[:limit]]
        return Response({"results": PublicBookingSerializer(rows, many=True).data})

    @extend_schema(tags=["Bookings"], summary="Create a booking",
                   description="Creates a booking for a passenger. Use `route_index` from a quote to fix the route, "
                               "or send `route_preference` and let the service choose.",
                   request=BookingCreateSerializer, responses={201: PublicBookingSerializer, 400: ErrorSerializer, **ERRORS})
    def post(self, request):
        form = BookingCreateSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        booking = services.create_booking(form.validated_data, partner=self.partner, source=Booking.Source.API)
        return Response(PublicBookingSerializer(booking).data, status=status.HTTP_201_CREATED)


class BookingView(PartnerView):
    @extend_schema(tags=["Bookings"], summary="Retrieve a booking", responses={200: PublicBookingSerializer, 404: ErrorSerializer, **ERRORS})
    def get(self, request, reference):
        return Response(PublicBookingSerializer(services.advance(self.booking(reference))).data)


class AllocateView(PartnerView):
    @extend_schema(tags=["Dispatch"], summary="Allocate a driver",
                   description="Assigns the given driver, or automatically picks the nearest available driver whose "
                               "vehicle seats the party. 'Book now' bookings are dispatched immediately.",
                   request=AllocateSerializer, responses={200: PublicBookingSerializer, 409: ErrorSerializer, **ERRORS})
    def post(self, request, reference):
        form = AllocateSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        driver = None
        if form.validated_data.get("driver_id"):
            driver = get_object_or_404(Driver, pk=form.validated_data["driver_id"], partner=self.partner)
        try:
            services.allocate(self.booking(reference), driver, auto_dispatch=form.validated_data.get("dispatch"))
        except services.BookingError as exc:
            return conflict(exc)
        return Response(PublicBookingSerializer(self.booking(reference)).data)


class DispatchView(PartnerView):
    @extend_schema(tags=["Dispatch"], summary="Dispatch the allocated driver", request=None,
                   description="Sends the allocated driver to the pickup point. Live tracking starts here.",
                   responses={200: PublicBookingSerializer, 409: ErrorSerializer, **ERRORS})
    def post(self, request, reference):
        try:
            services.dispatch(self.booking(reference))
        except services.BookingError as exc:
            return conflict(exc)
        return Response(PublicBookingSerializer(self.booking(reference)).data)


class CancelView(PartnerView):
    @extend_schema(tags=["Bookings"], summary="Cancel a booking", request=CancelSerializer,
                   responses={200: PublicBookingSerializer, 409: ErrorSerializer, **ERRORS})
    def post(self, request, reference):
        try:
            services.cancel(self.booking(reference), request.data.get("reason") or "Cancelled via API")
        except services.BookingError as exc:
            return conflict(exc)
        return Response(PublicBookingSerializer(self.booking(reference)).data)


class TrackingView(PartnerView):
    @extend_schema(tags=["Tracking"], summary="Live vehicle position and ETA",
                   description="Poll this (once a second is fine) to draw the vehicle on a map.",
                   responses={200: TrackingSerializer, 404: ErrorSerializer, **ERRORS})
    def get(self, request, reference):
        return Response(services.snapshot(self.booking(reference)))


class DriversView(PartnerView):
    @extend_schema(tags=["Dispatch"], summary="List your drivers",
                   parameters=[OpenApiParameter("status", str, description="available, on_job or off_duty")],
                   responses={200: inline_serializer("DriverList", {"results": PublicDriverSerializer(many=True)}), **ERRORS})
    def get(self, request):
        qs = Driver.objects.filter(partner=self.partner).select_related("vehicle").order_by("name")
        if request.query_params.get("status"):
            qs = qs.filter(status=request.query_params["status"])
        return Response({"results": PublicDriverSerializer(qs, many=True).data})

    @extend_schema(tags=["Dispatch"], summary="Register a driver and vehicle", request=DriverCreateSerializer,
                   responses={201: PublicDriverSerializer, 409: ErrorSerializer, **ERRORS})
    def post(self, request):
        form = DriverCreateSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        d = form.validated_data
        try:
            with transaction.atomic():
                vehicle = Vehicle.objects.create(
                    partner=self.partner, registration=d["vehicle_registration"].upper(), make=d["vehicle_make"], model=d["vehicle_model"],
                    colour=d["vehicle_colour"], vehicle_class=d["vehicle_class"], seats=d["vehicle_seats"])
                driver = Driver.objects.create(
                    partner=self.partner, name=d["name"], phone=d["phone"], email=d.get("email", ""),
                    pco_licence_no=d.get("pco_licence_no", ""), lat=d["lat"], lng=d["lng"], vehicle=vehicle)
        except IntegrityError:
            return Response({"detail": "A vehicle with that registration already exists."}, status=status.HTTP_409_CONFLICT)
        return Response(PublicDriverSerializer(driver).data, status=status.HTTP_201_CREATED)


class DriverView(PartnerView):
    @extend_schema(tags=["Dispatch"], summary="Update a driver's availability or position", request=DriverUpdateSerializer,
                   responses={200: PublicDriverSerializer, 409: ErrorSerializer, **ERRORS})
    def patch(self, request, driver_id):
        driver = get_object_or_404(Driver.objects.select_related("vehicle"), pk=driver_id, partner=self.partner)
        form = DriverUpdateSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        if driver.status == "on_job":
            return conflict("A driver on a job is positioned by live tracking and cannot be updated.")
        for field, value in form.validated_data.items():
            setattr(driver, field, value)
        driver.save()
        return Response(PublicDriverSerializer(driver).data)


class AssistantView(PartnerView):
    @extend_schema(tags=["AI assistant"], summary="Ask the passenger assistant",
                   description="A LangGraph agent on Gemini that answers passenger questions — who the driver is, where "
                               "the car is, ETA, fare, weather at the destination — strictly from live booking data.",
                   request=ChatRequestSerializer, responses={200: ChatResponseSerializer, 404: ErrorSerializer, **ERRORS})
    def post(self, request):
        form = ChatRequestSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        d = form.validated_data
        booking = self.booking(d["reference"])
        # The assistant lives in the client booking app; ask it over the REST link.
        # It may only see this subscriber's one booking.
        session = f"partner:{self.partner.id}:{booking.reference}:{d.get('session_id', 'default')}"
        return service.forward("POST", "/internal/v1/assistant/chat/", timeout=(5, 90), json={
            "message": d["message"], "session": session, "reference": booking.reference,
            "scope": {"partner_id": self.partner.id, "only": booking.reference}})



class InboundRequestSerializer(serializers.Serializer):
    channel = serializers.ChoiceField(choices=["whatsapp", "email"], default="whatsapp")
    body = serializers.CharField(help_text="The message text exactly as the passenger wrote it")
    sender_name = serializers.CharField(required=False, allow_blank=True)
    sender_contact = serializers.CharField(required=False, allow_blank=True, help_text="Phone number or email address")
    subject = serializers.CharField(required=False, allow_blank=True, help_text="Email subject line")
    external_id = serializers.CharField(required=False, allow_blank=True, help_text="Your id for the message; repeats are ignored")


class InboundMessageSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    channel = serializers.CharField()
    sender_name = serializers.CharField()
    sender_contact = serializers.CharField()
    subject = serializers.CharField()
    preview = serializers.CharField()
    received_at = serializers.DateTimeField()
    status = serializers.CharField(help_text="new, converted or dismissed")
    booking = serializers.CharField(allow_null=True, help_text="Booking reference once the operator has confirmed it")


class InboundMessagesView(PartnerView):
    """Push a WhatsApp or email booking request into the dispatch inbox."""
    authentication_classes = [InboundKeyAuthentication]

    def inbox_owner(self):
        # The operator's own connection feeds the dispatch desk; other subscribers keep their own list.
        return None if self.partner.is_house else self.partner

    @extend_schema(tags=["Inbox"], summary="List received messages",
                   responses={200: inline_serializer("InboundList", {"results": InboundMessageSerializer(many=True)}), **ERRORS})
    def get(self, request):
        if request.query_params.get("hub.challenge"):  # Meta's one-time webhook check
            return HttpResponse(request.query_params["hub.challenge"], content_type="text/plain")
        rows = InboundMessage.objects.filter(partner=self.inbox_owner()).select_related("booking")[:100]
        return Response({"results": [inbox.payload(m) for m in rows]})

    @extend_schema(tags=["Inbox"], summary="Send in a WhatsApp or email booking request",
                   description="Point your WhatsApp Business webhook or your email forwarder at this address. The message "
                               "appears in the dispatch inbox at once; the operator opens it, checks the booking card that "
                               "was read from the text, and confirms. Nothing is booked automatically.\n\n"
                               "Senders that cannot add a header may put the key in the address: `?key=YOUR_KEY`. "
                               "Besides the simple shape below, the native payloads of the Meta WhatsApp Cloud API, "
                               "Twilio WhatsApp, Postmark, Mailgun and SendGrid inbound email are accepted as they are.",
                   request=InboundRequestSerializer,
                   responses={201: inline_serializer("InboundAccepted", {"received": serializers.IntegerField(),
                                                                         "results": InboundMessageSerializer(many=True)}),
                              400: ErrorSerializer, **ERRORS})
    def post(self, request):
        data = request.data if hasattr(request.data, "get") else {}
        saved = []
        for item in inbox.normalise(data):
            try:
                saved.append(inbox.receive(partner=self.inbox_owner(), **item))
            except ValueError:
                continue
        if not saved:
            if isinstance(data.get("entry"), list):  # Meta also posts delivery receipts: nothing to store, still a 200
                return Response({"received": 0, "results": []})
            return Response({"detail": "No message text found. Send at least a `body`."}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"received": len(saved), "results": [inbox.payload(m) for m in saved]}, status=status.HTTP_201_CREATED)
