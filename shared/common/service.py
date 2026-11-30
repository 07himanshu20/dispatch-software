"""The REST link between the two apps (client booking <-> dispatch software).

Both apps talk to each other only through small JSON-over-HTTP endpoints under
``/internal/v1/``. This module holds both halves of that link:

* outbound: ``call()`` (wait for the answer), ``notify()`` (fire-and-forget event)
* inbound:  ``IsPeerService`` (a DRF permission that checks the shared secret)

Every request carries ``Authorization: Bearer <SERVICE_TOKEN>``. The same secret
is configured in both apps, so only the sister app can use these endpoints.
"""
import logging
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests
from django.conf import settings
from rest_framework.permissions import BasePermission
from rest_framework.response import Response

log = logging.getLogger(__name__)
_local = threading.local()
_events = ThreadPoolExecutor(max_workers=2, thread_name_prefix="peer-event")


class PeerUnavailable(Exception):
    """The other app could not be reached (down, asleep or misconfigured)."""


def _session():
    if not hasattr(_local, "session"):  # one keep-alive connection pool per thread
        _local.session = requests.Session()
    return _local.session


def call(method, path, *, params=None, json=None, timeout=(5, 60)):
    """Send one request to the other app. Returns ``(status_code, data)``.

    4xx answers are returned, not raised: they are normal replies such as
    "not found" or "this field is invalid". Only "could not reach the other
    app" (network failure or a 5xx) raises ``PeerUnavailable``.
    """
    if not settings.PEER_API_URL or not settings.SERVICE_TOKEN:
        raise PeerUnavailable("PEER_API_URL / SERVICE_TOKEN are not configured")
    try:
        res = _session().request(method, settings.PEER_API_URL + path, params=params, json=json, timeout=timeout,
                                 headers={"Authorization": f"Bearer {settings.SERVICE_TOKEN}"})
    except requests.RequestException as exc:
        raise PeerUnavailable(str(exc)) from exc
    if res.status_code >= 500:
        raise PeerUnavailable(f"{method} {path} answered {res.status_code}")
    try:
        data = res.json() if res.content else None
    except ValueError as exc:
        raise PeerUnavailable(f"{method} {path} did not answer with JSON") from exc
    return res.status_code, data


def forward(method, path, **kwargs):
    """``call()`` wrapped as a DRF response: pass the other app's answer straight through."""
    try:
        status, data = call(method, path, **kwargs)
    except PeerUnavailable as exc:
        log.warning("peer unavailable: %s", exc)
        return Response({"detail": settings.PEER_DOWN_MESSAGE}, status=503)
    return Response(data, status=status)


def _deliver(path, payload):
    for attempt in range(3):
        try:
            status, _ = call("POST", path, json=payload, timeout=(3, 10))
            if status < 400:
                return
            log.warning("event %s rejected with %s", payload.get("type"), status)
            return
        except PeerUnavailable as exc:
            if attempt == 2:
                log.warning("event %s not delivered: %s", payload.get("type"), exc)
            else:
                time.sleep(1 + attempt * 2)


def notify(payload, path="/internal/v1/events/"):
    """Tell the other app something happened. Never blocks and never raises."""
    if settings.PEER_API_URL and settings.SERVICE_TOKEN:
        _events.submit(_deliver, path, payload)


class IsPeerService(BasePermission):
    """Allow only requests that carry the shared service secret."""
    message = "This endpoint is only for the sister service."

    def has_permission(self, request, view):
        expected = settings.SERVICE_TOKEN
        scheme, _, given = request.headers.get("Authorization", "").partition(" ")
        return bool(expected) and scheme == "Bearer" and secrets.compare_digest(given.strip(), expected)
