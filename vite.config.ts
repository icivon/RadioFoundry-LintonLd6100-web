// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 The RadioFoundry LD-6100 Web contributors
import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

function gitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'
  } catch {
    return 'dev'
  }
}

function gitDirty(): boolean {
  try {
    return execSync('git status --porcelain --untracked-files=no', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().length > 0
  } catch {
    return false
  }
}

export default defineConfig({
  // Production deploys pass --base=/<repo>/ (or SITE_BASE). A root base locally keeps runtime data fetches and assets
  // working on nested language paths such as /en/flash (relative "./" would resolve under /en/).
  base: '/',
  plugins: [vue()],
  define: {
    __BUILD_COMMIT__: JSON.stringify(gitCommit()),
    __BUILD_DIRTY__: JSON.stringify(process.env.BUILD_DIRTY === '1' || (!process.env.CI && gitDirty())),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
})