# Freeze and global pause

Two ways to stop money moving, at two scopes.

- Pocket freeze: guardian-only (and panic freeze, owner-only, see
  `panic-freeze.md`). While frozen, spends are rejected; refills still work.
- Global pause: the Settings `pause_protocol` flag. While paused, all pocket
  spends are rejected by the validator. Propose + apply go through Settings
  with an apply delay.

## Preprod proof

- Pocket freeze: `2aef92b4f187e6124abc0f487ad6f964e1459c462c295337680002a81cbe0685`
- Spend while frozen: rejected (off-chain pre-check and script evaluation).
- Unfreeze: `044f366704b75ee0c5e0487fcd9348f016d9d3d49c979b2f4179134e16b43b6a`
- Pause applied: `5b1ed35e61a801f1723392ce11fbc2f886ab9d933f1af5a43dac5aa2f3b79408`
- Spend while paused: rejected on chain by script evaluation.
- Unpause applied: `b6bf667589179956580669a3cac648f9281db9865933f443d2e60a1c6b60aa57`
- Pause round 2, applied: `90c24e65b35811deddbb4b4c688297b6de9817be35919d7e679bf883a7433ac1`
- Unpause round 2, applied: `ac91b1c7d751da753cb229a392c8e9c3f72d2cb427550ea0f627fd5ed7ab0916`
- Recovery spend 5 ADA: `5c8c955549209e445b29f4d2e19bde5eaf9690fee603e92bc828770dc3426962`
