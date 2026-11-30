from django.apps import AppConfig


def _customer_saved(sender, instance, created, **kwargs):
    """Tell the dispatch app (over REST) that a customer account was created or changed."""
    from common import service

    if instance.role == sender.Role.CUSTOMER:
        service.notify({"type": "customer.created" if created else "customer.updated", "customer_id": instance.pk})


class PortalConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "portal"

    def ready(self):
        from django.db.models.signals import post_save

        from accounts.models import User

        post_save.connect(_customer_saved, sender=User, dispatch_uid="portal-customer-saved", weak=False)
