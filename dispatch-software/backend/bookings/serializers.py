from datetime import timedelta

from django.utils import timezone
from rest_framework import serializers

from .models import AMENITIES, AMENITY_KEYS, VEHICLE_CLASSES, Booking

AMENITY_LABELS = dict(AMENITIES)
MAX_STOPS = 5


class PlaceSerializer(serializers.Serializer):
    label = serializers.CharField(max_length=300)
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lng = serializers.FloatField(min_value=-180, max_value=180)


class BookingCreateSerializer(serializers.Serializer):
    passenger_name = serializers.CharField(max_length=120)
    passenger_phone = serializers.RegexField(r"^\+?[0-9 ()\-]{7,20}$", error_messages={"invalid": "Enter a valid mobile number."})
    passenger_email = serializers.EmailField(required=False, allow_blank=True)
    pickup = PlaceSerializer()
    dropoff = PlaceSerializer()
    stops = PlaceSerializer(many=True, required=False)  # places to call at on the way, in order
    has_pet = serializers.BooleanField(default=False)
    pet_details = serializers.CharField(max_length=120, required=False, allow_blank=True)
    amenities = serializers.ListField(child=serializers.ChoiceField(choices=sorted(AMENITY_KEYS)), default=list)
    guests = serializers.IntegerField(min_value=1, max_value=7, default=1)
    vehicle_class = serializers.ChoiceField(choices=sorted(VEHICLE_CLASSES), required=False, allow_null=True)
    booking_type = serializers.ChoiceField(choices=["now", "scheduled"], default="now")
    scheduled_at = serializers.DateTimeField(required=False, allow_null=True)
    route_preference = serializers.CharField(max_length=300, required=False, allow_blank=True)
    route_index = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    payment_method = serializers.ChoiceField(
        choices=["card", "credit_card", "debit_card", "netbanking", "account", "cash"], default="card")
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True)

    def validate(self, data):
        if data["booking_type"] == "scheduled":
            when = data.get("scheduled_at")
            if not when:
                raise serializers.ValidationError({"scheduled_at": "Choose a pickup date and time."})
            if when < timezone.now() + timedelta(minutes=10):
                raise serializers.ValidationError({"scheduled_at": "Scheduled rides must be at least 10 minutes ahead."})
        p, d = data["pickup"], data["dropoff"]
        if abs(p["lat"] - d["lat"]) < 1e-4 and abs(p["lng"] - d["lng"]) < 1e-4:
            raise serializers.ValidationError({"dropoff": "Pickup and drop-off cannot be the same place."})
        if len(data.get("stops") or []) > MAX_STOPS:
            raise serializers.ValidationError({"stops": f"A journey can have up to {MAX_STOPS} stops."})
        data["amenities"] = sorted(set(data.get("amenities", [])))
        return data


class BookingSerializer(serializers.ModelSerializer):
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    source_label = serializers.CharField(source="get_source_display", read_only=True)
    amenity_labels = serializers.SerializerMethodField()
    vehicle_class_label = serializers.SerializerMethodField()
    driver = serializers.SerializerMethodField()
    vehicle = serializers.SerializerMethodField()
    customer_name = serializers.SerializerMethodField()

    class Meta:
        model = Booking
        exclude = ["route_geometry", "approach_geometry"]

    def get_amenity_labels(self, obj):
        return [AMENITY_LABELS.get(a, a) for a in obj.amenities]

    def get_vehicle_class_label(self, obj):
        return VEHICLE_CLASSES.get(obj.vehicle_class, {}).get("label", obj.vehicle_class)

    def get_driver(self, obj):
        d = obj.driver
        return d and {"id": d.id, "name": d.name, "phone": d.phone, "rating": float(d.rating),
                      "pco_licence_no": d.pco_licence_no, "languages": d.languages}

    def get_vehicle(self, obj):
        v = obj.vehicle
        return v and {"id": v.id, "registration": v.registration, "make": v.make, "model": v.model,
                      "colour": v.colour, "description": f"{v.colour} {v.make} {v.model}"}

    def get_customer_name(self, obj):
        return obj.customer.display_name if obj.customer_id else ""


class BookingDetailSerializer(BookingSerializer):
    """Adds the route polylines; used for single-booking views and tracking."""

    class Meta(BookingSerializer.Meta):
        exclude = []
