"""Gemini on Vertex AI, authenticated with Application Default Credentials.

Used by the client app (passenger assistant) and the dispatch app (reading free-text route wishes).
"""
import logging
from functools import lru_cache

from django.conf import settings
from django.core.cache import cache

log = logging.getLogger(__name__)
_DOWN_KEY = "llm:down"


@lru_cache
def project_id():
    if settings.GOOGLE_CLOUD_PROJECT:
        return settings.GOOGLE_CLOUD_PROJECT
    import google.auth

    _, detected = google.auth.default()
    return detected


@lru_cache
def chat_model():
    from langchain_google_genai import ChatGoogleGenerativeAI

    return ChatGoogleGenerativeAI(
        model=settings.GEMINI_MODEL,
        vertexai=True,
        project=project_id(),
        location=settings.GOOGLE_CLOUD_LOCATION,
        temperature=0,  # deterministic: the assistant reports facts, it does not improvise
        max_retries=1,
        timeout=25,
    )


def available():
    """False for a minute after a failed call, so a Vertex outage does not stall every request."""
    return not cache.get(_DOWN_KEY)


def mark_down(exc):
    log.warning("Gemini call failed, using the rule-based fallback for 60s: %s", exc)
    cache.set(_DOWN_KEY, 1, 60)


def structured(schema, prompt):
    """Return a ``schema`` instance parsed from Gemini's answer, or None if unavailable."""
    if not available():
        return None
    try:
        return chat_model().with_structured_output(schema).invoke(prompt)
    except Exception as exc:  # noqa: BLE001 - any SDK/auth/network failure means "fall back"
        mark_down(exc)
        return None


def text_of(message):
    """Flatten a LangChain message's content (string or list of parts) to plain text."""
    content = getattr(message, "content", message)
    if isinstance(content, str):
        return content.strip()
    parts = []
    for part in content or []:
        if isinstance(part, str):
            parts.append(part)
        elif isinstance(part, dict) and part.get("type") == "text":
            parts.append(part.get("text", ""))
    return "".join(parts).strip()
