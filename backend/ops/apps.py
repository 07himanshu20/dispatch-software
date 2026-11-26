from django.apps import AppConfig, apps

OWN_APPS = {"accounts", "bookings", "ops", "partners"}


def _invalidate(sender, **kwargs):
    from config.cachekit import bump

    bump(sender._meta.model_name)


class OpsConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "ops"

    def ready(self):
        """Cache invalidation: any save or delete bumps that model's cache namespace."""
        from django.db.models.signals import post_delete, post_save

        for model in apps.get_models():
            if model._meta.app_label in OWN_APPS:
                uid = f"cache-invalidate-{model._meta.label_lower}"
                post_save.connect(_invalidate, sender=model, dispatch_uid=uid + "-save", weak=False)
                post_delete.connect(_invalidate, sender=model, dispatch_uid=uid + "-delete", weak=False)
