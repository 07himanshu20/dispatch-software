# Meridian — client booking app, dispatch software app and Dispatch Open API

Two separate applications that share one PostgreSQL database and talk to each other over REST.

| App | Folder | Website (local) | Backend (local) | Who uses it |
|---|---|---|---|---|
| **Client booking dashboard** | `client-booking/` | http://127.0.0.1:5173/ | :8001 | Passengers: book a car, see their bookings, track the ride live, ask the AI assistant |
| **Dispatch software dashboard** | `dispatch-software/` | http://127.0.0.1:5174/dispatch | :8000 | Office staff: live bookings, driver allocation, fleet map, finance, compliance, CRM, help desk |

Each app is complete on its own: its own Django project, its own React frontend, its own settings, Redis
database, requirements and deployment. The dispatch app also serves the **Dispatch Open API (v1)**, the
subscription product, documented at http://127.0.0.1:8000/api/docs/.

## Run it

PostgreSQL and Redis must be running locally. The first time, install each app:

```bash
for app in client-booking dispatch-software; do
  (cd $app/backend && python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt)
  (cd $app/frontend && npm install)
done
```

Each backend reads its own `backend/.env` (database, Redis, Google Cloud project). Both must point at the
**same** PostgreSQL database. Then:

```bash
./start.sh
```

That sets up the database, loads demo data the first time, and starts both backends and both websites.

| Login | Where | Email | Password |
|---|---|---|---|
| Client booking | http://127.0.0.1:5173/ | `demo@meridian.test` | `Demo@12345` |
| Dispatch software | http://127.0.0.1:5174/dispatch | `ops@meridian.test` | `Dispatch@12345` |

Each app only signs in its own kind of account: a passenger cannot sign in to the dispatch app, and staff
cannot sign in to the client app.

To wipe and reload the demo data (this also prints a fresh Open API key):

```bash
cd dispatch-software/backend && .venv/bin/python manage.py seed_demo --reset
```

### See a ride end to end

1. Sign in to the client booking app, make a **Book now** booking and choose *Track this ride*.
2. In another tab open the dispatch app → **Live Bookings**. The booking is already there. Open it and press
   **Auto-allocate nearest**.
3. Back in the client app a message pops up ("Your chauffeur is on the way"), the car appears on the map,
   drives to the pickup, then along the chosen route. Ask the assistant *"Who is my driver?"*,
   *"Where is my car?"* or *"What's the weather at my drop-off?"*.

A ride is compressed so it can be watched in a few minutes: 30 seconds to reach the pickup, then the journey
at 20× speed (1–4 minutes). Change `TRACKING_*` in `dispatch-software/backend/config/settings.py`.

## How the two apps are split

| | Client booking app | Dispatch software app |
|---|---|---|
| **Owns (is the only writer of)** | Customer accounts: sign-up, sign-in, password reset, profile | Everything about rides: bookings, prices, routes, drivers, vehicles, tracking, finance, compliance, CRM, Open API |
| **Also has** | The LangGraph AI assistant; live websockets for the passenger | The dispatch live feed (websocket); the Open API; demo data |
| **Database** | Same PostgreSQL database | Same PostgreSQL database (and it creates the tables) |
| **Redis** | Its own database (cache, chat history, websockets) | Its own database (cache, API metering, websockets) |

The rule that keeps them separate: **the client app never reads or writes ride data in the database. It asks
the dispatch app over REST.** The one table both apps use directly is the user-accounts table: the client app
writes customers, the dispatch app writes staff and reads customers for its Clients screens.

The few things both apps genuinely need live in `shared/`: the user-accounts table with its sign-in
endpoints, the Gemini client, and the REST link itself.

## How the two apps talk: REST

One mechanism is used for everything that passes between the apps: **REST (JSON over HTTP)**, on endpoints
under `/internal/v1/`. Every call carries a shared secret (`SERVICE_TOKEN`) in the `Authorization` header,
so only the sister app can use them. The code for both directions is `shared/common/service.py`.

**Client app → Dispatch app** (`dispatch-software/backend/bookings/internal.py`)

| Endpoint | Used for |
|---|---|
| `GET /internal/v1/meta/` | Price list and options for the booking form |
| `GET /internal/v1/places/` | Address suggestions |
| `POST /internal/v1/routes/plan/` | Route options with fares, honouring the free-text route wish |
| `GET, POST /internal/v1/bookings/` | A passenger's bookings; create a booking |
| `GET /internal/v1/bookings/{ref}/` · `/tracking/` | One booking; where the car is right now |
| `POST /internal/v1/bookings/{ref}/cancel/` | Cancel |
| `GET /internal/v1/weather/` | Weather for the assistant |
| `POST /internal/v1/events/` | "A customer account was created / changed" |

**Dispatch app → Client app** (`client-booking/backend/portal/internal.py`)

| Endpoint | Used for |
|---|---|
| `POST /internal/v1/events/` | "This booking changed" (allocated, on the way, arrived, completed, cancelled). The client app pushes it straight to the passenger's screen over a websocket. |
| `POST /internal/v1/assistant/chat/` | The Open API's assistant endpoint asks the client app's AI assistant |

Every request names whose rides it is about (`customer_id`), and the dispatch app filters by it, so one
passenger can never be shown another passenger's ride.

### Why REST, and not GraphQL or gRPC

- **The conversation between the apps is small and fixed.** It is about ten commands and questions
  ("create this booking", "where is this car", "this booking changed"). REST fits fixed operations exactly.
- **GraphQL** is at its best when a screen needs to pick and mix many shapes of data in one request. Here the
  caller is another server asking fixed questions, so that flexibility would not be used, and it would add a
  schema, a new library and harder caching and access checks for nothing in return.
- **gRPC** is the fastest of the three and has strict contracts, which pays off between many internal
  services exchanging thousands of messages a second. Here there are a few calls per booking, so the speed
  would not be noticed. It would also need generated code, a second server process beside Django, and
  HTTP/2 end to end, which simple hosts do not always provide; and it cannot be tried from a browser or curl.
- **REST is already what the whole project speaks.** The browsers use it, the Open API product is REST, and
  Django REST Framework is already installed. One style everywhere means one way to secure, test, log and
  document. Any call can be tried with `curl`.
- **It works on any host.** Plain HTTPS between two web services needs nothing special.

Live updates to the browser still use websockets, because a browser needs a push channel. That is between
each app and its own website, not between the two apps.

## Stack

| Layer | Choice |
|---|---|
| Language / backend | Python 3.12, Django 5.2, Django REST Framework, Channels (websockets) on Daphne — one project per app |
| Between the apps | REST (JSON over HTTPS) with a shared secret |
| Database | PostgreSQL, one database used by both apps |
| Cache | Redis, with version-based invalidation; a separate Redis database per app |
| AI | Gemini on Vertex AI using Application Default Credentials, orchestrated with LangGraph |
| Frontend | React 19 + TypeScript (Vite), Leaflet maps — one project per app |
| API docs | OpenAPI 3 generated by drf-spectacular (Swagger UI and ReDoc) |

`GOOGLE_CLOUD_PROJECT` may be left blank in `.env`, in which case the project from
`gcloud auth application-default login` is used.

## Why LangGraph rather than Hermes

The agent is built with **LangGraph** (`client-booking/backend/assistant/agent.py`).

- **The model is fixed to Gemini on Vertex AI.** Hermes is a family of open-weight models, and separately a ready-made agent program (Hermes Agent). LangGraph is an orchestration framework that is model-agnostic and has a maintained Gemini/Vertex integration.
- **Accuracy comes from control over the loop.** LangGraph makes the agent an explicit graph — `agent → tools → agent` — so every fact the model states has to come back from a tool. Each tool asks the dispatch app for the live answer over REST. The graph also caps the number of steps and lets the server record which tools grounded each answer (shown to the passenger as "✓ Live vehicle position").
- **Tools are scoped per request.** They are created for the signed-in passenger and can only reach that passenger's bookings, so the model cannot be talked into revealing someone else's ride.
- **It fails safe.** If Vertex AI is unreachable the same tools are driven by a keyword router, so the chat keeps giving accurate answers. If the dispatch app is unreachable the tools say so and the model is told not to guess.
- **It has room to grow.** Checkpointing, human approval steps and multi-agent hand-offs are built into LangGraph and can be added without rewriting the agent.

## Cache invalidation

Every cached value is stored under one or more namespaces (normally a model name) and its key embeds each
namespace's current version number. Saving or deleting a model bumps that namespace's version
(`dispatch-software/backend/ops/apps.py`), which makes every dependent key unreachable at once; old entries simply expire.
Lists that embed labels from related records are also invalidated by those records. Route plans, address
suggestions and weather are cached under a separate `geo` namespace with short lifetimes.

Each app has its own Redis database, so one app cannot see a change the other makes. Customer accounts are
written by the client app but listed on the dispatch **Clients** screens, so the client app sends a
`customer.created` / `customer.updated` REST event and the dispatch app bumps its `user` namespace.

## Dispatch Open API (the subscription product)

- Authenticate with the `X-API-Key` header. Keys are created in the dispatch dashboard under **Open API**; only a SHA-256 hash is stored, so a key is shown once.
- Each key belongs to a subscriber on a plan (Starter, Professional, Platform). The plan sets a monthly request quota and a per-minute rate limit, metered in Redis and reported in the `X-RateLimit-*` and `X-Quota-*` response headers.
- A subscriber only sees its own bookings, drivers and vehicles.

| Endpoint | Purpose |
|---|---|
| `GET /v1/plans` | Public price list |
| `GET /v1/usage` | Your plan, quota and recent usage |
| `GET /v1/places/autocomplete` | Address suggestions as the passenger types |
| `POST /v1/quotes` | Route options and fares, honouring a free-text route preference |
| `GET, POST /v1/bookings` · `GET /v1/bookings/{ref}` | List, create and read bookings |
| `POST /v1/bookings/{ref}/allocate` | Allocate a named driver, or the nearest suitable one automatically |
| `POST /v1/bookings/{ref}/dispatch` · `/cancel` | Dispatch the driver, or cancel |
| `GET /v1/bookings/{ref}/tracking` | Live position, bearing and ETA |
| `GET, POST /v1/drivers` · `PATCH /v1/drivers/{id}` | Register drivers and vehicles, update availability and position |
| `POST /v1/assistant/chat` | The AI passenger assistant (answered by the client booking app, asked over REST) |

```bash
curl -X POST http://127.0.0.1:8000/v1/quotes \
  -H "X-API-Key: <your key>" -H "Content-Type: application/json" \
  -d '{"pickup": {"label": "The Savoy, London", "lat": 51.5103, "lng": -0.1205},
       "dropoff": {"label": "Heathrow Terminal 5", "lat": 51.4723, "lng": -0.4885},
       "guests": 2, "route_preference": "via Richmond"}'
```

## What is simulated

- **Email and SMS confirmations** are not sent; the portal shows a confirmation pop-up instead.
- **The forgot-password code** is shown on screen rather than texted.
- **Vehicle movement** is simulated along the real road route and streamed over websockets.
- **Payment links** create a record but do not take payment.

## External services

Address search uses Photon (OpenStreetMap), routing uses the public OSRM server, weather uses Open-Meteo and map
tiles come from Esri. None needs a key, and all are suitable for a demo; for production traffic use a commercial
or self-hosted equivalent. The tile source can be changed with `VITE_MAP_TILE_URL` in each frontend's `.env`.

## Deploying

- **Backends:** `render.yaml` describes both backends and one Redis for Render. Give both services the same
  `DATABASE_URL`. `SERVICE_TOKEN` is generated once and shared. Check that `DISPATCH_API_URL` and
  `CLIENT_API_URL` match the addresses Render actually gives the two services.
- **Websites:** deploy each frontend as its own Vercel project, with Root Directory
  `client-booking/frontend` or `dispatch-software/frontend`. Set `VITE_API_URL` to that app's own backend,
  and `VITE_DISPATCH_URL` / `VITE_CLIENT_URL` to the other website (see each `.env.example`).
- Put each website's address in its own backend's `CORS_ALLOWED_ORIGINS`.

## Layout

```
client-booking/
  backend/
    config/      settings, URLs, websocket routes
    portal/      booking endpoints and live tracking; dispatch.py is the REST client for the dispatch app
    assistant/   LangGraph agent
  frontend/src/
    client/      homepage, sign-in pages, the four portal sections, chat widget
    components/  booking form, map, address autocomplete
dispatch-software/
  backend/
    config/      settings, URLs, websocket routes, cache helpers
    bookings/    bookings, pricing, routing (geo.py), tracking; internal.py is the REST API for the client app
    ops/         dashboard API: fleet, finance, compliance, CRM, help desk, demo data
    partners/    Open API: plans, subscribers, API keys, metering, v1 endpoints
  frontend/src/
    dispatch/    dashboard shell and every dispatch screen
    components/  booking form, map, address autocomplete
shared/
  accounts/      the user-accounts table and sign-in endpoints (used by both apps)
  common/        service.py (the REST link between the apps), llm.py (Gemini client)
```
