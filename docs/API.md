# GymPulse HTTP API

Routes use the `/api` prefix and return JSON. Monetary amounts are integer INR paise. Record IDs are MongoDB ObjectIds unless documented as Cashfree order IDs. Timestamps return ISO 8601 UTC values. Attendance calendar dates use `YYYY-MM-DD` in the configured gym timezone.

Authenticated requests include the HttpOnly `gympulse_session` JWT cookie received on login or signup. Browsers call the same origin. State-changing requests reject cross-site origins except for provider-to-server webhook traffic, which is authenticated by Cashfree’s signature. Send a JSON object for requests with a body.

Most lists accept `page` and `limit` and return `{ items, page, limit, total }`. The default page size is 20 and the maximum is 100. Standard errors return `{ success: false, message }`. The API uses `400` for invalid input, `401` for missing or invalid auth, `403` for forbidden actions, `404` for absent records, `409` for conflicts, `429` for rate limiting, and `502` or `503` for provider or service availability failures.

## Accounts and public catalogue

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Process liveness |
| `POST /user/signup` | Public | Create and sign in a member using `name`, `email`, `phone`, `password` |
| `POST /user/login` | Public | Sign in using `identifier` (email or Indian mobile number) and `password` |
| `POST /user/logout` | Authenticated | Clear the cookie and invalidate the account’s active sessions |
| `GET /user/profile` | Authenticated | Return the signed-in user |
| `PUT /user/profile` | Authenticated | Update the signed-in user’s `name`, `email`, and `phone` |
| `GET /user/dashboard` | Member | Return profile, membership status and remaining days, training, check-in counts and recent payments |
| `GET /user/payments` | Member | Page through the member’s own payments |
| `GET /membership` | Public | Browse active membership plans |
| `GET /trainers` | Public | Browse active trainers |
| `POST /trainers/:id/request` | Member | Register interest in a trainer, idempotently |

Mobile numbers use a 10-digit Indian number with an optional `+91` prefix. Send the registration password as entered. It must have at least eight characters with at most 72 UTF-8 bytes. The owner role is available through the setup command.

## Attendance

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /attendance/eligibility` | Member | Check membership eligibility and retrieve any existing record for today |
| `POST /attendance/check-in` | Member | Record a check-in with the authenticated member’s ID and the current server timestamp |
| `GET /attendance/month?month=YYYY-MM` | Member | Return calendar entries, the gym’s current date and the month’s attendance count |
| `GET /attendance/history` | Member | Page through the member’s own visit history |

A new check-in returns `201` and an existing check-in returns `200` with the original record and `alreadyMarked: true`. A membership must cover the server-generated check-in timestamp. Additional fields in the member check-in request do not control identity or time.

## Payments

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

## Owner workspace

All routes below require the owner role. Member, plan and trainer index routes return paginated results.

| Method and path | Purpose |
| --- | --- |
| `GET /admin/settings` | Return the gym timezone |
| `GET /admin/dashboard` | Return counts, revenue, recent activity, trends and active plan distribution |
| `GET /admin/members?q=&status=` | Search name or email and filter by `active` or `inactive` account |
| `POST /admin/members` | Create a member with `name`, `email`, `phone`, `password` |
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

Plan bodies require `name`, `description`, `pricePaise` and `durationDays`. Trainer bodies require `name`, `specialization`, `bio` and `pricePaise`. Trainers accept an optional HTTPS `imageUrl`. Both accept a boolean `active` and use `true` when omitted. Existing purchases retain their original terms when a plan changes.

Owner attendance forms convert the entered gym-local time to UTC. The server rejects future times and requires a membership that covers the recorded timestamp. The attendance date is calculated from that timestamp in the gym timezone.
