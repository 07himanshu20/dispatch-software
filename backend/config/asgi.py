import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django_asgi = get_asgi_application()

from channels.routing import ProtocolTypeRouter, URLRouter  # noqa: E402
from django.urls import path  # noqa: E402

from bookings.consumers import DispatchConsumer, TrackingConsumer  # noqa: E402

application = ProtocolTypeRouter({
    "http": django_asgi,
    "websocket": URLRouter([
        path("ws/track/<str:reference>/", TrackingConsumer.as_asgi()),
        path("ws/dispatch/", DispatchConsumer.as_asgi()),
    ]),
})
