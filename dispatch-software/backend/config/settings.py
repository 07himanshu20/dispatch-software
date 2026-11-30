import os
import sys
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
# Code both apps use (the user-accounts table and the REST link) lives in <repo>/shared.
sys.path.insert(0, str(BASE_DIR.parent.parent / "shared"))
load_dotenv(BASE_DIR / ".env")


def env(key, default=""):
    return os.environ.get(key, default).strip()


SECRET_KEY = env("DJANGO_SECRET_KEY", "dev-only")
DEBUG = env("DJANGO_DEBUG", "1") == "1"
ALLOWED_HOSTS = ["*"] if DEBUG else [h.strip() for h in env("ALLOWED_HOSTS").split(",") if h.strip()]
if env("RENDER_EXTERNAL_HOSTNAME"):  # set automatically by Render
    ALLOWED_HOSTS.append(env("RENDER_EXTERNAL_HOSTNAME"))
if not DEBUG:
    # The host terminates https and forwards plain http, telling us so in this header.
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

INSTALLED_APPS = [
    "daphne",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "rest_framework.authtoken",
    "drf_spectacular",
    "channels",
    "accounts",
    "bookings",
    "ops",
    "partners",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
]

# Websites on another address that may call this API from the browser, e.g. the frontend on
# Vercel. Comma-separated, no trailing slash: https://my-app.vercel.app
CORS_ALLOWED_ORIGINS = [o.strip() for o in env("CORS_ALLOWED_ORIGINS").split(",") if o.strip()]

# ── This app and its sister app ────────────────────────────────────────
PORTAL = "dispatch"  # this app signs in dispatch staff only
# The client booking app. The two apps talk only over REST (see shared/common/service.py).
PEER_API_URL = env("CLIENT_API_URL", "http://127.0.0.1:8001" if DEBUG else "").rstrip("/")
PEER_DOWN_MESSAGE = "The client booking service is not reachable right now. Please try again in a minute."
# Shared secret that both apps send to each other. Must be the same value in both.
SERVICE_TOKEN = env("SERVICE_TOKEN", "dev-only-service-token" if DEBUG else "")

ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": ["django.template.context_processors.request"]},
    }
]

def _database():
    """DATABASE_URL (hosted, e.g. Neon) wins; otherwise the separate DB_* settings (local)."""
    url = env("DATABASE_URL")
    if not url:
        return {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": env("DB_NAME", "chauffeur_dispatch"),
            "USER": env("DB_USER"),
            "PASSWORD": env("DB_PASSWORD"),
            "HOST": env("DB_HOST", "localhost"),
            "PORT": env("DB_PORT", "5432"),
        }
    from urllib.parse import parse_qsl, unquote, urlsplit

    u = urlsplit(url)
    options = dict(parse_qsl(u.query))
    options.setdefault("sslmode", "require")
    return {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": unquote(u.path.lstrip("/")),
        "USER": unquote(u.username or ""),
        "PASSWORD": unquote(u.password or ""),
        "HOST": u.hostname or "",
        "PORT": str(u.port or 5432),
        "OPTIONS": options,
    }


DATABASES = {"default": _database()}

REDIS_URL = env("REDIS_URL", "redis://127.0.0.1:6379/3")
if env("REDIS_DB"):
    # Both apps may share one Redis server; each keeps to its own numbered database.
    REDIS_URL = REDIS_URL.split("?")[0].rstrip("/")
    REDIS_URL = (REDIS_URL.rsplit("/", 1)[0] if REDIS_URL.count("/") > 2 else REDIS_URL) + "/" + env("REDIS_DB")

CACHES = {
    "default": {
        "BACKEND": "django_redis.cache.RedisCache",
        "LOCATION": REDIS_URL,
        "KEY_PREFIX": "cd",
        "TIMEOUT": 300,
    }
}

CHANNEL_LAYERS = {
    "default": {
        "BACKEND": "channels_redis.core.RedisChannelLayer",
        # socket_timeout=None: the layer blocks on Redis while waiting for messages, and
        # redis-py's default read timeout would otherwise drop idle websockets.
        "CONFIG": {"hosts": [{"address": REDIS_URL, "socket_timeout": None}]},
    }
}

AUTH_USER_MODEL = "accounts.User"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
]

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.TokenAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["accounts.permissions.IsDispatchStaff"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Dispatch Open API",
    "DESCRIPTION": (
        "Subscription API for chauffeur companies and dispatch-software vendors: quotes, "
        "bookings, driver allocation, live tracking and an AI passenger assistant.\n\n"
        "Authenticate every request with the `X-API-Key` header. Each key belongs to a "
        "subscription plan that sets a monthly request quota and a per-minute rate limit; "
        "the `X-RateLimit-*` response headers report the remaining allowance."
    ),
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "PREPROCESSING_HOOKS": ["partners.schema.only_public_api"],
    "SERVE_PERMISSIONS": ["rest_framework.permissions.AllowAny"],
    "SERVE_AUTHENTICATION": [],
}

LANGUAGE_CODE = "en-gb"
TIME_ZONE = "UTC"
USE_TZ = True
STATIC_URL = "static/"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# ── Product configuration ──────────────────────────────────────────────
BRAND_NAME = env("BRAND_NAME", "Meridian Chauffeurs")
CURRENCY = env("CURRENCY", "GBP")

GOOGLE_CLOUD_PROJECT = env("GOOGLE_CLOUD_PROJECT")
GOOGLE_CLOUD_LOCATION = env("GOOGLE_CLOUD_LOCATION", "us-central1")
GEMINI_MODEL = env("GEMINI_MODEL", "gemini-2.5-flash")
if env("GOOGLE_CREDENTIALS_JSON"):
    # Hosted: the service-account key arrives as a secret setting; google-auth wants a file.
    import tempfile

    _key = Path(tempfile.gettempdir()) / "google-credentials.json"
    _key.write_text(env("GOOGLE_CREDENTIALS_JSON"))
    _key.chmod(0o600)
    os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = str(_key)
if not env("GOOGLE_APPLICATION_CREDENTIALS"):
    # An empty value would make google-auth look for a file named "".
    os.environ.pop("GOOGLE_APPLICATION_CREDENTIALS", None)

# Demo tracking: a real journey is compressed so it can be watched end to end.
TRACKING_APPROACH_SECONDS = 30
TRACKING_SPEEDUP = 20
TRACKING_MIN_TRIP_SECONDS = 60
TRACKING_MAX_TRIP_SECONDS = 240
