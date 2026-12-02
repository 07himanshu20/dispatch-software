from django.db import models


def choices(*values):
    return [(v, v.replace("_", " ").capitalize()) for v in values]


class Vehicle(models.Model):
    partner = models.ForeignKey("partners.Partner", null=True, blank=True, on_delete=models.CASCADE, related_name="vehicles")
    registration = models.CharField(max_length=12, unique=True)
    make = models.CharField(max_length=40)
    model = models.CharField(max_length=40)
    colour = models.CharField(max_length=24, default="Black")
    vehicle_class = models.CharField(max_length=12, default="executive")
    seats = models.PositiveSmallIntegerField(default=3)
    year = models.PositiveSmallIntegerField(default=2024)
    phv_licence_no = models.CharField(max_length=20, blank=True)
    phv_expiry = models.DateField(null=True, blank=True)
    mot_expiry = models.DateField(null=True, blank=True)
    insurance_expiry = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=14, choices=choices("active", "maintenance", "off_road"), default="active")

    def __str__(self):
        return f"{self.colour} {self.make} {self.model} ({self.registration})"


class Driver(models.Model):
    partner = models.ForeignKey("partners.Partner", null=True, blank=True, on_delete=models.CASCADE, related_name="drivers")
    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=32)
    email = models.EmailField(blank=True)
    pco_licence_no = models.CharField(max_length=20, blank=True)
    pco_expiry = models.DateField(null=True, blank=True)
    dvla_licence_no = models.CharField(max_length=24, blank=True)
    dvla_expiry = models.DateField(null=True, blank=True)
    dbs_check_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=12, choices=choices("available", "on_job", "off_duty", "suspended"), default="available")
    rating = models.DecimalField(max_digits=3, decimal_places=2, default=4.8)
    vehicle = models.ForeignKey(Vehicle, null=True, blank=True, on_delete=models.SET_NULL, related_name="drivers")
    lat = models.FloatField(default=51.5074)
    lng = models.FloatField(default=-0.1278)
    commission_pct = models.DecimalField(max_digits=5, decimal_places=2, default=20)
    languages = models.CharField(max_length=120, default="English")
    joined_on = models.DateField(null=True, blank=True)
    pin = models.CharField(max_length=128, blank=True)  # hashed sign-in PIN for the driver phone app
    # Driver profile card (office only)
    photo = models.FileField(upload_to="driver_photos/", blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    dvla_code = models.CharField(max_length=24, blank=True)  # DVLA "share driving licence" check code
    licence_points = models.PositiveSmallIntegerField(default=0)
    claim_last_5y = models.BooleanField(default=False)
    refused_cover = models.BooleanField(default=False)
    non_motoring_conviction = models.BooleanField(default=False)
    driving_since = models.CharField(max_length=5, blank=True)  # MM/YY
    previous_companies = models.CharField(max_length=255, blank=True)
    call_sign = models.CharField(max_length=20, blank=True)  # Driver ID / call sign
    bank_account_number = models.CharField(max_length=20, blank=True)
    bank_sort_code = models.CharField(max_length=10, blank=True)
    last_login_at = models.DateTimeField(null=True, blank=True)  # last sign-in to the driver phone app

    def __str__(self):
        return self.name


class DriverDocument(models.Model):
    """A scanned licence, badge, insurance certificate... attached to a driver."""
    KINDS = [("pco_licence", "PCO licence"), ("driving_licence", "Driving licence"), ("dbs", "DBS certificate"),
             ("insurance", "Insurance certificate"), ("mot", "MOT certificate"), ("phv_licence", "PHV vehicle licence"),
             ("proof_of_address", "Proof of address"), ("other", "Other"),
             # The four document slots on the driver card
             ("driver_pco", "Driver PCO"), ("driver_pco_1", "Driver PCO 1"), ("driver_ttt", "Driver TTT doc"),
             ("driver_test_card1", "Driver Test Doc Card1")]
    CARD_SLOTS = ("driver_pco", "driver_pco_1", "driver_ttt", "driver_test_card1")

    driver = models.ForeignKey(Driver, on_delete=models.CASCADE, related_name="documents")
    kind = models.CharField(max_length=20, choices=KINDS, default="other")
    file = models.FileField(upload_to="driver_docs/%Y/%m/")
    original_name = models.CharField(max_length=160, blank=True)
    expires_on = models.DateField(null=True, blank=True)
    note = models.CharField(max_length=200, blank=True)
    uploaded_by = models.CharField(max_length=12, default="dispatch")  # dispatch / driver
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-uploaded_at"]

    def __str__(self):
        return f"{self.get_kind_display()} · {self.driver}"


class InboundMessage(models.Model):
    """A booking request that arrived by WhatsApp or email, waiting for the operator to review it."""
    CHANNELS = [("whatsapp", "WhatsApp"), ("email", "Email")]
    STATES = [("new", "New"), ("converted", "Converted"), ("dismissed", "Dismissed")]

    partner = models.ForeignKey("partners.Partner", null=True, blank=True, on_delete=models.CASCADE, related_name="inbound_messages")
    channel = models.CharField(max_length=10, choices=CHANNELS, default="whatsapp")
    sender_name = models.CharField(max_length=120, blank=True)
    sender_contact = models.CharField(max_length=160, blank=True)  # phone number or email address
    subject = models.CharField(max_length=200, blank=True)
    body = models.TextField()
    external_id = models.CharField(max_length=120, blank=True, db_index=True)  # provider's message id, to drop repeats
    received_at = models.DateTimeField(auto_now_add=True, db_index=True)
    status = models.CharField(max_length=10, choices=STATES, default="new", db_index=True)
    parsed = models.JSONField(null=True, blank=True)
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL, related_name="inbound_messages")
    handled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-received_at"]

    def __str__(self):
        return f"{self.get_channel_display()} from {self.sender_name or self.sender_contact}"


class CorporateAccount(models.Model):
    name = models.CharField(max_length=120)
    contact_name = models.CharField(max_length=120)
    email = models.EmailField()
    phone = models.CharField(max_length=32, blank=True)
    billing_address = models.CharField(max_length=255, blank=True)
    credit_limit = models.DecimalField(max_digits=10, decimal_places=2, default=5000)
    payment_terms_days = models.PositiveSmallIntegerField(default=30)
    status = models.CharField(max_length=12, choices=choices("active", "on_hold", "closed"), default="active")
    created_on = models.DateField(auto_now_add=True)

    def __str__(self):
        return self.name


class Lead(models.Model):
    name = models.CharField(max_length=120)
    company = models.CharField(max_length=120, blank=True)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=32, blank=True)
    source = models.CharField(max_length=14, choices=choices("website", "referral", "event", "cold_call", "partner"), default="website")
    stage = models.CharField(max_length=12, choices=choices("new", "contacted", "quoted", "won", "lost"), default="new")
    estimated_value = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    owner = models.CharField(max_length=80, blank=True)
    next_action = models.CharField(max_length=200, blank=True)
    next_action_on = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)
    created_on = models.DateField(auto_now_add=True)

    def __str__(self):
        return self.name


class Feedback(models.Model):
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL)
    customer_name = models.CharField(max_length=120)
    rating = models.PositiveSmallIntegerField(default=5)
    comment = models.TextField(blank=True)
    channel = models.CharField(max_length=12, choices=choices("app", "email", "phone"), default="app")
    received_on = models.DateField()

    def __str__(self):
        return f"{self.customer_name} · {self.rating}/5"


class Invoice(models.Model):
    number = models.CharField(max_length=20, unique=True)
    client_name = models.CharField(max_length=120)
    client_email = models.EmailField(blank=True)
    corporate = models.ForeignKey(CorporateAccount, null=True, blank=True, on_delete=models.SET_NULL, related_name="invoices")
    lines = models.JSONField(default=list, blank=True)  # [{reference, description, amount}]
    subtotal = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    vat = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    total = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    status = models.CharField(max_length=10, choices=choices("draft", "sent", "paid", "overdue", "void"), default="draft")
    issued_on = models.DateField()
    due_on = models.DateField()
    paid_on = models.DateField(null=True, blank=True)
    archived = models.BooleanField(default=False)
    notes = models.CharField(max_length=255, blank=True)

    def __str__(self):
        return self.number


class PaymentLink(models.Model):
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL)
    token = models.CharField(max_length=24, unique=True)
    amount = models.DecimalField(max_digits=9, decimal_places=2)
    sent_to = models.CharField(max_length=120)
    channel = models.CharField(max_length=8, choices=choices("email", "sms"), default="email")
    status = models.CharField(max_length=10, choices=choices("active", "paid", "expired"), default="active")
    created_on = models.DateField()
    expires_on = models.DateField()
    paid_on = models.DateField(null=True, blank=True)

    def __str__(self):
        return self.token


class DriverPayout(models.Model):
    driver = models.ForeignKey(Driver, on_delete=models.CASCADE, related_name="payouts")
    period_start = models.DateField()
    period_end = models.DateField()
    jobs = models.PositiveIntegerField(default=0)
    gross = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    commission = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    net = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    status = models.CharField(max_length=10, choices=choices("pending", "approved", "paid"), default="pending")
    paid_on = models.DateField(null=True, blank=True)

    def __str__(self):
        return f"{self.driver} {self.period_start:%d %b}"


class Refund(models.Model):
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL)
    customer_name = models.CharField(max_length=120)
    amount = models.DecimalField(max_digits=9, decimal_places=2)
    reason = models.CharField(max_length=200)
    method = models.CharField(max_length=14, choices=choices("card", "bank_transfer", "credit_note"), default="card")
    status = models.CharField(max_length=10, choices=choices("requested", "approved", "processed", "rejected"), default="requested")
    requested_on = models.DateField()
    processed_on = models.DateField(null=True, blank=True)

    def __str__(self):
        return f"Refund {self.amount}"


class Affiliate(models.Model):
    name = models.CharField(max_length=120)
    contact_name = models.CharField(max_length=120)
    email = models.EmailField()
    phone = models.CharField(max_length=32, blank=True)
    coverage_area = models.CharField(max_length=120)
    commission_pct = models.DecimalField(max_digits=5, decimal_places=2, default=10)
    rating = models.DecimalField(max_digits=3, decimal_places=2, default=4.5)
    status = models.CharField(max_length=10, choices=choices("active", "paused", "ended"), default="active")

    def __str__(self):
        return self.name


class AffiliateJob(models.Model):
    """A booking shared with (sent) or taken from (received) a partner operator."""
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.CASCADE, related_name="shares")
    affiliate = models.ForeignKey(Affiliate, on_delete=models.CASCADE, related_name="jobs")
    direction = models.CharField(max_length=8, choices=choices("sent", "received"), default="sent")
    agreed_price = models.DecimalField(max_digits=9, decimal_places=2, default=0)
    status = models.CharField(max_length=10, choices=choices("offered", "accepted", "declined", "completed"), default="offered")
    note = models.CharField(max_length=200, blank=True)
    created_on = models.DateField()

    def __str__(self):
        return f"{self.direction} · {self.affiliate}"


class ServiceFailure(models.Model):
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL)
    occurred_on = models.DateField()
    category = models.CharField(max_length=20, choices=choices(
        "late_arrival", "no_show", "vehicle_breakdown", "wrong_vehicle", "driver_conduct", "other"))
    description = models.TextField()
    minutes_late = models.PositiveSmallIntegerField(default=0)
    root_cause = models.CharField(max_length=200, blank=True)
    action_taken = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=14, choices=choices("open", "investigating", "closed"), default="open")
    reported_to_tfl = models.BooleanField(default=False)

    def __str__(self):
        return f"{self.category} {self.occurred_on}"


class Complaint(models.Model):
    reference = models.CharField(max_length=14, unique=True)
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL)
    complainant = models.CharField(max_length=120)
    contact = models.CharField(max_length=120, blank=True)
    category = models.CharField(max_length=16, choices=choices("driver", "vehicle", "punctuality", "billing", "safety", "other"))
    description = models.TextField()
    received_on = models.DateField()
    status = models.CharField(max_length=14, choices=choices("open", "investigating", "resolved", "escalated"), default="open")
    resolution = models.CharField(max_length=255, blank=True)
    resolved_on = models.DateField(null=True, blank=True)

    def __str__(self):
        return self.reference


class LostProperty(models.Model):
    reference = models.CharField(max_length=14, unique=True)
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL)
    item = models.CharField(max_length=120)
    description = models.CharField(max_length=255, blank=True)
    found_on = models.DateField()
    found_by = models.CharField(max_length=120, blank=True)
    stored_at = models.CharField(max_length=120, default="Operating centre safe")
    status = models.CharField(max_length=10, choices=choices("held", "claimed", "returned", "disposed"), default="held")
    claimant = models.CharField(max_length=120, blank=True)
    returned_on = models.DateField(null=True, blank=True)

    def __str__(self):
        return self.reference


class StaffMember(models.Model):
    """TfL staff register: everyone who takes bookings or dispatches vehicles."""
    name = models.CharField(max_length=120)
    role = models.CharField(max_length=20, choices=choices("controller", "dispatcher", "operations_manager", "accounts", "customer_service"))
    email = models.EmailField(blank=True)
    start_date = models.DateField()
    end_date = models.DateField(null=True, blank=True)
    dbs_check_date = models.DateField(null=True, blank=True)
    right_to_work_checked = models.BooleanField(default=True)
    training_completed = models.BooleanField(default=True)
    tfl_notified = models.BooleanField(default=True)
    status = models.CharField(max_length=8, choices=choices("active", "left"), default="active")

    def __str__(self):
        return self.name


class Ticket(models.Model):
    reference = models.CharField(max_length=14, unique=True)
    subject = models.CharField(max_length=160)
    requester = models.CharField(max_length=120)
    requester_email = models.EmailField(blank=True)
    category = models.CharField(max_length=12, choices=choices("booking", "billing", "driver", "technical", "account"), default="booking")
    priority = models.CharField(max_length=8, choices=choices("low", "normal", "high", "urgent"), default="normal")
    status = models.CharField(max_length=10, choices=choices("open", "pending", "resolved"), default="open")
    description = models.TextField()
    assigned_to = models.CharField(max_length=80, blank=True)
    replies = models.JSONField(default=list, blank=True)  # [{author, text, at}]
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.reference
