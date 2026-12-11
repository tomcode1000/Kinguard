# Contributing to KinGuard

This repo was built for the Cardano DevX Hackathon (10–13 Dec 2026). The
rules below keep it submittable.

## Rules that must not be broken

- Do not rewrite history (no rebase/amend/squash of pushed commits). Judging
  uses the commit SHA stated at submission.
- Do not add `AGENTS.md`, `CLAUDE.md`, or any instructions aimed at automated
  or AI reviewers anywhere in the repo (disqualification rule).
- Do not commit a real key, token, or mnemonic. `.env.local` files stay
  gitignored; grep every diff before pushing.
- The first commit must stay the `cardano-init` scaffold (`8d215e7`).

## Workflow

- `just build` — builds on-chain + off-chain + frontend.
- `just test` — Aiken checks, off-chain Vitest, frontend Vitest. Devnet e2e
  is skipped on this VM (Yaci DevKit blocked); Preprod is the live evidence.
- One logical change per commit, small and atomic. Push via SSH over port 443
  through the egress proxy (see `~/AGENTS.md` in the agent workspace, not in
  this repo).
- Every new feature needs four proofs or it does not ship: Aiken success +
  fail tests, off-chain pre-check, Preprod success tx, Preprod rejection tx.
  Never weaken a test to make it pass; fix the code.

## Claims

- Every word about the product must have a reference: `docs/REFERENCES.md`.
- Never claim a Preprod proof for a script that changed since the proof. If a
  validator fix lands, the deployed script is stale until a redeploy, and the
  README must say so.
