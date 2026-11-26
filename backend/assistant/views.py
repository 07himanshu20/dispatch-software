from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from bookings.models import Booking

from . import agent


@api_view(["POST", "DELETE"])
def chat(request):
    """Passenger chatbot. POST {message, reference?}; DELETE clears the conversation."""
    session = f"user:{request.user.id}"
    if request.method == "DELETE":
        agent.reset(session)
        return Response(status=status.HTTP_204_NO_CONTENT)
    message = (request.data.get("message") or "").strip()
    if not message:
        return Response({"detail": "Type a question first."}, status=status.HTTP_400_BAD_REQUEST)
    result = agent.chat(message, Booking.objects.filter(customer=request.user), session,
                        focus_reference=request.data.get("reference"))
    return Response(result)
