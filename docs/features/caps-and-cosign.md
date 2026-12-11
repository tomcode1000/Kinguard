# Caps and guardian co-sign

The core limits, enforced by the pocket validator on every spend.

- Per-transaction cap: 50 ADA.
- Daily cap: 200 ADA (`spent_today` in the datum, reset per day).
- Large-spend threshold: over 20 ADA needs the guardian to co-sign.
- Fee cap: 5 ADA per transaction.
- Pocket weekly cap (500 ADA): in the spec, not enforced on chain yet.

## Preprod proof

- 10 ADA spend: `87446ed8e0a9df042f2508a6169be34fceebbc2df396289596df7ba0f2528125`
- 30 ADA spend with guardian co-sign: `595b8cdb3e244481350b612254c043f497b961544d3070188dab9594476551aa` (block 5513461)
- Daily cap: 50 ADA x3 (`c924e8fa96660b7b620809ae50325d9fce3c4b530215805d60e2f614ad9e332f`,
  `c1e9a46a1fc2457662e21e1eb8b172ea8e2409b14ec5fc40b93c6076e7c30232`,
  `916f1ae05b345488cf25f307f04657518d332aa6303e644b249d7cf64169c3d0`) took
  `spent_today` to 195; a further 10 ADA (would reach 205) was rejected by
  script evaluation, no tx landed.
- 60 ADA over-cap spend and a 0 ADA spend: rejected by script evaluation.
