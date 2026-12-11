# Inheritance

If the guardian is inactive for 90 days, a named heir can claim the vault
after a 30-day wait. Any family member can veto during the wait.

- Register: heir payment key hash + guardian last-seen time, in the vault config.
- Claim: after 90 days of inactivity + 30 days of waiting.
- Veto: overwrites the pending claim.
- Demo timers on Preprod were shortened (10 minutes) so the flow could be
  proven in one session; production waits are 90 + 30 days.

## Preprod proof (demo config)

- Register heir (`64448317…`): `d72c58b0666328a169f55e7c3ca589acf5805b0910d7ffe938b841c6dc86abc0`
- Claim: `51d478452fbee16c2d458f299b12bf1cc92c0fdaeeab434ea4614c174cb64bf2`
- Veto: `c743e97a97b501d13e626fd38a16030043ee8b6841298a63e095829567c99de4`
- Claim applied after the wait: `e18796b16a0f4fd5e26952d39eba24db9ccbce32e1d9cfbbc46397af9ec9af15`
- Heir spends 5 ADA: `16434e7ca1ba12e730dae8383d2c1aeb0ee82475d6e48810547b5acd95512201`

Honest gap: the demo claim is admin-signed, not heir-signed. An heir-signed
claim needs an inheritance-aware config auth validator; that is not built yet.
