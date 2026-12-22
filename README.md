# Introduction

Outdoor travel in mountainous regions can become difficult when visibility is poor, weather changes quickly, or mobile connectivity disappears. A person may need to understand their current position, review the terrain, retrace a recorded path, or let companions know that they have stopped moving. These needs become more important during winter trips, where snow, wind, and limited daylight can make navigation more demanding.

**TrailCompass** is an offline-first web navigation and trip-safety prototype developed for these situations. Its central idea is to keep useful information available locally instead of making every feature depend on a continuous internet connection. The application combines a map interface with terrain information, local navigation calculations, trip recording, group awareness, and return-time planning.

Delivered as an installable web application (PWA), it uses browser capabilities such as IndexedDB, service workers, device location, and available motion or orientation sensors. A server component supports synchronization and optional AWS cloud workflows.

> **Prototype Disclaimer:** TrailCompass is an academic web prototype rather than a certified rescue, medical, or avalanche-safety product. The default trip and some buddy, weather, and hazard data are simulated. Offline buddy mesh is simulated via `BroadcastChannel` (not real cross-device BLE mesh). Local SOS events are recorded in PostgreSQL and do not contact rescue services. Optional AWS messaging defaults to `DRY_RUN`.

---

## Features & Modules

- **Map and Terrain:** Presents regional map packs (Sahale, Maple, and Enchantment areas) with shaded relief, contours, and elevation data. Fetches public Mapzen Terrarium elevation tiles from Amazon S3 and caches decoded terrain tiles in IndexedDB.
- **Offline Maps and Storage:** Uses IndexedDB to retain map blobs, vector layers, elevation samples, trip state, recent reports, peer information, and an outbox of pending actions. A service worker caches the application shell and static resources.
- **Navigation and Trip Tracking:** Runs local calculations for coordinate conversion, distance, bearing, movement, altitude, and trip statistics. Records breadcrumbs and provides reverse-track backtracking guidance. *(Note: Backtracking does not assess whether the reverse path is physically safe or passable).*
- **Whiteout / High-Contrast Mode:** High-contrast UI mode for poor visibility, with optional audio guidance dependent on browser speech support.
- **Buddy / Group Module:** Create or join a group using a private 8-character code to share and view recent positions when connected.
- **Hazard and Conditions:** Retrieves data from the US Avalanche.org map layer and Open-Meteo hourly weather data, checking freshness, proximity, and bulletin validity.
- **Risk Estimation:** Local training-level risk estimate using slope, aspect, elevation, snowfall, wind, and forecast rating. Optionally invokes an Amazon SageMaker endpoint if configured. *(Not an official avalanche forecast).*
- **Return Plan and Safety:** Configure a return deadline and check in. Supports a warning at the deadline, a 15-minute grace period, and overdue escalation via AWS Step Functions (or local rehearsal monitor).
- **SOS Module:** Requires explicit confirmation and displays coordinates and dispatch mode. Records events in PostgreSQL in local mode; optional AWS Rescue Lambda checks an approved recipient allowlist before attempting SMS/voice messages (`DRY_RUN` by default).
- **GPX Export:** Export recorded trips and maintain local trip archives.

---

## System Architecture

TrailCompass follows a client-server architecture with an offline-capable browser client and an optional cloud integration layer:

```text
User / Browser Device
├── Map and Navigation UI (Next.js App Router, React, MapLibre GL JS)
├── GPS and available device sensors
├── Local navigation and risk-estimation logic
└── IndexedDB + Service Worker + Offline Outbox
        │
        ▼ (when connected)
Next.js API Routes (Validation, Auth Helpers, Sync, Terrain/Conditions/Risk)
        ├── PostgreSQL via Drizzle ORM
        └── Optional AWS Integration
            ├── Amazon S3 (terrain tiles & private trail caches)
            ├── Amazon DynamoDB (application tables & delivery ledger)
            ├── Amazon Kinesis Data Streams → Lambda → DynamoDB
            ├── Amazon Cognito + AWS AppSync (group roster)
            ├── AWS IoT Core → Rescue Lambda
            └── AWS Step Functions → warning / grace period / contact notification
```

---

## Technologies Used

| Technology | Purpose |
| :--- | :--- |
| **TypeScript** | Main language for typed frontend, server, and navigation logic |
| **React & Next.js App Router** | Web application framework, UI components, and API routes |
| **MapLibre GL JS** | Interactive map rendering |
| **PostgreSQL & Drizzle ORM** | Persistent application database and typed schema operations |
| **IndexedDB & Service Worker** | Offline local persistence and application shell caching |
| **Python Tools** | Preparing map and terrain packs |
| **Amazon S3** | Public elevation tile source and optional private trail cache |
| **Amazon DynamoDB** | Optional cloud tables for sessions, trails, hazards, buddies, and deliveries |
| **Amazon Kinesis & IoT Core** | Optional position event stream and MQTT-style event transport |
| **AWS Lambda & Step Functions** | Batch processing, rescue notifications, and escalation workflows |
| **Amazon SNS / End User Messaging** | Optional warning, SMS, and voice notification channels |
| **Amazon Cognito & AppSync** | Optional authentication and group roster queries |
| **Amazon SageMaker** | Optional inference endpoint for an externally supplied risk model |

---

## Prerequisites

- **Node.js 22** and **npm**
- **PostgreSQL** database
- Modern browser with HTTPS or `localhost` (for service workers and geolocation)
- *(Optional)* AWS Account, IAM role/credentials, and AWS SAM CLI for cloud integration

---

## Getting Started

1. **Install dependencies:**
   ```bash
   npm ci
   ```

2. **Configure environment variables:**
   Set up your `.env` file with your PostgreSQL connection string (`DATABASE_URL`). If using AWS, configure server-side role credentials, environment variables, and Cognito/AppSync identifiers. *(Never place AWS credentials in `NEXT_PUBLIC_` variables).*

3. **Push the database schema:**
   ```bash
   npx drizzle-kit push
   ```

4. **Run the development server:**
   ```bash
   npm run dev
   ```

---

## Optional AWS Cloud Deployment

The AWS infrastructure is defined using AWS SAM / CloudFormation in `infra/template.yaml`. It defaults to `DRY_RUN` for messaging.

```bash
# Validate the template
sam validate --lint --template-file infra/template.yaml

# Build the infrastructure package
sam build --template-file infra/template.yaml

# Deploy to an authorized AWS test account
sam deploy --guided
```

---

## Testing

Run the automated test suites from the repository root:

```bash
# Navigation calculations (projection, distance, bearing, backtracking, terrain, risk expiry)
node --experimental-strip-types --test tests/navigation.test.mjs

# AWS service SDK integration tests
npx tsx tests/aws-services.test.ts

# Rescue Lambda workflow tests (escalation, grace period, dry-run SMS/voice, delivery ledger)
node --experimental-strip-types tests/lambda-workflow.test.ts

# Local API/database synchronization test (uses a disposable test database)
TRAIL_LOCAL_TEST=1 npx tsx --env-file=.env tests/sync-check.ts
```

---

## Limitations

- **Simulated Data:** Default trip, training buddies, track, weather inputs, and initial hazards are simulated.
- **No Real BLE Mesh:** Offline buddy mesh is simulated using local sample packets and same-origin `BroadcastChannel`.
- **No Public Rescue Dispatch:** Local SOS and overdue events are recorded only. A browser cannot provide satellite communication.
- **Best-Effort Offline Storage:** Browser storage may be cleared or evicted. Foreground tracking requires the app to remain open and the device awake.
- **Generalised Terrain & Sensors:** Terrain layers may omit small features; sensor accuracy and headings vary by device; pressure readings are simulated.
- **Not a Certified Forecast:** Risk estimates are for training and awareness only. No trained/validated ML model is bundled.

---

## Future Enhancements

- Genuine cross-device Bluetooth Low Energy (BLE) communication layer
- Integration with dedicated satellite communication hardware
- Field trials across varied devices, weather, and terrain
- Formally trained and independently validated avalanche model with expert oversight
- Stronger device enrollment, security audits, rate limiting, and encryption review
- Operational monitoring, runbooks, and glove-friendly UI/voice improvements

---

## References

- [Next.js Documentation](https://nextjs.org/docs)
- [React Documentation](https://react.dev/)
- [MapLibre GL JS Documentation](https://maplibre.org/maplibre-gl-js/docs/)
- [Drizzle ORM Documentation](https://orm.drizzle.team/docs/overview)
- [AWS Documentation](https://docs.aws.amazon.com/)
- [Amazon S3 Terrain Tiles (Mapzen)](https://registry.opendata.aws/terrain-tiles/)
- [OpenStreetMap Copyright & Attribution](https://www.openstreetmap.org/copyright)
- [Avalanche.org](https://avalanche.org/)
- [Open-Meteo Documentation](https://open-meteo.com/en/docs)
