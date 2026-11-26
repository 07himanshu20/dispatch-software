"""Redis cache helpers with version-based invalidation.

Every cached value lives under one or more *namespaces* (usually a model name).
The cache key embeds the current version number of each namespace, so bumping a
namespace makes every key built on it unreachable at once — no key scanning and
no risk of serving a stale list after a write. Stale entries simply expire.

Model saves and deletes bump their namespace automatically (see ops/apps.py);
code that writes with ``QuerySet.update()`` must call ``bump()`` itself.
"""
import hashlib
import json

from django.core.cache import cache

GLOBAL = "all"


def _ver_key(ns):
    return f"ver:{ns}"


def version(ns):
    v = cache.get(_ver_key(ns))
    if v is None:
        cache.add(_ver_key(ns), 1, None)
        v = cache.get(_ver_key(ns)) or 1
    return v


def bump(*namespaces):
    """Invalidate everything cached under the given namespaces (and GLOBAL)."""
    for ns in {*namespaces, GLOBAL}:
        try:
            cache.incr(_ver_key(ns))
        except ValueError:
            cache.set(_ver_key(ns), 2, None)


def digest(*parts):
    raw = json.dumps(parts, sort_keys=True, default=str)
    return hashlib.sha1(raw.encode()).hexdigest()[:20]


def cached(namespaces, key, ttl, producer):
    """Return the cached value for ``key`` or compute, store and return it."""
    if isinstance(namespaces, str):
        namespaces = (namespaces,)
    stamp = ".".join(f"{ns}{version(ns)}" for ns in namespaces)
    full = f"c:{stamp}:{key}"
    hit = cache.get(full)
    if hit is not None:
        return hit
    value = producer()
    if value is not None:
        cache.set(full, value, ttl)
    return value
