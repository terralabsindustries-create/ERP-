# Carbon owner analytics

The platform login opens `/carbon-owner` after sign-in. It is configured by
user ID in the API server's `CARBON_OWNER_USER_IDS` environment variable. A
normal business admin cannot grant themselves platform access.

The owner account is **analytics only**. It does not receive the ERP sidebar or
subscription prompts. Authenticated ERP API routes reject its token with 403;
`/api/auth/*` account routes and `GET /api/owner/overview` remain available.
The old platform business, user, subscription-detail and audit endpoints are
closed. The overview returns aggregate counts, not names, emails or audit text.

## What the dashboard shows

- Businesses and ERP users, with active users over 7 and 30 days. An active
  user is an enabled login with a sign-in or authenticated request in that
  window. Owner logins are excluded.
- Businesses currently on a paid subscription, businesses that have ever
  purchased, and subscription purchases by plan duration.
- Purchase counts and net subscription revenue for the current month, current
  year, all time, the last 12 months and the last three years. Months and years
  use India time. Revenue is captured amount less partial refunds; fully
  refunded and lost-dispute purchases do not count.

Subscriptions are bought by a **business** and cover its ERP users. “Paying
businesses” is the current paid entitlement count; “bought a plan” is the
distinct historical purchaser count. Purchase counts can exceed business
counts when a business renews.

## Provisioning

On the API server, supply the chosen password to
`backend/scripts/provision-carbon-owner.js` via `CARBON_OWNER_PASSWORD`. The
script hashes it with the User model and prints the account ID. Add that ID to
`CARBON_OWNER_USER_IDS` in the API environment and restart the API. Do not put
the password in frontend code or commit it. The user can then sign in through
the regular `/auth` page. Rotate any password that has been shared in a
screenshot or chat.

## Test

`cd backend && npx jest tests/owner-api.test.js` runs against a throwaway local
MongoDB database. It checks owner-only access, ERP denial, aggregate response,
subscription totals, and India calendar grouping.
