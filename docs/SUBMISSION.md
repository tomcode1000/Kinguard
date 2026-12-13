# KinGuard — submission checklist (Cardano DevX, 10–13 Dec 2026)

Hackathon: build DeFi on Cardano. Hacking 10 Dec 12:00 UTC – 13 Dec 18:00 UTC.
Pre-screen 14 Dec. Shortlisted teams present on a ~20-min recorded call on
15 Dec. Teams not shortlisted upload a PDF pitch by 15 Dec 18:00 UTC.
Winners notified by 20 Dec.

## What the final submission needs

| Item | Status (13 Dec 2026) |
|---|---|
| Public GitHub repo, created after the start, first commit = `cardano-init` scaffold | ✅ Done — https://github.com/tomcode1000/Kinguard, first commit `8d215e7` (cardano-init 0.6.1 only, no AGENTS.md/CLAUDE.md) |
| Kickoff form (due 10 Dec 23:59 UTC) | ✅ Done — submitted by James on 10 Dec. Team: Topspot team, tolulopetns@gmail.com (given 13 Dec); the pitch files (kept out of the repo in `~/workspace/kinguard-pitch/`) now carry them. |
| Validators deployed to Preprod, script addresses + policy IDs in README | ✅ Done — pocket v4 (`31b13ce8…`, `addr_test1wqcmz08gwjpfcdssnxlqhmamqz4vzg2gh34egl5ggk4zxfg4g96gf`) deployed 2026-12-12 with the duplicate-vote fix; key flows re-proven on chain (see README "Preprod deployment" and `docs/runs/2026-12-12-preprod-redeploy.md`). Day 1–4 proofs are history for the pre-fix v3 script. Vault v2 deployed 2026-12-13 with the v4 pocket allowlisted; vault-to-v4-pocket top-up proven on chain (see `docs/runs/2026-12-13-vault-v2.md`). |
| `just build` and `just test` pass, own validator tests added | ✅ Done — Aiken 111, off-chain 191 passed + 1 skipped, frontend 58 (360 checks total, verified 2026-12-11 by `just test`). Devnet e2e never ran locally (Yaci DevKit blocked); Preprod is the live end-to-end evidence. |
| Frontend runs against Preprod with one documented command, `.env.example` ships, accepts the user's Blockfrost/Koios key | ✅ Done — `just -f frontend/Justfile dev` → http://localhost:5173; `frontend/.env.example` holds the deployed Settings values, only `VITE_DEMETER_API_KEY` to add |
| Final commit SHA for judging | ✅ The HEAD commit of this repo at submission on 13 Dec 2026 (the v4 pocket validator was deployed and re-proven on Preprod on 12 Dec; website fixes landed at `7d254b4`, 121 commits; this checklist update is the final commit). The pitch final-commit line cites the submitted SHA. |
| Hosted frontend URL (optional) | ⏳ Not hosted yet — the frontend is verified locally against Preprod. Hosting is optional for the submission. |
| Demo video | ✅ Made 12 Dec 2026 — 2:06 desktop walkthrough (v3, normal zoom) with James's voiceover, Preprod tx hashes on screen (no live signing shown; agent spend presented as the Day 3 proof). Not required by the rules; held outside the repo pending James's approval and upload route. |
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
