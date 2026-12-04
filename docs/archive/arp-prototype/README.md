# Superseded: the "ARP shared capabilities" prototype (Nov 2026)

These documents describe a prototype (commits 0dc85c1, 0bb26ac) of leads,
quotes and bookings under `/api/arp/*`. It was never migrated in production
(no `arp_*` tables existed) and was replaced by Business Operations
(`src/lib/ops`, `/api/ops/*`), described in `docs/BUSINESS_OPERATIONS.md`.

Kept for the record only. In particular, do not rely on:

- its auth model: a signed-in user's `x-arp-business-id` header chose the
  business without an ownership check, and `CRON_SECRET` was accepted as a
  partner key;
- its double-booking protection: a check followed by an insert, which two
  concurrent requests could both pass;
- its endpoint contracts: `/api/arp/*` no longer exists.
