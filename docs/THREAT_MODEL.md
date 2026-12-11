# KinGuard threat model

What each attack is stopped by — and what is not yet stopped.

## Stopped on chain (proven on Preprod)

| Attack | Stopped by | Proof |
|---|---|---|
| Spend over the 50 ADA/tx cap | Pocket validator per-tx cap | 60 ADA spend rejected by script evaluation |
| Spend over the 200 ADA/day cap | `spent_today` in the datum | 10 ADA at 195/200 rejected by script evaluation |
| Large spend without the guardian | 20 ADA threshold + co-sign / 2-of-3 vote | One-vote large spend rejected |
| Spend while frozen | `frozen` flag in the datum | Spend-while-frozen rejected |
| Spend while paused | Settings `pause_protocol` | Spend-while-paused rejected on chain |
| Spend outside curfew | Validity interval vs tier window | Child 23:00, agent Saturday rejected |
| Stranger spend from a pocket | Allowlist + guardian co-sign + 24h unlock | Stranger spend rejected |
| Vault spend over 500 ADA/tx | `lovelace_spending_limit` | 550 ADA vault spend rejected |
| Vault spend to a non-allowlisted address | `full_recipient_allow_list` | 5 ADA to a stranger rejected |
| One member voting twice | Vote folds over the family list, each member once | Regression test `fail_large_spend_duplicate_family_vote_counts_once` |
| Scam in progress | Panic freeze (owner) + guardian freeze + global pause | Owner freeze tx on Preprod |

## Honest gaps (not yet stopped)

- **Pocket recipient allowlist** is not enforced inside the pocket validator;
  the allowlist lives in the vault and in the scam-shield co-sign rule. A
  pocket spend to a stranger with the guardian's co-sign would land.
- **Pocket weekly cap (500 ADA)** is not enforced on chain anywhere. The
  vault period limit is 2,000 ADA/week.
- **Vault config is 1-of-1**, not 2-of-2. The family vote is pocket-level only.
- **Scam-shield 24h success** is Aiken-only; the unlock after a full 24h has
  not been proven on Preprod.
- **Inheritance claim is admin-signed**, not heir-signed.
- **A compromised pocket** can still drain its daily cap (200 ADA) before the
  guardian freezes it. The daily cap bounds the loss; it does not prevent it.
- **Guardian key loss**: no recovery path except the inheritance flow, which
  needs 90 days of inactivity + a 30-day wait.
- **Devnet e2e** never ran on this VM (Yaci DevKit blocked); Preprod is the
  live end-to-end evidence.
