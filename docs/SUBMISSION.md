# KinGuard — submission checklist (Cardano DevX, 10–13 Dec 2026)

Hackathon: build DeFi on Cardano. Hacking 10 Dec 12:00 UTC – 13 Dec 18:00 UTC.
Pre-screen 14 Dec. Shortlisted teams present on a ~20-min recorded call on
15 Dec. Teams not shortlisted upload a PDF pitch by 15 Dec 18:00 UTC.
Winners notified by 20 Dec.

## What the final submission needs

| Item | Status (11 Dec 2026) |
|---|---|
| Public GitHub repo, created after the start, first commit = `cardano-init` scaffold | ✅ Done — https://github.com/tomcode1000/Kinguard, first commit `8d215e7` (cardano-init 0.6.1 only, no AGENTS.md/CLAUDE.md) |
| Kickoff form (due 10 Dec 23:59 UTC) | ✅ Done — submitted by James on 10 Dec. Team name/email he used were not stated in chat, so the pitch files (kept out of the repo in `~/workspace/kinguard-pitch/`) keep `[TEAM NAME]` / `[EMAIL]` placeholders. Fill them in from the kickoff form before 13 Dec. |
| Validators deployed to Preprod, script addresses + policy IDs in README | ✅ Done — pocket v4 (`31b13ce8…`, `addr_test1wqcmz08gwjpfcdssnxlqhmamqz4vzg2gh34egl5ggk4zxfg4g96gf`) deployed 2026-12-12 with the duplicate-vote fix; key flows re-proven on chain (see README "Preprod deployment" and `docs/runs/2026-12-12-preprod-redeploy.md`). Day 1–4 proofs are history for the pre-fix v3 script. Known gap: the vault allowlist does not include the v4 pocket address, so vault-to-v4-pocket top-ups need a vault redeploy. |
| `just build` and `just test` pass, own validator tests added | ✅ Done — Aiken 111, off-chain 191 passed + 1 skipped, frontend 58 (360 checks total, verified 2026-12-11 by `just test`). Devnet e2e never ran on this VM (Yaci DevKit blocked); Preprod is the live end-to-end evidence. |
| Frontend runs against Preprod with one documented command, `.env.example` ships, accepts the user's Blockfrost/Koios key | ✅ Done — `just -f frontend/Justfile dev` → http://localhost:5173; `frontend/.env.example` holds the deployed Settings values, only `VITE_DEMETER_API_KEY` to add |
| Final commit SHA for judging | ✅ Redeploy commits `5007559`–`0b64a8b` (115 commits, 2026-12-12) — v4 pocket validator deployed and re-proven on Preprod, pitch regenerated to match (final commit `0b64a8b`). If any commit lands after `0b64a8b` before the 13 Dec 18:00 UTC submission, update this row and the pitch to that SHA. |
| Hosted frontend URL (optional) | ⏳ Not hosted yet — the frontend is verified locally against Preprod. Hosting is optional for the submission. |
| Demo video | ⏳ Not made yet — record a short walkthrough (guardian view, child spend, panic freeze, curfew, vault) before 13 Dec 18:00 UTC. |
| Pitch PDF (if not shortlisted, due 15 Dec 18:00 UTC) | ✅ Ready — kept OUT of the repo at `~/workspace/kinguard-pitch/pitch.pdf` (4 pages, generated from `pitch.html`, same claims as `pitch.md`). Do not re-add it to the repo. Update the final-commit line on 13 Dec and regenerate if the commit changes. |
| Shortlisted presentation (15 Dec, ~20-min recorded call) | ⏳ Only if shortlisted — prepare the demo script in README ("Demo script") plus the Day 4 plot twists. |

## Rules to not break before submission

- Do not rewrite history (no rebase/amend of pushed commits) — judging uses
  the commit SHA stated at submission.
- Do not add `AGENTS.md`, `CLAUDE.md`, or any instructions aimed at automated
  or AI reviewers anywhere in the repo (disqualification rule).
- Do not commit a real key, token, or mnemonic. `.env.local` files stay
  gitignored; grep every diff before pushing.
- Every claim in the pitch must match `README.md` and
  `docs/runs/2026-12-10-preprod.md`. If a proof changes, update all three.
