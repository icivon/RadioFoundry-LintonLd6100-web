<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<!-- Copyright (c) 2026 The RadioFoundry LD-6100 Web contributors -->
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import { localePath, type LocaleCode } from '../lib/locale'
import {
  loadManualChapter,
  loadManualIndex,
  manualLangFor,
  manualPath,
  type ManualChapterSummary,
  type ManualIndex,
} from '../lib/manual'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()

const GROUP_ORDER = ['overview', 'start', 'using', 'reference', 'moving'] as const

const index = ref<ManualIndex | null>(null)
const indexError = ref(false)
const chapterHtml = ref('')
const chapterLoading = ref(false)
const chapterError = ref(false)
const articleEl = ref<HTMLElement | null>(null)
let requestSeq = 0

const localeCode = computed<LocaleCode>(() => {
  const value = String(locale.value)
  return value === 'en' || value === 'ru' ? value : 'zh-CN'
})
const lang = computed(() => manualLangFor(localeCode.value))
const isFallback = computed(() => localeCode.value === 'ru')
const chapterSlug = computed(() => {
  const raw = route.params.chapter
  const value = Array.isArray(raw) ? raw[0] : raw
  return value ? String(value) : 'index'
})
const chapters = computed<ManualChapterSummary[]>(() => index.value?.chapters ?? [])
const chapter = computed<ManualChapterSummary | null>(() => chapters.value.find((item) => item.slug === chapterSlug.value) ?? null)
const groups = computed(() =>
  GROUP_ORDER.map((id) => ({
    id,
    chapters: chapters.value.filter((item) => item.group === id).sort((a, b) => a.order - b.order),
  })).filter((group) => group.chapters.length > 0),
)
const currentIndex = computed(() => chapters.value.findIndex((item) => item.slug === chapterSlug.value))
const prevChapter = computed(() => (currentIndex.value > 0 ? chapters.value[currentIndex.value - 1] : null))
const nextChapter = computed(() => (currentIndex.value >= 0 && currentIndex.value < chapters.value.length - 1 ? chapters.value[currentIndex.value + 1] : null))
const toc = computed(() => (chapter.value ? chapter.value.toc[lang.value] : []))
const upstreamUrl = computed(() => (lang.value === 'zh' ? 'https://radiofoundry.org/zh/docs/user/' : 'https://radiofoundry.org/docs/user/'))
const processedHtml = computed(() => {
  if (!chapterHtml.value) return ''
  const base = import.meta.env.BASE_URL
  return chapterHtml.value.replaceAll('src="/manual/assets/', `src="${base}manual/assets/`)
})

function chapterLink(slug: string): string {
  return localePath(localeCode.value, manualPath(slug))
}

function pageLink(path: string): string {
  return localePath(localeCode.value, path)
}

async function ensureIndex(): Promise<void> {
  if (index.value) return
  indexError.value = false
  try {
    index.value = await loadManualIndex()
  } catch {
    indexError.value = true
  }
}

async function loadChapter(): Promise<void> {
  const seq = ++requestSeq
  chapterError.value = false
  chapterHtml.value = ''
  if (!index.value || !chapter.value) {
    chapterLoading.value = false
    return
  }
  chapterLoading.value = true
  try {
    const html = await loadManualChapter(lang.value, chapter.value.slug)
    if (seq !== requestSeq) return
    chapterHtml.value = html
  } catch {
    if (seq === requestSeq) chapterError.value = true
  } finally {
    if (seq === requestSeq) chapterLoading.value = false
  }
}

function findAnchor(id: string): HTMLElement | null {
  const root = articleEl.value
  if (!root) return null
  return (Array.from(root.querySelectorAll<HTMLElement>('[id]')).find((element) => element.id === id) ?? null)
}

function scrollToId(id: string): void {
  void nextTick(() => {
    findAnchor(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

function scrollToHash(): void {
  const hash = route.hash
  if (!hash || hash.length < 2) return
  let id = hash.slice(1)
  try { id = decodeURIComponent(id) } catch { /* keep raw */ }
  scrollToId(id)
}

function resolveManualHref(href: string): { path: string; hash: string } | null {
  if (!href || href.startsWith('#')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null
  const [target, anchor] = href.split('#')
  if (!target || target.startsWith('..') || target.startsWith('/')) return null
  const match = /^([a-zA-Z0-9_-]+)\.html$/.exec(target)
  if (!match) return null
  return { path: manualPath(match[1]), hash: anchor ? `#${anchor}` : '' }
}

function goManual(path: string, hash = ''): void {
  void router.push({ path: localePath(localeCode.value, path), hash })
}

function onArticleClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (!target) return
  const abbr = target.closest('abbr.gl') as HTMLElement | null
  if (abbr) {
    const dest = resolveManualHref(abbr.dataset.more ?? '')
    if (dest) {
      event.preventDefault()
      goManual(dest.path, dest.hash)
      return
    }
  }
  const anchor = target.closest('a') as HTMLAnchorElement | null
  if (!anchor) return
  const href = anchor.getAttribute('href') ?? ''
  if (href.startsWith('#')) {
    event.preventDefault()
    const id = decodeURIComponent(href.slice(1))
    scrollToId(id)
    try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${id}`) } catch { /* ignore */ }
    return
  }
  const dest = resolveManualHref(href)
  if (!dest) return
  event.preventDefault()
  goManual(dest.path, dest.hash)
}

function goToc(id: string): void {
  scrollToId(id)
  try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${id}`) } catch { /* ignore */ }
}

function onSelectChapter(event: Event): void {
  const slug = (event.target as HTMLSelectElement).value
  goManual(manualPath(slug))
}

async function retryIndex(): Promise<void> {
  await ensureIndex()
  await loadChapter()
  scrollToHash()
}

async function retryChapter(): Promise<void> {
  await loadChapter()
  scrollToHash()
}

onMounted(async () => {
  await ensureIndex()
  await loadChapter()
  scrollToHash()
})

watch([chapterSlug, lang], async () => {
  if (!index.value) await ensureIndex()
  await loadChapter()
  scrollToHash()
})
</script>

<template>
  <div class="container page-container manual-page">
    <PageHeader :eyebrow="t('manual.eyebrow')" :title="t('manual.title')" :lead="t('manual.lead')" />

    <div v-if="indexError" class="surface-card manual-state" role="alert">
      <p>{{ t('manual.loadError') }}</p>
      <button class="button" type="button" @click="retryIndex">{{ t('manual.retry') }}</button>
    </div>

    <template v-else>
      <div class="manual-mobile-picker">
        <label>
          <span class="tiny-label">{{ t('manual.selectChapter') }}</span>
          <select :value="chapterSlug" @change="onSelectChapter">
            <option v-for="item in chapters" :key="item.slug" :value="item.slug">
              {{ item.title[lang] }}
            </option>
          </select>
        </label>
      </div>

      <div class="manual-layout">
        <aside class="surface-card manual-nav" :aria-label="t('manual.chapters')">
          <nav v-for="group in groups" :key="group.id" class="manual-group">
            <span class="manual-group-title">{{ t(`manual.groups.${group.id}`) }}</span>
            <RouterLink
              v-for="item in group.chapters"
              :key="item.slug"
              :to="chapterLink(item.slug)"
              :class="{ active: item.slug === chapterSlug }"
              :aria-current="item.slug === chapterSlug ? 'page' : undefined"
            >
              {{ item.title[lang] }}
            </RouterLink>
          </nav>
          <a class="manual-upstream-link" :href="upstreamUrl" target="_blank" rel="noopener noreferrer">
            {{ t('manual.openUpstream') }} ↗
          </a>
        </aside>

        <div class="manual-main">
          <div v-if="chapterSlug === 'index'" class="surface-card manual-quickbar">
            <div class="manual-quick-copy">
              <span class="tiny-label">{{ t('manual.quickTitle') }}</span>
              <p>{{ t('manual.sourceNote') }}</p>
            </div>
            <div class="manual-quick-actions">
              <RouterLink class="button button-small" :to="pageLink('/flash')">{{ t('nav.flash') }}</RouterLink>
              <RouterLink class="button button-small" :to="pageLink('/cps')">{{ t('nav.cps') }}</RouterLink>
              <RouterLink class="button button-small" :to="pageLink('/tools')">{{ t('nav.tools') }}</RouterLink>
            </div>
          </div>

          <div v-if="isFallback && chapter" class="manual-fallback" role="note">{{ t('manual.ruFallback') }}</div>

          <div v-if="index && !chapter" class="surface-card manual-state">
            <h2>{{ t('manual.missingTitle') }}</h2>
            <p>{{ t('manual.missingText') }}</p>
            <RouterLink class="button" :to="chapterLink('index')">{{ t('manual.overview') }}</RouterLink>
          </div>

          <div v-else-if="chapterError" class="surface-card manual-state" role="alert">
            <p>{{ t('manual.loadError') }}</p>
            <button class="button" type="button" @click="retryChapter">{{ t('manual.retry') }}</button>
          </div>

          <article
            v-else-if="chapter"
            ref="articleEl"
            class="surface-card manual-article prose-doc"
            :aria-busy="chapterLoading"
            @click="onArticleClick"
          >
            <p v-if="chapterLoading && !chapterHtml" class="manual-loading">{{ t('manual.loading') }}</p>
            <div v-else v-html="processedHtml"></div>
          </article>

          <nav v-if="chapter && !chapterError" class="manual-pager" :aria-label="t('manual.chapters')">
            <RouterLink v-if="prevChapter" class="surface-card manual-pager-link" :to="chapterLink(prevChapter.slug)">
              <span>{{ t('manual.prev') }}</span>
              <b>← {{ prevChapter.title[lang] }}</b>
            </RouterLink>
            <span v-else></span>
            <RouterLink v-if="nextChapter" class="surface-card manual-pager-link next" :to="chapterLink(nextChapter.slug)">
              <span>{{ t('manual.next') }}</span>
              <b>{{ nextChapter.title[lang] }} →</b>
            </RouterLink>
          </nav>
        </div>

        <aside v-if="chapter" class="surface-card manual-toc" :aria-label="t('manual.toc')">
          <span class="tiny-label">{{ t('manual.toc') }}</span>
          <nav>
            <a
              v-for="item in toc"
              :key="item.id"
              :href="`#${item.id}`"
              :class="item.level >= 3 ? 'toc-l3' : 'toc-l2'"
              @click.prevent="goToc(item.id)"
            >{{ item.text }}</a>
            <span v-if="!toc.length" class="manual-toc-empty">—</span>
          </nav>
          <a class="manual-upstream-link" :href="upstreamUrl" target="_blank" rel="noopener noreferrer">{{ t('manual.source') }} ↗</a>
        </aside>
      </div>
    </template>
  </div>
</template>