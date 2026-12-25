<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# Project instructions

- App: Vue 3 + TypeScript + Vite; use Vue Router, Pinia, and vue-i18n.
- Keep user-facing UI strings in the locale messages; zh-CN is the default, with en and ru maintained alongside it.
- Preserve the RadioFoundry visual tokens and existing asset provenance.
- Do not claim hardware operations work until the protocol core is migrated and LD-6100 smoke-tested.
- Flash restore must never write the 16 MiB data flash; CPS requires RadioFoundry firmware and does not support factory CPS files.
- Preserve SPDX/copyright notices when extracting code from the RadioFoundry repository.
- Run `npm run typecheck` and `npm run build` after code changes.
