from rest_framework.permissions import BasePermission


class IsDispatchStaff(BasePermission):
    message = "Dispatch staff access only."

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and getattr(user, "is_dispatch_staff", False))
