<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import StatusBadge from '../components/StatusBadge.vue'
import { DiagLog } from '../lib/flasher/diag'
import { practiceRequested } from '../lib/flasher/practice'
import { zip } from '../lib/flasher/zip'
import { Ld6100Flasher, serialApi, type FlasherProgress, type FlasherStage, type RadioState } from '../lib/flasher/session'
import { bundleName, describeFirmware, makeBundle, openBundle, type BundleInfo } from '../lib/flasher/backup'
import { codecSlotFromImage, firmwareWritePlan, LD6100, LD6100_CODEC_PROFILE, verifyCodecSlot, type FirmwareWritePlan } from '../lib/flasher/ld6100'
import { verifyManifest, type ReleaseManifest } from '../lib/flasher/manifest'
import { fetchReleaseImage, fetchReleaseManifest, loadReleases, releaseImageName, type ReleaseEntry } from '../lib/flasher/releases'
import { hex } from '../lib/flasher/bytes'
import { formatNumber } from '../lib/format'

const { t, locale } = useI18n()
const flashTabs = [
  { id: 'backup', label: 'flash.tabBackup' },
  { id: 'restore', label: 'flash.tabRestore' },
  { id: 'flash', label: 'flash.tabFlash' },
] as const
type FlashTab = (typeof flashTabs)[number]['id']
const activeTab = ref<FlashTab>('backup')
const diag = new DiagLog()
const practiceMode = ref(false)
const exitPracticeHref = typeof location !== 'undefined' ? location.pathname : '/'
const supported = computed(() => practiceMode.value || !!serialApi())
const retryAction = ref<(() => void) | null>(null)

type Phase = 'disconnected' | 'needBoot' | 'ready'
type Operation = 'connecting' | 'booting' | 'scanning' | 'backing' | 'downloading' | 'flashing' | 'restoring' | 'restarting' | null
type FlashOutcome =
  | { ok: true; name: string; written: number; same: number }
  | { ok: false; name: string; error: string }
type RestoreOutcome =
  | { ok: true; name: string; written: number; same: number }
  | { ok: false; name: string; error: string }

let flasher: Ld6100Flasher | null = null
let abort: AbortController | null = null
const phase = ref<Phase>('disconnected')
const operation = ref<Operation>(null)
const progress = ref<FlasherProgress | null>(null)
const flashOutcome = ref<FlashOutcome | null>(null)
const restoreOutcome = ref<RestoreOutcome | null>(null)
const message = ref('')
const radioState = ref<RadioState | null>(null)
const logLines = ref<string[]>([])
const backupOptions = reactive({ calibration: true, data: false })
// Upstream backupOptions(): the full data flash already contains the calibration page, so selecting it shows the
// calibration checkbox checked and disabled; clearing it restores the user's previous calibration choice.
const backupCalibration = computed(() => backupOptions.data || backupOptions.calibration)
function onCalibrationToggle(event: Event): void {
  if (backupOptions.data) return
  backupOptions.calibration = (event.target as HTMLInputElement).checked
}
const savedBundle = ref<{ name: string; bytes: Uint8Array } | null>(null)
const firmware = ref<{ name: string; size: number; bytes: Uint8Array; plan: FirmwareWritePlan; manifest: ReleaseManifest | null; manifestName: string } | null>(null)
const firmwareRejected = ref(false)
const pendingManifest = ref<{ name: string; manifest: ReleaseManifest } | null>(null)
const bundle = ref<{ name: string; bytes: Uint8Array; info: BundleInfo } | null>(null)
const firmwareInput = ref<HTMLInputElement | null>(null)
const manifestInput = ref<HTMLInputElement | null>(null)
const bundleInput = ref<HTMLInputElement | null>(null)
const betaDialog = ref<HTMLDialogElement | null>(null)
const batteryOk = ref(false)
const releases = ref<ReleaseEntry[]>([])
const selectedRelease = ref('')
const issuesUrl = 'https://github.com/icivon/RadioFoundry-LintonLd6100-web/issues'
const BETA_KEY = 'rf-ld6100-beta-seen'
const BETA_TTL = 12 * 60 * 60 * 1000

const busy = computed(() => operation.value !== null)
const connected = computed(() => phase.value !== 'disconnected')
const canWrite = computed(() => phase.value === 'ready' && batteryOk.value && !!firmware.value)
const canRestore = computed(() => phase.value === 'ready' && batteryOk.value && !!bundle.value)
const backupEstimate = computed(() => t('flash.backupEstimate', { min: backupOptions.data ? 40 : 4 }))
const progressPercent = computed(() => progress.value && progress.value.total ? Math.min(100, Math.floor(progress.value.done * 100 / progress.value.total)) : 0)
const progressStage = computed(() => progress.value ? t(`flash.stage_${progress.value.stage as FlasherStage}`) : '')
const mainProgress = computed(() => operation.value === 'backing' || operation.value === 'downloading' || operation.value === 'flashing' || operation.value === 'restoring')
const progressTitle = computed(() => {
  const keys: Partial<Record<NonNullable<Operation>, string>> = {
    backing: 'flash.opBacking', downloading: 'flash.opDownloading', flashing: 'flash.opFlashing', restoring: 'flash.opRestoring',
  }
  const key = operation.value ? keys[operation.value] : undefined
  const stage = progressStage.value
  if (!key) return stage
  const label = t(key)
  return stage ? `${label} · ${stage}` : label
})
const bootProgressText = computed(() => {
  if (operation.value !== 'booting') return ''
  if (!progress.value) return t('flash.booting')
  return `${progressStage.value} · ${progressPercent.value}% (${formatNumber(progress.value.done, locale.value)} / ${formatNumber(progress.value.total, locale.value)})`
})
const bundleParts = computed(() => [...(bundle.value?.info.parts.values() ?? [])])
const selectedReleaseEntry = computed(() => releases.value.find((r) => r.version === selectedRelease.value) ?? null)

function selectTab(tab: FlashTab): void { activeTab.value = tab }
function tabReady(tab: FlashTab): boolean {
  if (tab === 'backup') return !!savedBundle.value
  if (tab === 'restore') return !!bundle.value
  return !!firmware.value
}
function onTabKeydown(event: KeyboardEvent, index: number): void {
  let next = index
  if (event.key === 'ArrowLeft') next = (index - 1 + flashTabs.length) % flashTabs.length
  else if (event.key === 'ArrowRight') next = (index + 1) % flashTabs.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = flashTabs.length - 1
  else return
  event.preventDefault()
  const tab = flashTabs[next].id
  activeTab.value = tab
  const button = document.getElementById(`flash-tab-${tab}`)
  button?.focus()
}

function refreshLog(): void { logLines.value = diag.lines() }
function pushLog(line: string, stage?: string): void { diag.note(line, stage); refreshLog() }
function pushError(stage: string, error: unknown): void { diag.error(stage, error); refreshLog() }
function fail(stage: string, error: unknown, retry: (() => void) | null = null): void {
  pushError(stage, error)
  message.value = t('flash.failed', { error: errorText(error) })
  retryAction.value = retry
}
function retryLast(): void {
  const action = retryAction.value
  if (!action || busy.value) return
  retryAction.value = null
  action()
}
function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error) }
function formatBytes(size: number): string {
  if (size >= 1024 * 1024) return `${formatNumber(size / 1024 / 1024, locale.value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MB`
  if (size >= 1024) return `${formatNumber(size / 1024, locale.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} KB`
  return `${formatNumber(size, locale.value)} B`
}
function download(name: string, type: string, data: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
  const anchor = window.document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function resetRadio(keepOutcome = false): void {
  radioState.value = null
  savedBundle.value = null
  firmware.value = null
  bundle.value = null
  batteryOk.value = false
  if (!keepOutcome) {
    flashOutcome.value = null
    restoreOutcome.value = null
  }
}
function markBetaSeen(): void {
  try { sessionStorage.setItem(BETA_KEY, String(Date.now())) } catch { /* storage unavailable */ }
}
function maybeShowBeta(): void {
  let seen = 0
  try { seen = Number(sessionStorage.getItem(BETA_KEY) ?? 0) || 0 } catch { /* storage unavailable */ }
  if (Date.now() - seen > BETA_TTL) betaDialog.value?.showModal?.()
}

async function connect(): Promise<void> {
  if (busy.value) { message.value = t('flash.busy'); return }
  if (!supported.value) { message.value = t('flash.unsupported'); return }
  message.value = ''
  retryAction.value = null
  operation.value = 'connecting'
  try {
    if (practiceMode.value) {
      await flasher?.close()
      const f = new Ld6100Flasher(pushLog)
      f.openPractice()
      flasher = f
      resetRadio()
      phase.value = 'needBoot'
      message.value = t('flash.practiceReady')
      return
    }
    const port = await serialApi()!.requestPort()
    await flasher?.close()
    const f = new Ld6100Flasher(pushLog)
    await f.open(port)
    flasher = f
    resetRadio()
    pushLog('serial port opened at 115200 baud')
    phase.value = 'needBoot'
    if (await f.tryAttach()) {
      pushLog('flashing stub already running: attached')
      phase.value = 'ready'
      await identify()
    } else {
      pushLog('no flashing stub answered: power-cycle the radio into its Boot ROM')
      message.value = t('flash.needBoot')
    }
  } catch (error) {
    fail('connect', error, connect)
  } finally {
    operation.value = null
    progress.value = null
  }
}

async function disconnect(): Promise<void> {
  if (busy.value) return
  await flasher?.close()
  flasher = null
  phase.value = 'disconnected'
  retryAction.value = null
  resetRadio()
  message.value = t('flash.disconnectDone')
}

async function boot(): Promise<void> {
  if (busy.value || !flasher) { if (!flasher) message.value = t('flash.mustConnect'); return }
  operation.value = 'booting'
  retryAction.value = null
  abort = new AbortController()
  message.value = t('flash.booting')
  try {
    const f = flasher
    await f.enterBootRom({
      signal: abort.signal, timeout: 90000,
      onProgress: (p) => { progress.value = { ...p } },
    })
    phase.value = 'ready'
    message.value = ''
    await identify()
  } catch (error) {
    const cancelled = abort?.signal.aborted
    if (cancelled) {
      pushLog('boot: cancelled')
      message.value = t('flash.cancelled')
    } else fail('boot', error, boot)
  } finally {
    operation.value = null
    abort = null
    progress.value = null
  }
}

async function identify(): Promise<void> {
  const f = flasher
  if (!f) return
  operation.value = 'scanning'
  try {
    radioState.value = await f.scanRadio((p) => { progress.value = { ...p } })
    const s = radioState.value
    pushLog(`radio: ${s.kind}, flag ${s.flagEntry !== null ? '0x' + s.flagEntry.toString(16) : 'none'}, slot ${s.slot.valid ? 'valid' : 'invalid: ' + s.slot.reason}`)
    message.value = ''
  } catch (error) {
    fail('identify', error, identify)
  } finally {
    operation.value = null
    progress.value = null
  }
}

async function readBackup(): Promise<void> {
  const f = flasher
  if (!f || busy.value) return
  if (phase.value !== 'ready') { message.value = t('flash.mustConnect'); return }
  const confirmText = t('flash.backupConfirm', {
    cal: backupCalibration.value ? t('flash.backupConfirmCal') : '',
    data: backupOptions.data ? t('flash.backupConfirmData') : '',
  })
  if (!window.confirm(confirmText)) return
  operation.value = 'backing'
  retryAction.value = null
  abort = new AbortController()
  try {
    const result = await f.readBackup(
      { program: true, calibration: backupCalibration.value, data: backupOptions.data },
      { signal: abort.signal, onProgress: (p) => { progress.value = { ...p } } },
    )
    const bytes = await makeBundle(result.meta, result.parts, { url: typeof location !== 'undefined' ? location.href : '' })
    const name = bundleName(result.meta)
    savedBundle.value = { name, bytes }
    download(name, 'application/zip', bytes)
    if (result.program && radioState.value) {
      radioState.value = { ...radioState.value, kind: result.program.kind, flagPresent: result.program.flagPresent, flagEntry: result.program.flagEntry, appBlank: result.program.appBlank, slot: result.program.slot }
    } else if (result.program) {
      radioState.value = { progId: f.progId, dataId: f.dataId, ...result.program }
    }
    message.value = t('flash.backupDone', { name, size: formatBytes(bytes.length) })
  } catch (error) {
    fail('backup', error, readBackup)
  } finally {
    operation.value = null
    abort = null
    progress.value = null
  }
}

function downloadSaved(): void {
  if (savedBundle.value) download(savedBundle.value.name, 'application/zip', savedBundle.value.bytes)
}

function pickFirmware(): void { firmwareInput.value?.click() }
async function downloadSelectedRelease(): Promise<void> {
  const entry = selectedReleaseEntry.value
  if (!entry || busy.value) return
  operation.value = 'downloading'
  retryAction.value = null
  abort = new AbortController()
  message.value = t('flash.releaseDownloading', { version: entry.version })
  try {
    const manifest = await fetchReleaseManifest(entry, { base: import.meta.env.BASE_URL })
    const bytes = await fetchReleaseImage(entry, {
      base: import.meta.env.BASE_URL, signal: abort.signal,
      onProgress: (done, total) => { progress.value = { stage: 'verify', done, total } },
    })
    const plan = firmwareWritePlan(bytes)
    if (plan.inspection.mode === 'full') {
      const codec = await verifyCodecSlot(bytes.subarray(LD6100.appRoom, LD6100.imageMax), LD6100_CODEC_PROFILE)
      if (!codec.valid) throw new Error(t('flash.codecBad', { profile: LD6100_CODEC_PROFILE.id, reason: codec.reason ?? '-' }))
    }
    await verifyManifest(manifest, bytes)
    const manifestName = entry.manifest.split('/').pop() || entry.manifest
    firmware.value = { name: releaseImageName(entry), size: bytes.length, bytes, plan, manifest, manifestName }
    flashOutcome.value = null
    message.value = t('flash.releaseReady', { version: entry.version })
    pushLog(`release ${entry.version} downloaded and verified: ${firmware.value.name}, ${bytes.length} bytes`)
  } catch (error) {
    fail('release', error, downloadSelectedRelease)
    message.value = t('flash.releaseBad', { error: errorText(error) })
  } finally {
    operation.value = null
    abort = null
    progress.value = null
  }
}

function pickManifest(): void { manifestInput.value?.click() }
async function firmwarePicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const plan = firmwareWritePlan(bytes)
    let manifest: ReleaseManifest | null = null
    let manifestName = ''
    if (plan.inspection.mode === 'full' && !practiceMode.value) {
      const codec = await verifyCodecSlot(codecSlotFromImage(bytes), LD6100_CODEC_PROFILE)
      if (!codec.valid) throw new Error(t('flash.codecBad', { profile: LD6100_CODEC_PROFILE.id, reason: codec.reason ?? '-' }))
    }
    if (pendingManifest.value) {
      await verifyManifest(pendingManifest.value.manifest, bytes)
      manifest = pendingManifest.value.manifest
      manifestName = pendingManifest.value.name
    }
    firmware.value = { name: file.name, size: bytes.length, bytes, plan, manifest, manifestName }
    firmwareRejected.value = false
    flashOutcome.value = null
    const trust = manifest ? t('flash.manifestVerified', { version: manifest.version || manifest.git || manifestName }) : t('flash.manifestDev')
    message.value = `${t('flash.firmwarePicked', { name: file.name, size: formatBytes(bytes.length), mode: plan.inspection.mode === 'full' ? t('flash.fwFull') : t('flash.fwApp') })} · ${trust}`
    pushLog(`firmware checked: ${file.name}, ${bytes.length} bytes, ${plan.sectors} sectors, ${manifest ? 'release manifest verified' : 'dev manifest (local build)'}`)
  } catch (error) {
    firmware.value = null
    firmwareRejected.value = true
    pushError('firmware', error)
    message.value = t('flash.fwBad', { error: errorText(error) })
    logLines.value = diag.lines()
  }
}
async function manifestPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed: unknown = JSON.parse(await file.text())
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not a JSON object')
    pendingManifest.value = { name: file.name, manifest: parsed as ReleaseManifest }
    if (firmware.value) {
      await verifyManifest(pendingManifest.value.manifest, firmware.value.bytes)
      firmware.value = { ...firmware.value, manifest: pendingManifest.value.manifest, manifestName: file.name }
      message.value = t('flash.manifestBound', { name: file.name })
    } else {
      message.value = t('flash.manifestLoaded', { name: file.name })
    }
    pushLog(`release manifest loaded: ${file.name}`)
  } catch (error) {
    if (firmware.value) firmware.value = { ...firmware.value, manifest: null, manifestName: '' }
    pushError('manifest', error)
    message.value = t('flash.manifestBad', { error: errorText(error) })
  }
}

async function flashFirmware(): Promise<void> {
  const f = flasher, fw = firmware.value
  if (!f || !fw || busy.value) return
  if (phase.value !== 'ready') { message.value = t('flash.mustConnect'); return }
  if (!batteryOk.value) { message.value = t('flash.gateNeedBattery'); return }
  if (!window.confirm(t('flash.fwConfirm', { name: fw.name }))) return
  operation.value = 'flashing'
  retryAction.value = null
  abort = new AbortController()
  flashOutcome.value = null
  message.value = ''
  progress.value = { stage: 'verify', done: 0, total: fw.plan.sectors }
  try {
    const result = await f.writeFirmware(fw.bytes, {
      plan: fw.plan, manifest: fw.manifest, signal: abort.signal,
      codecProfile: practiceMode.value ? null : LD6100_CODEC_PROFILE,
      onProgress: (p) => { progress.value = { ...p } },
      onSector: (addr, state) => { if (state === 'written' && addr !== 0) pushLog(`written 0x${addr.toString(16).padStart(6, '0')}`) },
    })
    if (radioState.value) radioState.value = { ...radioState.value, kind: 'rfoundry', flagPresent: true, flagEntry: 0x0300c000, appBlank: false }
    flashOutcome.value = { ok: true, name: fw.name, written: result.written, same: result.same }
    message.value = t('flash.fwDone', { written: result.written, same: result.same })
  } catch (error) {
    flashOutcome.value = { ok: false, name: fw.name, error: errorText(error) }
    fail('flash', error, flashFirmware)
  } finally {
    operation.value = null
    abort = null
    progress.value = null
    batteryOk.value = false
  }
}

function pickBundle(): void { bundleInput.value?.click() }
async function bundlePicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const info = await openBundle(bytes)
    bundle.value = { name: file.name, bytes, info }
    restoreOutcome.value = null
    message.value = t('flash.bundlePicked', { name: file.name })
    pushLog(`bundle opened: ${file.name} (${info.parts.size} parts)`)
  } catch (error) {
    bundle.value = null
    pushError('restore', error)
    message.value = t('flash.restoreBad', { error: errorText(error) })
  }
}

async function restore(): Promise<void> {
  const f = flasher, b = bundle.value
  if (!f || !b || busy.value) return
  if (phase.value !== 'ready') { message.value = t('flash.mustConnect'); return }
  if (!batteryOk.value) { message.value = t('flash.gateNeedBattery'); return }
  const plan = b.info.parts.get('c7000-progmem')
  if (!plan) { message.value = t('flash.restoreBad', { error: 'c7000-progmem missing' }); return }
  const confirmText = t('flash.restoreConfirm', {
    sectors: (plan.data.length - 0xc000) / 4096,
  })
  if (!window.confirm(confirmText)) return
  operation.value = 'restoring'
  retryAction.value = null
  abort = new AbortController()
  restoreOutcome.value = null
  message.value = ''
  progress.value = { stage: 'writing', done: 0, total: (plan.data.length - 0xc000) / 4096 + 1 }
  try {
    const result = await f.restoreBundle(b.bytes, {
      bundle: b.info, signal: abort.signal,
      onProgress: (p) => { progress.value = { ...p } },
      onSector: (addr, state) => { if (state === 'written' && addr !== 0) pushLog(`restored 0x${addr.toString(16).padStart(6, '0')}`) },
    })
    restoreOutcome.value = { ok: true, name: b.name, written: result.written, same: result.same }
    message.value = t('flash.restoreDone', { written: result.written, same: result.same })
  } catch (error) {
    restoreOutcome.value = { ok: false, name: b.name, error: errorText(error) }
    fail('restore', error, restore)
  } finally {
    operation.value = null
    abort = null
    progress.value = null
    batteryOk.value = false
  }
}

async function restart(): Promise<void> {
  const f = flasher
  if (!f || busy.value) return
  if (!window.confirm(t('flash.restartConfirm'))) return
  operation.value = 'restarting'
  retryAction.value = null
  try {
    const outcome = await f.restart()
    flasher = null
    phase.value = 'disconnected'
    resetRadio(true)
    if (outcome === 'loader-gone') {
      message.value = t('flash.restartGone')
      pushLog('restart: loader not answering; radio probably already booted its firmware, serial port closed')
    } else {
      message.value = t('flash.restartDone')
      pushLog('radio restarted into its firmware')
    }
  } catch (error) {
    fail('restart', error, restart)
  } finally {
    operation.value = null
  }
}

function cancel(): void { abort?.abort() }
function clearLog(): void { diag.clear(); logLines.value = [] }
function preventUnload(event: BeforeUnloadEvent): void { event.preventDefault(); event.returnValue = '' }
const writing = computed(() => operation.value === 'flashing' || operation.value === 'restoring')

async function downloadReport(): Promise<void> {
  try {
    const report = diag.report({
      phase: phase.value,
      operation: operation.value,
      practice: practiceMode.value,
      supported: supported.value,
      message: message.value,
      radio: radioState.value,
      firmware: firmware.value ? {
        name: firmware.value.name, size: firmware.value.size, mode: firmware.value.plan.inspection.mode,
        manifest: firmware.value.manifest ? { version: firmware.value.manifest.version || null, dev_build: !!firmware.value.manifest.dev_build, manifestName: firmware.value.manifestName } : null,
      } : null,
      bundle: bundle.value?.name ?? null,
      build: { commit: __BUILD_COMMIT__, time: __BUILD_TIME__ },
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      url: typeof location !== 'undefined' ? location.href : '',
    })
    const name = `rfoundry-ld6100-report-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.zip`
    const bytes = await zip([
      { name: 'report.json', data: JSON.stringify(report, null, 2) },
      { name: 'log.txt', data: diag.text() || '(empty)' },
    ])
    download(name, 'application/zip', bytes)
    pushLog(`problem report downloaded: ${name}`)
    message.value = t('flash.reportDone', { name })
  } catch (error) {
    pushError('report', error)
    message.value = t('flash.reportBad', { error: errorText(error) })
  }
}

function detectPracticeMode(): boolean {
  if (typeof location === 'undefined') return false
  return practiceRequested(location.hash, location.search)
}

onMounted(() => {
  practiceMode.value = detectPracticeMode()
  void loadReleases({ base: import.meta.env.BASE_URL }).then((list) => {
    releases.value = list
    selectedRelease.value = list[0]?.version ?? ''
  })
  window.addEventListener('beforeunload', preventUnload)
  maybeShowBeta()
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', preventUnload)
  void flasher?.close()
  flasher = null
})
onBeforeRouteLeave(() => {
  if (operation.value === 'flashing' || operation.value === 'restoring' || operation.value === 'backing') {
    message.value = t('flash.busy')
    return false
  }
  return true
})
</script>

<template>
  <div class="container page-container">
    <PageHeader :eyebrow="t('flash.eyebrow')" :title="t('flash.title')" :lead="t('flash.lead')" :badge="t('flash.pending')" />
    <section v-if="practiceMode" class="surface-card panel-card practice-banner" role="status">
      <b>{{ t('flash.practiceTitle') }}</b>
      <p>{{ t('flash.practiceText') }}</p>
      <a class="button button-small" :href="exitPracticeHref">{{ t('flash.practiceExit') }}</a>
    </section>

    <div class="flash-layout">
      <div class="flash-main">
        <section class="surface-card connect-card">
          <div class="device-avatar">RF</div>
          <div class="connect-copy">
            <b>{{ t('flash.connect') }}</b>
            <span v-if="supported">{{ connected ? t('flash.connectedAs') : `${t('flash.disconnected')} · 115200 baud` }}</span>
            <span v-else>{{ t('flash.unsupported') }}</span>
            <p>{{ t('flash.connectHint') }}</p>
          </div>
          <div class="flash-actions">
            <button v-if="!connected" class="button button-primary" :disabled="busy || !supported" @click="connect">
              {{ operation === 'connecting' ? t('flash.connecting') : t('flash.choose') }}
            </button>
            <template v-else>
              <StatusBadge :tone="phase === 'ready' ? 'ok' : 'warn'">{{ phase === 'ready' ? 'STUB' : 'BOOT ROM' }}</StatusBadge>
              <button class="button" :disabled="busy" :title="t('flash.restart')" @click="restart">{{ operation === 'restarting' ? t('flash.restarting') : t('flash.restartShort') }}</button>
              <button class="button" :disabled="busy" @click="disconnect">{{ t('flash.disconnect') }}</button>
            </template>
          </div>
        </section>

        <section v-if="phase === 'needBoot' || operation === 'booting'" class="surface-card panel-card boot-panel">
          <div class="panel-heading"><div><span class="tiny-label">00 / BOOT ROM</span><h2>{{ t('flash.boot') }}</h2></div><StatusBadge tone="warn">115200</StatusBadge></div>
          <p>{{ t('flash.needBoot') }}</p>
          <div v-if="operation === 'booting'" class="boot-status" role="status" aria-live="polite">
            <b>{{ bootProgressText }}</b>
            <small>{{ t('flash.bootNoFlash') }}</small>
          </div>
          <div class="flash-actions">
            <button v-if="operation !== 'booting'" class="button button-primary" :disabled="busy" @click="boot">{{ t('flash.boot') }}</button>
            <button v-else class="button" @click="cancel">{{ t('flash.cancel') }}</button>
            <small>{{ t('flash.bootHint') }}</small>
          </div>
        </section>

        <div class="flash-tabs" role="tablist" :aria-label="t('flash.title')">
          <button
            v-for="(tab, index) in flashTabs"
            :id="`flash-tab-${tab.id}`"
            :key="tab.id"
            type="button"
            role="tab"
            class="flash-tab"
            :class="{ active: activeTab === tab.id }"
            :aria-selected="activeTab === tab.id"
            :aria-controls="`flash-panel-${tab.id}`"
            :tabindex="activeTab === tab.id ? 0 : -1"
            @click="selectTab(tab.id)"
            @keydown="onTabKeydown($event, index)"
          >
            <span>{{ t(tab.label) }}</span>
            <i v-if="tabReady(tab.id)" class="flash-tab-dot" aria-hidden="true"></i>
          </button>
        </div>

        <div v-if="mainProgress" class="flash-progress" role="status" aria-live="polite">
          <div class="flash-progress-head"><span>{{ progress ? progressTitle : t(`flash.${operation}`) }}</span><small v-if="progress">{{ progressPercent }}% · {{ formatNumber(progress.done, locale) }} / {{ formatNumber(progress.total, locale) }}</small></div>
          <div class="progress"><i :style="{ width: `${progress ? progressPercent : 8}%` }"></i></div>
          <small v-if="progress?.detail" class="flash-progress-note">{{ progress.detail }}</small>
          <small v-else-if="writing && message" class="flash-progress-note">{{ message }}</small>
        </div>

        <section v-if="activeTab === 'backup'" id="flash-panel-backup" class="surface-card panel-card flash-tab-panel" role="tabpanel" aria-labelledby="flash-tab-backup" tabindex="0">
          <div class="panel-heading"><div><span class="tiny-label">01 / BACKUP</span><h2>{{ t('flash.backup') }}</h2></div><StatusBadge tone="info">{{ t('common.local') }}</StatusBadge></div>
          <label class="backup-option"><input type="checkbox" checked disabled /><span><b>{{ t('flash.program') }}</b><small>Program memory · 0x03000000–0x03200000</small></span><i>Required</i></label>
          <label class="backup-option"><input :checked="backupCalibration" type="checkbox" :disabled="busy || phase !== 'ready' || backupOptions.data" @change="onCalibrationToggle" /><span><b>{{ t('flash.calibration') }}</b><small>{{ backupOptions.data ? t('flash.calWithData') : 'RF calibration · data flash 0x020000' }}</small></span><i>8 KiB</i></label>
          <label class="backup-option"><input v-model="backupOptions.data" type="checkbox" :disabled="busy || phase !== 'ready'" /><span><b>{{ t('flash.data') }}</b><small>Archive only · never restored by this workflow</small></span><i>Optional</i></label>
          <p class="flash-estimate">{{ backupEstimate }}</p>
          <div class="flash-actions">
            <button class="button button-primary" :disabled="busy || phase !== 'ready'" @click="readBackup">
              {{ operation === 'backing' ? t('flash.backing') : `${t('flash.readBackup')} ↗` }}
            </button>
            <button v-if="savedBundle" class="button" :disabled="busy" @click="downloadSaved">{{ t('flash.backupAgain') }} · {{ savedBundle.name }}</button>
          </div>
        </section>

        <section v-if="activeTab === 'flash'" id="flash-panel-flash" class="surface-card panel-card flash-tab-panel" role="tabpanel" aria-labelledby="flash-tab-flash" tabindex="0">
          <div class="panel-heading"><div><span class="tiny-label">03 / FIRMWARE</span><h2>{{ t('flash.fwTitle') }}</h2></div><StatusBadge tone="info">.bin</StatusBadge></div>
          <div v-if="releases.length" class="release-box">
            <span class="tiny-label">{{ t('flash.releaseTitle') }}</span>
            <div class="flash-actions">
              <select v-model="selectedRelease" class="release-select" :disabled="busy" :aria-label="t('flash.releaseTitle')">
                <option v-for="item in releases" :key="`${item.version}-${item.variant ?? 'full'}`" :value="item.version">{{ item.version }}{{ item.variant && item.variant !== 'full' ? ` · ${item.variant}` : '' }}</option>
              </select>
              <button class="button" :disabled="busy || !selectedRelease" @click="downloadSelectedRelease">⇩ {{ t('flash.releaseFetch') }}</button>
            </div>
            <p class="flash-file">{{ t('flash.releaseHint') }}</p>
          </div>
          <div class="flash-actions">
            <button class="button" :disabled="busy" @click="pickFirmware">⇧ {{ t('flash.pickFirmware') }}</button>
            <input ref="firmwareInput" class="visually-hidden" type="file" accept=".bin" @change="firmwarePicked" />
            <span v-if="firmware" class="flash-file">{{ firmware.name }} · {{ formatBytes(firmware.size) }} · {{ firmware.plan.inspection.mode === 'full' ? t('flash.fwFull') : t('flash.fwApp') }}</span>
            <span v-else class="flash-file">{{ t(firmwareRejected ? 'flash.fwRejected' : 'flash.noFirmware') }}</span>
          </div>
          <div class="flash-actions">
            <button class="button button-small" :disabled="busy" @click="pickManifest">⇧ {{ t('flash.pickManifest') }}</button>
            <input ref="manifestInput" class="visually-hidden" type="file" accept=".json,application/json" @change="manifestPicked" />
            <span v-if="firmware?.manifest" class="flash-file">{{ t('flash.manifestBound', { name: firmware.manifestName }) }}</span>
            <span v-else-if="pendingManifest" class="flash-file">{{ t('flash.manifestLoaded', { name: pendingManifest.name }) }}</span>
            <span v-else class="flash-file">{{ t('flash.manifestDev') }}</span>
          </div>
          <template v-if="firmware">
            <p class="flash-plan">{{ t('flash.fwPlan', { sectors: firmware.plan.sectors, start: hex(firmware.plan.start), end: hex(firmware.plan.appEnd) }) }}</p>
            <p v-for="(warning, index) in firmware.plan.inspection.warnings" :key="index" class="flash-warning">{{ /application-only image/i.test(warning) ? t('flash.fwWarnAppOnly') : warning }}</p>
          </template>
          <label class="gate-check">
            <input v-model="batteryOk" type="checkbox" :disabled="busy || phase !== 'ready'" />
            <span><b>{{ t('flash.batteryTitle') }}</b> {{ t('flash.batteryConfirm') }}</span>
            <i class="gate-pill" :class="{ on: batteryOk }">{{ batteryOk ? t('flash.gateChecked') : t('flash.gateUnchecked') }}</i>
          </label>
          <div class="flash-actions flash-start-row">
            <button type="button" class="button button-primary" :disabled="busy || !canWrite" @click="flashFirmware">
              {{ operation === 'flashing' ? t('flash.fwWriting') : t('flash.fwWrite') }}
            </button>
            <span v-if="!firmware" class="flash-file">{{ t('flash.startFlashHint') }}</span>
            <span v-else-if="phase !== 'ready'" class="flash-file">{{ t('flash.mustConnect') }}</span>
            <span v-else-if="!batteryOk" class="flash-file">{{ t('flash.gateNeedBattery') }}</span>
            <span v-else class="flash-file">{{ t('flash.readyToFlash') }}</span>
          </div>
          <div v-if="flashOutcome" class="outcome-card" :class="flashOutcome.ok ? 'outcome-ok' : 'outcome-bad'" role="status" aria-live="polite">
            <StatusBadge :tone="flashOutcome.ok ? 'ok' : 'warn'">{{ flashOutcome.ok ? t('flash.flashSuccessTitle') : t('flash.flashFailedTitle') }}</StatusBadge>
            <p v-if="flashOutcome.ok">{{ t('flash.flashSuccessDetail', { name: flashOutcome.name, written: flashOutcome.written, same: flashOutcome.same }) }}</p>
            <p v-else>{{ t('flash.flashFailedDetail', { error: flashOutcome.error }) }}</p>
          </div>
        </section>

        <section v-if="activeTab === 'restore'" id="flash-panel-restore" class="surface-card panel-card flash-tab-panel" role="tabpanel" aria-labelledby="flash-tab-restore" tabindex="0">
          <div class="panel-heading"><div><span class="tiny-label">02 / RESTORE</span><h2>{{ t('flash.restoreTitle') }}</h2></div><StatusBadge tone="info">rfoundry-backup/1</StatusBadge></div>
          <div class="flash-actions">
            <button class="button" :disabled="busy" @click="pickBundle">⇧ {{ t('flash.pickBundle') }}</button>
            <input ref="bundleInput" class="visually-hidden" type="file" accept=".zip" @change="bundlePicked" />
            <span v-if="bundle" class="flash-file">{{ bundle.name }}</span>
            <span v-else class="flash-file">{{ t('flash.noBundle') }}</span>
          </div>
          <template v-if="bundle">
            <p class="flash-plan">{{ t('flash.bundleMeta', { radio: bundle.info.meta.radio?.name || bundle.info.meta.radio?.board || '—', firmware: describeFirmware(bundle.info.meta.firmware_now), created: bundle.info.meta.created || '—' }) }}</p>
            <ul class="flash-parts">
              <li v-for="part in bundleParts" :key="part.what"><code>{{ part.file }}</code><span>{{ part.what }} · 0x{{ part.addr.toString(16) }} · {{ formatBytes(part.data.length) }}</span><StatusBadge :tone="part.complete ? 'ok' : 'warn'">{{ part.complete ? t('flash.partComplete') : t('flash.partIncomplete') }}</StatusBadge></li>
            </ul>
          </template>
          <label class="gate-check">
            <input v-model="batteryOk" type="checkbox" :disabled="busy || phase !== 'ready'" />
            <span><b>{{ t('flash.batteryTitle') }}</b> {{ t('flash.batteryConfirm') }}</span>
            <i class="gate-pill" :class="{ on: batteryOk }">{{ batteryOk ? t('flash.gateChecked') : t('flash.gateUnchecked') }}</i>
          </label>
          <div class="flash-actions flash-start-row">
            <button type="button" class="button button-primary" :disabled="busy || !canRestore" @click="restore">
              {{ operation === 'restoring' ? t('flash.restoring') : t('flash.startRestore') }}
            </button>
            <span v-if="!bundle" class="flash-file">{{ t('flash.startRestoreHint') }}</span>
            <span v-else-if="phase !== 'ready'" class="flash-file">{{ t('flash.mustConnect') }}</span>
            <span v-else-if="!batteryOk" class="flash-file">{{ t('flash.gateNeedBattery') }}</span>
            <span v-else class="flash-file">{{ t('flash.readyToRestore') }}</span>
          </div>
          <div v-if="restoreOutcome" class="outcome-card" :class="restoreOutcome.ok ? 'outcome-ok' : 'outcome-bad'" role="status" aria-live="polite">
            <StatusBadge :tone="restoreOutcome.ok ? 'ok' : 'warn'">{{ restoreOutcome.ok ? t('flash.restoreSuccessTitle') : t('flash.restoreFailedTitle') }}</StatusBadge>
            <p v-if="restoreOutcome.ok">{{ t('flash.restoreSuccessDetail', { name: restoreOutcome.name, written: restoreOutcome.written, same: restoreOutcome.same }) }}</p>
            <p v-else>{{ t('flash.restoreFailedDetail', { error: restoreOutcome.error }) }}</p>
          </div>
        </section>

        <section v-if="phase === 'ready'" class="surface-card panel-card state-panel">
          <div class="panel-heading">
            <div><span class="tiny-label">RADIO / STATE</span><h2>{{ t('flash.stateTitle') }}</h2></div>
            <button class="button button-small" :disabled="busy" @click="identify">{{ operation === 'scanning' ? t('flash.scanning') : t('flash.scanAgain') }}</button>
          </div>
          <dl v-if="radioState" class="flash-kv">
            <div><dt>{{ t('flash.flashIds') }}</dt><dd>{{ radioState.progId }} / {{ radioState.dataId }}</dd></div>
            <div><dt>{{ t('flash.kind') }}</dt><dd>{{ t(`flash.kind_${radioState.kind}`) }}</dd></div>
            <div><dt>{{ t('flash.flag') }}</dt><dd>{{ radioState.flagEntry !== null ? t('flash.flagYes', { entry: hex(radioState.flagEntry) }) : t('flash.flagNo') }}</dd></div>
            <div><dt>{{ t('flash.slot') }}</dt><dd>{{ radioState.slot.valid ? t('flash.slotOk', { tag: radioState.slot.tag, length: radioState.slot.length }) : t('flash.slotBad', { reason: radioState.slot.reason ?? '-' }) }}</dd></div>
            <div><dt>&nbsp;</dt><dd>{{ radioState.appBlank ? t('flash.appBlankYes') : t('flash.appBlankNo') }}</dd></div>
          </dl>
          <p v-else class="empty-inline">{{ t('flash.scanning') }}</p>
        </section>

        <section class="surface-card panel-card safety-panel">
          <div class="panel-heading"><div><span class="tiny-label">04 / SAFETY</span><h2>{{ t('flash.safety') }}</h2></div><span class="shield-icon">✓</span></div>
          <p>{{ t('flash.safetyText') }}</p>
        </section>
      </div>

      <aside class="flash-aside">
        <section class="surface-card aside-card">
          <StatusBadge tone="info">{{ t('common.chrome') }}</StatusBadge>
          <h3>{{ t('flash.connect') }}</h3>
          <p>{{ t('flash.connectHint') }}</p>
          <div class="aside-rule"></div>
          <span class="tiny-label">{{ t('flash.local') }}</span>
          <div class="browser-pills"><span>HTTPS</span><span>localhost</span></div>
        </section>
        <section v-if="message" class="warning-card" role="status"><div class="warning-symbol">i</div><div><b>{{ t('flash.noticeTitle') }}</b><p>{{ message }}</p><button v-if="retryAction && !busy" class="button button-small" @click="retryLast">{{ t('flash.retry') }}</button><p v-if="retryAction && !busy" class="retry-hint">{{ t('flash.retryHint') }}</p></div></section>
        <section class="warning-card"><div class="warning-symbol">!</div><div><b>{{ t('flash.restore') }}</b><p>{{ t('flash.restoreText') }}</p></div></section>
        <section v-if="connected" class="notice-banner notice-warn" role="note">
          <b>{{ t('flash.boardNoticeTitle') }}</b>
          <p>{{ t('flash.boardNotice') }}</p>
        </section>
        <section class="surface-card panel-card flash-console">
          <div class="panel-heading"><div><span class="tiny-label">LOG</span><h2>{{ t('flash.logTitle') }}</h2></div><div class="log-actions"><button class="button button-small" @click="downloadReport">{{ t('flash.report') }}</button><button class="button button-small" :disabled="!logLines.length" @click="clearLog">{{ t('flash.clearLog') }}</button></div></div>
          <pre v-if="logLines.length">{{ logLines.join('\n') }}</pre>
          <p v-else class="empty-inline">—</p>
        </section>
      </aside>
    </div>

    <dialog ref="betaDialog" class="beta-dialog" aria-labelledby="beta-title" @close="markBetaSeen">
      <div class="beta-body">
        <h2 id="beta-title">{{ t('flash.betaTitle') }}</h2>
        <p>{{ t('flash.betaLead') }}</p>
        <h3>{{ t('flash.betaRisksTitle') }}</h3>
        <ul>
          <li>{{ t('flash.betaRiskStop') }}</li>
          <li>{{ t('flash.betaRiskCodeplug') }}</li>
          <li>{{ t('flash.betaRiskFeatures') }}</li>
        </ul>
        <div class="beta-safe"><p><strong>{{ t('flash.betaSafeTitle') }}</strong> {{ t('flash.betaSafeText') }}</p></div>
        <h3>{{ t('flash.betaHelpTitle') }}</h3>
        <p>{{ t('flash.betaHelpText') }}
          <a :href="issuesUrl" target="_blank" rel="noopener">{{ t('flash.prereleaseLink') }}</a>
        </p>
        <h3>{{ t('flash.betaFaqTitle') }}</h3>
        <details><summary>{{ t('flash.betaFaqDamageQ') }}</summary><p>{{ t('flash.betaFaqDamageA') }}</p></details>
        <details><summary>{{ t('flash.betaFaqCodeplugQ') }}</summary><p>{{ t('flash.betaFaqCodeplugA') }}</p></details>
        <details><summary>{{ t('flash.betaFaqTestQ') }}</summary><p>{{ t('flash.betaFaqTestA') }}</p></details>
        <details><summary>{{ t('flash.betaFaqFixQ') }}</summary><p>{{ t('flash.betaFaqFixA') }}</p></details>
        <details><summary>{{ t('flash.betaFaqFeedbackQ') }}</summary><p>{{ t('flash.betaFaqFeedbackA') }}</p></details>
        <form method="dialog" class="beta-actions">
          <button class="button button-primary" value="ok">{{ t('flash.betaOk') }}</button>
        </form>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.flash-main { min-width: 0; }
.flash-tabs { display: flex; gap: 6px; padding: 6px; margin-bottom: 11px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); box-shadow: var(--shadow); }
.flash-tab { flex: 1 1 0; min-width: 0; min-height: 42px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 8px 14px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--muted); font: inherit; font-size: 16px; font-weight: 600; cursor: pointer; transition: background-color .15s ease, color .15s ease, border-color .15s ease; }
.flash-tab:hover:not(.active) { background: var(--surface-2); color: var(--text); }
.flash-tab.active { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 30%, transparent); color: var(--accent); font-weight: 700; }
.flash-tab:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.flash-tab-dot { width: 7px; height: 7px; flex: 0 0 auto; border-radius: 50%; background: var(--ok); }
.flash-tab-panel { margin-bottom: 11px; }
.flash-tab-panel:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.flash-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 12px; }
.release-box { margin-top: 12px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-sm); }
.release-box .flash-actions { margin-top: 6px; }
.release-select { min-width: 200px; max-width: 100%; padding: 9px 36px 9px 12px; border-radius: 10px; font-size: inherit; }
.log-actions { display: inline-flex; gap: 6px; flex-wrap: wrap; }
.practice-banner { margin-bottom: 16px; border-color: var(--focus); }
.practice-banner p { margin: 6px 0 8px; font-size: 15px; color: var(--muted); }
.retry-hint { margin: 6px 0 0; font-size: 14px; color: var(--muted); }
.flash-file { font-size: 15px; color: var(--muted); word-break: break-all; }
.flash-plan { margin: 10px 0 6px; font-size: 16px; line-height: 1.55; }
.flash-warning { margin: 4px 0; font-size: 15px; color: var(--warn); }
.flash-kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px 14px; margin: 10px 0 0; }
.flash-kv div { display: flex; flex-direction: column; gap: 2px; }
.flash-kv dt { font-size: 14px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
.flash-kv dd { margin: 0; font-size: 16px; font-weight: 600; word-break: break-word; }
.state-panel .panel-heading { margin-bottom: 8px; }
.flash-parts { list-style: none; margin: 8px 0 12px; padding: 0; display: grid; gap: 6px; }
.flash-parts li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 15px; }
.flash-parts code { font-size: 14px; padding: 2px 6px; border-radius: 6px; background: rgba(127, 127, 127, .14); }
.flash-console pre { margin: 10px 0 0; max-height: 260px; overflow: auto; font-size: 14px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; }
.flash-progress { margin: 0 0 14px; padding: 14px 18px; border-radius: 14px; background: var(--surface); border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--border)); box-shadow: var(--shadow); }
.flash-progress-head { display: flex; justify-content: space-between; gap: 12px; font-size: 16px; font-weight: 600; margin-bottom: 8px; }
.flash-progress .progress { height: 8px; border-radius: 999px; background: var(--surface-2); overflow: hidden; }
.flash-progress .progress i { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width .15s linear; }
.flash-progress-note { display: block; margin-top: 8px; font-size: 15px; line-height: 1.5; color: var(--muted); }
@media (max-width: 520px) {
  .flash-tab { gap: 5px; padding: 8px 6px; font-size: 14px; }
}
.notice-banner { padding: 11px 14px; border-radius: var(--radius-sm, 10px); border: 1px solid var(--border); border-left: 4px solid var(--link); background: var(--surface); font-size: 16px; line-height: 1.5; }
.notice-banner.notice-warn { border-left-color: var(--warn); background: var(--warn-soft); color: var(--text); }
.notice-banner b { display: block; margin-bottom: 4px; }
.notice-banner p { margin: 0; }
.notice-banner a { color: var(--link); }
.gate-check { display: flex; align-items: flex-start; gap: 10px; margin: 11px 0 0; padding: 10px 14px; border-radius: var(--radius-sm, 10px); border: 1px solid var(--border); background: var(--surface); font-size: 16px; line-height: 1.5; cursor: pointer; }
.gate-check input { margin-top: 3px; }
.gate-check input:disabled + span { opacity: .7; }
.gate-pill { margin-left: auto; flex: 0 0 auto; padding: 3px 9px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface-2); color: var(--muted); font-style: normal; font-size: 14px; font-weight: 700; line-height: 1.3; white-space: nowrap; }
.gate-pill.on { border-color: color-mix(in srgb, var(--ok) 45%, var(--border)); background: var(--ok-soft); color: var(--ok); }
.boot-status { display: grid; gap: 4px; margin-top: 10px; padding: 10px 12px; border-radius: var(--radius-sm, 10px); border: 1px solid var(--border); background: var(--surface-2); font-size: 16px; line-height: 1.5; }
.boot-status b { font-weight: 700; }
.boot-status small { font-size: 15px; color: var(--muted); }
.outcome-card { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; margin-top: 12px; padding: 12px 14px; border-radius: var(--radius-sm, 10px); border: 1px solid var(--border); background: var(--surface); font-size: 16px; line-height: 1.55; }
.outcome-card p { margin: 0; }
.outcome-ok { border-color: color-mix(in srgb, var(--ok) 45%, var(--border)); background: var(--ok-soft); }
.outcome-bad { border-color: color-mix(in srgb, var(--warn) 45%, var(--border)); background: var(--warn-soft); }
.flash-estimate { margin: 10px 0 0; font-size: 15px; color: var(--muted); }
.beta-dialog { max-width: 640px; width: calc(100vw - 32px); max-height: calc(100vh - 48px); padding: 0; border: 1px solid var(--border); border-radius: var(--radius, 13px); background: var(--surface); color: var(--text); }
.beta-dialog::backdrop { background: rgba(10, 12, 15, .55); }
.beta-body { padding: 22px 24px; font-size: 16px; line-height: 1.6; }
.beta-body h2 { margin: 0 0 10px; font-size: 20px; }
.beta-body h3 { margin: 16px 0 6px; font-size: 15px; }
.beta-body ul { margin: 0; padding-left: 20px; }
.beta-body details { margin-top: 6px; }
.beta-body summary { cursor: pointer; font-weight: 600; }
.beta-safe { margin-top: 10px; padding: 10px 12px; border-radius: var(--radius-sm, 10px); background: var(--ok-soft); }
.beta-safe p { margin: 0; }
.beta-body a { color: var(--link); }
.beta-actions { display: flex; justify-content: flex-end; margin: 16px 0 0; }
</style>