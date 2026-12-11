# Family vote (2-of-3)

A large spend (over 20 ADA) can be approved by 2 of the 3 family members
instead of the guardian alone. Each family member counts at most once.

- The vote folds over the pocket's `family` list and checks each member's
  presence in the transaction signatories.
- Bug found 2026-12-11: the first version folded over `tx.extra_signatories`,
  so one member's signature listed twice reached quorum. Fixed; regression
  test `fail_large_spend_duplicate_family_vote_counts_once`.
- This is pocket-level 2-of-3. The vault config is still 1-of-1 (not built).

## Preprod proof (pocket validator v3, script `a815c4a4`, pre-fix)

- One-vote large spend: rejected by script evaluation, no tx landed.
- 2-of-3 spend of 30 ADA: `1dd851e49a8e2521b2cb19df91c2213a22e74029bde8d11b1f258d8a644631d0`

Note: the fix changed the validator, so the deployed v3 script is stale.
The 2-of-3 proof above is for the pre-fix script; re-proving the fixed
script needs a redeploy (deploy wallet top-up required).
