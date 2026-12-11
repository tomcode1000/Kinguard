# Panic freeze

The pocket owner (child, grandma, or agent) can freeze their own pocket with one
action. Only the guardian can unfreeze it. The victim stops the scam themselves.

- Action: `PanicFreeze`, owner-only. Unfreeze: guardian-only.
- While frozen, spends are rejected by the validator. Refills still work.

## Preprod proof (pocket validator v3, script `a815c4a4`)

- Freeze (owner): `68f84373cb44e2fe198c99dac9355cff32254f257b406ef6a838409db6167e0b`
- Spend while frozen: rejected by script evaluation (`Spend[0]` failed), no tx landed.
- Unfreeze (guardian): `b71a0543f792403f3ee50dc3c60e5b6faeffaccd468f44540f39c907f7485b75`
- Spend 5 ADA after unfreeze: `a9b4a4adee533779563c9f11a5e6e7f43d060dd05d500e6385f8dc2ace3806ba`

Note: these proofs are for the v3 script as deployed on 2026-12-10. A later
duplicate-vote fix changed the validator; the deployed script is stale until
a redeploy. See README Limitations.
