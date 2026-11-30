"""Sign-in, sign-up and profile endpoints. Shared by both apps; each app routes the ones it needs."""
import random
import secrets

from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers, status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from .models import User

CAPTCHA_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MAX_ID_BYTES = 5 * 1024 * 1024
ALLOWED_ID_TYPES = {"application/pdf", "image/jpeg", "image/png", "image/webp"}


def user_payload(user):
    return {"id": user.id, "username": user.username, "email": user.email, "phone": user.phone,
            "first_name": user.first_name, "last_name": user.last_name, "name": user.display_name,
            "role": user.role, "id_type": user.id_type, "id_type_label": user.get_id_type_display() if user.id_type else "",
            "id_number": user.id_number, "has_id_document": bool(user.id_document), "address": user.address,
            "joined": user.date_joined.date().isoformat()}


def session_payload(user):
    token, _ = Token.objects.get_or_create(user=user)
    return {"token": token.key, "user": user_payload(user)}


def fail(message, code=status.HTTP_400_BAD_REQUEST, field=None):
    return Response({"detail": message, **({"field": field} if field else {})}, status=code)


def too_many(bucket, limit, window):
    """Fixed-window attempt limiter in Redis. True once ``limit`` is exceeded."""
    key = f"attempts:{bucket}"
    if cache.add(key, 1, window):
        return False
    try:
        return cache.incr(key) > limit
    except ValueError:
        return False


# ── Captcha ───────────────────────────────────────────────────────────
def _captcha_svg(text):
    rnd = random.SystemRandom()
    parts = ['<svg xmlns="http://www.w3.org/2000/svg" width="170" height="56" viewBox="0 0 170 56">',
             '<rect width="170" height="56" rx="8" fill="#f1f4f9"/>']
    for _ in range(6):
        parts.append(f'<line x1="{rnd.randint(0, 170)}" y1="{rnd.randint(0, 56)}" x2="{rnd.randint(0, 170)}" '
                     f'y2="{rnd.randint(0, 56)}" stroke="#9aa7bd" stroke-width="1.2" opacity="0.7"/>')
    for i, ch in enumerate(text):
        x, y, rot = 18 + i * 29 + rnd.randint(-3, 3), 37 + rnd.randint(-5, 5), rnd.randint(-22, 22)
        parts.append(f'<text x="{x}" y="{y}" font-family="Georgia, serif" font-size="27" font-weight="700" '
                     f'fill="#0f1d3a" transform="rotate({rot} {x} {y})">{ch}</text>')
    for _ in range(26):
        parts.append(f'<circle cx="{rnd.randint(0, 170)}" cy="{rnd.randint(0, 56)}" r="1.1" fill="#64748b"/>')
    parts.append("</svg>")
    return "".join(parts)


@api_view(["GET"])
@permission_classes([AllowAny])
def captcha(request):
    text = "".join(secrets.choice(CAPTCHA_ALPHABET) for _ in range(5))
    captcha_id = secrets.token_urlsafe(18)
    cache.set(f"captcha:{captcha_id}", text, 300)
    return Response({"id": captcha_id, "svg": _captcha_svg(text)})


def captcha_ok(captcha_id, answer):
    key = f"captcha:{captcha_id}"
    expected = cache.get(key)
    cache.delete(key)  # single use, right or wrong
    return bool(expected) and expected == (answer or "").strip().upper()


# ── Login / signup ────────────────────────────────────────────────────
@api_view(["POST"])
@permission_classes([AllowAny])
def login(request):
    email = (request.data.get("email") or "").strip().lower()
    password = request.data.get("password") or ""
    if not captcha_ok(request.data.get("captcha_id"), request.data.get("captcha_answer")):
        return fail("The captcha did not match. Please try the new one.", field="captcha")
    if too_many(f"login:{email}", 8, 300):
        return fail("Too many attempts. Please wait a few minutes and try again.", status.HTTP_429_TOO_MANY_REQUESTS)
    user = User.objects.filter(email__iexact=email, is_active=True).first()
    if not user or not user.check_password(password):
        return fail("Email or password is incorrect.", status.HTTP_401_UNAUTHORIZED)
    # Each app only signs in its own kind of account (settings.PORTAL is "client" or "dispatch").
    if settings.PORTAL == "dispatch" and not user.is_dispatch_staff:
        return fail("This account does not have dispatch access.", status.HTTP_403_FORBIDDEN)
    if settings.PORTAL == "client" and user.role != User.Role.CUSTOMER:
        return fail("This is a staff account. Please sign in on the dispatch dashboard.", status.HTTP_403_FORBIDDEN)
    return Response(session_payload(user))


class SignupSerializer(serializers.Serializer):
    username = serializers.RegexField(r"^[\w.@+-]{3,30}$", error_messages={"invalid": "Use 3-30 letters, numbers or . _ -"})
    password = serializers.CharField(min_length=8, max_length=128)
    email = serializers.EmailField()
    phone = serializers.RegexField(r"^\+?[0-9 ()\-]{7,20}$", error_messages={"invalid": "Enter a valid phone number."})
    full_name = serializers.CharField(max_length=120, required=False, allow_blank=True)
    id_type = serializers.ChoiceField(choices=User.IdType.choices)
    id_number = serializers.CharField(max_length=64)
    id_document = serializers.FileField(required=False, allow_null=True)

    def validate_username(self, value):
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("That username is taken.")
        return value

    def validate_email(self, value):
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value.lower()

    def validate_password(self, value):
        try:
            validate_password(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.messages) from exc
        return value

    def validate_id_document(self, value):
        if value:
            if value.size > MAX_ID_BYTES:
                raise serializers.ValidationError("The file must be 5 MB or smaller.")
            if value.content_type not in ALLOWED_ID_TYPES:
                raise serializers.ValidationError("Upload a PDF, JPG, PNG or WebP file.")
        return value


@api_view(["POST"])
@permission_classes([AllowAny])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def signup(request):
    form = SignupSerializer(data=request.data)
    form.is_valid(raise_exception=True)
    d = form.validated_data
    first, _, last = d.get("full_name", "").strip().partition(" ")
    user = User(username=d["username"], email=d["email"], phone=d["phone"], first_name=first, last_name=last,
                id_type=d["id_type"], id_number=d["id_number"], role=User.Role.CUSTOMER)
    user.set_password(d["password"])
    if d.get("id_document"):
        user.id_document = d["id_document"]
    user.save()
    return Response(session_payload(user), status=status.HTTP_201_CREATED)


@api_view(["POST"])
def logout(request):
    Token.objects.filter(user=request.user).delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


# ── Forgot password: two-factor code (demo delivery) ──────────────────
def _mask_phone(phone):
    digits = phone.strip()
    return ("•" * max(0, len(digits) - 3) + digits[-3:]) if digits else "your registered mobile"


@api_view(["POST"])
@permission_classes([AllowAny])
def forgot_request(request):
    email = (request.data.get("email") or "").strip().lower()
    if too_many(f"forgot:{email}", 5, 600):
        return fail("Too many requests. Please wait a few minutes.", status.HTTP_429_TOO_MANY_REQUESTS)
    user = User.objects.filter(email__iexact=email, is_active=True).first()
    if not user:
        return fail("No account was found with that email.", status.HTTP_404_NOT_FOUND)
    code = f"{secrets.randbelow(1_000_000):06d}"
    cache.set(f"reset:{email}", {"code": code, "tries": 0}, 600)
    # DEMO: a real deployment sends this code by SMS/email and never returns it in the response.
    return Response({"sent_to": _mask_phone(user.phone), "expires_in": 600, "demo_code": code})


@api_view(["POST"])
@permission_classes([AllowAny])
def forgot_verify(request):
    email = (request.data.get("email") or "").strip().lower()
    code = (request.data.get("code") or "").strip()
    new_password = request.data.get("new_password") or ""
    entry = cache.get(f"reset:{email}")
    if not entry:
        return fail("The code has expired. Please request a new one.")
    if entry["tries"] >= 5:
        cache.delete(f"reset:{email}")
        return fail("Too many wrong codes. Please request a new one.", status.HTTP_429_TOO_MANY_REQUESTS)
    if not secrets.compare_digest(entry["code"], code):
        entry["tries"] += 1
        cache.set(f"reset:{email}", entry, 600)
        return fail("That code is not correct.", field="code")
    user = User.objects.filter(email__iexact=email, is_active=True).first()
    if not user:
        return fail("No account was found with that email.", status.HTTP_404_NOT_FOUND)
    try:
        validate_password(new_password, user)
    except DjangoValidationError as exc:
        return fail(" ".join(exc.messages), field="new_password")
    user.set_password(new_password)
    user.save(update_fields=["password"])
    Token.objects.filter(user=user).delete()  # sign out existing sessions
    cache.delete(f"reset:{email}")
    return Response({"detail": "Password updated. You can sign in now."})


# ── Profile ───────────────────────────────────────────────────────────
@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def me(request):
    user = request.user
    if request.method == "PATCH":
        data = request.data
        if "full_name" in data:
            user.first_name, _, user.last_name = str(data["full_name"]).strip()[:120].partition(" ")
        for field, limit in (("phone", 32), ("address", 255), ("id_number", 64)):
            if field in data:
                setattr(user, field, str(data[field]).strip()[:limit])
        if data.get("id_type") in User.IdType.values:
            user.id_type = data["id_type"]
        doc = request.FILES.get("id_document")
        if doc:
            if doc.size > MAX_ID_BYTES or doc.content_type not in ALLOWED_ID_TYPES:
                return fail("Upload a PDF, JPG, PNG or WebP file of 5 MB or less.", field="id_document")
            user.id_document = doc
        user.save()
    return Response(user_payload(user))


@api_view(["POST"])
def change_password(request):
    user = request.user
    if not user.check_password(request.data.get("current_password") or ""):
        return fail("Your current password is incorrect.", field="current_password")
    new_password = request.data.get("new_password") or ""
    try:
        validate_password(new_password, user)
    except DjangoValidationError as exc:
        return fail(" ".join(exc.messages), field="new_password")
    user.set_password(new_password)
    user.save(update_fields=["password"])
    Token.objects.filter(user=user).delete()
    return Response(session_payload(user))
