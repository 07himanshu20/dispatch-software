"""Everything this app knows about rides comes from the dispatch app, through here.

``Rides`` is a small client for the dispatch app's internal REST API
(dispatch-software/backend/bookings/internal.py). It is always created for one
owner — a signed-in passenger, or an Open API subscriber's single booking — and
that owner is sent with every request, so one passenger can never be shown
another passenger's rides.
"""
from common import service

OPEN_STATUSES = ("pending", "allocated", "en_route", "arrived", "on_trip")
BASE = "/internal/v1"


class Rides:
    def __init__(self, **owner):
        self.owner = {k: v for k, v in owner.items() if v not in (None, "")}

    @classmethod
    def of_customer(cls, user):
        return cls(customer_id=user.id)

    def _params(self, extra=None):
        return {**self.owner, **(extra or {})}

    def _get(self, path, **extra):
        """Data on success, None when the dispatch app says 'not found'. Raises PeerUnavailable."""
        status, data = service.call("GET", BASE + path, params=self._params(extra))
        return data if status == 200 else None

    # ── Plain data, for the assistant's tools ─────────────────────────
    def list(self):
        return (self._get("/bookings/") or {}).get("results", [])

    def get(self, reference):
        """{"booking": ..., "tracking": ...} or None."""
        return self._get(f"/bookings/{reference}/")

    def tracking(self, reference, near=False):
        return self._get(f"/bookings/{reference}/tracking/", **({"near": 1} if near else {}))

    def current(self, reference=""):
        """The booking a question is about: the named one, else the next open one, else the latest."""
        if reference:
            found = self.get(reference.strip().upper())
            return found and found["booking"]
        rows = self.list()
        open_rows = sorted((b for b in rows if b["status"] in OPEN_STATUSES), key=lambda b: b["scheduled_at"])
        latest = sorted(rows, key=lambda b: b["created_at"], reverse=True)
        return (open_rows or latest or [None])[0]

    # ── Pass-through answers, for this app's own REST endpoints ───────
    def forward(self, method, path, json=None, **extra):
        return service.forward(method, BASE + path, params=self._params(extra), json=json)


def weather(**where):
    """Weather at lat/lng or at a named place. Returns (data, error_message)."""
    status, data = service.call("GET", BASE + "/weather/", params=where, timeout=(5, 20))
    return (data, None) if status == 200 else (None, (data or {}).get("detail", "The weather service is unavailable right now."))
