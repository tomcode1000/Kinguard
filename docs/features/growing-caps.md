# Growing caps

A child earns a higher per-transaction cap by spending cleanly. The guardian
grants it; the validator enforces the hard max.

- 10 clean spends of 20 ADA or less raise `cleanSpends` to 10.
- `RequestCapRaise`: guardian-only, needs 10 clean spends.
- `ApplyCapRaise`: guardian-only, only after the apply delay, max 100 ADA/tx.
- Applying resets `cleanSpends` to 0.

## Preprod proof (pocket validator v3, script `a815c4a4`)

- 10 x 5 ADA clean spends, then request: `8025ac5d9139b5768d2db237a940b666a2ca4695a02eb8f589a509f26b1aa27e`
- Apply before the delay: rejected by script evaluation, no tx landed.
- Apply after the delay (cap 50 -> 60 ADA): `be39569b7df3814be440ac7dbe43b6049c9049d36a43200254bfdd97fef18063`
- Spend 55 ADA under the new cap: `77f99f8efabee4dbf825d64e5b2fc67d0dca03ed9c1af18ec1ec2468af7aafa7`

Note: these proofs are for the v3 script as deployed on 2026-12-10. A later
duplicate-vote fix changed the validator; the deployed script is stale until
a redeploy. See README Limitations.
