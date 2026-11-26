from django.urls import path
from drf_spectacular.views import SpectacularAPIView, SpectacularRedocView, SpectacularSwaggerView

from accounts import views as auth
from assistant import views as assistant
from bookings import views as portal
from ops import views as ops
from ops.resources import ResourceView
from partners import api as v1

urlpatterns = [
    # ── Sign-in and profile ──────────────────────────────────────────
    path("api/auth/captcha/", auth.captcha),
    path("api/auth/login/", auth.login),
    path("api/auth/signup/", auth.signup),
    path("api/auth/logout/", auth.logout),
    path("api/auth/forgot/request/", auth.forgot_request),
    path("api/auth/forgot/verify/", auth.forgot_verify),
    path("api/auth/me/", auth.me),
    path("api/auth/password/", auth.change_password),
    # ── Client booking portal ────────────────────────────────────────
    path("api/meta/", portal.meta),
    path("api/places/", portal.places),
    path("api/routes/plan/", portal.plan_route),
    path("api/bookings/", portal.bookings),
    path("api/bookings/<str:reference>/", portal.booking_detail),
    path("api/bookings/<str:reference>/cancel/", portal.booking_cancel),
    path("api/assistant/chat/", assistant.chat),
    # ── Dispatch dashboard ───────────────────────────────────────────
    path("api/dispatch/dashboard/", ops.dashboard),
    path("api/dispatch/bookings/", ops.bookings),
    path("api/dispatch/bookings/<str:reference>/", ops.booking_detail),
    path("api/dispatch/bookings/<str:reference>/candidates/", ops.booking_candidates),
    path("api/dispatch/bookings/<str:reference>/<str:action>/", ops.booking_action),
    path("api/dispatch/fleet/", ops.fleet),
    path("api/dispatch/clients/", ops.clients),
    path("api/dispatch/finance/report/", ops.finance_report),
    path("api/dispatch/finance/billable/", ops.billable),
    path("api/dispatch/finance/invoices/generate/", ops.generate_invoice),
    path("api/dispatch/finance/payment-links/", ops.payment_link_create),
    path("api/dispatch/compliance/tfl-summary/", ops.tfl_summary),
    path("api/dispatch/compliance/tfl-weekly/", ops.tfl_weekly),
    path("api/dispatch/open-api/usage/", ops.partner_usage),
    path("api/dispatch/open-api/partners/<int:pk>/keys/", ops.partner_key_create),
    path("api/dispatch/open-api/keys/<int:pk>/revoke/", ops.partner_key_revoke),
    path("api/dispatch/r/<str:name>/", ResourceView.as_view()),
    path("api/dispatch/r/<str:name>/<int:pk>/", ResourceView.as_view()),
    # ── Dispatch Open API v1 (subscription product) ──────────────────
    path("v1/plans", v1.PlansView.as_view()),
    path("v1/usage", v1.UsageView.as_view()),
    path("v1/places/autocomplete", v1.PlacesView.as_view()),
    path("v1/quotes", v1.QuoteView.as_view()),
    path("v1/bookings", v1.BookingsView.as_view()),
    path("v1/bookings/<str:reference>", v1.BookingView.as_view()),
    path("v1/bookings/<str:reference>/allocate", v1.AllocateView.as_view()),
    path("v1/bookings/<str:reference>/dispatch", v1.DispatchView.as_view()),
    path("v1/bookings/<str:reference>/cancel", v1.CancelView.as_view()),
    path("v1/bookings/<str:reference>/tracking", v1.TrackingView.as_view()),
    path("v1/drivers", v1.DriversView.as_view()),
    path("v1/drivers/<int:driver_id>", v1.DriverView.as_view()),
    path("v1/assistant/chat", v1.AssistantView.as_view()),
    # ── Open API documentation ───────────────────────────────────────
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema")),
    path("api/redoc/", SpectacularRedocView.as_view(url_name="schema")),
]  # Uploaded ID documents are deliberately not served over HTTP.
