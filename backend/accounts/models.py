from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    class Role(models.TextChoices):
        CUSTOMER = "customer", "Customer"
        DISPATCHER = "dispatcher", "Dispatcher"
        ADMIN = "admin", "Administrator"

    class IdType(models.TextChoices):
        DRIVING_LICENCE = "driving_licence", "Driving licence"
        PASSPORT = "passport", "Passport"
        GOVT_ID = "govt_id", "Government ID"

    email = models.EmailField(unique=True)
    phone = models.CharField(max_length=32, blank=True)
    role = models.CharField(max_length=16, choices=Role.choices, default=Role.CUSTOMER)
    id_type = models.CharField(max_length=20, choices=IdType.choices, blank=True)
    id_number = models.CharField(max_length=64, blank=True)
    id_document = models.FileField(upload_to="id_proofs/", blank=True)
    address = models.CharField(max_length=255, blank=True)

    @property
    def is_dispatch_staff(self):
        return self.role in (self.Role.DISPATCHER, self.Role.ADMIN)

    @property
    def display_name(self):
        return self.get_full_name() or self.username

    def __str__(self):
        return self.display_name
