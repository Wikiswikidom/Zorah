# Zorah production readiness and payment security

**Audit date:** 1 December 2026  
**Repository:** `Wikiswikidom/Zorah`  
**Supabase project:** `jzaqglyfqbkizboadhdc` (eu-central-1)  
**Production URL:** https://zorah-eight.vercel.app

This document records code-level and connected-service checks. It distinguishes verified implementation from runtime/platform checks that still require action. It is not a declaration that live payments are approved for launch.

## 1. Supabase Data API error: PGRST303

### Observed symptom

Vercel production logs previously recorded a landing-page product query failure:

```
Storefront products query failed
code: PGRST303
message: JWT issued at future
```

The connected Supabase project reports status `ACTIVE_HEALTHY`, PostgreSQL 17.6.1, region `eu-central-1`. PostgreSQL's version does **not** establish the PostgREST/Data API version.

### Leading diagnosis

Supabase published a troubleshooting notice on 6 November 2026 for intermittent `PGRST303: JWT issued at future` failures. It attributes the issue to a clock-skew validation bug in older PostgREST releases and recommends upgrading the project so PostgREST is version **14.18 or newer**.

Official reference: https://supabase.com/kb/troubleshooting/postgrest-error-pgrst303-jwt-issued-at-future

### Required remediation

1. In Supabase Dashboard, open **Project Settings → Infrastructure**.
2. Check the current PostgREST/Data API version or available infrastructure/project upgrade.
3. If the project is on a version older than 14.18, schedule/apply the supported project upgrade.
4. If already on 14.18 or newer and the error recurs, open a Supabase support ticket. Include project ref, UTC timestamp, endpoint, request ID / `sb-request-id`, and the error. Do not include access tokens or API secrets.
5. Re-test anonymous landing page, shop catalogue, signed-in account, and admin reads after the platform fix.

Do not disable RLS, expose a service/secret key to the browser, or fabricate JWT timestamps as a workaround.

### Code paths reviewed

- `components/landing/storefront-home.tsx`
- `lib/supabase/admin.ts`
- `lib/supabase/server.ts`
- `lib/supabase/proxy.ts`

The landing page loads published products, variants, images, landing sections, campaigns and branding from Supabase. Its server-side helper can use the server-only admin client when the legacy service-role environment variable is present; it falls back to the cookie-based server client. The admin client is marked `server-only`. Keep privileged keys server-side.

## 2. Product-price tampering assessment

### Finding: server-side price authority is implemented

Reviewed `app/api/checkout/route.ts`.

The checkout request parser accepts product `slug`, selected `variant`, and `quantity`. It does not use a browser-supplied unit price, line total, subtotal, or grand total.

The server then:

1. Uses the authenticated user's identity from Supabase Auth.
2. Reads each product's `base_price`, `currency`, and published status from the database using the server-only admin client.
3. Reads the selected variant's `price`, availability and stock from the database.
4. Calculates line totals and subtotal on the server.
5. Creates the order and order items using those server-calculated values.
6. Initializes Paystack using the stored order total, converted to kobo.

The verification route and webhook independently compare Paystack's verified amount in kobo, reference, status and currency with the stored order. The webhook also verifies Paystack's HMAC-SHA512 signature. Paid-order finalization is performed through the database function `finalize_paid_order`.

**Conclusion:** editing a displayed price in DevTools/localStorage or changing a request's `price` field should not change the amount charged by this checkout route. The authoritative price is the database product/variant price.

### Required security tests before launch

- Change the displayed product price in DevTools and proceed to checkout: Paystack amount must still match the database price.
- Modify/add `price`, `priceValue`, `subtotal`, `total`, `line_total`, and `unit_price` fields in the checkout request: server must ignore them.
- Change slug to an unpublished/nonexistent product: checkout must reject it.
- Change variant to a variant belonging to another product or unavailable variant: checkout must reject it.
- Change quantity to zero, negative, fractional, non-numeric, or above the limit: checkout must reject it.
- Confirm Paystack verification rejects mismatched amount, currency, reference, and unsuccessful transactions.
- Confirm duplicate success webhooks do not consume stock twice.

These are code-review conclusions and test cases; a live browser/API penetration test has not yet been performed.

## 3. Current connected-service findings

### Supabase

- Project status: `ACTIVE_HEALTHY`.
- Region: `eu-central-1`.
- PostgreSQL: `17.6.1.166`.
- Security advisor: no critical/high findings returned in the checked result.
- Security warning: leaked-password protection is disabled. Enable it in Auth password security settings.
- Performance advisor: 25 RLS policies trigger the Auth initialization-plan warning. Recommended optimization is to wrap stable auth function calls, e.g. `(select auth.uid())`, `(select auth.jwt())`, where semantically correct. Review and test each policy; do not bulk-rewrite without checking policy behavior.

### Data cleanup snapshot

The connected database inventory returned one Auth user and one profile (the Super Admin), with zero products, orders, order items, payments, payment webhook events, and order-status history. Five categories, 16 landing sections, two site settings, one legal page, 12 audit log rows, and 34 Storage objects remained. Preserve landing media and brand assets.

### Vercel

The production environment contains `PAYSTACK_SECRET_KEY` and Supabase server/public environment variables. The secret values are masked and were not inspected. Confirm the Paystack key mode directly in Vercel before any key switch. Do not put live secrets in Preview or client-side `NEXT_PUBLIC_*` variables.

Runtime logs on the Hobby plan have limited retention. A recent 30-minute query on 1 December returned no errors; this does not disprove the earlier PGRST303 event.

## 4. Risk register

| Severity | Risk | Evidence / action |
|---|---|---|
| HIGH | PGRST303 blocks/intermittently breaks storefront data reads | Confirm PostgREST >= 14.18; upgrade or open Supabase support ticket. |
| HIGH | Cart quantity can be duplicated during customer data hydration | `components/commerce-provider.tsx` currently merges the remote cart with both local user cart and guest cart, then persists the merged result. A local copy that already mirrors remote quantities can be added again on a later load. Fix and regression-test before accepting customers. |
| HIGH | Live payment flow has not been proven end-to-end in this audit | Run controlled test-mode success, failure, duplicate webhook, amount mismatch, and reconciliation tests before switching live keys. |
| MEDIUM | Inventory race between checkout and payment completion | Checkout checks stock before payment; stock is consumed during paid-order finalization. Test simultaneous checkouts for the last unit and define safe handling if payment succeeds after stock is exhausted. |
| MEDIUM | Leaked-password protection disabled | Enable Supabase Auth leaked-password protection. |
| MEDIUM | Refund and reconciliation paths require role/amount/idempotency tests | Test staff authorization, partial/full refund limits, concurrent refund attempts, and refund webhooks in test mode. |
| LOW | 25 RLS init-plan performance warnings | Optimize policy expressions carefully and regression-test all RLS roles. |
| LOW | CSP includes `'unsafe-inline'` for scripts/styles | Consider nonce/hash-based CSP after checking GSAP/Next rendering requirements; do not tighten without browser regression tests. |

## 5. Paystack live-key cutover checklist

1. Obtain written/visible confirmation from Paystack that live transactions are fully enabled (not merely pre-approved).
2. Complete the test-mode matrix above with a real product, valid stock, and a fresh test customer.
3. Confirm the live webhook URL points to `https://<production-domain>/api/paystack/webhook` and the signing secret matches the live key.
4. Set `PAYSTACK_SECRET_KEY` in Vercel **Production only** to the live secret; keep Preview on a test secret in a separate environment variable/configuration path.
5. Redeploy and verify the deployed environment without exposing secrets.
6. Run one controlled low-value live transaction with owner approval; verify the Paystack dashboard, webhook, stored payment, order status, stock movement, and customer confirmation.
7. Confirm refund handling and operational ownership before public launch.

Never use a real customer card for test-mode validation. Never share API secrets or full access tokens in support tickets or chat.

## 6. Launch sign-off gates

Do not mark the site launch-ready until all are true:

- [ ] PGRST303 resolved at the Supabase infrastructure level and storefront reads stable.
- [ ] Cart refresh/login hydration does not duplicate quantities.
- [ ] Database price tampering tests pass.
- [ ] Payment success/failure/duplicate webhook/reconciliation tests pass.
- [ ] Stock race and inventory finalization behavior verified.
- [ ] Owner MFA and admin role boundaries pass.
- [ ] Leaked-password protection enabled.
- [ ] Product catalogue, categories, media, shipping policy and contact details are real and reviewed.
- [ ] Production domain, TLS, Paystack live webhook, privacy/terms/refund/delivery policies verified.
- [ ] Backup and restore path documented before launch.

## 7. Important key handling

- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are public browser configuration.
- `SUPABASE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY` are privileged server-side credentials and must never be exposed in client bundles.
- `PAYSTACK_SECRET_KEY` is server-only.
- Never commit actual secret values to this repository.
