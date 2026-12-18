<script setup>
import { ref, computed, watch, onUnmounted } from 'vue'
import { useTimesheetStore } from '@/features/timesheet/stores/timesheet'
import { useAuthStore } from '@/features/auth/stores/auth'
import { PERM } from '@/features/timesheet/permissions'
import { useToast } from '@/shared/composables/useToast'
import { formatDate } from '@/shared/utils/format'
import {
  PlusIcon,
  PlayIcon,
  PauseIcon,
  StopIcon,
  ArrowLeftIcon,
  XMarkIcon,
  ArrowUpTrayIcon,
  ClockIcon,
  ChevronDownIcon,
} from '@heroicons/vue/24/outline'
import OfficeTaskPicker from './OfficeTaskPicker.vue'
import OfficeSheetActivity from './OfficeSheetActivity.vue'

/**
 * Manajer timesheet ringkas untuk kantor virtual — buat, start, hold, dan tutup
 * (done) timesheet milik **diri sendiri** tanpa meninggalkan kantor. Create &
 * lifecycle di backend di-scope ke user yang login, jadi modal ini hanya untuk
 * employee diri sendiri (parent hanya memunculkannya untuk karakter `isSelf`).
 *
 * Tampilan bergaya pixel-art Kantor Virtual (palet & border sama dengan
 * TeamVirtualOffice), jadi sengaja memakai shell modal sendiri — bukan BaseModal
 * yang bergaya glass. Tiga tampilan: `list` (timesheet hari ini), `create`
 * (pilih task + opsi langsung mulai), `action` (catatan + lampiran saat
 * start/hold/close). Untuk riwayat/filter lengkap, pakai halaman Timesheet.
 */
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  // Employee diri sendiri — { id, fullName }.
  employee: { type: Object, default: null },
})
const emit = defineEmits(['update:modelValue', 'changed'])

const store = useTimesheetStore()
const auth = useAuthStore()
const { success, error: toastError } = useToast()
auth.hydrate()

const canCreate = computed(() => auth.can(PERM.CREATE))
const canStartP = computed(() => auth.can(PERM.START))
const canHoldP = computed(() => auth.can(PERM.HOLD))
const canCloseP = computed(() => auth.can(PERM.CLOSE))

/* -------------------------------------------------------------------------- */
/* Data: timesheet milik employee + task yang bisa dipilih untuk create         */
/* -------------------------------------------------------------------------- */
const rows = ref([])
const loading = ref(false)
const availableTasks = ref([])
const loadingTasks = ref(false)

const PAGE_SIZE = 50

/** Hari ini sebagai `'yyyy-MM-dd'` lokal (match default filter halaman Timesheet). */
function todayStr() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Label tanggal hari ini untuk ditampilkan (mis. "17 Dec 2026"). */
const todayLabel = computed(() => formatDate(new Date()))

async function loadList() {
  const id = props.employee?.id
  if (id == null) return
  loading.value = true
  try {
    // Scoped ke hari ini, seperti default di halaman Timesheet.
    const today = todayStr()
    rows.value = await store.fetchList({
      employeeId: Number(id),
      page: 1,
      pageSize: PAGE_SIZE,
      workDateGte: today,
      workDateLte: today,
    })
  } catch (err) {
    toastError(err.message)
  } finally {
    loading.value = false
  }
}

async function loadTasks() {
  const id = props.employee?.id
  availableTasks.value = []
  if (id == null || !canCreate.value) return
  loadingTasks.value = true
  try {
    availableTasks.value = await store.fetchEmployeeTasks(id)
  } catch (err) {
    toastError(err.message)
  } finally {
    loadingTasks.value = false
  }
}

/* -------------------------------------------------------------------------- */
/* Status helpers (ringkas dari TimesheetListPage)                             */
/* -------------------------------------------------------------------------- */
function currentStatus(row) {
  if (row.status) return row.status
  const acts = row.activities ?? []
  return acts.length ? acts[acts.length - 1].status : null
}
function classify(status) {
  const u = String(status || '').toUpperCase()
  if (!u) return 'new'
  if (/CLOSE|DONE|COMPLETE|FINISH|SELESAI|TUTUP|ARCHIV|ARSIP/.test(u)) return 'closed'
  if (/HOLD|PAUSE|TAHAN|PENDING/.test(u)) return 'hold'
  if (/START|PROGRESS|RUN|ACTIVE|ONGOING|OPEN|JALAN|MULAI/.test(u)) return 'running'
  return 'new'
}
const STATE_META = {
  new: { label: 'Belum mulai' },
  running: { label: 'Berjalan' },
  hold: { label: 'Ditahan' },
  closed: { label: 'Selesai' },
}

// Override optimistik per-baris (id → state) agar tombol/badge langsung berganti.
const stateOverride = ref({})
function stateOf(row) {
  return stateOverride.value[row.id] ?? classify(currentStatus(row))
}
function stateMeta(row) {
  return STATE_META[stateOf(row)] ?? STATE_META.new
}
const isApproved = (row) => !!row.approvedAt

/* --- Expand detail aktivitas per baris (seperti halaman Timesheet) --- */
const expanded = ref({})
function toggleExpand(id) {
  expanded.value = { ...expanded.value, [id]: !expanded.value[id] }
}
const isClosed = (row) => stateOf(row) === 'closed'
const canStart = (row) =>
  canStartP.value && !isClosed(row) && !isApproved(row) && stateOf(row) !== 'running'
const canHold = (row) => canHoldP.value && !isApproved(row) && stateOf(row) === 'running'
const canClose = (row) =>
  canCloseP.value && !isClosed(row) && !isApproved(row) && stateOf(row) !== 'new'

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}

/* --- Jam hidup: timesheet running menghitung naik dari startTime --- */
const now = ref(Date.now())
let clockTimer = null
function startClock() {
  if (clockTimer) return
  clockTimer = setInterval(() => (now.value = Date.now()), 1000)
}
function stopClock() {
  if (clockTimer) clearInterval(clockTimer)
  clockTimer = null
}
function liveSeconds(row) {
  const banked = Number(row.seconds) || 0
  if (stateOf(row) !== 'running' || !row.startTime) return banked
  const start = new Date(row.startTime).getTime()
  if (Number.isNaN(start)) return banked
  return banked + Math.max(0, Math.floor((now.value - start) / 1000))
}
const totalSeconds = computed(() => rows.value.reduce((sum, r) => sum + liveSeconds(r), 0))
const clockLabel = computed(() => {
  const d = new Date(now.value)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
})

// Urutkan: aktif (running/hold) dulu, lalu sisanya terbaru.
const sortedRows = computed(() => {
  const rank = { running: 0, hold: 1, new: 2, closed: 3 }
  return [...rows.value].sort((a, b) => {
    const ra = rank[stateOf(a)] ?? 9
    const rb = rank[stateOf(b)] ?? 9
    if (ra !== rb) return ra - rb
    return (b.id ?? 0) - (a.id ?? 0)
  })
})

/* -------------------------------------------------------------------------- */
/* Tampilan: list | create | action                                            */
/* -------------------------------------------------------------------------- */
const view = ref('list')

/** Koordinat perangkat best-effort (tak pernah throw). */
function getGeolocation() {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({ latitude: null, longitude: null })
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => resolve({ latitude: null, longitude: null }),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    )
  })
}

/* --- Buat timesheet --- */
const creating = ref(false)
const createForm = ref({ taskId: '', description: '', autoStart: true })
const createError = ref('')

function taskKey(t) {
  return `${t.category}:${t.id}`
}
const pickerTasks = computed(() => availableTasks.value.map((t) => ({ ...t, key: taskKey(t) })))
const chosenTask = computed(
  () => availableTasks.value.find((t) => taskKey(t) === createForm.value.taskId) ?? null,
)
// Ruangan tujuan karakter di kantor setelah timesheet berjalan.
const destination = computed(() => {
  const t = chosenTask.value
  if (!t) return ''
  return t.projectName ? `ruang ${t.projectName}` : 'Ruang Kerja'
})
watch(
  () => createForm.value.taskId,
  (v) => {
    if (v) createError.value = ''
  },
)

function openCreate() {
  createForm.value = { taskId: '', description: '', autoStart: canStartP.value }
  createError.value = ''
  view.value = 'create'
  if (!availableTasks.value.length) loadTasks()
}

async function submitCreate() {
  if (!createForm.value.taskId) {
    createError.value = 'Task wajib dipilih'
    return
  }
  const id = props.employee?.id
  if (id == null) return
  creating.value = true
  try {
    const chosen = chosenTask.value
    const isProject = chosen?.category?.toUpperCase() === 'PROJECT'
    const created = await store.create({
      employeeId: Number(id),
      sheetType: chosen?.category ?? null,
      taskId: isProject ? Number(chosen.id) : null,
      defaultTaskId: isProject ? null : chosen ? Number(chosen.id) : null,
      description: createForm.value.description.trim() || null,
    })
    // Opsi "Langsung mulai": start timesheet baru. Best-effort — bila gagal,
    // timesheet tetap tercipta dan bisa di-start manual dari daftar.
    let started = false
    if (createForm.value.autoStart && canStartP.value && created?.id != null) {
      try {
        const coords = await getGeolocation()
        await store.startSheet(created.id, null, coords)
        started = true
      } catch (err) {
        toastError(`Timesheet dibuat, tapi gagal dimulai: ${err.message}`)
      }
    }
    success(started ? 'Timesheet dibuat & dimulai.' : 'Timesheet dibuat.')
    view.value = 'list'
    emit('changed')
    await loadList()
  } catch (err) {
    toastError(err.message)
  } finally {
    creating.value = false
  }
}

/* --- Lifecycle: start / hold / close (catatan + lampiran opsional) --- */
const ACTION_META = {
  start: {
    title: 'Mulai Timesheet',
    verb: 'Mulai',
    method: 'startSheet',
    done: 'Timesheet dimulai.',
    state: 'running',
  },
  hold: {
    title: 'Tahan Timesheet',
    verb: 'Tahan',
    method: 'holdSheet',
    done: 'Timesheet ditahan.',
    state: 'hold',
  },
  close: {
    title: 'Selesaikan Timesheet',
    verb: 'Selesai',
    method: 'closeSheet',
    done: 'Timesheet diselesaikan.',
    state: 'closed',
  },
}
const actionSaving = ref(false)
const actionType = ref('start')
const actionRow = ref(null)
const actionNote = ref('')
const actionFile = ref(null)
const actionAttachmentDesc = ref('')

const actionMeta = computed(() => ACTION_META[actionType.value])
const actionAllowsFile = computed(() => actionType.value !== 'start')

function openAction(row, type) {
  actionRow.value = row
  actionType.value = type
  actionNote.value = ''
  actionFile.value = null
  actionAttachmentDesc.value = ''
  view.value = 'action'
}
function onActionFile(e) {
  actionFile.value = e.target.files?.[0] ?? null
}

async function confirmAction() {
  const row = actionRow.value
  if (!row) return
  actionSaving.value = true
  try {
    const { method, done, state } = actionMeta.value
    const note = actionNote.value.trim() || null
    const coords = await getGeolocation()
    const attachment = actionAllowsFile.value
      ? {
          files: actionFile.value ? [actionFile.value] : [],
          attachmentDescription: actionAttachmentDesc.value.trim() || null,
        }
      : {}
    const result = await store[method](row.id, note, coords, attachment)
    // Optimistik: paksa state target + sisipkan activity, lalu reconcile dari server.
    const nextOverride = { ...stateOverride.value, [row.id]: state }
    if (state === 'running') {
      for (const r of rows.value) {
        if (r.id !== row.id && stateOf(r) === 'running') nextOverride[r.id] = 'hold'
      }
    }
    stateOverride.value = nextOverride
    const idx = rows.value.findIndex((r) => r.id === row.id)
    if (idx !== -1) {
      const next = rows.value.slice()
      next[idx] = {
        ...rows.value[idx],
        activities: [
          ...(rows.value[idx].activities ?? []),
          { id: `local-${Date.now()}`, status: result?.status ?? state, description: note },
        ],
      }
      rows.value = next
    }
    success(done)
    view.value = 'list'
    emit('changed')
    // Reconcile diam-diam; saat data baru masuk, buang override optimistik.
    loadList().then(() => {
      stateOverride.value = {}
    })
  } catch (err) {
    toastError(err.message)
  } finally {
    actionSaving.value = false
  }
}

/* -------------------------------------------------------------------------- */
/* Lifecycle modal                                                             */
/* -------------------------------------------------------------------------- */
function close() {
  emit('update:modelValue', false)
}
function onKey(e) {
  if (e.key === 'Escape') close()
}

watch(
  () => props.modelValue,
  (open) => {
    document.body.style.overflow = open ? 'hidden' : ''
    if (open) {
      view.value = 'list'
      stateOverride.value = {}
      expanded.value = {}
      window.addEventListener('keydown', onKey)
      startClock()
      loadList()
      loadTasks()
    } else {
      window.removeEventListener('keydown', onKey)
      stopClock()
    }
  },
)
onUnmounted(() => {
  stopClock()
  window.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
})

const modalTitle = computed(() => {
  if (view.value === 'create') return 'Buat Timesheet'
  if (view.value === 'action') return actionMeta.value.title
  return 'Timesheet Saya'
})
const displayName = computed(() => props.employee?.fullName || 'Kamu')
</script>

<template>
  <Teleport to="body">
    <Transition name="ots-fade">
      <div v-if="modelValue" class="ots-overlay" @click.self="close">
        <div class="ots-modal" role="dialog" aria-modal="true" :aria-label="modalTitle">
          <!-- Header ala HUD kantor -->
          <header class="ots-head">
            <div class="ots-logo" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 13 13" shape-rendering="crispEdges">
                <path fill="#13192d" d="M2 1h9v1h1v10h-11v-10h1z" />
                <path fill="#fff" d="M2 2h9v9h-9z" />
                <path fill="#2f8a85" d="M4 0h5v3h-5z" />
                <path fill="#233a8c" d="M3 5h7v1h-7zM3 7h5v1h-5zM3 9h6v1h-6z" />
              </svg>
            </div>
            <div class="ots-head-text">
              <div class="ots-title">{{ modalTitle }}</div>
              <div class="ots-sub">{{ displayName }} · Hari ini · {{ todayLabel }}</div>
            </div>
            <div class="ots-clock">
              <span class="ots-clock-lbl">JAM</span>
              <span class="ots-clock-time">{{ clockLabel }}</span>
            </div>
            <button type="button" class="ots-x" aria-label="Tutup" @click="close">
              <XMarkIcon class="h-5 w-5" />
            </button>
          </header>

          <!-- ======================= LIST ======================= -->
          <template v-if="view === 'list'">
            <div class="ots-body">
              <div class="ots-list-head">
                <span class="ots-label">TIMESHEET HARI INI</span>
                <span v-if="sortedRows.length" class="ots-muted">
                  {{ sortedRows.length }} catatan · total
                  <b class="ots-strong">{{ formatDuration(totalSeconds) }}</b>
                </span>
              </div>

              <div v-if="loading" class="ots-empty">Memuat timesheet…</div>
              <div v-else-if="!sortedRows.length" class="ots-empty">
                <ClockIcon class="ots-empty-ico" />
                <div class="ots-empty-title">Belum ada timesheet hari ini</div>
                <div>Buat timesheet untuk mulai mencatat pekerjaanmu.</div>
              </div>

              <ul v-else class="ots-rows">
                <li v-for="row in sortedRows" :key="row.id" class="ots-row" :class="stateOf(row)">
                  <div class="ots-row-main">
                    <span class="ots-dot" aria-hidden="true" />
                    <div class="ots-row-text">
                      <div class="ots-row-title">{{ row.task?.title || 'Tanpa judul' }}</div>
                      <div class="ots-row-sub">
                        {{ row.project?.name || 'Common task' }} ·
                        <span class="ots-muted">{{ stateMeta(row).label }}</span>
                        <span v-if="isApproved(row)" class="ots-approved">DISETUJUI</span>
                      </div>
                    </div>
                    <span class="ots-time">{{ formatDuration(liveSeconds(row)) }}</span>
                    <div class="ots-row-actions">
                      <button
                        v-if="canStart(row)"
                        type="button"
                        class="ots-mini teal"
                        @click="openAction(row, 'start')"
                      >
                        <PlayIcon class="h-4 w-4" /> Start
                      </button>
                      <button
                        v-if="canHold(row)"
                        type="button"
                        class="ots-mini amber"
                        @click="openAction(row, 'hold')"
                      >
                        <PauseIcon class="h-4 w-4" /> Hold
                      </button>
                      <button
                        v-if="canClose(row)"
                        type="button"
                        class="ots-mini"
                        @click="openAction(row, 'close')"
                      >
                        <StopIcon class="h-4 w-4" /> Done
                      </button>
                      <button
                        type="button"
                        class="ots-mini ots-expand"
                        :class="{ open: expanded[row.id] }"
                        :aria-expanded="!!expanded[row.id]"
                        :aria-label="expanded[row.id] ? 'Sembunyikan aktivitas' : 'Lihat aktivitas'"
                        :title="expanded[row.id] ? 'Sembunyikan aktivitas' : 'Lihat aktivitas'"
                        @click="toggleExpand(row.id)"
                      >
                        <ChevronDownIcon class="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <OfficeSheetActivity v-if="expanded[row.id]" :row="row" :classify="classify" />
                </li>
              </ul>
            </div>
            <footer class="ots-foot">
              <button type="button" class="ots-btn ghost" @click="close">Tutup</button>
              <button v-if="canCreate" type="button" class="ots-btn teal" @click="openCreate">
                <PlusIcon class="h-4 w-4" /> Buat Timesheet
              </button>
            </footer>
          </template>

          <!-- ======================= CREATE ======================= -->
          <form v-else-if="view === 'create'" class="ots-form-wrap" @submit.prevent="submitCreate">
            <div class="ots-create">
              <!-- Kolom karakter -->
              <aside class="ots-aside">
                <div class="ots-scene" aria-hidden="true">
                  <div class="ots-scene-floor" />
                  <svg
                    class="ots-char"
                    width="60"
                    height="84"
                    viewBox="0 0 15 21"
                    shape-rendering="crispEdges"
                  >
                    <path fill="#13192d" d="M4 0h7v1h1v6h-1v1h-7v-1h-1v-6h1z" />
                    <path fill="#3a2a22" d="M4 1h7v2h-7z" />
                    <path fill="#f2c39b" d="M4 3h7v4h-7z" />
                    <path fill="#13192d" d="M5 4h1v1h-1zM9 4h1v1h-1z" />
                    <path fill="#13192d" d="M2 8h11v9h-11z" />
                    <path fill="#e0703c" d="M3 9h9v7h-9z" />
                    <path fill="#f2c39b" d="M1 10h1v4h-1zM13 10h1v4h-1z" />
                    <path fill="#2f2a35" d="M4 17h3v4h-3zM8 17h3v4h-3z" />
                  </svg>
                  <svg
                    class="ots-monitor"
                    width="44"
                    height="34"
                    viewBox="0 0 18 14"
                    shape-rendering="crispEdges"
                  >
                    <path fill="#2f2a35" d="M0 0h18v12h-18z" />
                    <path fill="#3f8f88" d="M1 1h16v9h-16z" />
                    <path fill="#f2d24b" d="M2 2h7v1h-7zM2 5h9v1h-9z" />
                    <path fill="#4a4452" d="M7 12h4v2h-4z" />
                  </svg>
                </div>
                <div class="ots-who">
                  <span class="ots-who-name">{{ displayName }}</span>
                  <span class="ots-you">SAYA</span>
                </div>
                <div class="ots-dest">
                  <div class="ots-dest-lbl">TUJUAN</div>
                  <div v-if="chosenTask">
                    Karaktermu akan menuju <b class="ots-teal">{{ destination }}</b>
                    <template v-if="!createForm.autoStart"> saat timesheet dimulai</template>.
                  </div>
                  <div v-else class="ots-muted">Pilih task untuk menentukan ruangan.</div>
                </div>
              </aside>

              <!-- Form -->
              <div class="ots-fields">
                <OfficeTaskPicker
                  v-model="createForm.taskId"
                  :tasks="pickerTasks"
                  :loading="loadingTasks"
                  :error="createError"
                />

                <div>
                  <label for="ots-desc" class="ots-label">
                    DESKRIPSI <span class="ots-opt">(opsional)</span>
                  </label>
                  <textarea
                    id="ots-desc"
                    v-model="createForm.description"
                    rows="2"
                    class="ots-textarea"
                    placeholder="Apa yang akan kamu kerjakan?"
                  />
                </div>

                <label v-if="canStartP" class="ots-toggle">
                  <input v-model="createForm.autoStart" type="checkbox" />
                  <span>
                    <b>Langsung mulai</b> setelah dibuat
                    <span class="ots-muted">— timer jalan & karakter pindah ke meja</span>
                  </span>
                </label>
              </div>
            </div>

            <footer class="ots-foot">
              <button type="button" class="ots-btn ghost" @click="view = 'list'">
                <ArrowLeftIcon class="h-4 w-4" /> Kembali
              </button>
              <span class="ots-foot-note">
                {{ chosenTask ? `✓ ${chosenTask.title}` : 'Belum ada task dipilih' }}
              </span>
              <button type="submit" class="ots-btn teal" :disabled="creating">
                <template v-if="creating">Menyimpan…</template>
                <template v-else-if="createForm.autoStart && canStartP">
                  <PlayIcon class="h-4 w-4" /> Buat & Mulai
                </template>
                <template v-else><PlusIcon class="h-4 w-4" /> Buat Timesheet</template>
              </button>
            </footer>
          </form>

          <!-- ======================= ACTION (start/hold/close) ======================= -->
          <template v-else-if="view === 'action'">
            <div class="ots-body ots-gap">
              <div class="ots-act-card" :class="actionType">
                <div class="ots-label dark">{{ actionMeta.verb.toUpperCase() }} TIMESHEET</div>
                <div class="ots-act-title">{{ actionRow?.task?.title || 'Task ini' }}</div>
                <div class="ots-muted">{{ actionRow?.project?.name || 'Common task' }}</div>
              </div>

              <div>
                <label for="ots-note" class="ots-label">
                  CATATAN <span class="ots-opt">(opsional)</span>
                </label>
                <textarea
                  id="ots-note"
                  v-model="actionNote"
                  rows="3"
                  class="ots-textarea"
                  placeholder="Tambahkan catatan untuk aktivitas ini…"
                />
              </div>

              <template v-if="actionAllowsFile">
                <label class="ots-drop">
                  <input type="file" class="sr-only" @change="onActionFile" />
                  <span class="ots-drop-ico"><ArrowUpTrayIcon class="h-5 w-5" /></span>
                  <span class="ots-drop-text">
                    <template v-if="actionFile">
                      <b>{{ actionFile.name }}</b>
                      <span class="ots-muted"> · klik untuk ganti</span>
                    </template>
                    <template v-else>
                      <b>Lampiran</b>
                      <span class="ots-muted"> (opsional) — klik untuk pilih file</span>
                    </template>
                  </span>
                </label>
                <div>
                  <label for="ots-adesc" class="ots-label">
                    DESKRIPSI LAMPIRAN <span class="ots-opt">(opsional)</span>
                  </label>
                  <input
                    id="ots-adesc"
                    v-model="actionAttachmentDesc"
                    type="text"
                    class="ots-input"
                    placeholder="Keterangan singkat untuk file ini…"
                  />
                </div>
              </template>
            </div>
            <footer class="ots-foot">
              <button type="button" class="ots-btn ghost" @click="view = 'list'">
                <ArrowLeftIcon class="h-4 w-4" /> Kembali
              </button>
              <button
                type="button"
                class="ots-btn teal"
                :disabled="actionSaving"
                @click="confirmAction"
              >
                {{ actionSaving ? 'Menyimpan…' : actionMeta.verb }}
              </button>
            </footer>
          </template>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
@keyframes ots-bob {
  0%,
  49% {
    transform: none;
  }
  50%,
  100% {
    transform: translateY(1px);
  }
}
@keyframes ots-pop {
  0% {
    transform: translateY(24px);
    opacity: 0;
  }
  100% {
    transform: none;
    opacity: 1;
  }
}
.ots-fade-enter-active,
.ots-fade-leave-active {
  transition: opacity 0.15s steps(4);
}
.ots-fade-enter-from,
.ots-fade-leave-to {
  opacity: 0;
}

/* ---- Shell ---- */
.ots-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: rgba(19, 25, 45, 0.72);
}
.ots-modal {
  width: 100%;
  max-width: 720px;
  max-height: 94vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 4px solid #13192d;
  background: #13192d;
  box-shadow:
    0 0 0 4px #374e9a,
    0 24px 60px rgba(0, 0, 0, 0.5);
  font-family: 'Pixelify Sans', ui-monospace, 'Courier New', monospace;
  color: #1b2333;
  animation: ots-pop 0.3s steps(5) both;
}
.ots-modal button,
.ots-modal input,
.ots-modal textarea {
  font: inherit;
}

/* ---- Header ---- */
.ots-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background: #233a8c;
  box-shadow: inset 0 3px 0 #374e9a;
  border-bottom: 4px solid #13192d;
}
.ots-logo {
  flex: none;
  width: 46px;
  height: 46px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  border: 3px solid #13192d;
}
.ots-head-text {
  flex: 1;
  min-width: 0;
}
.ots-title {
  font-size: 20px;
  font-weight: 700;
  color: #fff;
  line-height: 1;
}
.ots-sub {
  margin-top: 4px;
  font-size: 12px;
  color: #c7d2f0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ots-clock {
  flex: none;
  height: 44px;
  min-width: 70px;
  padding: 0 8px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: #fff;
  border: 3px solid #13192d;
  line-height: 1;
}
.ots-clock-lbl {
  font-size: 10px;
  font-weight: 600;
  color: #646b78;
}
.ots-clock-time {
  font-size: 16px;
  font-weight: 700;
}
.ots-x {
  flex: none;
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  background: #c94f3d;
  color: #fff;
  border: 3px solid #13192d;
  box-shadow: inset 0 -3px 0 #8f3324;
  cursor: pointer;
}

/* ---- Body umum ---- */
.ots-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
  background: #fff;
  box-shadow: inset 0 3px 0 #e6ecfa;
}
.ots-gap {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ots-label {
  display: block;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 1.5px;
  color: #233a8c;
}
.ots-label.dark {
  color: #13192d;
}
.ots-opt {
  font-weight: 600;
  letter-spacing: 0;
  color: #646b78;
}
.ots-muted {
  color: #646b78;
}
.ots-strong {
  color: #1b2333;
}
.ots-teal {
  color: #2f8a85;
}
.ots-textarea,
.ots-input {
  margin-top: 6px;
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 3px solid #13192d;
  background: #f7f9fe;
  box-shadow: inset 0 3px 0 #e6ecfa;
  font-size: 14px;
  color: #1b2333;
  resize: none;
}
.ots-input {
  height: 40px;
}
.ots-textarea:focus,
.ots-input:focus,
.ots-toggle:focus-within,
.ots-drop:focus-within {
  outline: 3px solid #f0ba62;
  outline-offset: 0;
}

/* ---- List ---- */
.ots-list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12px;
}
.ots-empty {
  padding: 32px 12px;
  text-align: center;
  font-size: 13px;
  color: #646b78;
}
.ots-empty-ico {
  width: 32px;
  height: 32px;
  margin: 0 auto 8px;
  color: #233a8c;
}
.ots-empty-title {
  margin-bottom: 4px;
  font-size: 16px;
  font-weight: 700;
  color: #1b2333;
}
.ots-rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ots-row {
  border: 3px solid #13192d;
  background: #fff;
}
.ots-row-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  padding: 8px 10px;
}
.ots-expand {
  padding: 0 8px;
}
.ots-expand svg {
  transition: transform 0.15s steps(3);
}
.ots-expand.open svg {
  transform: rotate(180deg);
}
.ots-row.running {
  background: #eaf6f2;
}
.ots-row.hold {
  background: #fdf4e3;
}
.ots-row.closed {
  background: #f7f9fe;
}
.ots-dot {
  flex: none;
  width: 12px;
  height: 12px;
  border: 2px solid #13192d;
  background: #c7d2f0;
}
.ots-row.running .ots-dot {
  background: #4ca394;
}
.ots-row.hold .ots-dot {
  background: #f0ba62;
}
.ots-row.closed .ots-dot {
  background: #7d93d6;
}
.ots-row-text {
  flex: 1 1 200px;
  min-width: 0;
}
.ots-row-title {
  font-size: 15px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ots-row-sub {
  margin-top: 2px;
  font-size: 12px;
  font-weight: 600;
  color: #2f8a85;
}
.ots-approved {
  margin-left: 4px;
  padding: 0 4px;
  border: 2px solid #13192d;
  background: #233a8c;
  color: #fff;
  font-size: 10px;
}
.ots-time {
  flex: none;
  font-size: 18px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.ots-row.running .ots-time {
  color: #2f8a85;
}
.ots-row.closed .ots-time {
  color: #646b78;
}
.ots-row-actions {
  flex: none;
  display: flex;
  gap: 6px;
}
.ots-mini {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 36px;
  padding: 0 10px;
  border: 3px solid #13192d;
  background: #fff;
  color: #233a8c;
  box-shadow: inset 0 -3px 0 #c7d2f0;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.ots-mini.teal {
  background: #2f8a85;
  color: #fff;
  box-shadow: inset 0 -3px 0 #1f6e6a;
}
.ots-mini.amber {
  background: #f0ba62;
  color: #13192d;
  box-shadow: inset 0 -3px 0 #c98f2e;
}

/* ---- Create ---- */
.ots-form-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.ots-create {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  background: #fff;
  box-shadow: inset 0 3px 0 #e6ecfa;
}
@media (min-width: 640px) {
  .ots-create {
    flex-direction: row;
  }
}
.ots-aside {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  background: #e6ecfa;
  border-bottom: 3px solid #13192d;
}
@media (min-width: 640px) {
  .ots-aside {
    flex: 0 0 210px;
    box-sizing: border-box;
    border-bottom: 0;
    border-right: 3px solid #13192d;
  }
}
.ots-scene {
  position: relative;
  height: 150px;
  overflow: hidden;
  border: 3px solid #13192d;
  background: #d8e8e4;
}
@media (max-width: 639px) {
  .ots-scene {
    display: none;
  }
}
.ots-scene-floor {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 46px;
  background: #b98a5a;
  border-top: 3px solid #13192d;
}
.ots-char {
  position: absolute;
  left: 50%;
  bottom: 30px;
  margin-left: -30px;
  animation: ots-bob 0.45s infinite;
}
.ots-monitor {
  position: absolute;
  right: 10px;
  bottom: 40px;
}
.ots-who {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.ots-who-name {
  font-size: 17px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ots-you {
  flex: none;
  padding: 1px 6px;
  border: 2px solid #13192d;
  background: #4ca394;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}
.ots-dest {
  padding: 8px;
  border: 3px solid #13192d;
  background: #fff;
  font-size: 12px;
  line-height: 1.4;
}
.ots-dest-lbl {
  margin-bottom: 3px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1px;
  color: #233a8c;
}
.ots-fields {
  flex: 1;
  min-width: 0;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ots-toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 3px solid #13192d;
  background: #fdf4e3;
  font-size: 13px;
  line-height: 1.3;
  cursor: pointer;
}
.ots-toggle input {
  flex: none;
  width: 20px;
  height: 20px;
  margin: 0;
  accent-color: #2f8a85;
}

/* ---- Action ---- */
.ots-act-card {
  padding: 10px 12px;
  border: 3px solid #13192d;
  background: #e6ecfa;
}
.ots-act-card.start {
  background: #d8f0e8;
}
.ots-act-card.hold {
  background: #fdf4e3;
}
.ots-act-title {
  margin: 3px 0 2px;
  font-size: 18px;
  font-weight: 700;
}
.ots-act-card .ots-muted {
  font-size: 12px;
}
.ots-drop {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border: 3px dashed #13192d;
  background: #f7f9fe;
  cursor: pointer;
}
.ots-drop-ico {
  flex: none;
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 3px solid #13192d;
  background: #e6ecfa;
  color: #233a8c;
}
.ots-drop-text {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  word-break: break-word;
}

/* ---- Footer & tombol ---- */
.ots-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  background: #233a8c;
  border-top: 4px solid #13192d;
}
.ots-foot-note {
  flex: 1;
  min-width: 0;
  text-align: right;
  font-size: 12px;
  color: #c7d2f0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
@media (max-width: 639px) {
  .ots-foot-note {
    display: none;
  }
}
.ots-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 44px;
  padding: 0 16px;
  border: 3px solid #13192d;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}
.ots-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}
.ots-btn.ghost {
  background: #fff;
  color: #233a8c;
  box-shadow: inset 0 -3px 0 #c7d2f0;
}
.ots-btn.teal {
  background: #2f8a85;
  color: #fff;
  box-shadow:
    inset 0 3px 0 #4ca394,
    inset 0 -4px 0 #1f6e6a;
}

@media (prefers-reduced-motion: reduce) {
  .ots-modal,
  .ots-char {
    animation: none !important;
  }
}
</style>
