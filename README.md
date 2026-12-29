# Friends & Events Multi-Platform Ecosystem

## Public website

[Open Vibzz](https://vibzz-connect.slateflask128.chatgpt.site/#login) · [Deployment runs](https://github.com/donpatani09123/Vidzz/actions/workflows/publish-site.yml)

Edit the website in [vibzz-public](vibzz-public/). GitHub Actions installs the locked dependencies, builds the website, runs the tests and publishes the browser files to the same URL after a push to main. Reload an open page after the workflow finishes.

### Saving on the configured Windows PC

The **Vidzz Auto Push** scheduled task starts at sign-in. It checks this checkout every five seconds and groups saves after 15 seconds of inactivity. It automatically commits and pushes eligible source and documentation on main. Other computers still need a normal Git push. The installed copy lives in `.git/vidzz-sync` and the source is in [tools/vidzz-sync](tools/vidzz-sync/watch.cjs).

This repository is public. Keep secrets in ignored environment files. The watcher skips common secret patterns, hidden files, binary assets, workflows, generated directories, large changes and unsupported file types. It pauses for staged changes, other branches, conflicting history or active Git operations. It retries failed pushes without force-pushing.

Check `.git/vidzz-sync/activity.log` for status. Create an empty `.git/vidzz-sync/PAUSE` file to pause automatic publication and remove it to resume. To turn it off permanently, end and disable **Vidzz Auto Push** in Windows Task Scheduler.

- Run `npm --prefix vibzz-public ci` and `npm --prefix vibzz-public test` to check a change locally with Node 24.
- The website bundle contains the HTML, CSS, SVG, browser scripts and Supabase browser SDK listed in [build.mjs](vibzz-public/build.mjs). The workflow uses a short-lived GitHub identity tied to the main branch and bundle contents. It verifies each live file and its `X-Vibzz-Revision` response header. No hosting password or database secret is needed in GitHub.
- Revert a website change by reverting its commit on main and pushing again. Older workflow runs cannot overwrite newer releases. The Actions page also supports a manual run on main.
- The hosted Worker, database migrations and provider configuration have a separate release process. Publish Worker changes through the existing Sites project from a separate hosting checkout, preserving its manifest and environment. See [authentication setup](vibzz-public/AUTH.md).
- The root HTML demo, Next.js web client, standalone backend and native apps have their own builds. They are tracked here and are separate from the public website bundle.

See [Live calling setup and tests](CALLING.md) for the current development build and mobile requirements.

---

## 🏗️ Architecture Overview

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        Android["Native Android App\n(Kotlin / Jetpack Compose)"]
        iOS["Native iOS App\n(Swift / SwiftUI)"]
        Web["Web Application & Portals\n(Next.js / React)"]
    end

    subgraph BackendGateway["API & Real-time Layer"]
        API["Express / NestJS REST API"]
        WS["WebSocket & WebRTC Signaling Gateway\n(Socket.IO)"]
    end

    subgraph CoreServices["Backend Services"]
        Auth["Phone Number + OTP Service"]
        Match["Random Audio Matchmaking Engine"]
        Geo["Geo-Location Events Engine (Haversine/PostGIS)"]
        Celeb["Celebrity Creator Hub & VIP Gated Calling"]
        Support["24/7 Customer Care Queue"]
        Admin["SuperAdmin Governance & Moderation"]
    end

    Clients --> BackendGateway
    BackendGateway --> CoreServices
```

---

## 📱 Platforms & Features

### 1. Native Android Application (`/mobile-android`)
* Built with modern **Kotlin 2.0+** and **Jetpack Compose (Material 3)**.
* **PhoneAuthScreen**: Phone number + OTP code verification with role switcher.
* **RandomMatchScreen**: Pulsing radar search animation and active full-duplex WebRTC audio call session with Mute, Speakerphone, "Next Friend" (skip partner), and End Call.
* **EventsScreen**: Location-aware discovery showing nearby company events with distance tags (`1.4 km away`), seats left, and one-tap ticket booking with dynamic QR pass generation.
* **CelebrityFeedScreen**: Photo and video streams from verified stars. Incorporates In-App Purchase compliance gatekeeper (Free users are shown VIP upgrade modal; VIP users connect to live 1-on-1 audio/video calls).
* **SupportScreen**: Direct voice connection to Customer Care specialists.

### 2. Native iOS Application (`/mobile-ios`)
* Built with **Swift 6** and **SwiftUI** (compatible with iOS 17+ and macOS 14+).
* Modular Swift Package (`FriendsAppCore`) with MVVM architecture.
* Full-screen views: `PhoneAuthView`, `RandomMatchView`, `GeoEventsView`, `CelebrityFeedView`, and `SupportCareView`.
* StoreKit 2 integration hooks for Apple App Store compliant VIP in-app purchases.

### 3. Web Application & Management Portals (`/web`)
* Built with **Next.js 14 / React 18** and **Tailwind CSS**.
* Interactive 5-role switcher:
  1. **Normal User**: Test random audio connect radar, nearby events radius slider (5km - 100km), ticket booking pass, and celebrity media feeds.
  2. **Organization Portal**: Host new events with venue, coordinates, capacity, and ticket pricing; view live ticket sales and attendee volume.
  3. **Celebrity Hub**: Upload photos and videos, view fan interactions, talk time analytics, and creator payout stats.
  4. **Customer Care**: Operator console with live incoming call queue and two-way voice answer simulator.
  5. **Super Admin**: Platform-wide metrics, active WebRTC call count, ticket revenue, and user moderation table (instant block/unblock, tier upgrade).

### 4. Backend API & WebRTC Gateway (`/backend`)
* Built with **TypeScript** and **Express + Socket.IO**.
* **100% Automated Test Suite Passing**:
  - `Test 1`: Phone OTP generation and verification
  - `Test 2`: Haversine great-circle geo-distance calculations and proximity filtering
  - `Test 3`: Event ticket booking and seat capacity decrementing
  - `Test 4`: Celebrity paywall enforcement (Free user blocked, VIP user allowed)
  - `Test 5`: Random audio matchmaking pairing engine and room creation
  - `Test 6`: Customer Care support desk assignment
  - `Test 7`: SuperAdmin metrics calculation and user blocking

---

## 🚀 Getting Started

### Prerequisites
* **Node.js** v20+ and **npm**
* **Android Studio** (Koala / Ladybug or newer) for Android native builds
* **Xcode 15+** for iOS native builds

### Running the Backend
```bash
cd backend
npm install
npm run build
npm test           # Run 7-part automated unit test suite
npm start          # Starts server on http://localhost:4000
```

### Running the Web Application
```bash
cd web
npm install
npm run dev        # Starts Next.js app on http://localhost:3000
```

### Running Android App
1. Open the `/mobile-android` directory in **Android Studio**.
2. Sync Gradle files.
3. Run on an Android Emulator or physical device (Target SDK 34).

### Running iOS App
1. Open the `/mobile-ios` directory in **Xcode** (or build via `swift build`).
2. Run on iPhone Simulator (iOS 17+).

---

## 🔐 API & WebSocket Specification

### REST Endpoints
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `POST` | `/api/auth/otp/request` | Dispatch 6-digit OTP to mobile phone | No |
| `POST` | `/api/auth/otp/verify` | Verify OTP and issue JWT access token | No |
| `GET` | `/api/events/nearby` | Discover events sorted by GPS distance (`lat`, `lng`, `radiusKm`) | No |
| `POST` | `/api/events` | Host a new event | Yes (`ORGANIZATION`) |
| `POST` | `/api/events/:id/book` | Book tickets and receive QR pass | Yes |
| `GET` | `/api/celebrities/feed` | Stream celebrity photos and videos | No |
| `GET` | `/api/celebrities/:id/check-access` | Check if user holds VIP tier to call star | Yes |
| `POST` | `/api/calls/initiate` | Start direct audio/video session | Yes |
| `POST` | `/api/support/connect` | Connect user to Customer Care agent | Yes |
| `GET` | `/api/admin/metrics` | Retrieve platform-wide metrics | Yes (`SUPERADMIN`) |
| `POST` | `/api/admin/users/:id/block` | Block/ban abusive user | Yes (`SUPERADMIN`) |

### WebSocket Events (Port 4000)
* `register_presence` $\rightarrow$ Registers online status.
* `find_random_match` $\rightarrow$ Enqueues user into matchmaking pool.
* `match_found` $\leftarrow$ Notifies both paired users with `roomId` and role (`caller` / `receiver`).
* `webrtc_offer`, `webrtc_answer`, `webrtc_ice_candidate` $\leftrightarrow$ Relays real-time WebRTC audio/video signaling.
* `hangup_call` $\rightarrow$ Gracefully tears down call session.
