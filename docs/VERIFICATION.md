# Verification

## Executed checks

| Check | Result |
| --- | --- |
| Production frontend build | Passed on Node.js 22.24.0. Tailwind produced minified utilities and the build staged HTML, JS, fonts, icons and other frontend assets in `dist/`. |
| JavaScript syntax | All project JavaScript files passed `node --check`. |
| Backend suite | 10 tests passed on Node.js 22.24.0 with MongoDB 7.0.25 on a loopback replica set. The suite exercised auth, duplicate registration, roles, rate limits, member and catalogue management, payment verification, concurrent activation, check-in concurrency, expiry, attendance corrections, calendar filtering and dashboard totals. |
| Database indexes | All eight models passed index verification on the replica set, including the unique attendance date, one open checkout and rate-limit TTL indexes. |
| Chrome UI | Desktop at 1440 × 1000, tablet at 768 × 1024 and touch-enabled mobile emulation at 390 × 844. The checked views had no viewport overflow or uncaught page errors. |
| Permanent dark appearance | Verified all ten pages in Chrome with a light browser appearance. A legacy light preference in local storage had no effect on the rendered appearance. The built pages, scripts and icon sprite contain no theme-switching controls. |
| Dashboard navigation | Chrome recorded zero document requests during owner and member section switches. The sidebar and top navbar retained the same DOM nodes. Back and forward, refresh, retained filters and pagination, and delayed API responses were verified. Overview charts were destroyed on exit and recreated once on return. |
| Chrome interactions | Passed landing preview toggles, mobile navigation, reduced motion, owner sign-in and sidebar collapse, plan and trainer creation, QR download, owner charts and member search, destructive-action cancellation, attendance login return and check-in, duplicate state, calendar navigation, member profile edits and trainer interest submission. |
| Animation sampling | One local Chrome run sampled 90 animation frames near the desktop landing hero. Median and 95th-percentile frame intervals were approximately 16.7 ms. This measurement applies to the local run. |
| Vercel configuration and function | Passed local validation against the Vercel JSON schema, rewrite compilation, and Node.js 22 function bundling with the Vercel builder. The backend suite tested canonical and rewritten URLs, including reading the original signed webhook body. The account-linked Vercel CLI build required a Vercel login. |

The backend suite substitutes Cashfree order and payment responses at the service boundary and uses the installed Cashfree SDK to verify signed webhook fixtures. Browser checks insert an active-membership fixture in an isolated database to exercise check-in and charts. Neither fixture is part of a runtime or production script. Provider delivery and hosting checks still require MongoDB Atlas access, Cashfree sandbox credentials, a verified Brevo sender and key, and a linked Vercel project.

## Run the integration suite

```sh
GYMPULSE_TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm test
```

Use the port and replica set name of your local MongoDB instance. The suite creates a randomly named local test database and removes it during teardown. With no test URI, `npm test` runs the standalone tests and skips the database suite.

## Screenshots

[Desktop landing](screenshots/landing-desktop.jpg) · [Desktop features](screenshots/features-desktop.jpg) · [Mobile landing](screenshots/landing-mobile.jpg)

[Owner dashboard](screenshots/owner-desktop.jpg) · [Mobile member portal](screenshots/member-mobile.jpg) · [Mobile check-in](screenshots/check-in-mobile.jpg)

The owner and member screenshots show records from the isolated browser verification database.

## Visual refinement

The public [GymPulse reference](https://www.gympulse.co.in/) was opened in Chrome at 1440 × 1000, 768 × 1024 and 390 × 844. The same viewport sizes were used for GymPulse. Colors were checked against the rendered styles and public stylesheet.

| Reference role | Exact value |
| --- | --- |
| Primary accent and action gradient | `#1FCE7E` → `#14CA7A` |
| Secondary green gradient | `#1FCE7E` → `#0FA858` |
| Canvas and cards | `#080B0A`, `#0E1210` |
| Dark green gradient | `#0E1F18` → `#0A1510` |
| Heading, body, navigation and tertiary text | `#FFFFFF`, `#EAEBE9`, `#A9ACA9`, `#8A8A8A` |
| Surface overlays and borders | `#F2EFE9` at 4% or 8% opacity |
| Green tint, border and action glow | `#1FCE7E` at 10%, 20% and 30% opacity respectively |
| Preview shadow | `0 24px 80px rgba(0,0,0,.70)` |
| Example warning and error | `#FFA028`, `#FF5050` |

The reference desktop hero computes to 60 px, weight 800, 66 px line height and −1.8 px letter spacing. Navigation uses 14 px at weight 500, the navigation action uses a pill shape, and feature cards use 16 px corners. GymPulse uses the same typography family and a responsive heading scale within its own layout.

[Desktop](screenshots/landing-desktop.jpg) · [Tablet](screenshots/landing-tablet.jpg) · [Mobile](screenshots/landing-mobile.jpg)
