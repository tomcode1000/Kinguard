# Scam shield

A spend to an address that is not on the pocket's allowlist needs the
guardian's live signature. A new recipient added by the guardian unlocks only
after 24 hours. The scammer's first payment is the trap.

- Allowlist: recipient payment key hashes stored in the pocket datum.
- `AllowRecipient`: guardian-only, starts the 24h unlock clock.
- Honest form: this is an allowlist, not first-seen history. A recipient the
  guardian has never added is never a "first seen" spend.

## Preprod proof (pocket validator v3, script `a815c4a4`)

- Owner-only spend to a stranger: rejected by script evaluation, no tx landed.
- Same 5 ADA spend with guardian co-sign: `67ced4a72919146f116e63ee681102bc8bd95e34e629cb4bca7dc1970f6688e7`
- Guardian adds a recipient: `4df0fa6bc89357c79d31648783e2a25ec70a64387bf967d976bf1167b70356bd`
- Spend to that recipient before the 24h unlock: rejected by script evaluation.
- Success after the full 24h: Aiken test only, not yet proven on Preprod.

Note: these proofs are for the v3 script as deployed on 2026-12-10. A later
duplicate-vote fix changed the validator; the deployed script is stale until
a redeploy. See README Limitations.
