import secrets
from decimal import Decimal

from django.conf import settings
from django.db import models

AMENITIES = [
    ("water_bottle", "Bottled water"),
    ("warm_water", "Warm water"),
    ("juice", "Fresh juice"),
    ("music", "Music of your choice"),
    ("wifi", "On-board Wi-Fi"),
    ("phone_charger", "Phone charger"),
    ("newspaper", "Newspaper"),
    ("child_seat", "Child seat"),
    ("cigarettes", "Cigarettes (smoking vehicle)"),
    ("champagne", "Champagne"),
]
AMENITY_KEYS = {k for k, _ in AMENITIES}
# Amenities that carry a surcharge; everything else is complimentary.
AMENITY_PRICES = {"champagne": Decimal("35.00"), "child_seat": Decimal("10.00"), "cigarettes": Decimal("12.00")}

VEHICLE_CLASSES = {
    "executive": {"label": "Executive Saloon", "example": "Mercedes E-Class", "seats": 3, "suitcases": 2, "carry_on": 2,
                  "base": Decimal("12.00"), "per_km": Decimal("2.20"), "per_min": Decimal("0.45"), "minimum": Decimal("35.00")},
    "luxury": {"label": "Luxury Saloon", "example": "Mercedes S-Class", "seats": 3, "suitcases": 2, "carry_on": 2,
               "base": Decimal("20.00"), "per_km": Decimal("3.10"), "per_min": Decimal("0.65"), "minimum": Decimal("60.00")},
    "suv": {"label": "Luxury SUV", "example": "Range Rover Autobiography", "seats": 4, "suitcases": 4, "carry_on": 3,
            "base": Decimal("22.00"), "per_km": Decimal("3.40"), "per_min": Decimal("0.70"), "minimum": Decimal("65.00")},
    "mpv": {"label": "Executive MPV", "example": "Mercedes V-Class", "seats": 7, "suitcases": 6, "carry_on": 6,
            "base": Decimal("18.00"), "per_km": Decimal("2.90"), "per_min": Decimal("0.60"), "minimum": Decimal("55.00")},
}
PET_SURCHARGE = Decimal("15.00")


def new_reference():
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "MC-" + "".join(secrets.choice(alphabet) for _ in range(6))


class Booking(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Awaiting allocation"
        ALLOCATED = "allocated", "Driver allocated"
        EN_ROUTE = "en_route", "Driver en route"
        ARRIVED = "arrived", "Driver arrived"
        ON_TRIP = "on_trip", "On trip"
        COMPLETED = "completed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    class Source(models.TextChoices):
        PORTAL = "portal", "Client portal"
        DISPATCH = "dispatch", "Dispatch desk"
        API = "api", "Open API"
        AFFILIATE = "affiliate", "Affiliate"
        WHATSAPP = "whatsapp", "WhatsApp"
        EMAIL = "email", "Email"

    class Kind(models.TextChoices):
        NOW = "now", "Book now"
        SCHEDULED = "scheduled", "Scheduled"

    LIVE = (Status.EN_ROUTE, Status.ARRIVED, Status.ON_TRIP)
    OPEN = (Status.PENDING, Status.ALLOCATED, *LIVE)

    reference = models.CharField(max_length=12, unique=True, default=new_reference)
    customer = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="bookings")
    partner = models.ForeignKey("partners.Partner", null=True, blank=True, on_delete=models.SET_NULL, related_name="bookings")
    corporate = models.ForeignKey("ops.CorporateAccount", null=True, blank=True, on_delete=models.SET_NULL, related_name="bookings")
    source = models.CharField(max_length=12, choices=Source.choices, default=Source.PORTAL)

    passenger_name = models.CharField(max_length=120)
    passenger_phone = models.CharField(max_length=32)
    passenger_email = models.EmailField(blank=True)

    pickup_address = models.CharField(max_length=300)
    pickup_lat = models.FloatField()
    pickup_lng = models.FloatField()
    dropoff_address = models.CharField(max_length=300)
    dropoff_lat = models.FloatField()
    dropoff_lng = models.FloatField()
    stops = models.JSONField(default=list, blank=True)  # places to call at on the way: [{"label", "lat", "lng"}, ...]

    has_pet = models.BooleanField(default=False)
    pet_details = models.CharField(max_length=120, blank=True)
    amenities = models.JSONField(default=list, blank=True)
    guests = models.PositiveSmallIntegerField(default=1)
    vehicle_class = models.CharField(max_length=12, default="executive")

    booking_type = models.CharField(max_length=10, choices=Kind.choices, default=Kind.NOW)
    scheduled_at = models.DateTimeField()  # pickup time; "now" bookings use the creation time

    route_preference = models.CharField(max_length=300, blank=True)
    route_summary = models.CharField(max_length=200, blank=True)
    route_note = models.CharField(max_length=300, blank=True)
    route_geometry = models.JSONField(default=list, blank=True)  # [[lat, lng], ...]
    distance_m = models.PositiveIntegerField(default=0)
    duration_s = models.PositiveIntegerField(default=0)

    fare = models.DecimalField(max_digits=9, decimal_places=2, default=0)
    payment_status = models.CharField(max_length=12, default="unpaid")  # unpaid / paid / invoiced / refunded
    payment_method = models.CharField(max_length=12, default="card")  # card / account / cash
    notes = models.TextField(blank=True)

    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING, db_index=True)
    driver = models.ForeignKey("ops.Driver", null=True, blank=True, on_delete=models.SET_NULL, related_name="bookings")
    vehicle = models.ForeignKey("ops.Vehicle", null=True, blank=True, on_delete=models.SET_NULL, related_name="bookings")

    # Live-tracking timeline. Positions are derived from dispatched_at, so no
    # background worker is needed to move the car.
    approach_geometry = models.JSONField(default=list, blank=True)
    approach_duration_s = models.PositiveIntegerField(default=0)
    allocated_at = models.DateTimeField(null=True, blank=True)
    # Set once the driver uses the phone app for this job: from then on the driver's taps move the
    # status, and the demo clock (see services.advance) no longer does.
    driver_controlled = models.BooleanField(default=False)
    driver_accepted_at = models.DateTimeField(null=True, blank=True)
    dispatched_at = models.DateTimeField(null=True, blank=True)
    arrived_at = models.DateTimeField(null=True, blank=True)
    trip_started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancel_reason = models.CharField(max_length=200, blank=True)

    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.reference
