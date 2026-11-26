"""WebSocket endpoints: live vehicle tracking for a passenger, and the dispatch live feed."""
import asyncio
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from rest_framework.authtoken.models import Token

from . import services
from .models import Booking


@database_sync_to_async
def user_for(scope):
    token = (parse_qs(scope["query_string"].decode()).get("token") or [""])[0]
    row = Token.objects.select_related("user").filter(key=token).first() if token else None
    return row.user if row and row.user.is_active else None


class TickingConsumer(AsyncJsonWebsocketConsumer):
    """Base class: authenticate, then push a fresh payload on a fixed interval."""
    interval = 1.0
    group = None
    ticker = None

    async def connect(self):
        self.user = await user_for(self.scope)
        if not self.user or not await self.allowed():
            await self.close(code=4403)
            return
        await self.accept()
        if self.group:
            await self.channel_layer.group_add(self.group, self.channel_name)
        self.ticker = asyncio.create_task(self.run())

    async def disconnect(self, code):
        if self.ticker:
            self.ticker.cancel()
        if self.group:
            await self.channel_layer.group_discard(self.group, self.channel_name)

    async def run(self):
        try:
            while True:
                payload = await self.tick()
                await self.send_json(payload)
                if payload.get("final"):
                    return
                await asyncio.sleep(self.interval)
        except asyncio.CancelledError:
            pass

    async def booking_event(self, event):
        await self.send_json({"type": "booking", "event": event["event"], "booking": event["booking"]})


class TrackingConsumer(TickingConsumer):
    """ws/track/<reference>/ — position, bearing and ETA for one booking, once a second."""

    @database_sync_to_async
    def allowed(self):
        self.reference = self.scope["url_route"]["kwargs"]["reference"].upper()
        booking = Booking.objects.filter(reference=self.reference).first()
        if not booking:
            return False
        self.group = f"track.{self.reference}"
        return self.user.is_dispatch_staff or booking.customer_id == self.user.id

    @database_sync_to_async
    def tick(self):
        booking = Booking.objects.select_related("driver", "vehicle").get(reference=self.reference)
        snap = services.snapshot(booking)
        return {"type": "position", **snap, "final": snap["status"] in ("completed", "cancelled")}


class DispatchConsumer(TickingConsumer):
    """ws/dispatch/ — fleet positions every two seconds, plus booking events as they happen."""
    interval = 2.0
    group = "dispatch"

    @database_sync_to_async
    def allowed(self):
        return self.user.is_dispatch_staff

    @database_sync_to_async
    def tick(self):
        return {"type": "fleet", "drivers": services.fleet_positions()}
