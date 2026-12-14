# GymPulse

**Train. Track. Transform.**

GymPulse is a single-gym management platform. The gym owner manages members, memberships, trainer listings, attendance, and payments. Members can buy a membership through Cashfree, check in with the gym’s permanent QR code, and review their progress in a monthly attendance calendar.

[API reference](#api-reference) · [Testing](#testing)

## Features

| Owner workspace | Member portal |
| --- | --- |
| Dashboard with registered, active and expired member counts, today’s check-ins, verified revenue and recent activity | Account registration, login, membership validity and profile editing |
| Member search, creation, editing, deactivation, reactivation and individual record history | Plan browsing and Cashfree checkout with verified membership activation |
| Plan and trainer listings with pricing, availability and associated members | Trainer profiles and interest requests |
| Attendance search, date filters, manual entry and corrections, permanent QR download and print | Mobile check-in with login return, duplicate handling, selectable calendar dates and visit history |
| Payment search and status filters, revenue and attendance trends, membership distribution | Payment history and transaction status |

## Run locally

Use Node.js 22 and a MongoDB Atlas cluster or local replica set. Install from the backend directory.

```sh
cd backend
npm install
```

If `.env` is missing, copy `.env.example` to `.env`. Set `MONGODB_URI` and generate a random `JWT_SECRET` with `node -e 'console.log(require("node:crypto").randomBytes(48).toString("hex"))'`. Use your local origin for `APP_URL`.

```sh
npm start
```

Open `http://localhost:3000` by default. Express serves the HTML and assets directly from `frontend/`, with JSON endpoints under `/api`. Installation compiles Tailwind and prepares the local browser assets. Run `npm run build` after changing frontend files that use Tailwind utilities. Use `npm run dev` to restart Node on backend source changes. Run all npm commands below from `backend/`.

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

Create a Brevo API key and verify a sender in your Brevo account. Set `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, and optionally `BREVO_SENDER_NAME`. Set `APP_URL` to the origin recipients should open. Welcome, activation, payment and expiry reminder emails use branded inline templates. Verified renewals use the existing renewal confirmation template.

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
├── backend/
│   ├── app.js                    Express entry point and static serving
│   ├── controllers/              API request handlers
│   ├── cron/                     Expiry reminder job
│   ├── middleware/               Authentication, role checks and rate limiting
│   ├── models/                   Mongoose schemas and indexes
│   ├── routes/                   Express API routers
│   ├── scripts/                  Frontend assets, owner setup and index verification
│   ├── services/                 Cashfree and Brevo integrations
│   ├── tests/                    Unit tests and isolated MongoDB integration tests
│   ├── utils/                    Configuration, connection, dates and validation
│   ├── .env.example
│   ├── package.json
│   ├── package-lock.json
│   └── node_modules/             Created by npm install
├── frontend/
│   ├── assets/                   Logo, generated Lucide icons and browser libraries
│   ├── css/                      Tailwind input, generated utilities and custom styles
│   ├── js/                       Vanilla JavaScript views, navigation and animations
│   └── *.html                    Public, owner and member entry pages
├── .gitignore
└── README.md
```

## Stack and design

| Layer | Versions in the lockfile |
| --- | --- |
| Runtime and data | Node.js 22 target, JavaScript and CommonJS, Express 5.3.0, MongoDB Atlas, Mongoose 9.13.4 |
| Authentication and configuration | jsonwebtoken 9.0.3, bcrypt 6.0.0, dotenv 18.0.10 |
| Integrations | Cashfree Node SDK 6.0.6 and Cashfree Web SDK v3, official Brevo SDK 6.2.0, cron 4.4.2, qrcode 1.5.4 |
| Frontend | HTML5, CSS3 and vanilla JavaScript, compiled Tailwind CSS 4.3.5, GSAP and ScrollTrigger 3.15.1, Lenis 1.3.30, Chart.js 4.6.3, Lucide 1.91.0 |
| Typography | System sans-serif stack. The frontend build includes third-party library notices |

The frontend uses a permanent near-black and emerald theme and responsive layouts for the public, owner and member pages. The public dashboard is assembled from HTML, CSS and SVG and labeled as a demonstration. GSAP and ScrollTrigger handle entrances, chart strokes, counters and selective scroll effects. Lenis and pointer motion run on compatible desktop devices. The application respects the device’s reduced-motion preference. Chart.js draws database-backed charts in the owner workspace. Dashboard navigation keeps the sidebar and top bar mounted, loads API data with fetch, and uses browser history for back, forward, and direct section links.

The backend follows the controller, model, route, middleware and service organization of the [Salon Appointment Booking System](https://github.com/hkrrishu/SalonAppointmentBookingSystem). The design uses the atmosphere of the [commercial GymPulse reference](https://www.gympulse.co.in/#features) with independently designed branding, layout and copy.

## Current boundaries

- The static QR URL can be reused outside the gym. It tracks consistency and requires a valid member session and membership.
- Renewal is manual and opens at seven 24-hour days remaining, inclusive. A verified early renewal starts exactly when the active period ends. A verified purchase made after expiry starts at Cashfree’s payment completion time. An upcoming period blocks another advance renewal.
- Trainer selection records interest for the owner. Paid coaching is pending decisions on package length, assigned service and renewal.
- Logout revokes all active sessions for the account. Members who share a mobile number can sign in with their unique email.
- Brevo delivery is best-effort. Reminders run through the local cron or manually.
- Live Atlas connectivity, Cashfree sandbox transactions and Brevo delivery require verification with the respective accounts.

## API reference

Routes use the `/api` prefix and return JSON. Monetary amounts are integer INR paise. Record IDs are MongoDB ObjectIds unless documented as Cashfree order IDs. Timestamps return ISO 8601 UTC values. Attendance calendar dates use `YYYY-MM-DD` in the configured gym timezone.

Authenticated requests include the HttpOnly `gympulse_session` JWT cookie received on login or signup. Browsers call the same origin. State-changing requests reject cross-site origins except for provider-to-server webhook traffic, which is authenticated by Cashfree’s signature. Send a JSON object for requests with a body.

Most lists accept `page` and `limit` and return `{ items, page, limit, total }`. The default page size is 20 and the maximum is 100. Standard errors return `{ success: false, message }`. The API uses `400` for invalid input, `401` for missing or invalid auth, `403` for forbidden actions, `404` for absent records, `409` for conflicts, `429` for rate limiting, and `502` or `503` for provider or service availability failures.

### Accounts and public catalogue

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Process liveness |
| `POST /user/signup` | Public | Create and sign in a member using `name`, `email`, `phone`, `password` |
| `POST /user/login` | Public | Sign in using `identifier` (email or Indian mobile number) and `password` |
| `POST /user/logout` | Authenticated | Clear the cookie and invalidate the account’s active sessions |
| `GET /user/profile` | Authenticated | Return the signed-in user |
| `PUT /user/profile` | Authenticated | Update the signed-in user’s `name`, `email`, and `phone` |
| `GET /user/dashboard` | Member | Return profile, membership status and remaining days, training, check-in counts and recent payments |
| `GET /user/memberships` | Member | Page through the signed-in member’s membership history |
| `GET /user/payments` | Member | Page through the member’s own payments |
| `GET /membership` | Public | Browse active membership plans |
| `GET /trainers` | Public | Browse active trainers |
| `POST /trainers/:id/request` | Member | Register interest in a trainer, idempotently |

Mobile numbers use a 10-digit Indian number with an optional `+91` prefix. Send the registration password as entered. It must have at least eight characters with at most 72 UTF-8 bytes. The owner role is available through the setup command.

### Attendance

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /attendance/eligibility` | Member | Check membership eligibility and retrieve any existing record for today |
| `POST /attendance/check-in` | Member | Record a check-in with the authenticated member’s ID and the current server timestamp |
| `GET /attendance/month?month=YYYY-MM` | Member | Return calendar entries, the gym’s current date and the month’s attendance count |
| `GET /attendance/history` | Member | Page through the member’s own visit history |

A new check-in returns `201` and an existing check-in returns `200` with the original record and `alreadyMarked: true`. A membership must cover the server-generated check-in timestamp. Additional fields in the member check-in request do not control identity or time.

### Payments

| Method and path | Access | Purpose |
| --- | --- | --- |
| `POST /payment/create-order` | Member | Use `planId` to open or resume checkout and return its Cashfree session ID |
| `POST /payment/status/:orderId` | Member | Reconcile a member-owned order with Cashfree |
| `POST /payment/webhook` | Cashfree | Verify signature headers against the original body and reconcile the referenced order |

Checkout and membership activation use the stored plan snapshot. The provider must report the matching INR order as paid and return a successful transaction with the matching amount and currency. Activation inserts the membership in the same MongoDB transaction that marks the payment paid. Unique order, transaction and membership-payment indexes preserve idempotency. An unsuccessful attempt can leave the original Cashfree checkout open for retries.

```json
{
  "planId": "070f45112428ac155942d71a"
}
```

### Owner workspace

All routes below require the owner role. Member, plan and trainer index routes return paginated results.

| Method and path | Purpose |
| --- | --- |
| `GET /admin/settings` | Return the gym timezone |
| `GET /admin/dashboard` | Return counts, revenue, recent activity, trends and active plan distribution |
| `GET /admin/members?q=&status=` | Search name or email and filter by `active` or `inactive` account |
| `POST /admin/members` | Create a member with `name`, `email`, `phone`, `password` |
| `GET /admin/members/:id/memberships` | Page through the selected member’s membership history |
| `GET /admin/members/:id` | Return profile and histories. Accepts `attendancePage`, `paymentPage`, `trainingPage` |
| `PUT /admin/members/:id` | Edit name, email and phone. Accepts optional boolean `active` |
| `DELETE /admin/members/:id` | Deactivate the account and revoke active sessions |
| `GET /admin/plans` | List plans including inactive entries |
| `POST /admin/plans`, `PUT /admin/plans/:id` | Create or edit a plan |
| `GET /admin/plans/:id/members` | Page through associated purchases with member details |
| `GET /admin/trainers` | List trainers including inactive entries |
| `POST /admin/trainers`, `PUT /admin/trainers/:id` | Create or edit a trainer |
| `GET /admin/trainers/:id/members` | Page through training records with member details |
| `GET /admin/attendance?date=&q=` | Filter by gym date or `all`, and by member name or email. Defaults to today |
| `POST /admin/attendance`, `PUT /admin/attendance/:id` | Enter or correct a check-in with `userId` and ISO `checkedInAt` including a timezone |
| `DELETE /admin/attendance/:id` | Remove an incorrect record |
| `GET /admin/attendance/qr` | Return the permanent attendance URL and its PNG data URL |
| `GET /admin/payments?q=&status=` | Search by member, service, order or transaction ID. Filter by `pending`, `paid`, `failed` or `cancelled` |

Plan bodies require `name`, `description`, `pricePaise` and `durationDays`. Optional `benefits` accepts up to 12 strings of 160 characters each. Trainer bodies require `name`, `specialization`, `bio` and `pricePaise`. Trainers accept an optional HTTPS `imageUrl`. Both accept a boolean `active` and use `true` when omitted. Existing purchases retain their original terms when a plan changes.

Owner attendance forms convert the entered gym-local time to UTC. The server rejects future times and requires a membership that covers the recorded timestamp. The attendance date is calculated from that timestamp in the gym timezone.

## Membership lifecycle

Checkout reserves one open payment per member. It captures the selected plan’s name, price, duration and benefits, and rechecks renewal eligibility under a per-member transaction lock. A verified payment and its membership record are committed together. Overlapping periods are prevented by placing a newly verified period at the later of payment completion and the last expiry. Upcoming periods do not authorize attendance until their start time.

History uses membership and payment records. Existing plans and purchases without recorded benefits display no benefit list. Legacy history derives the initial purchase from the first membership and reads the original payment timestamp when available. No migration or new indexes are required.

## Payments and finance

Open **Payments** in the owner workspace. Record a cash grant by selecting an active member and published membership plan, entering the amount actually received and the payment date in the gym timezone, and confirming. An optional due date applies to remaining dues. Enter zero for an unpaid grant. A new period starts at activation unless it is an eligible early renewal. An open Cashfree checkout must be resolved before recording a cash grant for that member.

The outstanding dues table supports member search and due-date filters. Collecting dues creates a separate cash transaction and cannot exceed the server-calculated balance. Access follows the membership period, even with outstanding dues.

Refund a specific successful transaction. For cash, confirm that cash was returned. For Cashfree, GymPulse reserves the amount before submitting requests and verifies the refund through Cashfree’s lookup API. Use **Verify / retry** for pending requests. The provider can process refunds asynchronously, and GymPulse applies a refund only after verified success. For each refund, choose whether to reduce the agreed charge or reopen a balance, and separately whether to revoke the associated membership. Revocations are timestamped and preserve the original period and other membership records. [Cashfree Create Refund](https://www.cashfree.com/docs/api-reference/payments/latest/refunds/create-refund) · [Cashfree Get Refund](https://www.cashfree.com/docs/api-reference/payments/latest/refunds/get-refund)

- Successful collections include a downloadable PDF receipt. Cash receipts include the balance at the time of collection. Refunds remain separate entries. Older Cashfree receipts use the current member name when no original name snapshot exists.
- Today’s and this month’s headline gross figures use all methods. Filtered totals and the daily or monthly chart use the selected dates, method, and transaction status. Net collections subtract completed refunds from gross collections.
- The CSV export includes all transactions matching the report filters. Currency is INR and the exported transaction timestamp is UTC.
- Members can see their own cash transactions, refunds, balances and due dates in the member dashboard and profile. Receipts use the same session as the dashboard.

### Finance API

All owner endpoints below require owner authorization.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/finance/report` | Filter transactions by `from`, `to`, `method`, and `status` |
| GET | `/api/admin/finance/export` | Download filtered CSV |
| GET | `/api/admin/finance/dues` | Search balances by `q` and filter by `due` |
| GET | `/api/admin/finance/accounts/:id/entries` | Review collection and refund history |
| POST | `/api/admin/finance/cash` | Record cash or unpaid membership activation |
| POST | `/api/admin/finance/accounts/:id/collect` | Apply cash to an existing balance |
| POST | `/api/admin/finance/accounts/:id/refund` | Record cash refund or request Cashfree refund |
| POST | `/api/admin/finance/refunds/:reference/verify` | Verify or retry the same Cashfree refund |
| GET | `/api/user/finance/entries`, `/api/user/finance/dues` | Read the signed-in member’s financial history and dues |
| GET | `/api/user/finance/receipts/:reference` | Download a receipt as the member or owner |

For cash operations and refund creation, send a UUID in `key`. Retry the same operation with the same UUID and body. The database rejects reuse for a different operation. Pass all amounts as integer paise.

### Finance storage and setup

Run `npm install` in `backend/` to install PDFKit. Setup uses the existing MongoDB replica set and Cashfree credentials. No migration is required. `CashAccount` stores cash membership purchases and has a unique internal reference. `FinanceEntry` stores individual collections, unpaid grants, and refunds with an operation ID, owner, amount, and date. Indexes cover purchase history, member history, and report dates. Memberships retain the original dates and store revocation separately. Cash purchases use their own reference instead of a Cashfree order.

## Testing

From `backend/`, run `npm test` for the unit tests. Run the full suite with an isolated loopback MongoDB replica set URI.

```sh
GYMPULSE_TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm test
```

The suite creates an isolated database and removes it at teardown. It covers direct Express asset serving, authentication and roles, owner management, payment verification and transaction idempotency, signed webhook handling, attendance rules and dashboard totals. The payment tests use local Cashfree fixtures. `npm run db:indexes` checks the indexes on the database configured in `.env`.

### Refactor verification

A clean `npm install` and `npm start` passed on Node.js 22.24.0. All 11 automated tests and all eight MongoDB model index checks passed on an isolated replica set. Chrome exercised both dashboards, catalogue and owner forms, the attendance QR and check-in flow, profile edits, and payment status with fixture data. Sidebar navigation issued zero document requests, and the desktop, tablet and mobile checks reported no missing assets, unexpected API errors or uncaught page errors.

### Phase 2 verification

All 13 tests passed on Node.js 22 with an isolated MongoDB replica set. The finance tests cover full, partial and unpaid cash activation, duplicate and concurrent collections, refund limits and state changes, explicit revocation, receipt access, cash reports, and CSV escaping. Chrome verified the owner cash grant and collection flows, receipt links, and existing dashboard navigation. Cashfree responses were verified with fixtures. Live refunds and Brevo delivery require sandbox or production account testing.

## Password reset, profile and membership cards

The login page links to **Forgot password**. Reset responses are generic. GymPulse sends a 15-minute, single-use link through Brevo using `APP_URL`. The database stores only a hash of the token. A successful reset invalidates the account’s current sessions.

Members can edit their emergency contact and optionally provide a date of birth. Photo upload accepts non-animated JPEG, PNG and WebP up to 2 MB and uses Sharp to decode and normalize the content to JPEG. Photos are stored privately. The API delivers them only to the member or an authorized owner, and the UI falls back to initials. Members and owners can download a membership card showing the current period, or the last applicable period if coverage has ended.

For photos, configure `AWS_REGION` and `AWS_PROFILE_BUCKET` and give the application AWS credentials through the default SDK credential chain. Block public access on the bucket. Limit the app identity to `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` under the bucket’s `gympulse/profile/` prefix. [AWS SDK for JavaScript S3 guide](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/javascript_s3_code_examples.html)

The PDF invoices group member, membership, and payment details and use gym-local dates in the sanitized filenames. The receipt authorization and stored financial values are unchanged.

## Gym operations and notifications

Owners manage announcements, rules, closure ranges, and weekly opening hours from **Gym operations**. Announcements become visible on their publication date after publishing and remain visible through their optional expiry date. Rules and announcements can be archived. Weekly schedules use dated versions and start no earlier than the next gym day. Future schedules and closures can be edited before they apply.

Members see published gym updates and use the notification bell to review and mark their records as read. Financial and membership events create notifications in the same database transaction as the underlying operation. Live announcements, upcoming closures, and relevant membership expiry notices enter the member’s inbox when it is next loaded. This phase uses standard API requests.

The existing reminder job skips periods with a scheduled successor and sends birthday greetings on the gym-local birthday for members who provided a date. Cash collections reuse the payment confirmation template. Scheduled emails and payment confirmations use persistent delivery keys. A recorded send attempt is retained, including a failed attempt, to avoid duplicate delivery after an ambiguous provider response. Use `npm run reminders:run` for a manual pass, or enable the existing cron setting for automatic runs.

## Attendance goals and achievements

Streaks count consecutive opening days from actual attendance records. Closures and scheduled closed weekdays are excluded, and a missed check-in can break the current streak only after that gym calendar day has ended. Days before the first configured schedule are treated as open because the system has no earlier schedule history. The existing check-in endpoint continues to follow membership eligibility.

The default monthly target is 20 visits, capped at the number of opening days for that month. Members can set targets for current and future months. Saved past targets remain available. Goal progress counts opening-day visits. Total-visit badges count all recorded visits. Achievements are derived from attendance and goals on read, so owner corrections can remove an achievement that no longer qualifies.

### Roadmap storage

The user model gained optional private profile fields and an expiring reset-token hash with a sparse unique index. New collections store dated gym operations, notifications, email delivery keys, and monthly attendance goals. The schedule effective date and member/month goal have unique indexes. Notification indexes cover member ordering and unread lookups. Existing records require no migration.

`@aws-sdk/client-s3` handles private storage and `sharp` validates and normalizes images. The existing PDFKit dependency renders invoices and membership cards. Live S3, Brevo, and Cashfree operations require the associated external accounts.

## Owner analytics and reports

Open **Analytics** and choose gym-local dates and a daily, ISO weekly, monthly or yearly grouping. The preceding comparison period contains the same number of calendar days. Gross includes completed collections from Cashfree and cash. Refunds include completed refunds. Net is gross minus completed refunds. These figures measure collections. Outstanding dues show the current unpaid balance independently of the collection dates. The payment-method filter applies to transaction series.

- **Registered members** includes deactivated accounts. **Inactive accounts** counts only deactivated accounts. Active and expired membership counts use each member’s latest started, non-revoked period. Upcoming periods begin contributing when they start.
- **On-time renewal rate** counts non-revoked periods expiring in the selected range whose successor started at or before the expiry, divided by non-revoked periods that have already expired in that range.
- **30-day retention** uses only expiries at least 30 days old. It counts those members whose next period started within 30 days of expiry. Both rates display a dash when the denominator is zero.
- **Inactive attendance** shows holders of a current membership with no check-in in the last 30 gym-local calendar days. Members without any check-in enter this list once their current membership has run for 30 days. The overview shows up to 25 approaching expiries and 25 inactive-attendance records.
- CSV, XLSX and print previews support members, memberships, payments, dues, attendance and analytics. Exports include up to 5,000 matching rows per request and neutralize spreadsheet formulas in text fields. Narrow the reporting dates or search if the export exceeds this limit. Monetary amounts in downloads are integer paise. The date filter follows registration, membership start, payment, balance creation or check-in dates respectively.

## Member support and gym tours

Members can submit feedback or complaints with an optional rating, and view the owner’s response. Support tickets have separate references and retain the member–owner conversation. Owners can update ticket status and reply. Members receive in-app notifications for owner replies and status changes. A ticket accepts up to 200 replies. Members can open a new ticket if further discussion is needed.

Visitors can request a tour from the public homepage. Configure opening hours in **Gym operations** before accepting requests. Tours start on the hour or half-hour, last 30 minutes, and must fit the effective opening hours in the gym timezone within the next 90 days. Holiday closures take precedence. A request starts pending. Owners manage approvals, rejections, rescheduling, cancellations and completion in **Gym tours**. Only one tour can be approved per slot. Duplicate requests using the same email and requested slot are rejected. Existing Brevo credentials enable branded request and status emails. The request and status are saved independently of email delivery.

The new feedback, ticket and tour collections and indexes initialize through the normal database setup. No data migration or new environment variables are required. Existing MongoDB replica set support is required for transactional support notifications.

## Live dashboard updates

Authenticated dashboards open one native EventSource connection to `/api/events`. Events contain only lists of changed data categories. The active section refreshes affected API data, and reconnecting refreshes its registered data to recover events missed during the disconnect. Owner notifications and member-specific refreshes use different audiences. Streams send a heartbeat every 20 seconds, expire with the session and support up to four connections per account and 250 per process.

The broadcaster is in memory and serves a single Express process. Horizontal scaling requires coordination between processes for each dashboard to receive writes from every instance. If using a reverse proxy, keep SSE response buffering disabled and configure its idle timeout above the heartbeat interval.
