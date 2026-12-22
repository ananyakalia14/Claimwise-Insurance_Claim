# ClaimWise policy products platform plan

## Architecture

The product website is the public entry point. It reads approved catalog data from a backend service. Applications and policy records live in the authoritative database. A payment service initiates UPI payments and receives signed provider events. The ClaimWise portal manages operations and claims. AgentIQX may assist claim review after a policy is active; it must not decide coverage or payment status on its own.

## Delivery sequence

1. **Public product storefront (current first slice):** responsive product category and overview pages. The current code is a visual shell with illustrative categories. It has no product terms, price, application, or payment flow.
2. **Catalog and quote service:** define approved products, versions, eligibility, exclusions, benefits, documents, and pricing. Store them in a normalized catalog with effective dates and audit history. Add APIs for catalog display and quote/application creation.
3. **Application and payment:** collect minimum necessary customer data; create an application before payment. Initiate payment server-side using integer paise, an idempotency key, and secrets held only in the service environment. Verify signed callbacks and query provider status before marking paid. A browser return or screenshot is not proof of payment.
4. **Issuance and portal linkage:** issue only after application rules and reconciled payment pass. Persist a durable policy ID and link it to the existing ClaimWise portal. Give customers confirmation and policy documents.
5. **Claims and AgentIQX:** accept claims against active policies. Use rules and AgentIQX as review assistance, retain evidence and model output for audit, and require an authorized human decision for adverse or ambiguous outcomes.
6. **Hardening and rollout:** add access controls, consent/retention rules, audit logging, webhook replay protection, monitoring, backup/restore, and end-to-end checks. Roll out in staging before production.

## Decisions needed before live sales

- Approved legal entity, product provider, product names, wording, benefits, exclusions, eligibility, and policy documents.
- Premium calculation, taxes, effective dates, cancellation/refund rules, and whether purchase requires underwriting.
- UPI provider contract and callback signature/status-verification details.
- Database authority for catalog, applications, payment ledger, and issued policies.
- Customer identity, consent, privacy, retention, support, and regulatory review.
- Production domain, hosting topology, and secret ownership.

## Current implementation

The policy-products-site directory is a standalone Node static server. Run npm start from that directory and open the server root. The page links to the existing ClaimWise portal and labels all product examples as a concept preview. No live API, checkout, or policy sale is enabled.
