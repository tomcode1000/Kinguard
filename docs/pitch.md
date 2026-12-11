# KinGuard — Family Guardian Wallet

**Cardano DevX Hackathon · 10–13 December 2026**

- Team: **[TEAM NAME — exactly as on the kickoff form]**
- Contact: **[EMAIL — exactly as on the kickoff form]**
- Repo: https://github.com/tomcode1000/Kinguard
- Final commit: `03cc052` (update to the submission commit on 13 Dec)
- Status: built, deployed and proven on Cardano Preprod, 10 Dec 2026

**One wallet. Four pockets. Family rules enforced on chain, not on trust.**

---

## 1. The problem

- Parents ban kids from crypto. Kids use it anyway — unsupervised, and at risk.
- Elders are the prime scam target. FBI IC3 2025: 201,266 victims aged 60+ lost
  $7.748 billion, average loss $38,500. Crypto-linked losses for 60+ victims:
  $4.347 billion. ([5] in `docs/REFERENCES.md`)
- Helpers and AI agents move money with no limits and no audit trail.
- Existing wallets protect a key. None protect the person holding it.

## 2. The product

One wallet, four pockets: **child, elderly parent, guardian vault, agent helper.**

- **Caps:** 50 ADA per transaction, 200 ADA per day — enforced by the validator,
  proven on chain. 500 ADA per week is in the spec; not yet on chain.
- **Allowlist only:** pockets pay approved addresses. A stranger address needs
  guardian approval.
- **Large spends need a co-sign:** anything over 20 ADA needs the guardian.
- **Freeze, global pause, 24-hour delay + veto** on any rule change.
- **Six plot twists, all built and proven on Preprod:**
  panic freeze, scam shield, curfew, inheritance, growing caps, family vote 2-of-3.

## 3. Proof — Preprod, 10 December 2026

Full table with transaction hashes: `README.md`, "For judges — proof table".
Highlights:

| Claim | Proof |
|---|---|
| Guardian co-signs a 30 ADA spend | Tx `595b8cdb…`, block 5513461 |
| Daily cap holds | 3 × 50 ADA spends, then a 10 ADA spend (would reach 205) rejected by script evaluation |
| Vault over-limit attack fails | 550 ADA vault spend rejected (500 ADA/tx cap), no tx landed |
| Vault non-allowlisted attack fails | 5 ADA to a non-allowlisted address rejected, no tx landed |
| Panic freeze | Owner freezes own pocket (`68f84373…`); spend-while-frozen rejected; guardian unfreezes (`b71a0543…`); 5 ADA spend after (`a9b4a4ad…`) |
| Scam shield | Stranger spend rejected; same 5 ADA with guardian co-sign lands (`67ced4a7…`); a new recipient unlocks only after 24h |
| Curfew | Child at 23:00 UTC and agent on Saturday rejected; agent weekday spend `c977ab09…`; grandma at 23:00 works (`5665e37d…`) |
| Growing caps | 10 clean 5 ADA spends; guardian raises cap 50 → 60 ADA (`be39569b…`); 55 ADA spend lands (`77f99f8e…`) |
| Family vote 2-of-3 | One-vote large spend rejected; 2-of-3 30 ADA spend lands (`1dd851e4…`) |
| Inheritance | Heir registered, 90-day inactivity + 30-day wait (demo timers); veto works; heir spends 5 ADA (`16434e7c…`) |

Tests, all green: **Aiken 71 · off-chain 77 (+1 skipped) · frontend 10.**
`just build` and `just test` pass. Deployed scripts and policy IDs are in the README.

## 4. The business

- **$5 per family per month.** 5,000 families = $25,000/month.
  That is arithmetic, not a forecast.
- **Plus 0.5–1% on agent-helper volume** — the agent pocket moves money for
  bills and errands, and every move is a fee.
- **Why it can make money:** every family with a child, an elder, or a helper
  is a customer. The vault is the retention: switching wallets means rebuilding
  the family's rules from scratch.
- **Costs are small:** Preprod spends cost ~0.30 ADA in fees; reads run on
  Demeter's free tier.

## 5. Why Cardano

- ContractsLibrary smart wallet + Settings protocol: caps, allowlists and delays
  are **on-chain rules**, not app promises. The app cannot override them.
- Validators deployed to Preprod with script addresses and policy IDs in the README.
- Frontend runs against Preprod with one documented command.

## 6. Honest gaps — and what's next

- Vault config is 1-of-1 in this solo demo. Deployed vault runs 3 of 5 scripts
  (transaction-size limit); fee-cap and asset-allowlist scripts are not deployed.
- Pocket weekly cap, vault-level 2-of-3, and a heir-signed inheritance claim are
  not yet proven on chain. Scam-shield success after the full 24h is Aiken-only.
- The extension is a wrapper so far: the popup loads the app, but in-popup wallet
  connect and the CIP-30 provider other dApps would use are not built yet.
- Devnet end-to-end tests never ran on this VM.

**Next:** extension with CIP-30 so any Cardano dApp can connect with KinGuard
and the family rules travel with the user; weekly cap and vault-level vote;
mainnet pilot with 10 families.
