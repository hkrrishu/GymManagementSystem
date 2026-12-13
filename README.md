# GymPulse

**Train. Track. Transform.**

GymPulse is a single-gym management platform. The gym owner manages members, memberships, trainer listings, attendance, and payments. Members can buy a membership through Cashfree, check in with the gym’s permanent QR code, and review their progress in a monthly attendance calendar.

[API reference](docs/API.md) · [Verification and screenshots](docs/VERIFICATION.md)

## Features

| Owner workspace | Member portal |
| --- | --- |
| Dashboard with registered, active and expired member counts, today’s check-ins, verified revenue and recent activity | Account registration, login, membership validity and profile editing |
| Member search, creation, editing, deactivation, reactivation and individual record history | Plan browsing and Cashfree checkout with verified membership activation |
| Plan and trainer listings with pricing, availability and associated members | Trainer profiles and interest requests |
| Attendance search, date filters, manual entry and corrections, permanent QR download and print | Mobile check-in with login return, duplicate handling, selectable calendar dates and visit history |
| Payment search and status filters, revenue and attendance trends, membership distribution | Payment history and transaction status |

## Run locally

Use Node.js 22 and npm. An Atlas cluster or a local MongoDB replica set supports the membership activation transaction.

```sh
npm ci
cp backend/.env.example backend/.env
node -e 'console.log(require("node:crypto").randomBytes(48).toString("hex"))'
npm run db:indexes
npm run build
npm start
```

Before running the database and build commands, set `MONGODB_URI` and the generated `JWT_SECRET` in `backend/.env`. The default local address is `http://localhost:3000`. Use `npm run dev` to rebuild assets once and restart the Node process on source changes. Run `npm run build` after editing frontend files to refresh the compiled assets in `dist/`.

### MongoDB Atlas

1. Set up an Atlas cluster and create a database user scoped to the `gympulse` database. The user needs to read and write records and create the declared indexes.
2. Add the application’s outbound network addresses to the Atlas IP access list. Add your current IP for local development.
3. In Atlas, open the cluster’s **Connect** dialog, select **Drivers**, and copy the Node.js SRV URI. Fill in the percent-encoded database credentials and include the database name in the URI path.
4. Set `MONGODB_URI` and run `npm run db:indexes`. The command connects and verifies compound, unique, partial and TTL indexes. [Atlas driver connection guide](https://www.mongodb.com/docs/atlas/driver-connection/)

### Create the owner account

Set `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PHONE`, and `ADMIN_PASSWORD` in `backend/.env` temporarily, then run `npm run admin:create`. GymPulse requires at least 8 characters after trimming surrounding whitespace and at most 72 UTF-8 bytes for owner and member passwords. Remove the four setup values after the command succeeds. Sign in at `/login.html` and create plans or trainers in the owner workspace. An email already registered to a member is rejected by the script.

### Cashfree sandbox

1. Obtain sandbox Payment Gateway credentials and set `CASHFREE_ENV=SANDBOX`, `CASHFREE_CLIENT_ID`, and `CASHFREE_CLIENT_SECRET`.
2. Set `APP_URL` to the origin of the app where checkout will run. Use a Cashfree-approved HTTPS domain for a hosted checkout test. The app builds the return URL from this origin.
3. Configure Cashfree payment webhooks for `/api/payment/webhook` on the same public origin. GymPulse verifies the signed raw request and fetches the current order and transaction data from Cashfree before applying any changes. The return page also checks status through the backend.
4. Create an active plan in the owner workspace. Sign in separately as a member, choose a plan and use Cashfree’s sandbox payment data. A verified payment writes the final payment and the membership together. [Cashfree web checkout](https://www.cashfree.com/devstudio/preview/pg/web/checkout) · [Webhook signature verification](https://www.cashfree.com/devstudio/preview/pg/tools/webhookVerification)

### Brevo

Create a Brevo API key and verify a sender in your Brevo account. Set `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, and optionally `BREVO_SENDER_NAME`. Set `APP_URL` to the origin recipients should open. Welcome, activation, payment and expiry reminder emails use branded inline templates. A renewal confirmation template is ready for the eventual renewal flow.

Use `ENABLE_REMINDER_CRON=true` with a continuously running local Node process. The job checks every 30 minutes for memberships expiring within three days. `npm run reminders:run` performs one manual pass. Registration and payment remain valid if email delivery fails. [Brevo Node.js SDK](https://developers.brevo.com/guides/node-js)

## Environment variables

| Variable | Use |
| --- | --- |
| `MONGODB_URI` | Atlas SRV URI or a local replica set URI |
| `JWT_SECRET` | Random signing secret of at least 32 characters |
| `APP_URL` | Canonical application origin for QR codes, email links and Cashfree returns |
| `PORT` | Local Express port, default `3000` |
| `GYM_TIMEZONE` | IANA gym timezone, default `Asia/Kolkata` |
| `CASHFREE_ENV` | `SANDBOX` by default. Use `PRODUCTION` with separate production credentials and the approved production origin |
| `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET` | Required for Cashfree order creation, verification and webhook processing |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | Enable transactional emails when both are set |
| `BREVO_SENDER_NAME` | Sender’s display name, default `GymPulse` |
| `ENABLE_REMINDER_CRON` | Opt-in cron for the local server, default `false` |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PHONE`, `ADMIN_PASSWORD` | Owner setup command inputs |
| `GYMPULSE_TEST_MONGODB_URI` | Optional loopback replica set URI for the integration test suite |

## Single-project Vercel setup

When ready to deploy, import the repository as a Vercel project with the repository root selected, choose **Other** as the framework preset and use Node.js 22. Use `npm ci` for installation, `npm run build` for the build, and `dist` for the output directory. `vercel.json` serves the compiled pages and assets statically and routes `/api/*` to the Express function at `api/index.js`. Preview deployments should use their own database and sandbox credentials.

Add the application variables in Vercel Project Settings and set `APP_URL` to the final HTTPS origin before printing the permanent attendance QR. Confirm the Vercel function can reach Atlas using the network access configuration available for the chosen Vercel plan. After a future deployment, check `/api/health`, then open the public catalogue to exercise the database connection, followed by the owner and member workflows.

The Express function uses the unmodified HTTP request stream for JSON body limits and Cashfree signature verification. The build sets `NODEJS_HELPERS=0` so Express handles request parsing. Run expiry reminders manually from a configured environment when hosting on Vercel. [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json) · [Vercel rewrites](https://vercel.com/docs/routing/rewrites)

## Data model

| Collection | Details |
| --- | --- |
| `users` | Unique normalized email, bcrypt password hash, role, active flag and session version |
| `membershipplans` | Name, description, price in integer paise, duration in days and active flag |
| `memberships` | References a user, plan and unique payment. Stores original plan name, price, duration and UTC start and expiry timestamps |
| `trainers` | Trainer name, specialization, biography, an optional public HTTPS image and displayed charge |
| `personaltrainings` | References the member and trainer. Records a name and charge snapshot, interest or purchase status and an optional payment reference. A partial unique index deduplicates interest in the same trainer |
| `attendances` | References the member and recorder. Stores the UTC timestamp and a calendar date in the gym timezone. A compound unique index allows one check-in per member per date |
| `payments` | References the member and plan. Stores server-side purchase snapshots, Cashfree order and transaction IDs, currency, status and checkout expiry. A partial unique index limits open checkouts per member |
| `ratelimits` | Shared fixed-window counters with a TTL index for sensitive endpoints |

A user can have many purchases, check-ins and training interests. A plan can have many purchases, and a trainer can have many associated members. Purchases reference the current catalogue for relationships and retain independent display snapshots. Payment, attendance and member history stay available when an account or catalogue listing is deactivated. The API reads current membership validity from the stored timestamps. A purchased day is a 24-hour period, and the calendar uses the gym’s local day.

## Project structure

```text
.
├── api/
│   └── index.js                  Vercel Express adapter
├── backend/
│   ├── app.js                    Express entry point
│   ├── controllers/              User, owner, membership, trainer, attendance and payment handlers
│   ├── cron/                     Expiry reminder job
│   ├── middleware/               Authentication, role checks and database-backed rate limiting
│   ├── models/                   Mongoose schemas and indexes
│   ├── routes/                   Express routers
│   ├── scripts/                  Owner setup, index verification and frontend build
│   ├── services/                 Cashfree client and Brevo templates
│   ├── tests/                    Node tests and isolated MongoDB integration suite
│   ├── utils/                    Configuration, connection, date and input handling
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── assets/                   Original heartbeat brand mark
│   ├── css/                      Tailwind input, design system and motion styles
│   ├── js/                       Vanilla JavaScript for the individual pages
│   ├── index.html                Public landing page
│   ├── login.html, signup.html
│   ├── admin.html, dashboard.html
│   ├── membership.html, trainers.html
│   ├── attendance.html, profile.html, payment-success.html
├── docs/                         API reference, verification and screenshots
├── package.json, package-lock.json
├── vercel.json
└── README.md
```

## Stack and design

| Layer | Versions in the lockfile |
| --- | --- |
| Runtime and data | Node.js 22 target, JavaScript and CommonJS, Express 5.3.0, MongoDB Atlas, Mongoose 9.13.4 |
| Authentication and configuration | jsonwebtoken 9.0.3, bcrypt 6.0.0, dotenv 18.0.10 |
| Integrations | Cashfree Node SDK 6.0.6 and Cashfree Web SDK v3, official Brevo SDK 6.2.0, cron 4.4.2, qrcode 1.5.4 |
| Frontend | HTML5, CSS3 and vanilla JavaScript, compiled Tailwind CSS 4.3.5, GSAP and ScrollTrigger 3.15.1, Lenis 1.3.30, Chart.js 4.6.3, Lucide 1.91.0 |
| Typography | System sans-serif stack, matching the public reference’s computed typography. The frontend build includes the existing font and library notices |

The frontend uses a permanent near-black and emerald theme and responsive layouts for the public, owner and member pages. The public dashboard is assembled from HTML, CSS and SVG and labeled as a demonstration. GSAP and ScrollTrigger handle entrances, chart strokes, counters and selective scroll effects. Lenis and pointer motion run on compatible desktop devices. The application respects the device’s reduced-motion preference. Chart.js draws database-backed charts in the owner workspace.

The backend follows the controller, model, route, middleware and service organization of the [Salon Appointment Booking System](https://github.com/hkrrishu/SalonAppointmentBookingSystem). The design uses the atmosphere of the [commercial GymPulse reference](https://www.gympulse.co.in/#features) with independently designed branding, layout and copy.

## Current boundaries

- The static QR URL can be reused outside the gym. It tracks consistency and requires a valid member session and membership.
- A new membership starts at verified payment time. Checkout permits a new purchase after expiry and blocks purchases while a membership is active. Early renewal, overlapping memberships and automatic renewal remain open decisions.
- Trainer selection records interest for the owner. Paid coaching is pending decisions on package length, assigned service and renewal.
- Logout revokes all active sessions for the account. Members who share a mobile number can sign in with their unique email.
- Brevo delivery is best-effort. Reminders run through the local cron or manually.
- The Vercel deployment, live Atlas connection, Cashfree sandbox transactions and Brevo delivery still need verification with account access and real credentials.

See [verification](docs/VERIFICATION.md) for executed checks and [the API reference](docs/API.md) for routes and request examples.
