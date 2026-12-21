# Third-party reference

The AtlasPay dashboard uses the layout and interaction patterns of the `banking-main` project as a reference. The reference source is licensed under the MIT License, copyright (c) 2024 Adrian Hajdin — JS Mastery, and is not included in this repository. AtlasPay's new components are written separately and do not initialize the reference's Appwrite, Plaid or Dwolla services.

Dependencies retain their own licenses in their installed distributions and lockfile metadata. No third-party bank, card-network or merchant logo is used to imply a partnership.

The host WIT packages in `contracts/t3-policy/wit/deps/` and the generic component envelope are derived from [Terminal-3/agent-vault-starter](https://github.com/Terminal-3/agent-vault-starter), copyright 2026 Terminal 3, under Apache License 2.0. The original LICENSE and NOTICE are retained beside the contract. AtlasPay changes the policy interface and supplies its own fixed synthetic readiness logic.
