import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env(key, default=""):
    return os.environ.get(key, default).strip()


SECRET_KEY = env("DJANGO_SECRET_KEY", "dev-only")
DEBUG = env("DJANGO_DEBUG", "1") == "1"
ALLOWED_HOSTS = ["*"] if DEBUG else env("ALLOWED_HOSTS").split(",")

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
    "assistant",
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

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": env("DB_NAME", "chauffeur_dispatch"),
        "USER": env("DB_USER"),
        "PASSWORD": env("DB_PASSWORD"),
        "HOST": env("DB_HOST", "localhost"),
        "PORT": env("DB_PORT", "5432"),
    }
}

REDIS_URL = env("REDIS_URL", "redis://127.0.0.1:6379/3")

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
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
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
if not env("GOOGLE_APPLICATION_CREDENTIALS"):
    # An empty value would make google-auth look for a file named "".
    os.environ.pop("GOOGLE_APPLICATION_CREDENTIALS", None)

# Demo tracking: a real journey is compressed so it can be watched end to end.
TRACKING_APPROACH_SECONDS = 30
TRACKING_SPEEDUP = 20
TRACKING_MIN_TRIP_SECONDS = 60
TRACKING_MAX_TRIP_SECONDS = 240
