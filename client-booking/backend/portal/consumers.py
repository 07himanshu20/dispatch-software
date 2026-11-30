"""WebSocket endpoints for the passenger.

* ``ws/track/<reference>/`` — the car's position once a second (asked from the dispatch app over REST).
* ``ws/me/``                — booking events for the signed-in passenger, pushed the moment
                              the dispatch app reports them.
"""
import asyncio
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from rest_framework.authtoken.models import Token

from common.service import PeerUnavailable

from .dispatch import Rides


@database_sync_to_async
def user_for(scope):
    token = (parse_qs(scope["query_string"].decode()).get("token") or [""])[0]
    row = Token.objects.select_related("user").filter(key=token).first() if token else None
    return row.user if row and row.user.is_active else None


class PassengerConsumer(AsyncJsonWebsocketConsumer):
    group = None

    async def connect(self):
        self.user = await user_for(self.scope)
        if not self.user or not await self.allowed():
            await self.close(code=4403)
            return
        await self.accept()
        await self.channel_layer.group_add(self.group, self.channel_name)
        await self.opened()

    async def allowed(self):
        return True

    async def opened(self):
        pass

    async def disconnect(self, code):
        if self.group:
            await self.channel_layer.group_discard(self.group, self.channel_name)

    async def booking_event(self, event):
        await self.send_json({"type": "booking", "event": event["event"], "booking": event["booking"],
                              "notice": event.get("notice", "")})


class AccountConsumer(PassengerConsumer):
    """ws/me/ — everything that happens to this passenger's bookings."""

    async def allowed(self):
        self.group = f"customer.{self.user.id}"
        return True


class TrackingConsumer(PassengerConsumer):
    """ws/track/<reference>/ — position, bearing and ETA for one booking, once a second."""
    interval = 1.0
    ticker = None

    async def allowed(self):
        self.reference = self.scope["url_route"]["kwargs"]["reference"].upper()
        self.rides = Rides.of_customer(self.user)
        self.group = f"track.{self.reference}"
        try:  # the dispatch app answers "not found" for a booking that is not this passenger's
            return await asyncio.to_thread(self.rides.tracking, self.reference) is not None
        except PeerUnavailable:
            return False

    async def opened(self):
        self.ticker = asyncio.create_task(self.run())

    async def disconnect(self, code):
        if self.ticker:
            self.ticker.cancel()
        await super().disconnect(code)

    async def run(self):
        try:
            while True:
                try:
                    snap = await asyncio.to_thread(self.rides.tracking, self.reference)
                except PeerUnavailable:
                    snap = None  # dispatch is briefly unreachable: keep the socket and try again
                if snap:
                    final = snap["status"] in ("completed", "cancelled")
                    await self.send_json({"type": "position", **snap, "final": final})
                    if final:
                        return
                await asyncio.sleep(self.interval)
        except asyncio.CancelledError:
            pass
