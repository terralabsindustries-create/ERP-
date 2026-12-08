# Carbon Owner console — setup and operations

The Carbon Owner console (`/carbon-owner`) is the platform operator's read-only view across
**all** businesses: overview metrics, businesses, users, subscriptions and activity.

## How access works

- Access is granted **by user ID**, never by tenant role. A business admin (role `admin`) has
  no platform access, whatever their plan or permissions.
- The server reads `CARBON_OWNER_USER_IDS` (comma-separated MongoDB user IDs). Nothing stored in the
  database can promote an account, so a business user cannot grant themselves access.
- Every `/api/owner/*` route sits behind `protect` + `requireCarbonOwner`
  ([routes/owner.js](../backend/src/routes/owner.js), [utils/carbonOwner.js](../backend/src/utils/carbonOwner.js)),
  applied once with `router.use`. Unauthenticated → 401, any other user → 403. With the variable
  empty or unset, nobody has access.
- The sidebar entry and page are only a convenience; the API is what enforces access.
- Endpoints are read-only and never return passwords, tokens, or the before/after content of audit
  entries (only action, description, record type, actor and severity).

## Deployment steps

1. **Deploy** the backend and client as usual. No migration is needed (the new code reads existing
   `users`, `activitylogs` and `subscriptionpurchases` collections).
2. **Create the owner login** against the target database. The password is supplied through the
   environment, hashed with bcrypt by the `User` model, and never printed or stored in code:

   ```sh
   cd backend
   MONGODB_URI='<target database>' \
   CARBON_OWNER_EMAIL='<owner email>' \
   CARBON_OWNER_PASSWORD='<password, 8+ characters>' \
   node scripts/provision-carbon-owner.js
   ```

   The script prints the new **User ID**. Re-running it with the same email rotates the password and
   keeps the same ID. Check `MONGODB_URI` first: the script writes one user document, and `backend/.env`
   may point at production.
3. **Grant platform access** by setting the printed ID on the API server and restarting it:

   ```sh
   CARBON_OWNER_USER_IDS=<user id>[,<another id>]
   ```
4. Sign in with that email and password. "Carbon Owner" appears at the top of the sidebar.

The owner login lives in its own workspace and is left out of every count (a workspace made up only
of platform-owner logins is not a business). Owner routes stay reachable when `PLANS_ENABLED=true`
even if that login has no plan, so no subscription is needed for it.

> **Choose a strong, unique password.** This account can see every business. Use a password manager,
> do not reuse a password, and rotate it by re-running the script. A short or guessable password such as
> `admin@123` is easy to brute-force; sign-in attempts are rate-limited, but that is not a substitute.
> Keep the password out of shell history (prefix the command with a space, or read it from your secret store).

## Metric definitions

| Metric | Definition |
| --- | --- |
| Business | One workspace (`dataScope`, or the lone user id for accounts that predate it). Owner-only workspaces excluded. |
| Users | All logins in those businesses. **Enabled** = finished setup and not disabled; **invited** = no password yet; **disabled** = switched off by their admin. |
| Last sign-in | `lastLogin`, set at sign-in. |
| Last used | `lastSeenAt`, a heartbeat written by authenticated API requests at most once per 5 minutes. |
| Active user (7 / 30 days) | An enabled user whose later of last sign-in / last used falls inside the window. Only the latest time per user is stored, so this is "most recent activity", not a per-day history. |
| Active business | A business with at least one active user in the window. |
| Audit action | One `ActivityLog` entry. 24 h / 7 d / 30 d windows use the entry's `createdAt`. Subject to audit retention (`AUDIT_RETENTION_DAYS`). |
| New businesses | Businesses whose first admin account was created in the window. |
| Subscription | Resolved with the app's own rule (`entitlementFrom` in `services/subscriptionService.js`): running paid purchases first (refunded / lost-dispute purchases do not count), otherwise the admin's trial or legacy plan. Statuses: `paid`, `trial`, `legacy`, `expired`. "Ending soon" = active and ends within 14 days. |

Activity → *Platform usage* lists users by their latest sign-in or app use in the date range.
Activity → *Audit events* defaults to the last 14 days; dates are inclusive UTC days.

## Endpoints (all GET, owner only)

`/api/owner/overview`, `/businesses`, `/businesses/:id`, `/users`, `/subscriptions`, `/activity`.
Lists accept `page` and `limit` (max 100), plus `search`, and per endpoint: `plan`, `subscription`,
`activity`, `sort` (businesses); `businessId`, `role`, `status` (users); `status` = paid / trial /
legacy / expired / expiring (subscriptions); `kind` = audit / usage, `businessId`, `from`, `to`
(activity).

## Scaling note

Business-level figures are assembled in the API process from one pass over the users collection plus
a 30-day audit aggregation (indexed on `createdAt`/`tenantId`). That is comfortable for thousands of
businesses; if the platform grows far beyond that, move the per-business roll-up into a scheduled
snapshot collection.

## Tests

`cd backend && npx jest tests/owner-api.test.js` (needs a local MongoDB, like the other API tests)
covers authorization on every endpoint, cross-business isolation, metric windows, subscription rules,
filters/pagination, and the provisioning script.
