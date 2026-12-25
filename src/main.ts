// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { i18n } from './i18n'
import { router } from './router'
import './style.css'

declare global {
  interface Window {
    __rfLoadTimer?: number
    __rfAppLoaded?: boolean
  }
}

const app = createApp(App)
app.use(createPinia())
app.use(i18n)
app.use(router)
app.mount('#app')
window.__rfAppLoaded = true
if (window.__rfLoadTimer) clearTimeout(window.__rfLoadTimer)
document.getElementById('load-failed')?.remove()
