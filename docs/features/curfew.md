# Curfew

Spends are only allowed inside a time window, enforced on chain from the
transaction validity interval. No oracle, no off-chain check to bypass.

- Child (tier 0): 07:00-21:00 UTC only.
- Agent (tier 2): Monday-Friday UTC only.
- Elderly parent (tier 1): no curfew.

## Preprod proof (pocket validator v3, script `a815c4a4`)

- Child spend at 23:00 UTC: rejected by script evaluation, no tx landed.
- Agent spend on Saturday: rejected by script evaluation, no tx landed.
- Agent weekday spend: `c977ab0915b9e8f9c0bee396665da550d2cbd444679911a980dec142124baaa4`
- Grandma spend at 23:00 UTC (exempt): `5665e37d6e126c724e833c9525318ae9d319cc313b55ac7c3791ac53709cd691`

Note: these proofs are for the v3 script as deployed on 2026-12-10. A later
duplicate-vote fix changed the validator; the deployed script is stale until
a redeploy. See README Limitations.
