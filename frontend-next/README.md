# ClaimWise Next.js portal and policy storefront

The public policy storefront runs at `/`. Existing claims operations remain at `/dashboard`, and administrator purchase verification is available at `/merchant` (also linked from the portal navigation).

## Supabase setup

Run `../supabase/storefront.sql` in the Supabase SQL editor after applying the existing `../supabase/schema.sql`. It creates customer, application, payment, and webhook tables, adds customer/premium details to portal policies, and installs a server-only verification RPC. Verified purchases are inserted into the existing `policies` table so portal policy and claims workflows can use them.

Set the variables from `.env.example` in the Next.js server environment. `SUPABASE_SERVICE_ROLE_KEY`, gateway credentials, and JWT secret are server-only and must never use a `NEXT_PUBLIC_` prefix. Local Next.js Supabase URL and service key are now configured from the existing private backend environment. YouPI merchant settings are still missing, so real checkout requires gateway credentials. For local purchase confirmation email delivery, run the ClaimWise backend at the configured `CLAIMWISE_API_BASE`; Gmail SMTP connectivity is configured and verified. The migration adds a `merchant` operator role; admins can create merchant accounts in `/users`.

## Purchase flow

Customer applications and payments are written to Supabase. For the manual UPI experiment, set `CLAIMWISE_UPI_VPA`; the storefront generates a UPI QR/deep link and records the pending order without using an SMS observer. Customers submit a UTR, then an authenticated ClaimWise admin or merchant checks the merchant bank account at `/merchant` and confirms payment. The Supabase RPC writes a policy row and updates application/payment status atomically. The Next.js server then asks the existing ClaimWise API to send the confirmation through its configured Gmail SMTP integration; email delivery outcome is shown to the operator. A complete YouPI configuration continues to use signed gateway webhooks instead.
