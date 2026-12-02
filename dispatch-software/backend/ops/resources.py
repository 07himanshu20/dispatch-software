"""One generic CRUD endpoint for the many list screens of the dispatch dashboard.

GET    /api/dispatch/r/<name>/?q=&<field>=<value>   cached list (invalidated on any write to the model)
POST   /api/dispatch/r/<name>/                      create
PATCH  /api/dispatch/r/<name>/<id>/                 update
DELETE /api/dispatch/r/<name>/<id>/                 delete
"""
from dataclasses import dataclass, field

from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.permissions import IsDispatchStaff
from config.cachekit import cached, digest
from partners.models import ApiKey, Partner, Plan

from . import models as m


@dataclass
class Resource:
    model: type
    search: tuple = ()
    order: tuple = ("-id",)
    exclude: tuple = ()
    base_filter: dict = field(default_factory=dict)
    writable: bool = True


RESOURCES = {
    "drivers": Resource(m.Driver, ("name", "phone", "pco_licence_no", "email"), ("name",), exclude=("pin", "photo", "bank_account_number", "bank_sort_code", "last_login_at"), base_filter={"partner__isnull": True}),
    "vehicles": Resource(m.Vehicle, ("registration", "make", "model", "phv_licence_no"), ("registration",), base_filter={"partner__isnull": True}),
    "corporate-accounts": Resource(m.CorporateAccount, ("name", "contact_name", "email")),
    "leads": Resource(m.Lead, ("name", "company", "email", "owner")),
    "feedback": Resource(m.Feedback, ("customer_name", "comment"), ("-received_on",)),
    "invoices": Resource(m.Invoice, ("number", "client_name", "client_email"), ("-issued_on", "-id")),
    "payment-links": Resource(m.PaymentLink, ("token", "sent_to"), ("-created_on",)),
    "driver-payouts": Resource(m.DriverPayout, ("driver__name",), ("-period_end", "driver__name")),
    "refunds": Resource(m.Refund, ("customer_name", "reason"), ("-requested_on",)),
    "affiliates": Resource(m.Affiliate, ("name", "contact_name", "coverage_area")),
    "affiliate-jobs": Resource(m.AffiliateJob, ("affiliate__name", "booking__reference", "note"), ("-created_on", "-id")),
    "service-failures": Resource(m.ServiceFailure, ("description", "root_cause"), ("-occurred_on",)),
    "complaints": Resource(m.Complaint, ("reference", "complainant", "description"), ("-received_on",)),
    "lost-property": Resource(m.LostProperty, ("reference", "item", "description", "claimant"), ("-found_on",)),
    "staff": Resource(m.StaffMember, ("name", "email"), ("name",)),
    "tickets": Resource(m.Ticket, ("reference", "subject", "requester"), ("-updated_at",)),
    "plans": Resource(Plan, ("name",), ("sort_order",)),
    "partners": Resource(Partner, ("name", "contact_name", "email")),
    "api-keys": Resource(ApiKey, ("label", "prefix", "partner__name"), ("-created_at",), exclude=("key_hash",), writable=False),
}

_serializers = {}


def serializer_for(resource):
    model = resource.model
    if model in _serializers:
        return _serializers[model]
    relations = [f.name for f in model._meta.fields if f.is_relation]
    choice_fields = [f.name for f in model._meta.fields if f.choices]

    class Meta:
        pass

    Meta.model = model
    if resource.exclude:
        Meta.exclude = list(resource.exclude)
    else:
        Meta.fields = "__all__"

    def to_representation(self, obj):
        data = serializers.ModelSerializer.to_representation(self, obj)
        for name in relations:
            related = getattr(obj, name)
            data[f"{name}_label"] = str(related) if related is not None else ""
        for name in choice_fields:
            data[f"{name}_label"] = getattr(obj, f"get_{name}_display")()
        return data

    cls = type(f"{model.__name__}ResourceSerializer", (serializers.ModelSerializer,),
               {"Meta": Meta, "to_representation": to_representation})
    _serializers[model] = cls
    return cls


class ResourceView(APIView):
    permission_classes = [IsDispatchStaff]

    def resource(self, name):
        if name not in RESOURCES:
            from django.http import Http404
            raise Http404
        return RESOURCES[name]

    def queryset(self, res):
        relations = [f.name for f in res.model._meta.fields if f.is_relation]
        return res.model.objects.filter(**res.base_filter).select_related(*relations).order_by(*res.order)

    def get(self, request, name, pk=None):
        res = self.resource(name)
        ser = serializer_for(res)
        if pk is not None:
            return Response(ser(get_object_or_404(self.queryset(res), pk=pk)).data)
        params = {k: v for k, v in request.query_params.items() if v != ""}
        # Rows embed labels of related records, so those models invalidate the list too.
        ns = (res.model._meta.model_name,
              *sorted({f.related_model._meta.model_name for f in res.model._meta.fields if f.is_relation}))

        def load():
            qs = self.queryset(res)
            concrete = {f.name for f in res.model._meta.fields} - set(res.exclude)
            for key, value in params.items():
                if key in concrete:
                    qs = qs.filter(**{key: {"true": True, "false": False}.get(value, value)})
            term = params.get("q")
            if term and res.search:
                cond = Q()
                for f in res.search:
                    cond |= Q(**{f"{f}__icontains": term})
                qs = qs.filter(cond)
            return ser(qs[:500], many=True).data

        rows = cached(ns, digest("res", name, sorted(params.items())), 120, load)
        return Response({"results": rows, "count": len(rows)})

    def post(self, request, name):
        res = self.resource(name)
        if not res.writable:
            return Response({"detail": "Read-only resource."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)
        ser = serializer_for(res)(data=request.data)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response(ser.data, status=status.HTTP_201_CREATED)

    def patch(self, request, name, pk):
        res = self.resource(name)
        if not res.writable:
            return Response({"detail": "Read-only resource."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)
        obj = get_object_or_404(self.queryset(res), pk=pk)
        ser = serializer_for(res)(obj, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response(ser.data)

    def delete(self, request, name, pk):
        res = self.resource(name)
        if not res.writable:
            return Response({"detail": "Read-only resource."}, status=status.HTTP_405_METHOD_NOT_ALLOWED)
        get_object_or_404(self.queryset(res), pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
