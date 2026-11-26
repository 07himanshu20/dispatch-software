"""Per-subscriber metering in Redis: monthly quota, per-minute rate limit, daily history."""
import time
from datetime import timedelta

from django.core.cache import cache
from django.utils import timezone


def _incr(key, ttl):
    if cache.add(key, 1, ttl):
        return 1
    try:
        return cache.incr(key)
    except ValueError:  # expired between add and incr
        cache.set(key, 1, ttl)
        return 1


def _month_key(partner_id, day=None):
    return f"usage:{partner_id}:m:{(day or timezone.localdate()):%Y%m}"


def _day_key(partner_id, day):
    return f"usage:{partner_id}:d:{day:%Y%m%d}"


def check_and_count(partner):
    """Count one request. Returns (allowed, reason, state) where state feeds the X-RateLimit-* headers."""
    plan = partner.plan
    minute = int(time.time() // 60)
    in_minute = _incr(f"rl:{partner.id}:{minute}", 90)
    state = {"limit_minute": plan.rate_per_minute, "remaining_minute": max(0, plan.rate_per_minute - in_minute),
             "quota": plan.monthly_quota, "retry_after": 60 - int(time.time() % 60)}
    if in_minute > plan.rate_per_minute:
        state["remaining_month"] = max(0, plan.monthly_quota - (cache.get(_month_key(partner.id)) or 0))
        return False, "rate", state
    used = cache.get(_month_key(partner.id)) or 0
    if used >= plan.monthly_quota:
        state["remaining_month"] = 0
        return False, "quota", state
    used = _incr(_month_key(partner.id), 40 * 86400)
    _incr(_day_key(partner.id, timezone.localdate()), 40 * 86400)
    state["remaining_month"] = max(0, plan.monthly_quota - used)
    return True, "", state


def usage_summary(partner, days=14):
    today = timezone.localdate()
    used = cache.get(_month_key(partner.id)) or 0
    quota = partner.plan.monthly_quota
    dates = [today - timedelta(days=i) for i in range(days - 1, -1, -1)]
    counts = cache.get_many([_day_key(partner.id, d) for d in dates])
    return {"used": used, "quota": quota, "remaining": max(0, quota - used),
            "used_pct": round(100 * used / quota, 1) if quota else 0,
            "rate_per_minute": partner.plan.rate_per_minute,
            "daily": [{"date": d.isoformat(), "requests": counts.get(_day_key(partner.id, d), 0)} for d in dates]}
