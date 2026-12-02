"""The driver card on the dispatch desk: one driver's full profile, photo and jobs.

Staff only. Bank details live here and nowhere else: they are left out of the driver
list, the driver phone app and the Open API.
"""
import mimetypes
import re
from datetime import date, datetime, time

from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from accounts.permissions import IsDispatchStaff
from bookings.models import Booking

from .models import Driver

MAX_PHOTO_BYTES = 5 * 1024 * 1024
PHOTO_TYPES = {"image/jpeg", "image/png", "image/webp"}
TEXT_FIELDS = {"dvla_code": 24, "previous_companies": 255, "call_sign": 20}
BOOL_FIELDS = ("claim_last_5y", "refused_cover", "non_motoring_conviction")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
RECENT = 5
MAX_RANGE_ROWS = 500


def _driver(driver_id):
    return get_object_or_404(Driver.objects.select_related("vehicle"), pk=driver_id, partner__isnull=True)


def profile_payload(d):
    v = d.vehicle
    return {
        "id": d.id, "name": d.name, "phone": d.phone, "email": d.email, "status": d.status,
        "status_label": d.get_status_display(), "rating": float(d.rating), "languages": d.languages,
        "vehicle": str(v) if v else "", "vehicle_registration": v.registration if v else "",
        "has_photo": bool(d.photo), "photo_version": d.photo.name if d.photo else "",
        "date_of_birth": d.date_of_birth, "dvla_code": d.dvla_code, "licence_points": d.licence_points,
        "claim_last_5y": d.claim_last_5y, "refused_cover": d.refused_cover,
        "non_motoring_conviction": d.non_motoring_conviction, "driving_since": d.driving_since,
        "previous_companies": d.previous_companies, "call_sign": d.call_sign, "joined_on": d.joined_on,
        "bank_account_number": d.bank_account_number, "bank_sort_code": d.bank_sort_code,
        "last_login_at": d.last_login_at and d.last_login_at.isoformat(), "has_pin": bool(d.pin),
        "jobs_count": Booking.objects.filter(driver=d).count(),
        "pco_licence_no": d.pco_licence_no, "pco_expiry": d.pco_expiry,
        "dvla_licence_no": d.dvla_licence_no, "dvla_expiry": d.dvla_expiry,
    }


def _clean(data, driver):
    """Validate the editable profile fields. Returns (changes, errors)."""
    changes, errors = {}, {}
    for name, limit in TEXT_FIELDS.items():
        if name in data:
            changes[name] = " ".join(str(data[name] or "").split())[:limit]
    for name in BOOL_FIELDS:
        if name in data:
            changes[name] = str(data[name]).lower() in ("true", "1", "yes", "on")
    for name in ("date_of_birth", "joined_on"):
        if name in data:
            raw = str(data[name] or "").strip()
            if not raw:
                changes[name] = None
            elif not DATE_RE.match(raw):
                errors[name] = "Enter a date."
            else:
                try:
                    value = date.fromisoformat(raw)
                except ValueError:
                    errors[name] = "Enter a real date."
                else:
                    if value > timezone.localdate():
                        errors[name] = "This date cannot be in the future."
                    else:
                        changes[name] = value
    if "licence_points" in data:
        try:
            points = int(str(data["licence_points"]).strip() or 0)
        except ValueError:
            points = -1
        if 0 <= points <= 12:
            changes["licence_points"] = points
        else:
            errors["licence_points"] = "Enter a number from 0 to 12."
    if "driving_since" in data:
        raw = str(data["driving_since"] or "").strip()
        m = re.match(r"^(\d{1,2})\s*/\s*(\d{2})$", raw)
        if not raw:
            changes["driving_since"] = ""
        elif m and 1 <= int(m.group(1)) <= 12:
            changes["driving_since"] = f"{int(m.group(1)):02d}/{m.group(2)}"
        else:
            errors["driving_since"] = "Use month and year, like 06/14."
    if "bank_account_number" in data:
        digits = re.sub(r"\D", "", str(data["bank_account_number"] or ""))
        if digits and not 6 <= len(digits) <= 10:
            errors["bank_account_number"] = "A UK account number has 8 digits."
        else:
            changes["bank_account_number"] = digits
    if "bank_sort_code" in data:
        digits = re.sub(r"\D", "", str(data["bank_sort_code"] or ""))
        if digits and len(digits) != 6:
            errors["bank_sort_code"] = "A sort code has 6 digits, like 20-45-77."
        else:
            changes["bank_sort_code"] = f"{digits[:2]}-{digits[2:4]}-{digits[4:]}" if digits else ""
    return changes, errors


@api_view(["GET", "PATCH"])
@permission_classes([IsDispatchStaff])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def profile(request, driver_id):
    driver = _driver(driver_id)
    if request.method == "PATCH":
        changes, errors = _clean(request.data, driver)
        photo = request.FILES.get("photo")
        if photo and (photo.size > MAX_PHOTO_BYTES or photo.content_type not in PHOTO_TYPES):
            errors["photo"] = "Upload a JPG, PNG or WebP photo of 5 MB or less."
        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)
        for name, value in changes.items():
            setattr(driver, name, value)
        if photo:
            if driver.photo:
                driver.photo.delete(save=False)
            driver.photo = photo
        elif str(request.data.get("remove_photo", "")).lower() in ("true", "1") and driver.photo:
            driver.photo.delete(save=False)
            driver.photo = ""
        driver.save()
    return Response(profile_payload(driver))


@api_view(["GET"])
@permission_classes([IsDispatchStaff])
def photo(request, driver_id):
    driver = _driver(driver_id)
    if not driver.photo:
        raise Http404
    kind = mimetypes.guess_type(driver.photo.name)[0] or "application/octet-stream"
    return FileResponse(driver.photo.open("rb"), content_type=kind)


def job_payload(b):
    return {"reference": b.reference, "scheduled_at": b.scheduled_at.isoformat(), "status": b.status,
            "status_label": b.get_status_display(), "pickup_address": b.pickup_address,
            "dropoff_address": b.dropoff_address, "passenger_name": b.passenger_name, "fare": float(b.fare)}


def _day(raw):
    raw = str(raw or "").strip()
    if not DATE_RE.match(raw):
        return None
    try:
        return date.fromisoformat(raw)
    except ValueError:
        return None


@api_view(["GET"])
@permission_classes([IsDispatchStaff])
def jobs(request, driver_id):
    """The driver's last five jobs, or every job between ``from`` and ``to`` when both dates are given."""
    driver = _driver(driver_id)
    mine = Booking.objects.filter(driver=driver).order_by("-scheduled_at")
    total = mine.count()
    start, end = _day(request.query_params.get("from")), _day(request.query_params.get("to"))
    if start and end:
        if start > end:
            return Response({"detail": "The From date must be on or before the To date."}, status=status.HTTP_400_BAD_REQUEST)
        tz = timezone.get_current_timezone()
        rows = list(mine.filter(scheduled_at__gte=timezone.make_aware(datetime.combine(start, time.min), tz),
                                scheduled_at__lte=timezone.make_aware(datetime.combine(end, time.max), tz))[:MAX_RANGE_ROWS])
        return Response({"mode": "range", "from": start, "to": end, "count": len(rows), "total": total,
                         "results": [job_payload(b) for b in rows]})
    rows = list(mine[:RECENT])
    return Response({"mode": "recent", "count": len(rows), "total": total, "results": [job_payload(b) for b in rows]})
