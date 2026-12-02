from django.urls import path
from drf_spectacular.views import SpectacularAPIView, SpectacularRedocView, SpectacularSwaggerView

from accounts import views as auth
from bookings import internal
from bookings import views as desk
from ops import driver_app, driver_profile, inbox
from ops import views as ops
from ops.resources import ResourceView
from partners import api as v1

urlpatterns = [
    # ── Staff sign-in and profile ────────────────────────────────────
    path("api/auth/captcha/", auth.captcha),
    path("api/auth/login/", auth.login),
    path("api/auth/logout/", auth.logout),
    path("api/auth/me/", auth.me),
    path("api/auth/password/", auth.change_password),
    # ── Booking-form helpers for the dispatch desk ───────────────────
    path("api/meta/", desk.meta),
    path("api/places/", desk.places),
    path("api/routes/plan/", desk.plan_route),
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
    path("api/dispatch/inbox/", inbox.inbox),
    path("api/dispatch/inbox/<int:pk>/", inbox.inbox_detail),
    path("api/dispatch/inbox/<int:pk>/parse/", inbox.inbox_parse),
    path("api/dispatch/inbox/<int:pk>/convert/", inbox.inbox_convert),
    path("api/dispatch/inbox/<int:pk>/dismiss/", inbox.inbox_dismiss),
    path("api/dispatch/drivers/<int:driver_id>/documents/", driver_app.staff_documents),
    path("api/dispatch/drivers/<int:driver_id>/pin/", driver_app.staff_pin),
    path("api/dispatch/drivers/<int:driver_id>/profile/", driver_profile.profile),
    path("api/dispatch/drivers/<int:driver_id>/photo/", driver_profile.photo),
    path("api/dispatch/drivers/<int:driver_id>/jobs/", driver_profile.jobs),
    path("api/dispatch/driver-documents/<int:pk>/", driver_app.staff_document),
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
    path("v1/inbound/messages", v1.InboundMessagesView.as_view()),
    # ── Driver phone app ─────────────────────────────────────────────
    path("api/driver/login/", driver_app.login),
    path("api/driver/me/", driver_app.me),
    path("api/driver/jobs/", driver_app.jobs),
    path("api/driver/jobs/<str:reference>/<str:action>/", driver_app.job_action),
    path("api/driver/status/", driver_app.duty),
    path("api/driver/documents/", driver_app.documents),
    path("api/driver/documents/<int:pk>/file/", driver_app.document_file),
    # ── Internal REST API: only the client booking app may call these ─
    path("internal/v1/meta/", internal.meta),
    path("internal/v1/places/", internal.places),
    path("internal/v1/routes/plan/", internal.plan_route),
    path("internal/v1/weather/", internal.weather),
    path("internal/v1/bookings/", internal.bookings),
    path("internal/v1/bookings/<str:reference>/", internal.booking_detail),
    path("internal/v1/bookings/<str:reference>/tracking/", internal.booking_tracking),
    path("internal/v1/bookings/<str:reference>/cancel/", internal.booking_cancel),
    path("internal/v1/events/", internal.events),
    # ── Open API documentation ───────────────────────────────────────
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema")),
    path("api/redoc/", SpectacularRedocView.as_view(url_name="schema")),
]  # Uploaded ID documents are deliberately not served over HTTP.
