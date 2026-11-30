def only_public_api(endpoints, **kwargs):
    """drf-spectacular hook: document only the subscriber-facing /v1/ endpoints."""
    return [e for e in endpoints if e[0].startswith("/v1/")]
