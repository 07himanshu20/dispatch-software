"""Internal REST API for the dispatch app.

* ``events``         — dispatch tells us a booking changed; we push it to the passenger's screen.
* ``assistant_chat`` — dispatch asks our AI assistant a question on behalf of an Open API subscriber.

Every request must carry the shared service secret (see shared/common/service.py).
"""
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from assistant import agent
from common.service import IsPeerService

from .dispatch import Rides

NOTICES = {
    "allocated": "A chauffeur has been assigned to booking {ref}.",
    "dispatched": "Your chauffeur is on the way for booking {ref}.",
    "arrived": "Your chauffeur has arrived for booking {ref}.",
    "on_trip": "Your journey {ref} has started.",
    "completed": "Journey {ref} is complete. Thank you for travelling with us.",
    "cancelled": "Booking {ref} was cancelled.",
}


def peer_api(*methods):
    """An endpoint only the sister app may call (no user login; shared secret instead)."""
    def wrap(fn):
        fn.authentication_classes = []
        fn.permission_classes = [IsPeerService]
        return api_view(list(methods))(fn)
    return wrap


@peer_api("POST")
def events(request):
    kind, _, event = str(request.data.get("type", "")).partition(".")
    booking, customer_id = request.data.get("booking"), request.data.get("customer_id")
    if kind != "booking" or not isinstance(booking, dict) or not customer_id:
        return Response({"detail": "Unknown event."}, status=status.HTTP_400_BAD_REQUEST)
    reference = booking.get("reference", "")
    message = {"type": "booking.event", "event": event, "booking": booking,
               "notice": NOTICES.get(event, "").format(ref=reference)}
    send = async_to_sync(get_channel_layer().group_send)
    send(f"customer.{int(customer_id)}", message)  # the passenger's open portal pages
    send(f"track.{reference}", message)             # anyone watching this ride's live map
    return Response({"received": request.data["type"]})


@peer_api("POST")
def assistant_chat(request):
    d = request.data
    message, session, scope = (d.get("message") or "").strip(), d.get("session"), d.get("scope") or {}
    if not message or not session or not scope.get("partner_id"):
        return Response({"detail": "message, session and scope.partner_id are required."},
                        status=status.HTTP_400_BAD_REQUEST)
    rides = Rides(partner_id=scope["partner_id"], only=scope.get("only"))
    return Response(agent.chat(message, rides, str(session), focus_reference=d.get("reference")))
