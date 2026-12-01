from django.urls import path

from accounts import views as auth
from assistant import views as assistant
from portal import internal, views as portal

urlpatterns = [
    # ── Sign-in, sign-up and profile (this app owns customer accounts) ─
    path("api/auth/captcha/", auth.captcha),
    path("api/auth/login/", auth.login),
    path("api/auth/signup/", auth.signup),
    path("api/auth/logout/", auth.logout),
    path("api/auth/forgot/request/", auth.forgot_request),
    path("api/auth/forgot/verify/", auth.forgot_verify),
    path("api/auth/me/", auth.me),
    path("api/auth/password/", auth.change_password),
    # ── Booking portal (answers come from the dispatch app over REST) ──
    path("api/meta/", portal.meta),
    path("api/places/", portal.places),
    path("api/routes/plan/", portal.plan_route),
    path("api/bookings/", portal.bookings),
    path("api/bookings/<str:reference>/", portal.booking_detail),
    path("api/bookings/<str:reference>/cancel/", portal.booking_cancel),
    # ── AI assistant ──────────────────────────────────────────────────
    path("api/assistant/chat/", assistant.chat),
    # ── Internal REST API: only the dispatch app may call these ────────
    path("internal/v1/events/", internal.events),
    path("internal/v1/assistant/chat/", internal.assistant_chat),
    path("internal/v1/customers/", internal.customers),
]  # Uploaded ID documents are deliberately not served over HTTP.
