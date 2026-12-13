# Verification

## Executed checks

| Check | Result |
| --- | --- |
| Production frontend build | Passed on Node.js 22.24.0. Tailwind produced minified utilities and the build staged HTML, JS, fonts, icons and other frontend assets in `dist/`. |
| JavaScript syntax | All project JavaScript files passed `node --check`. |
| Backend suite | 9 tests passed on Node.js 22.24.0 with MongoDB 7.0.25 on a loopback replica set. The suite exercised auth, duplicate registration, roles, rate limits, member and catalogue management, payment verification, concurrent activation, check-in concurrency, expiry, attendance corrections, calendar filtering and dashboard totals. |
| Database indexes | All eight models passed index verification on the replica set, including the unique attendance date, one open checkout and rate-limit TTL indexes. |
| Chrome UI | Desktop at 1440 × 1000, tablet at 768 × 1024 and touch-enabled mobile emulation at 390 × 844. The checked views had no viewport overflow or uncaught page errors. |
| Chrome interactions | Passed landing preview toggles, theme persistence, mobile navigation, reduced motion, owner sign-in and sidebar collapse, plan and trainer creation, QR download, owner charts and member search, destructive-action cancellation, attendance login return and check-in, duplicate state, calendar navigation, member profile edits and trainer interest submission. |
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
