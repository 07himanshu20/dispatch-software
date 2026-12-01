"""WebSocket endpoint for the dispatch dashboard: fleet positions and booking events, live."""
import asyncio
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from rest_framework.authtoken.models import Token

from . import services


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

    async def inbox_event(self, event):
        await self.send_json({"type": "inbox", "message": event["message"], "unread": event["unread"]})

    async def booking_event(self, event):
        await self.send_json({"type": "booking", "event": event["event"], "booking": event["booking"]})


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
