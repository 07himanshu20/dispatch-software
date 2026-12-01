import hashlib
import secrets

from django.db import models


class Plan(models.Model):
    code = models.SlugField(unique=True)
    name = models.CharField(max_length=60)
    audience = models.CharField(max_length=160)
    price_monthly = models.DecimalField(max_digits=8, decimal_places=2)
    monthly_quota = models.PositiveIntegerField(help_text="API requests included per calendar month")
    rate_per_minute = models.PositiveIntegerField(default=60)
    features = models.JSONField(default=list, blank=True)
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort_order"]

    def __str__(self):
        return self.name


class Partner(models.Model):
    """A subscriber to the Open API: a chauffeur operator or a dispatch-software vendor."""
    KINDS = [("operator", "Chauffeur operator"), ("software_vendor", "Dispatch software vendor")]
    STATES = [("trial", "Trial"), ("active", "Active"), ("suspended", "Suspended")]

    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=16, choices=KINDS, default="operator")
    contact_name = models.CharField(max_length=120)
    email = models.EmailField()
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT, related_name="partners")
    status = models.CharField(max_length=10, choices=STATES, default="trial")
    webhook_url = models.URLField(blank=True)
    # The operator's own connection: WhatsApp/email messages pushed with its key land in this desk's inbox.
    is_house = models.BooleanField(default=False)
    created_on = models.DateField(auto_now_add=True)

    def __str__(self):
        return self.name


def hash_key(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


class ApiKey(models.Model):
    partner = models.ForeignKey(Partner, on_delete=models.CASCADE, related_name="keys")
    label = models.CharField(max_length=60, default="Default key")
    prefix = models.CharField(max_length=12, db_index=True)
    key_hash = models.CharField(max_length=64, unique=True)  # only the SHA-256 is stored
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return f"{self.prefix}…"

    @classmethod
    def issue(cls, partner, label="Default key", raw=None):
        """Create a key and return (instance, plaintext). The plaintext is shown once."""
        raw = raw or "mdk_live_" + secrets.token_urlsafe(30)
        return cls.objects.create(partner=partner, label=label, prefix=raw[:12], key_hash=hash_key(raw)), raw
