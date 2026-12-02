"""Load demo data: staff and customer logins, fleet, bookings, finance, compliance, CRM and API subscribers.

    python manage.py seed_demo            # load once (skips if data exists)
    python manage.py seed_demo --reset    # wipe this app's tables and reload
"""
import random
from datetime import timedelta
from decimal import Decimal

from django.core.cache import cache
from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.utils import timezone

from accounts.models import User
from bookings import geo, services
from bookings.models import AMENITY_KEYS, Booking
from ops import models as m
from partners.models import ApiKey, Partner, Plan

CUSTOMER = ("demo@meridian.test", "Demo@12345")
STAFF = ("ops@meridian.test", "Dispatch@12345")

PLACES = [
    ("Heathrow Airport Terminal 5, Hounslow, London TW6", 51.4723, -0.4885),
    ("The Savoy, Strand, London WC2R 0EZ", 51.5103, -0.1205),
    ("One Canada Square, Canary Wharf, London E14 5AB", 51.5049, -0.0195),
    ("The Shard, 32 London Bridge Street, London SE1 9SG", 51.5045, -0.0865),
    ("Claridge's, Brook Street, Mayfair, London W1K 4HR", 51.5126, -0.1479),
    ("London City Airport, Royal Docks, London E16 2PX", 51.5048, 0.0495),
    ("Wembley Stadium, London HA9 0WS", 51.5560, -0.2796),
    ("St Pancras International, Euston Road, London N1C 4QP", 51.5308, -0.1238),
    ("Harrods, 87-135 Brompton Road, Knightsbridge, London SW1X 7XL", 51.4994, -0.1632),
    ("Gatwick Airport South Terminal, Crawley RH6 0NP", 51.1564, -0.1610),
    ("The O2, Peninsula Square, London SE10 0DX", 51.5030, 0.0032),
    ("Richmond Hill, Richmond, London TW10 6RW", 51.4520, -0.2990),
    ("All England Lawn Tennis Club, Church Road, Wimbledon SW19 5AE", 51.4343, -0.2145),
    ("Paddington Station, Praed Street, London W2 1HQ", 51.5154, -0.1755),
    ("Bank of England, Threadneedle Street, London EC2R 8AH", 51.5142, -0.0885),
    ("The Dorchester, 53 Park Lane, London W1K 1QA", 51.5072, -0.1524),
]
DRIVERS = ["James Whitmore", "Amara Okafor", "Daniel Kowalski", "Priya Raman", "Marcus Bennett", "Sofia Marchetti",
           "Tariq Hussain", "Eleanor Hughes", "Kwame Mensah", "Liam O'Connor", "Yusuf Demir", "Hannah Lindqvist",
           "Rafael Costa", "Mei Tanaka"]
FLEET = [("Mercedes-Benz", "E-Class", "executive", 3), ("Mercedes-Benz", "S-Class", "luxury", 3),
         ("Mercedes-Benz", "V-Class", "mpv", 7), ("Range Rover", "Autobiography", "suv", 4),
         ("BMW", "7 Series", "luxury", 3), ("BMW", "5 Series", "executive", 3), ("Audi", "A8 L", "luxury", 3)]
PASSENGERS = ["Oliver Grant", "Charlotte Reeves", "Henry Ashdown", "Isabella Moretti", "George Pemberton",
              "Amelia Sinclair", "Arjun Mehta", "Victoria Langley", "Sebastian Clarke", "Naomi Adeyemi",
              "Edward Fairfax", "Lucia Fernández"]
CORPORATES = [("Halcyon Capital Partners", "Rebecca Stone"), ("Northbridge Legal LLP", "Thomas Avery"),
              ("Aurelia Hotels Group", "Camille Laurent"), ("Sterling & Vance Media", "Jonah Whitfield"),
              ("Kestrel Aviation Services", "Ingrid Solberg")]


DRIVER_PIN = "2468"  # every demo driver signs in to the phone app with their mobile number and this PIN
INBOUND = [
    ("whatsapp", "Charlotte Hughes", "+44 7700 900412", "",
     "Hi, can I book a car for tomorrow morning please? Pick up from The Savoy, Strand at 7:15am going to Heathrow "
     "Terminal 5. 2 of us with 3 large suitcases. Flight is BA117. Thanks, Charlotte"),
    ("email", "James Whitfield", "james.whitfield@northbridge-capital.example", "Car for Friday - board dinner",
     "Good afternoon,\n\nPlease arrange a chauffeur for our chairman this Friday.\n\nPickup: 30 St Mary Axe, London EC3A 8BF\n"
     "Drop-off: The Dorchester, Park Lane, London\nTime: 18:30\nPassengers: 3\nAn S-Class if you have one. He prefers a quiet "
     "ride, no radio.\n\nPassenger: Sir Alan Reeve, mobile 07700 900388\n\nKind regards,\nJames Whitfield\nEA to the Chairman"),
    ("whatsapp", "Priya Nair", "+44 7700 900467", "",
     "Hello! Need an MPV from Gatwick North Terminal to Canary Wharf on 14 Dec, landing 16:40 on EK15. "
     "6 passengers, one child seat please. How much would that be?"),
    ("email", "Tom Becker", "tom.becker@example.com", "Airport run next week",
     "Hi team, could you take me from 221B Baker Street to London City Airport next Tuesday at 05:45? Just me and a cabin bag. "
     "My number is +44 7700 900431. Cheers, Tom"),
]


class Command(BaseCommand):
    help = "Load demo data for the client portal, the dispatch dashboard and the Open API."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="Delete existing data first")

    def handle(self, *args, reset=False, **opts):
        if reset:
            call_command("flush", interactive=False, verbosity=0)
            cache.clear()
        elif m.Driver.objects.exists():
            self.extras()  # newer demo pieces are topped up without touching what is already there
            self.stdout.write("Demo data already present. Use --reset to reload.")
            return
        self.rnd = random.Random(11)
        self.today = timezone.localdate()
        self.users()
        self.fleet()
        self.clients_and_bookings()
        self.finance()
        self.compliance()
        self.crm_and_helpdesk()
        cache.clear()
        api_key = self.open_api()
        self.extras()
        self.stdout.write(self.style.SUCCESS(
            f"\nDemo data loaded.\n  Client portal : {CUSTOMER[0]} / {CUSTOMER[1]}\n"
            f"  Dispatch desk : {STAFF[0]} / {STAFF[1]}\n  Open API key  : {api_key}\n"))

    def driver_profiles(self):
        """Sample values for the driver card. Only fills fields that are still empty."""
        import random
        from datetime import date

        companies = ["Addison Lee", "Uber Exec", "Bolt", "Green Tomato Cars", "Blacklane partner fleet", "Carey International",
                     "Tristar Worldwide", "Brunel Carriage", "Self-employed private hire"]
        for d in m.Driver.objects.filter(partner__isnull=True).order_by("id"):
            rnd = random.Random(7000 + d.id)  # same driver, same sample values on every run
            born = date(rnd.randint(1968, 1996), rnd.randint(1, 12), rnd.randint(1, 28))
            fill = {
                "date_of_birth": born,
                "dvla_code": "".join(rnd.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(8)),
                "driving_since": f"{rnd.randint(1, 12):02d}/{(born.year + rnd.randint(18, 22)) % 100:02d}",
                "previous_companies": ", ".join(rnd.sample(companies, rnd.randint(1, 2))),
                "call_sign": f"MC{100 + d.id:03d}",
                "bank_account_number": f"{rnd.randint(10000000, 99999999)}",
                "bank_sort_code": f"{rnd.randint(10, 99)}-{rnd.randint(10, 99)}-{rnd.randint(10, 99)}",
            }
            changed = [k for k, v in fill.items() if not getattr(d, k)]
            for k in changed:
                setattr(d, k, fill[k])
            if not d.joined_on:
                d.joined_on, changed = date(rnd.randint(2019, 2025), rnd.randint(1, 12), rnd.randint(1, 28)), [*changed, "joined_on"]
            if "date_of_birth" in changed:  # first fill only: a few drivers carry points or a past claim
                d.licence_points = rnd.choice([0, 0, 0, 0, 3, 3, 6])
                d.claim_last_5y = rnd.random() < 0.2
                changed += ["licence_points", "claim_last_5y"]
            if changed:
                d.save(update_fields=changed)

    def extras(self):
        """Driver app PINs and sample WhatsApp / email messages. Only adds what is missing."""
        from django.contrib.auth.hashers import make_password

        from partners.models import Partner, Plan

        hashed = make_password(DRIVER_PIN)
        m.Driver.objects.filter(partner__isnull=True, pin="").update(pin=hashed)
        self.driver_profiles()
        if not Partner.objects.filter(is_house=True).exists() and Plan.objects.exists():
            Partner.objects.create(name="Meridian Chauffeurs (this desk)", kind="operator", contact_name="Dispatch desk",
                                   email=STAFF[0], plan=Plan.objects.order_by("-sort_order").first(), status="active",
                                   is_house=True)
        if not m.InboundMessage.objects.exists():
            for channel, name, contact, subject, body in INBOUND:
                m.InboundMessage.objects.create(channel=channel, sender_name=name, sender_contact=contact,
                                                subject=subject, body=body)
        cache.clear()

    def day(self, back_min, back_max):
        return self.today - timedelta(days=self.rnd.randint(back_min, back_max))

    # ── People ────────────────────────────────────────────────────────
    def users(self):
        self.staff = User.objects.create_user("ops", STAFF[0], STAFF[1], first_name="Morgan", last_name="Ellis",
                                              role="admin", phone="+44 20 7946 0100")
        self.customer = User.objects.create_user("demo", CUSTOMER[0], CUSTOMER[1], first_name="Alex", last_name="Carter",
                                                 role="customer", phone="+44 7700 900123", id_type="passport",
                                                 id_number="P1234567", address="14 Wilton Crescent, London SW1X 8RN")
        self.customers = [self.customer]
        for i, name in enumerate(PASSENGERS[:7]):
            first, last = name.split(" ", 1)
            u = User.objects.create_user(f"{first.lower()}.{last.lower().replace(' ', '')}", f"{first.lower()}@example.com",
                                         None, first_name=first, last_name=last, role="customer",
                                         phone=f"+44 7700 9001{30 + i}", id_type=self.rnd.choice(["passport", "driving_licence", "govt_id"]),
                                         id_number=f"ID{self.rnd.randint(100000, 999999)}")
            User.objects.filter(pk=u.pk).update(date_joined=timezone.now() - timedelta(days=self.rnd.randint(20, 300)))
            self.customers.append(u)

    def fleet(self):
        self.drivers = []
        letters = "ABCDEFGHJKLMNOPRSTUVWXY"
        for i, name in enumerate(DRIVERS):
            make, model, cls, seats = FLEET[i % len(FLEET)]
            # A couple of documents close to (or past) expiry, so compliance alerts have something to show.
            phv = self.today + timedelta(days=[12, -4, 25][i] if i < 3 else self.rnd.randint(60, 340))
            pco = self.today + timedelta(days=[21, 8][i - 3] if 3 <= i < 5 else self.rnd.randint(90, 900))
            vehicle = m.Vehicle.objects.create(
                registration=f"L{self.rnd.choice(letters)}{self.rnd.choice(['23', '73', '24', '74', '25'])} "
                             f"{''.join(self.rnd.choices(letters, k=3))}",
                make=make, model=model, vehicle_class=cls, seats=seats, year=self.rnd.choice([2023, 2024, 2025]),
                colour=self.rnd.choice(["Black", "Black", "Obsidian Black", "Graphite Grey", "Midnight Blue"]),
                phv_licence_no=f"PHV{self.rnd.randint(100000, 999999)}", phv_expiry=phv,
                mot_expiry=self.today + timedelta(days=self.rnd.randint(40, 330)),
                insurance_expiry=self.today + timedelta(days=self.rnd.randint(35, 330)),
                status="maintenance" if i == 13 else "active")
            _, lat, lng = self.rnd.choice(PLACES[1:9])
            self.drivers.append(m.Driver.objects.create(
                name=name, phone=f"+44 7700 9002{i:02d}", email=f"{name.split()[0].lower()}@meridian.test",
                pco_licence_no=f"PCO{self.rnd.randint(100000, 999999)}", pco_expiry=pco,
                dvla_licence_no=f"{name.split()[-1][:5].upper():X<5}{self.rnd.randint(100000, 999999)}",
                dvla_expiry=self.today + timedelta(days=self.rnd.randint(400, 3000)),
                dbs_check_date=self.day(30, 700), rating=Decimal(str(round(self.rnd.uniform(4.55, 4.98), 2))),
                vehicle=vehicle, lat=lat + self.rnd.uniform(-0.012, 0.012), lng=lng + self.rnd.uniform(-0.018, 0.018),
                status="off_duty" if i in (11, 13) else "available", joined_on=self.day(120, 1500),
                languages=self.rnd.choice(["English", "English, French", "English, Arabic", "English, Hindi", "English, Spanish"])))

    # ── Bookings ──────────────────────────────────────────────────────
    def make_booking(self, when, status, customer=None, corporate=None, source="portal", name=None, kind="scheduled"):
        (pa, plat, plng), (da, dlat, dlng) = self.rnd.sample(PLACES, 2)
        dist = int(geo.haversine((plat, plng), (dlat, dlng)) * 1.35)
        duration = int(dist / 7.5)
        geometry, summary = [[plat, plng], [dlat, dlng]], "Fastest route"
        if status in ("pending", "allocated"):  # open jobs get a real road route for the maps
            road = geo.osrm_routes([(plat, plng), (dlat, dlng)], alternatives=False)[0]
            dist, duration, geometry = road["distance_m"], road["duration_s"], road["geometry"]
            summary = f"Fastest route · {road['summary']}"
        driver = self.rnd.choice([d for d in self.drivers if d.vehicle.status == "active"]) if status in ("completed", "allocated") else None
        cls = driver.vehicle.vehicle_class if driver else self.rnd.choice(["executive", "executive", "luxury", "suv", "mpv"])
        amenities = self.rnd.sample(sorted(AMENITY_KEYS - {"cigarettes"}), self.rnd.randint(0, 3))
        pet = self.rnd.random() < 0.08
        guests = self.rnd.randint(1, 3 if cls != "mpv" else 6)
        name = name or (customer.display_name if customer else self.rnd.choice(PASSENGERS))
        method = "account" if corporate else "card"
        b = Booking.objects.create(
            customer=customer, corporate=corporate, source=source, passenger_name=name,
            passenger_phone=customer.phone if customer else f"+44 7700 9003{self.rnd.randint(10, 99)}",
            passenger_email=customer.email if customer else f"{name.split()[0].lower()}@example.com",
            pickup_address=pa, pickup_lat=plat, pickup_lng=plng, dropoff_address=da, dropoff_lat=dlat, dropoff_lng=dlng,
            has_pet=pet, pet_details="Small dog" if pet else "", amenities=amenities, guests=guests, vehicle_class=cls,
            booking_type=kind, scheduled_at=when, route_summary=summary, route_geometry=geometry,
            distance_m=dist, duration_s=duration, fare=services.quote(dist, duration, cls, amenities, pet),
            payment_method=method, status=status, driver=driver, vehicle=driver.vehicle if driver else None,
            payment_status={"completed": "unpaid" if corporate else "paid"}.get(status, "unpaid"))
        stamps = {"created_at": when - timedelta(hours=self.rnd.randint(2, 72))}
        if status == "completed":
            start = when + timedelta(minutes=self.rnd.randint(-3, 9))
            stamps.update(allocated_at=when - timedelta(minutes=40), dispatched_at=when - timedelta(minutes=20),
                          arrived_at=when - timedelta(minutes=2), trip_started_at=start,
                          completed_at=start + timedelta(seconds=duration))
        elif status == "cancelled":
            stamps.update(cancelled_at=when - timedelta(hours=1), cancel_reason=self.rnd.choice(
                ["Plans changed", "Flight cancelled", "Booked by mistake", "Meeting rescheduled"]))
        elif status == "allocated":
            stamps["allocated_at"] = timezone.now() - timedelta(minutes=15)
        if status in ("pending", "allocated"):
            stamps["created_at"] = timezone.now() - timedelta(minutes=self.rnd.randint(5, 240))
        Booking.objects.filter(pk=b.pk).update(**stamps)
        return b

    def clients_and_bookings(self):
        self.corporates = [m.CorporateAccount.objects.create(
            name=name, contact_name=contact, email=f"accounts@{name.split()[0].lower()}.example",
            phone=f"+44 20 7946 0{self.rnd.randint(200, 899)}", billing_address=f"{self.rnd.randint(1, 90)} {self.rnd.choice(['Bishopsgate', 'Fleet Street', 'Berkeley Square', 'Cheapside'])}, London",
            credit_limit=self.rnd.choice([5000, 10000, 25000]), payment_terms_days=self.rnd.choice([14, 30, 30]),
            status="on_hold" if i == 4 else "active") for i, (name, contact) in enumerate(CORPORATES)]
        now = timezone.now()
        self.history = []
        for _ in range(170):
            when = now - timedelta(days=self.rnd.randint(0, 150), hours=self.rnd.randint(1, 22), minutes=self.rnd.choice([0, 15, 30, 45]))
            if when > now - timedelta(hours=2):
                when -= timedelta(hours=6)
            roll = self.rnd.random()
            corporate = self.rnd.choice(self.corporates[:4]) if roll < 0.3 else None
            customer = None if corporate or roll > 0.75 else self.rnd.choice(self.customers)
            source = "dispatch" if corporate else self.rnd.choices(["portal", "dispatch", "affiliate"], [6, 3, 1])[0]
            status = "cancelled" if self.rnd.random() < 0.09 else "completed"
            self.history.append(self.make_booking(when, status, customer, corporate, source))
        for i in range(4):  # a little history for the demo customer
            self.history.append(self.make_booking(now - timedelta(days=3 + i * 6, hours=i), "completed", self.customer))
        # Open work for the dispatch desk
        self.make_booking(now, "pending", self.customers[2], kind="now")
        self.make_booking(now, "pending", None, self.corporates[0], "dispatch", kind="now")
        self.make_booking(now + timedelta(hours=3), "pending", self.customers[3])
        self.make_booking(now + timedelta(hours=5, minutes=30), "pending", None, None, "dispatch")
        self.make_booking(now + timedelta(days=1, hours=2), "pending", self.customer)
        self.make_booking(now + timedelta(hours=2), "allocated", self.customers[4])
        self.make_booking(now + timedelta(days=1, hours=6), "allocated", None, self.corporates[1], "dispatch")

    # ── Finance ───────────────────────────────────────────────────────
    def finance(self):
        done = [b for b in self.history if b.status == "completed"]
        seq = 1
        for corp in self.corporates[:4]:
            jobs = sorted([b for b in done if b.corporate_id == corp.id], key=lambda b: b.scheduled_at)
            fresh = [b for b in jobs if b.scheduled_at.date() > self.today - timedelta(days=10)]  # left billable
            older = [b for b in jobs if b not in fresh]
            for i in range(0, len(older), 4):
                chunk = older[i:i + 4]
                issued = chunk[-1].scheduled_at.date() + timedelta(days=2)
                due = issued + timedelta(days=corp.payment_terms_days)
                age = (self.today - due).days
                status = "paid" if age > 25 or self.rnd.random() < 0.45 else "overdue" if age > 0 else "sent"
                subtotal = sum((b.fare for b in chunk), Decimal(0))
                vat = (subtotal * Decimal("0.2")).quantize(Decimal("0.01"))
                m.Invoice.objects.create(
                    number=f"INV-{issued.year}-{seq:04d}", client_name=corp.name, client_email=corp.email, corporate=corp,
                    lines=[{"reference": b.reference, "amount": float(b.fare),
                            "description": f"{b.scheduled_at:%d %b} · {b.pickup_address.split(',')[0]} → {b.dropoff_address.split(',')[0]}"}
                           for b in chunk],
                    subtotal=subtotal, vat=vat, total=subtotal + vat, status=status, issued_on=issued, due_on=due,
                    paid_on=due - timedelta(days=self.rnd.randint(1, 9)) if status == "paid" else None,
                    archived=status == "paid" and (self.today - issued).days > 60)
                Booking.objects.filter(pk__in=[b.pk for b in chunk]).update(payment_status="invoiced")
                seq += 1
        for b in self.rnd.sample(done, 9):
            created = min(self.today, b.scheduled_at.date() + timedelta(days=1))
            status = self.rnd.choice(["paid", "paid", "active", "expired"])
            m.PaymentLink.objects.create(
                booking=b, token=f"pl_{self.rnd.getrandbits(48):012x}", amount=b.fare, channel=self.rnd.choice(["email", "sms"]),
                sent_to=b.passenger_email, status=status, created_on=created, expires_on=created + timedelta(days=7),
                paid_on=created + timedelta(days=1) if status == "paid" else None)
        monday = self.today - timedelta(days=self.today.weekday())
        for week in range(1, 5):
            start, end = monday - timedelta(weeks=week), monday - timedelta(weeks=week) + timedelta(days=6)
            for d in self.drivers:
                jobs = [b for b in done if b.driver_id == d.id and start <= b.scheduled_at.date() <= end]
                if not jobs:
                    continue
                gross = sum((b.fare for b in jobs), Decimal(0))
                commission = (gross * d.commission_pct / 100).quantize(Decimal("0.01"))
                m.DriverPayout.objects.create(
                    driver=d, period_start=start, period_end=end, jobs=len(jobs), gross=gross, commission=commission,
                    net=gross - commission, status="paid" if week > 1 else self.rnd.choice(["pending", "approved"]),
                    paid_on=end + timedelta(days=4) if week > 1 else None)
        reasons = ["Driver arrived 25 minutes late", "Charged twice in error", "Journey cancelled by operator",
                   "Wrong vehicle class supplied", "Goodwill gesture after complaint", "Amenity not provided"]
        for i, b in enumerate(self.rnd.sample(done, 6)):
            asked = min(self.today, b.scheduled_at.date() + timedelta(days=self.rnd.randint(1, 4)))
            status = ["processed", "processed", "approved", "requested", "rejected", "processed"][i]
            m.Refund.objects.create(
                booking=b, customer_name=b.passenger_name, reason=reasons[i], status=status, requested_on=asked,
                amount=(b.fare * Decimal(self.rnd.choice(["0.25", "0.5", "1"]))).quantize(Decimal("0.01")),
                method=self.rnd.choice(["card", "card", "credit_note"]),
                processed_on=min(self.today, asked + timedelta(days=3)) if status == "processed" else None)
        partners = [("Thames Valley Executive Cars", "Reading & Berkshire"), ("Albion Chauffeur Network", "Manchester & North West"),
                    ("Caledonia Prestige", "Edinburgh & Glasgow"), ("Solent Private Hire", "Southampton & South Coast"),
                    ("Midlands Elite Travel", "Birmingham & Midlands")]
        self.affiliates = [m.Affiliate.objects.create(
            name=n, contact_name=self.rnd.choice(PASSENGERS), email=f"jobs@{n.split()[0].lower()}.example",
            phone=f"+44 1{self.rnd.randint(100, 999)} 555 0{self.rnd.randint(100, 199)}", coverage_area=area,
            commission_pct=self.rnd.choice([8, 10, 12, 15]), rating=Decimal(str(round(self.rnd.uniform(4.2, 4.9), 2))),
            status="paused" if i == 4 else "active") for i, (n, area) in enumerate(partners)]
        for b in [x for x in self.history if x.source == "affiliate"][:8] + self.rnd.sample(done, 6):
            received = b.source == "affiliate"
            m.AffiliateJob.objects.create(
                booking=b, affiliate=self.rnd.choice(self.affiliates[:4]), direction="received" if received else "sent",
                agreed_price=(b.fare * Decimal("0.88")).quantize(Decimal("0.01")),
                status="completed" if b.status == "completed" else "declined", created_on=b.scheduled_at.date() - timedelta(days=1),
                note="" if received else self.rnd.choice(["Out of area", "No vehicle available", "Airport transfer overflow"]))
        open_job = Booking.objects.filter(status="pending").order_by("-scheduled_at").first()
        m.AffiliateJob.objects.create(booking=open_job, affiliate=self.affiliates[0], direction="sent", status="offered",
                                      agreed_price=(open_job.fare * Decimal("0.9")).quantize(Decimal("0.01")),
                                      created_on=self.today, note="Offered to cover peak demand")

    # ── Compliance ────────────────────────────────────────────────────
    def compliance(self):
        done = [b for b in self.history if b.status == "completed"]
        failures = [("late_arrival", "Chauffeur arrived after the booked pickup time due to a road closure.", 22, "Unplanned closure on the A4", "Passenger called ahead; partial refund issued"),
                    ("vehicle_breakdown", "Vehicle warning light on approach; replacement car dispatched.", 18, "Tyre pressure sensor fault", "Vehicle taken off road and inspected"),
                    ("no_show", "Driver went to the wrong terminal and missed the passenger.", 0, "Terminal changed after allocation", "Controller briefing on flight checks"),
                    ("wrong_vehicle", "Saloon supplied where an MPV was booked.", 0, "Allocation override not checked", "Allocation rule tightened"),
                    ("late_arrival", "Pickup delayed by motorway congestion.", 14, "M25 incident", "Earlier dispatch buffer for airport runs"),
                    ("driver_conduct", "Passenger reported the chauffeur took a personal call while driving.", 0, "", ""),
                    ("late_arrival", "Chauffeur delayed leaving previous job.", 11, "Back-to-back jobs too tight", "Minimum gap between jobs raised")]
        for i, (cat, desc, late, cause, action) in enumerate(failures):
            b = self.rnd.choice(done)
            m.ServiceFailure.objects.create(
                booking=b, occurred_on=b.scheduled_at.date(), category=cat, description=desc, minutes_late=late,
                root_cause=cause, action_taken=action, status="closed" if action and i < 5 else "investigating" if cause else "open",
                reported_to_tfl=i < 4)
        complaints = [("driver", "Chauffeur was curt when asked to change the route.", "resolved", "Apology issued and chauffeur briefed"),
                      ("punctuality", "Car arrived 20 minutes late for an airport transfer.", "resolved", "25% refund and apology"),
                      ("billing", "Charged for waiting time that was not incurred.", "investigating", ""),
                      ("vehicle", "Interior was not clean at pickup.", "resolved", "Vehicle valeted; credit note sent"),
                      ("safety", "Passenger felt the chauffeur was driving too fast on the motorway.", "escalated", ""),
                      ("punctuality", "Return journey chauffeur could not be found at arrivals.", "open", ""),
                      ("other", "Requested amenities were missing from the car.", "open", "")]
        for i, (cat, desc, status, resolution) in enumerate(complaints):
            b = self.rnd.choice(done)
            received = min(self.today, b.scheduled_at.date() + timedelta(days=self.rnd.randint(0, 3)))
            m.Complaint.objects.create(
                reference=f"CMP-{1041 + i}", booking=b, complainant=b.passenger_name, contact=b.passenger_email, category=cat,
                description=desc, received_on=received, status=status, resolution=resolution,
                resolved_on=min(self.today, received + timedelta(days=4)) if status == "resolved" else None)
        items = [("Black leather laptop bag", "Contains a 14-inch laptop and charger", "returned"),
                 ("iPhone in a blue case", "Screen locked; found on the rear seat", "held"),
                 ("Umbrella", "Navy, wooden handle", "held"), ("Reading glasses", "Tortoiseshell frame in a grey case", "claimed"),
                 ("Child's soft toy rabbit", "Grey, well loved", "returned"), ("Cashmere scarf", "Camel colour", "disposed")]
        for i, (item, desc, status) in enumerate(items):
            b = self.rnd.choice(done)
            found = b.scheduled_at.date()
            m.LostProperty.objects.create(
                reference=f"LP-{2207 + i}", booking=b, item=item, description=desc, found_on=found,
                found_by=b.driver.name if b.driver else "", status=status,
                claimant=b.passenger_name if status in ("claimed", "returned") else "",
                returned_on=min(self.today, found + timedelta(days=5)) if status == "returned" else None)
        staff = [("Morgan Ellis", "operations_manager"), ("Sasha Petrov", "controller"), ("Dev Kapoor", "controller"),
                 ("Imogen Blake", "dispatcher"), ("Callum Reid", "dispatcher"), ("Fatima Noor", "customer_service"),
                 ("Grace Oyelaran", "accounts"), ("Peter Lang", "dispatcher")]
        for i, (name, role) in enumerate(staff):
            left = i == 7
            m.StaffMember.objects.create(
                name=name, role=role, email=f"{name.split()[0].lower()}@meridian.test", start_date=self.day(200, 1800),
                end_date=self.day(10, 60) if left else None, dbs_check_date=self.day(30, 900),
                training_completed=i != 4, tfl_notified=i != 3, status="left" if left else "active")

    # ── CRM and help desk ─────────────────────────────────────────────
    def crm_and_helpdesk(self):
        leads = [("Hugo Brandt", "Vantage Private Equity", "referral", "quoted", 18000), ("Leila Haddad", "Opaline Events", "event", "contacted", 9500),
                 ("Marcus Adeyinka", "Crestline Pharma", "website", "new", 24000), ("Sophie Wren", "", "website", "new", 1200),
                 ("Dmitri Volkov", "Baltic Shipping UK", "cold_call", "contacted", 15000), ("Anita Desai", "Lotus Wealth", "referral", "won", 30000),
                 ("Tom Gallagher", "Emerald Film Studios", "partner", "quoted", 42000), ("Nora Jensen", "Fjord Architects", "website", "lost", 6000),
                 ("Rashid Al-Farsi", "Gulf Embassy Services", "referral", "won", 55000), ("Bea Collins", "", "event", "contacted", 800)]
        actions = ["Send corporate rate card", "Follow-up call", "Arrange account opening", "Demo of booking portal", "Send proposal"]
        for name, company, source, stage, value in leads:
            m.Lead.objects.create(
                name=name, company=company, source=source, stage=stage, estimated_value=value, owner=self.rnd.choice(["Morgan Ellis", "Fatima Noor"]),
                email=f"{name.split()[0].lower()}@{(company or 'mail').split()[0].lower()}.example", phone=f"+44 7700 9004{self.rnd.randint(10, 99)}",
                next_action="" if stage in ("won", "lost") else self.rnd.choice(actions),
                next_action_on=None if stage in ("won", "lost") else self.today + timedelta(days=self.rnd.randint(-2, 12)))
        comments = ["Immaculate car and a very courteous chauffeur.", "On time and smooth. Would book again.", "Great service, the Wi-Fi was a nice touch.",
                    "Chauffeur was early and helped with luggage.", "Good journey but the car was a little warm.", "Late by ten minutes, otherwise fine.",
                    "Perfect airport transfer.", "Lovely vehicle, slightly abrupt pickup call.", "Flawless from booking to drop-off.", "Driver took a longer route than expected."]
        done = [b for b in self.history if b.status == "completed"]
        for i, comment in enumerate(comments):
            b = self.rnd.choice(done)
            m.Feedback.objects.create(booking=b, customer_name=b.passenger_name, comment=comment, rating=[5, 5, 5, 5, 4, 3, 5, 4, 5, 3][i],
                                      channel=self.rnd.choice(["app", "app", "email", "phone"]), received_on=min(self.today, b.scheduled_at.date() + timedelta(days=1)))
        tickets = [("Receipt not received for last week's journey", "billing", "normal", "open"),
                   ("Need to add a second passenger to tomorrow's booking", "booking", "high", "open"),
                   ("Cannot upload ID document on signup", "technical", "normal", "pending"),
                   ("Request for a regular Monday airport transfer", "booking", "low", "pending"),
                   ("Driver app showing the wrong pickup pin", "driver", "urgent", "open"),
                   ("Change of billing address for corporate account", "account", "normal", "resolved"),
                   ("Refund still not showing on card", "billing", "high", "resolved")]
        for i, (subject, category, priority, status) in enumerate(tickets):
            who = self.rnd.choice(PASSENGERS)
            t = m.Ticket.objects.create(
                reference=f"HD-{5120 + i}", subject=subject, requester=who, requester_email=f"{who.split()[0].lower()}@example.com",
                category=category, priority=priority, status=status, assigned_to=self.rnd.choice(["Fatima Noor", "Imogen Blake", ""]),
                description=f"{subject}. Please could someone look into this and get back to me.",
                replies=[] if status == "open" else [{"author": "Fatima Noor", "text": "Thanks for getting in touch — we are looking into this now.",
                                                      "at": (timezone.now() - timedelta(hours=self.rnd.randint(3, 40))).isoformat()}])
            when = timezone.now() - timedelta(hours=self.rnd.randint(1, 90))
            m.Ticket.objects.filter(pk=t.pk).update(created_at=when - timedelta(hours=5), updated_at=when)

    # ── Open API subscribers ──────────────────────────────────────────
    def open_api(self):
        plans = [
            Plan.objects.create(code="starter", name="Starter", price_monthly=149, monthly_quota=10000, rate_per_minute=60, sort_order=1,
                                audience="Independent chauffeur operators with up to 15 vehicles",
                                features=["Bookings, quotes and address search", "Automatic driver allocation", "Live tracking", "Email support"]),
            Plan.objects.create(code="professional", name="Professional", price_monthly=499, monthly_quota=100000, rate_per_minute=300, sort_order=2,
                                audience="Established operators and regional fleets",
                                features=["Everything in Starter", "AI passenger assistant", "Free-text route preferences", "Priority support"]),
            Plan.objects.create(code="platform", name="Platform", price_monthly=1899, monthly_quota=1000000, rate_per_minute=1200, sort_order=3,
                                audience="Dispatch-software vendors embedding the API for many operators",
                                features=["Everything in Professional", "Multiple API keys", "Volume pricing", "Dedicated account manager and SLA"]),
        ]
        rows = [("Kingsway Chauffeur Group", "operator", "Helena Marsh", plans[1], "active"),
                ("DispatchPro Software Ltd", "software_vendor", "Aaron Fitzgerald", plans[2], "active"),
                ("Harbour Lane Cars", "operator", "Miriam Cole", plans[0], "trial"),
                ("RouteNest Technologies", "software_vendor", "Karan Bhatia", plans[1], "suspended")]
        demo_key = None
        for i, (name, kind, contact, plan, status) in enumerate(rows):
            p = Partner.objects.create(name=name, kind=kind, contact_name=contact, plan=plan, status=status,
                                       email=f"api@{name.split()[0].lower()}.example")
            _, raw = ApiKey.issue(p, "Production")
            if i == 0:
                demo_key = raw
                for j, (label, lat, lng) in enumerate(PLACES[1:4]):
                    v = m.Vehicle.objects.create(partner=p, registration=f"KW2{j} API", make="Mercedes-Benz", model=["E-Class", "V-Class", "S-Class"][j],
                                                 vehicle_class=["executive", "mpv", "luxury"][j], seats=[3, 7, 3][j])
                    m.Driver.objects.create(partner=p, name=["Owen Price", "Zara Malik", "Felix Brandt"][j], phone=f"+44 7700 9005{j:02d}",
                                            vehicle=v, lat=lat, lng=lng, pco_licence_no=f"PCO88{j}123")
            # Seeded request counts so the usage charts are not empty on first run.
            base = {"active": plan.monthly_quota // 60, "trial": 40, "suspended": 0}[status]
            total = 0
            for back in range(14):
                n = int(base * self.rnd.uniform(0.5, 1.3))
                day = self.today - timedelta(days=back)
                cache.set(f"usage:{p.id}:d:{day:%Y%m%d}", n, 40 * 86400)
                total += n if day.month == self.today.month else 0
            cache.set(f"usage:{p.id}:m:{self.today:%Y%m}", total, 40 * 86400)
        return demo_key
