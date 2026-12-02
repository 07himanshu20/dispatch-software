"""The driver phone app: a mobile web page the chauffeur adds to the home screen.

A driver signs in with their mobile number and a PIN set by the office, sees the jobs given
to them, and taps through each one: accept, on my way, arrived, passenger on board, completed.
The dispatch dashboard and the passenger see every tap live, through the usual booking events.
"""
import mimetypes
import re

from django.contrib.auth.hashers import check_password, make_password
from django.core import signing
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.authentication import BaseAuthentication
from rest_framework.decorators import api_view, authentication_classes, parser_classes, permission_classes
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response

from accounts.permissions import IsDispatchStaff
from accounts.views import too_many
from bookings import services
from bookings.models import VEHICLE_CLASSES, Booking
from bookings.serializers import AMENITY_LABELS

from .models import Driver, DriverDocument

S = Booking.Status
SALT = "driver-app"
TOKEN_DAYS = 30
MAX_DOC_BYTES = 8 * 1024 * 1024
DOC_TYPES = {"application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"}
PIN_RE = re.compile(r"^\d{4,6}$")


# ── Sign-in ───────────────────────────────────────────────────────────
class DriverPrincipal:
    """Stands in for request.user on driver-app requests."""
    is_authenticated = True
    is_dispatch_staff = False

    def __init__(self, driver):
        self.driver = driver
        self.id = f"driver-{driver.id}"


def make_token(driver):
    # A slice of the PIN hash rides along, so changing the PIN signs the phone out.
    return signing.dumps({"d": driver.id, "p": driver.pin[-12:]}, salt=SALT)


class DriverAuthentication(BaseAuthentication):
    def authenticate_header(self, request):
        return "Driver"

    def authenticate(self, request):
        kind, _, token = request.headers.get("Authorization", "").partition(" ")
        if kind != "Driver" or not token:
            raise AuthenticationFailed("Please sign in.")
        try:
            data = signing.loads(token, salt=SALT, max_age=TOKEN_DAYS * 86400)
        except signing.BadSignature as exc:
            raise AuthenticationFailed("Your sign-in has expired. Please sign in again.") from exc
        driver = Driver.objects.select_related("vehicle").filter(pk=data.get("d"), partner__isnull=True).first()
        if not driver or not driver.pin or driver.pin[-12:] != data.get("p"):
            raise AuthenticationFailed("Your sign-in has expired. Please sign in again.")
        return DriverPrincipal(driver), None


class IsDriver(BasePermission):
    def has_permission(self, request, view):
        return isinstance(request.user, DriverPrincipal)


def driver_api(*methods, upload=False):
    def wrap(fn):
        fn = permission_classes([IsDriver])(fn)
        fn = authentication_classes([DriverAuthentication])(fn)
        if upload:
            fn = parser_classes([MultiPartParser, FormParser, JSONParser])(fn)
        return api_view(list(methods))(fn)
    return wrap


def digits(phone):
    return re.sub(r"\D", "", phone or "")[-10:]


def me_payload(driver):
    v = driver.vehicle
    return {"id": driver.id, "name": driver.name, "phone": driver.phone, "email": driver.email, "status": driver.status,
            "status_label": driver.get_status_display(), "rating": float(driver.rating), "languages": driver.languages,
            "pco_licence_no": driver.pco_licence_no, "pco_expiry": driver.pco_expiry, "dvla_expiry": driver.dvla_expiry,
            "vehicle": v and {"registration": v.registration, "description": f"{v.colour} {v.make} {v.model}",
                              "seats": v.seats, "class_label": VEHICLE_CLASSES.get(v.vehicle_class, {}).get("label", v.vehicle_class)}}


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
def login(request):
    phone, pin = digits(request.data.get("phone")), str(request.data.get("pin") or "").strip()
    if len(phone) < 7 or too_many(f"driver:{phone}", 8, 300):
        message = "Enter the mobile number the office has for you." if len(phone) < 7 else "Too many attempts. Please wait a few minutes."
        return Response({"detail": message}, status=status.HTTP_400_BAD_REQUEST if len(phone) < 7 else status.HTTP_429_TOO_MANY_REQUESTS)
    driver = next((d for d in Driver.objects.filter(partner__isnull=True).select_related("vehicle")
                   if digits(d.phone) == phone), None)
    if not driver or not driver.pin or not check_password(pin, driver.pin):
        return Response({"detail": "Mobile number or PIN is not correct."}, status=status.HTTP_401_UNAUTHORIZED)
    if driver.status == "suspended":
        return Response({"detail": "This account is suspended. Please call the office."}, status=status.HTTP_403_FORBIDDEN)
    driver.last_login_at = timezone.now()
    driver.save(update_fields=["last_login_at"])  # shown to the office on the driver card
    return Response({"token": make_token(driver), "driver": me_payload(driver)})


@driver_api("GET")
def me(request):
    return Response(me_payload(request.user.driver))


# ── Jobs ──────────────────────────────────────────────────────────────
NEXT = {  # status -> (action, button label)
    S.EN_ROUTE: ("arrived", "I have arrived"),
    S.ARRIVED: ("onboard", "Passenger on board"),
    S.ON_TRIP: ("complete", "Complete job"),
}


def job_payload(b):
    if b.status == S.ALLOCATED:
        action = ("start", "Start · on my way") if b.driver_accepted_at else ("accept", "Accept job")
    else:
        action = NEXT.get(b.status)
    return {
        "reference": b.reference, "status": b.status, "status_label": b.get_status_display(),
        "passenger_name": b.passenger_name, "passenger_phone": b.passenger_phone,
        "pickup_address": b.pickup_address, "pickup_lat": b.pickup_lat, "pickup_lng": b.pickup_lng,
        "dropoff_address": b.dropoff_address, "dropoff_lat": b.dropoff_lat, "dropoff_lng": b.dropoff_lng,
        "scheduled_at": b.scheduled_at.isoformat(), "booking_type": b.booking_type, "guests": b.guests,
        "vehicle_class_label": VEHICLE_CLASSES.get(b.vehicle_class, {}).get("label", b.vehicle_class),
        "amenities": [AMENITY_LABELS.get(a, a) for a in b.amenities], "has_pet": b.has_pet, "pet_details": b.pet_details,
        "notes": b.notes, "route_summary": b.route_summary, "distance_m": b.distance_m, "duration_s": b.duration_s,
        "fare": float(b.fare), "payment_method": b.payment_method, "payment_status": b.payment_status,
        "accepted": bool(b.driver_accepted_at), "can_decline": b.status == S.ALLOCATED,
        "completed_at": b.completed_at and b.completed_at.isoformat(),
        "next": action and {"action": action[0], "label": action[1]},
    }


def jobs_payload(driver):
    mine = Booking.objects.filter(driver=driver)
    for b in mine.filter(status__in=Booking.LIVE):
        services.advance(b)  # jobs the office dispatched and the driver never touched follow the demo clock
    open_jobs = list(mine.filter(status__in=(S.ALLOCATED, *Booking.LIVE)).order_by("scheduled_at"))
    live = [b for b in open_jobs if b.status in Booking.LIVE]
    today = timezone.localdate()
    done = mine.filter(status=S.COMPLETED).order_by("-completed_at")
    done_today = done.filter(completed_at__date=today)
    return {
        "driver": me_payload(driver),
        "current": job_payload(live[0]) if live else None,
        "upcoming": [job_payload(b) for b in open_jobs if b.status == S.ALLOCATED],
        "recent": [job_payload(b) for b in done[:10]],
        "today": {"completed": done_today.count(), "earned": float(sum((b.fare for b in done_today), 0))},
        "server_time": timezone.now().isoformat(),
    }


@driver_api("GET")
def jobs(request):
    return Response(jobs_payload(request.user.driver))


@driver_api("POST")
def job_action(request, reference, action):
    driver = request.user.driver
    booking = get_object_or_404(Booking, reference=reference.upper(), driver=driver)
    services.advance(booking)
    if action == "start" and Booking.objects.filter(driver=driver, status__in=Booking.LIVE).exclude(pk=booking.pk).exists():
        return Response({"detail": "Finish your current job before starting the next one."}, status=status.HTTP_409_CONFLICT)
    try:
        services.driver_step(booking, action)
    except services.BookingError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
    driver.refresh_from_db()
    return Response(jobs_payload(driver))


@driver_api("POST")
def duty(request):
    """Go on duty or off duty."""
    driver = request.user.driver
    want = "available" if request.data.get("on_duty") else "off_duty"
    if driver.status == "on_job":
        return Response({"detail": "You are on a job. Complete it before going off duty."}, status=status.HTTP_409_CONFLICT)
    if driver.status == "suspended":
        return Response({"detail": "This account is suspended. Please call the office."}, status=status.HTTP_403_FORBIDDEN)
    driver.status = want
    driver.save(update_fields=["status"])
    return Response(me_payload(driver))


# ── Documents ─────────────────────────────────────────────────────────
def doc_payload(doc):
    today = timezone.localdate()
    days = (doc.expires_on - today).days if doc.expires_on else None
    return {"id": doc.id, "kind": doc.kind, "kind_label": doc.get_kind_display(), "name": doc.original_name,
            "expires_on": doc.expires_on, "days_left": days, "note": doc.note, "uploaded_by": doc.uploaded_by,
            "uploaded_at": doc.uploaded_at.isoformat(), "driver": doc.driver_id,
            "status": "no_expiry" if days is None else "expired" if days < 0 else "expiring" if days <= 30 else "valid"}


def save_document(driver, request, by):
    upload = request.FILES.get("file")
    if not upload:
        return None, "Choose a file to upload."
    if upload.size > MAX_DOC_BYTES or upload.content_type not in DOC_TYPES:
        return None, "Upload a PDF or a photo (JPG, PNG, WebP) of 8 MB or less."
    kind = request.data.get("kind") if request.data.get("kind") in dict(DriverDocument.KINDS) else "other"
    expires = request.data.get("expires_on") or None
    if expires and not re.match(r"^\d{4}-\d{2}-\d{2}$", str(expires)):
        return None, "Enter the expiry date as a date."
    doc = DriverDocument.objects.create(driver=driver, kind=kind, file=upload, original_name=upload.name[:160],
                                        expires_on=expires, note=str(request.data.get("note") or "")[:200], uploaded_by=by)
    doc.refresh_from_db()
    return doc, ""


def send_file(doc):
    kind = mimetypes.guess_type(doc.original_name or doc.file.name)[0] or "application/octet-stream"
    return FileResponse(doc.file.open("rb"), content_type=kind, filename=doc.original_name or "document")


@driver_api("GET", "POST", upload=True)
def documents(request):
    driver = request.user.driver
    if request.method == "POST":
        doc, error = save_document(driver, request, "driver")
        if error:
            return Response({"detail": error}, status=status.HTTP_400_BAD_REQUEST)
        return Response(doc_payload(doc), status=status.HTTP_201_CREATED)
    return Response({"results": [doc_payload(d) for d in driver.documents.all()],
                     "kinds": [{"key": k, "label": label} for k, label in DriverDocument.KINDS],
                     "licences": [{"label": "PCO licence", "number": driver.pco_licence_no, "expires_on": driver.pco_expiry},
                                  {"label": "Driving licence", "number": driver.dvla_licence_no, "expires_on": driver.dvla_expiry}]})


@driver_api("GET")
def document_file(request, pk):
    return send_file(get_object_or_404(DriverDocument, pk=pk, driver=request.user.driver))


# ── Office side: documents and PIN, from the driver roster ────────────
@api_view(["GET", "POST"])
@permission_classes([IsDispatchStaff])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def staff_documents(request, driver_id):
    driver = get_object_or_404(Driver, pk=driver_id, partner__isnull=True)
    if request.method == "POST":
        doc, error = save_document(driver, request, "dispatch")
        if error:
            return Response({"detail": error}, status=status.HTTP_400_BAD_REQUEST)
        return Response(doc_payload(doc), status=status.HTTP_201_CREATED)
    return Response({"results": [doc_payload(d) for d in driver.documents.all()],
                     "kinds": [{"key": k, "label": label} for k, label in DriverDocument.KINDS],
                     "has_pin": bool(driver.pin)})


@api_view(["GET", "PATCH", "DELETE"])
@permission_classes([IsDispatchStaff])
def staff_document(request, pk):
    doc = get_object_or_404(DriverDocument, pk=pk, driver__partner__isnull=True)
    if request.method == "PATCH":  # change the expiry date
        expires = request.data.get("expires_on") or None
        if expires and not re.match(r"^\d{4}-\d{2}-\d{2}$", str(expires)):
            return Response({"detail": "Enter the expiry date as a date."}, status=status.HTTP_400_BAD_REQUEST)
        doc.expires_on = expires
        doc.save(update_fields=["expires_on"])
        doc.refresh_from_db()
        return Response(doc_payload(doc))
    if request.method == "DELETE":
        doc.file.delete(save=False)
        doc.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    return send_file(doc)


@api_view(["POST"])
@permission_classes([IsDispatchStaff])
def staff_pin(request, driver_id):
    """Set or reset the PIN a driver uses to sign in to the phone app."""
    driver = get_object_or_404(Driver, pk=driver_id, partner__isnull=True)
    pin = str(request.data.get("pin") or "").strip()
    if not PIN_RE.match(pin):
        return Response({"detail": "The PIN must be 4 to 6 digits.", "field": "pin"}, status=status.HTTP_400_BAD_REQUEST)
    driver.pin = make_password(pin)
    driver.save(update_fields=["pin"])
    return Response({"detail": f"PIN set for {driver.name}. They sign in with their mobile number and this PIN.", "has_pin": True})
