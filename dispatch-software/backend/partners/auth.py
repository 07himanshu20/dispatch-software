from django.core.cache import cache
from django.utils import timezone
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied, Throttled
from rest_framework.permissions import BasePermission

from .models import ApiKey, Partner, hash_key
from .usage import check_and_count


class PartnerPrincipal:
    """Stands in for request.user on Open API requests."""
    is_authenticated = True
    is_dispatch_staff = False

    def __init__(self, partner):
        self.partner = partner
        self.id = f"partner-{partner.id}"


class ApiKeyAuthentication(BaseAuthentication):
    header = "X-API-Key"

    def authenticate_header(self, request):
        return "ApiKey"

    def raw_key(self, request):
        return request.headers.get(self.header, "").strip()

    def authenticate(self, request):
        raw = self.raw_key(request)
        if not raw:
            raise AuthenticationFailed("Send your API key in the X-API-Key header.")
        digest = hash_key(raw)
        cache_key = f"apikey:{digest}"
        ids = cache.get(cache_key)
        if ids is None:
            key = ApiKey.objects.filter(key_hash=digest, revoked_at__isnull=True).first()
            if not key:
                raise AuthenticationFailed("Invalid or revoked API key.")
            ids = (key.id, key.partner_id)
            cache.set(cache_key, ids, 60)
            ApiKey.objects.filter(pk=key.id).update(last_used_at=timezone.now())
        partner = Partner.objects.select_related("plan").get(pk=ids[1])
        return PartnerPrincipal(partner), ids[0]


class InboundKeyAuthentication(ApiKeyAuthentication):
    """For webhooks: WhatsApp and email providers cannot add a header, so the key may ride in the URL (?key=)."""

    def raw_key(self, request):
        q = request.query_params
        return (super().raw_key(request) or q.get("key") or q.get("hub.verify_token") or "").strip()


class ActiveSubscription(BasePermission):
    """Rejects suspended subscribers, then meters the request against the plan."""

    def has_permission(self, request, view):
        partner = getattr(request.user, "partner", None)
        if partner is None:
            return False
        if partner.status == "suspended":
            raise PermissionDenied("This subscription is suspended. Contact your account manager.")
        allowed, reason, state = check_and_count(partner)
        request.quota = state
        if not allowed:
            if reason == "rate":
                raise Throttled(wait=state["retry_after"],
                                detail=f"Rate limit of {state['limit_minute']} requests per minute exceeded.")
            raise Throttled(detail=f"Monthly quota of {state['quota']} requests used. Upgrade your plan to continue.")
        return True


class ApiKeyScheme(OpenApiAuthenticationExtension):
    target_class = "partners.auth.ApiKeyAuthentication"
    match_subclasses = True
    name = "ApiKeyAuth"

    def get_security_definition(self, auto_schema):
        return {"type": "apiKey", "in": "header", "name": "X-API-Key",
                "description": "Subscription API key issued from the dispatch dashboard."}
