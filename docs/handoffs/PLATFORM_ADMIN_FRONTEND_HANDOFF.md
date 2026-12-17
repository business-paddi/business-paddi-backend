# Platform admin: frontend integration

These read-only routes inspect users and businesses across the entire platform.
They require an explicit, active `PlatformAdminGrant` **and** the normal active,
email-verified user session. Business owner/admin roles and `audit_logs:view`
do not confer platform access. Existing business-scoped endpoints are unchanged.

## Routes

All paths below include the backend's `/api` prefix.

| Method and path                   | Successful response                                       | Query parameters                                                                                        |
| --------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| GET `/api/admin/access`           | `{ "isPlatformAdmin": true }`                             | None                                                                                                    |
| GET `/api/admin/users`            | `{ "items": User[], "nextCursor": string or null }`       | `q`, `status`, `limit`, `cursor`                                                                        |
| GET `/api/admin/users/:id`        | `{ "user": UserDetail }`                                  | None                                                                                                    |
| GET `/api/admin/businesses`       | `{ "items": Business[], "nextCursor": string or null }`   | `q`, `status`, `memberUserId`, `limit`, `cursor`                                                        |
| GET `/api/admin/businesses/:id`   | `{ "business": BusinessDetail }`                          | None                                                                                                    |
| GET `/api/admin/audit-events`     | `{ "items": AuditEvent[], "nextCursor": string or null }` | `userId`, `businessId`, `eventType`, `category`, `outcome`, `severity`, `from`, `to`, `limit`, `cursor` |
| GET `/api/admin/security/reports` | `SecurityReport` below                                    | `from`, `to`, `userId`, `businessId`                                                                    |

Use the existing cookie-authenticated API client (`credentials: 'include'` for
fetch). The server uses the HttpOnly `accessToken` cookie; an arbitrary admin
header, bearer token or business role is not a substitute. Keep the existing
session-refresh flow for 401. Treat 403 as unavailable platform access, not a
reason to refresh credentials repeatedly.

Responses are plain JSON objects, consistent with the existing backend. There
is **no** additional `{ data: ... }` or `{ success: ... }` wrapper. All matched
admin responses, including authentication/authorization errors, use
`Cache-Control: no-store`. No Redis response or grant caching is used.

## Lists, filtering and pagination

`limit` defaults to 30; valid values are 1–100. Use the returned `nextCursor`
unchanged for the next page; null ends the list. Ordering is newest `createdAt`
first with descending ID as the tie-breaker. Cursors are signed and bound to
the current admin, resource and filters. Reset the cursor when any filter or
account changes. Page size may change between pages. Cursors remain usable if
the preceding record is deleted; they do not rely on an offset or live anchor.

`q` is trimmed, case-insensitive and at most 100 characters. Users search name,
email, username and ID. Businesses search name and ID. Omitting status includes
all states. User statuses are `active`, `suspended`, `pending_delete`, `banned`;
business statuses are `active`, `suspended`, `archived`. `memberUserId` finds
businesses with any membership for that user, including historical memberships.
User `businessCount` and business `counts` include inactive/archived records.

Audit filters combine using AND. `userId` means the recorded actor/subject user
column, not a search of arbitrary metadata. Categories: `authentication`,
`account`, `session`, `security`, `business`. Outcomes: `success`, `failure`,
`blocked`. Severity: `info`, `warning`, `error`, `critical`. `eventType` is an exact
match. Dates must be full ISO datetimes with `Z` or an explicit timezone offset.
The `from` and `to` boundaries are inclusive; `from` cannot exceed `to`.

## Complete response examples

GET `/api/admin/users?q=david&limit=30`

```json
{
  "items": [
    {
      "id": "user-example",
      "email": "david@example.invalid",
      "name": "David",
      "username": null,
      "avatar": null,
      "status": "active",
      "emailVerifiedAt": "2026-11-01T12:00:00.000Z",
      "createdAt": "2026-11-01T12:00:00.000Z",
      "updatedAt": "2026-11-01T12:00:00.000Z",
      "businessCount": 2
    }
  ],
  "nextCursor": null
}
```

User detail returns `{ "user": { ...the same fields, "bio": null } }`.
Password hashes, sessions, provider credentials and other private account
internals are never selected by these endpoints.

GET `/api/admin/businesses`

```json
{
  "items": [
    {
      "id": "business-example",
      "name": "Example business",
      "description": null,
      "status": "active",
      "country": "NG",
      "profileImage": null,
      "industry": null,
      "createdAt": "2026-11-01T12:00:00.000Z",
      "updatedAt": "2026-11-01T12:00:00.000Z",
      "counts": { "members": 2, "employees": 3, "policies": 1, "tasks": 4 }
    }
  ],
  "nextCursor": null
}
```

Business detail returns `{ "business": { ...the same fields, "address": null } }`.
Counts do not expose employee banking, tax or salary values. Use `memberUserId`
to inspect a user's businesses and `businessId` on the audit feed for activity.

GET `/api/admin/audit-events?severity=critical`

```json
{
  "items": [
    {
      "eventId": "event-example",
      "eventType": "security.refresh_token.replay_detected",
      "category": "security",
      "outcome": "blocked",
      "severity": "critical",
      "userId": "user-example",
      "businessId": null,
      "requestId": "request-example",
      "ipAddress": "192.0.2.1",
      "city": null,
      "region": null,
      "country": null,
      "reason": "Refresh token replay detected",
      "createdAt": "2026-11-01T12:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

Raw `changes`, `metadata`, email fingerprints and session identifiers are
excluded even for platform admins. Render all returned strings as text. This is
the platform-wide `AuditEvent` feed; the separate referral ledger is not exposed.

GET `/api/admin/security/reports?from=2026-11-01T00:00:00Z&to=2026-11-02T00:00:00Z`

```json
{
  "period": {
    "from": "2026-11-01T00:00:00.000Z",
    "to": "2026-11-02T00:00:00.000Z",
    "timezone": "UTC"
  },
  "filters": { "userId": null, "businessId": null },
  "summary": {
    "events": 2,
    "failures": 1,
    "blocked": 1,
    "critical": 1,
    "failedLogins": 1,
    "tokenReplays": 1,
    "deniedAdminAccess": 0
  },
  "bySeverity": [
    { "severity": "warning", "count": 1 },
    { "severity": "critical", "count": 1 }
  ],
  "byOutcome": [
    { "outcome": "failure", "count": 1 },
    { "outcome": "blocked", "count": 1 }
  ],
  "topEventTypes": [
    { "eventType": "authentication.login.failed", "count": 1 },
    { "eventType": "security.refresh_token.replay_detected", "count": 1 }
  ],
  "daily": [
    {
      "date": "2026-11-01",
      "events": 2,
      "failures": 1,
      "blocked": 1,
      "critical": 1
    }
  ],
  "recentEvents": [
    {
      "eventId": "event-replay",
      "eventType": "security.refresh_token.replay_detected",
      "userId": "user-example",
      "businessId": null,
      "severity": "critical",
      "outcome": "blocked",
      "createdAt": "2026-11-01T12:00:00+00:00"
    },
    {
      "eventId": "event-login",
      "eventType": "authentication.login.failed",
      "userId": null,
      "businessId": null,
      "severity": "warning",
      "outcome": "failure",
      "createdAt": "2026-11-01T11:00:00+00:00"
    }
  ]
}
```

Report defaults: last seven days ending now; if only `to` is supplied, seven
days ending at `to`. Maximum range: 31 days. Reports summarize recorded events
in authentication/session/security categories. Normal admin-read audit events
are excluded to prevent the dashboard inflating its own security statistics.
This is deterministic reporting, not an AI assessment or vulnerability scanner.
All aggregates use one database statement/snapshot. Daily buckets use UTC and
only include days with events. Top types are limited to 10; recent events to 20.
Empty periods return zero summary counts and empty arrays. Most global login
events have no business ID: adding `businessId` only includes events explicitly
attributed to that business. Absence of recorded signals is not an assurance
that every attempted request was logged or that the platform has no risks.

## Errors

```json
{
  "message": "Authentication required",
  "error": "Unauthorized",
  "statusCode": 401
}
```

```json
{
  "message": "Platform administrator access required",
  "error": "Forbidden",
  "statusCode": 403
}
```

```json
{
  "message": ["limit must not be greater than 100"],
  "error": "Bad Request",
  "statusCode": 400
}
```

```json
{
  "message": "Invalid pagination cursor; restart pagination when filters change",
  "error": "Bad Request",
  "statusCode": 400
}
```

```json
{
  "message": "Security reports support a maximum 31-day range",
  "error": "Bad Request",
  "statusCode": 400
}
```

```json
{ "message": "User not found", "error": "Not Found", "statusCode": 404 }
```

```json
{ "message": "Too many requests. Please try again later.", "statusCode": 429 }
```

```json
{ "message": "Internal server error", "statusCode": 500 }
```

Business detail uses `Business not found` for 404. Standard Nest validation may
return several messages in the 400 `message` array. Unknown fields are rejected.
Limits use the existing Redis-backed authenticated limiter: 120 admin requests
per user per 60 seconds, with an additional 10 security reports per 60 seconds.
Privileged reads fail closed if grant lookup, rate limiting or audit persistence
is unavailable. Authentication and platform grants are checked on every request.
Previously open frontend pages must refetch to redraw revoked access; backend
revocation already applies to the next request. In-flight reads can finish.

## Operator setup and revocation

Apply `20261102160000_platform_admin_reads` before starting the updated backend.
No users are automatically promoted. Registration/profile DTOs do not accept
platform grants, and no public route can grant/revoke them. From a trusted
backend operator environment with the existing database configuration:

```sh
npm run admin:grant -- --user-id USER_ID --operator OPERATOR_ID --reason "Approved platform support access"
npm run admin:revoke -- --user-id USER_ID --operator OPERATOR_ID --reason "Access no longer required"
```

Granting requires an existing active email-verified user. A repeated grant or
revocation is a no-op. Database triggers record changes in the same transaction,
including direct ordinary SQL writes. Maintenance operator IDs are stored as
operator metadata; the action does not falsely attribute itself to the target.
Grant deletion and identity reassignment are rejected: revoke instead. A grant
does not bypass session logout or user suspension. Admin reads are recorded as
`security.platform_admin.read` before the handler runs; this records authorized
admission to the read, including requests subsequently rejected by validation.
Denied platform access is recorded as `security.platform_admin.access_denied`.

No frontend changes are included. Use `/api/admin/access` to gate an admin area;
do not infer platform authorization from a business-role label.

## Contract and verification

Import [the OpenAPI contract](../admin.openapi.json) or use the authenticated
requests in [admin.http](../admin.http). Run `npm run db:test:admin` for the
isolated database/HTTP checks; the helper verifies ORM schema isolation before
test writes and removes its test schema afterward. It does not promote real
accounts. JWT verification and Redis rate limiting are stubbed in that isolated
check; session/status authorization, grants, audits, lists and report SQL use
real PostgreSQL. Unit HTTP tests separately cover the rate-limit and failure
paths. Verification completed: build and changed-file lint passed, all 422 unit
tests passed, and all 27 isolated database/HTTP checks passed.
