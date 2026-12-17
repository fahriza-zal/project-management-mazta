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
  ClockIcon,
  ArrowLeftIcon,
  FolderIcon,
} from '@heroicons/vue/24/outline'
import BaseModal from '@/shared/components/base/BaseModal.vue'
import BaseSelect from '@/shared/components/base/BaseSelect.vue'
import BaseInput from '@/shared/components/base/BaseInput.vue'
import BaseTextarea from '@/shared/components/base/BaseTextarea.vue'
import BaseButton from '@/shared/components/base/BaseButton.vue'
import BaseBadge from '@/shared/components/base/BaseBadge.vue'
import BaseEmpty from '@/shared/components/base/BaseEmpty.vue'

/**
 * Manajer timesheet ringkas untuk kantor virtual — buat, start, hold, dan tutup
 * (done) timesheet milik **diri sendiri** tanpa meninggalkan kantor. Create &
 * lifecycle di backend di-scope ke user yang login, jadi modal ini hanya untuk
 * employee diri sendiri (parent hanya memunculkannya untuk karakter `isSelf`).
 *
 * Modal punya dua tampilan: `list` (daftar timesheet + form buat) dan `action`
 * (catatan + lampiran opsional saat start/hold/close). Logikanya ringkas-mirror
 * dari TimesheetListPage, difokuskan ke aksi cepat. Untuk riwayat/filter lengkap,
 * pakai halaman Timesheet.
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
function humanize(name) {
  if (!name) return ''
  return String(name)
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}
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
  new: { label: 'Belum mulai', color: 'slate' },
  running: { label: 'Berjalan', color: 'success' },
  hold: { label: 'Ditahan', color: 'warning' },
  closed: { label: 'Selesai', color: 'info' },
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

/* --- Buat timesheet --- */
const creating = ref(false)
const createForm = ref({ taskId: '', description: '' })
const createError = ref('')

function taskKey(t) {
  return `${t.category}:${t.id}`
}
const taskOptions = computed(() =>
  availableTasks.value.map((t) => ({
    value: taskKey(t),
    label: `[${humanize(t.category)}] ${t.title}${t.projectName ? ` — ${t.projectName}` : ''}`,
  })),
)

function openCreate() {
  createForm.value = { taskId: '', description: '' }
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
    const chosen = availableTasks.value.find((t) => taskKey(t) === createForm.value.taskId)
    const isProject = chosen?.category?.toUpperCase() === 'PROJECT'
    await store.create({
      employeeId: Number(id),
      sheetType: chosen?.category ?? null,
      taskId: isProject ? Number(chosen.id) : null,
      defaultTaskId: isProject ? null : chosen ? Number(chosen.id) : null,
      description: createForm.value.description.trim() || null,
    })
    success('Timesheet dibuat.')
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
    title: 'Mulai timesheet',
    verb: 'Mulai',
    method: 'startSheet',
    done: 'Timesheet dimulai.',
    state: 'running',
  },
  hold: {
    title: 'Tahan timesheet',
    verb: 'Tahan',
    method: 'holdSheet',
    done: 'Timesheet ditahan.',
    state: 'hold',
  },
  close: {
    title: 'Selesaikan timesheet',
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
watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      view.value = 'list'
      stateOverride.value = {}
      startClock()
      loadList()
      loadTasks()
    } else {
      stopClock()
    }
  },
)
onUnmounted(stopClock)

function close() {
  emit('update:modelValue', false)
}

const modalTitle = computed(() => {
  if (view.value === 'create') return 'Buat Timesheet'
  if (view.value === 'action') return actionMeta.value.title
  return 'Timesheet Saya'
})
// Subtitle: di tampilan list tegaskan bahwa yang ditampilkan adalah timesheet hari ini.
const modalSubtitle = computed(() => {
  const name = props.employee?.fullName || ''
  if (view.value !== 'list') return name
  const scope = `Hari ini · ${todayLabel.value}`
  return name ? `${name} · ${scope}` : scope
})
</script>

<template>
  <BaseModal
    :model-value="modelValue"
    size="lg"
    :title="modalTitle"
    :subtitle="modalSubtitle"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <!-- ======================= LIST ======================= -->
    <template v-if="view === 'list'">
      <div v-if="loading" class="py-12 text-center text-sm text-slate-400">Memuat timesheet…</div>

      <template v-else>
        <BaseEmpty
          v-if="!sortedRows.length"
          :icon="ClockIcon"
          title="Belum ada timesheet hari ini"
          description="Buat timesheet untuk mulai mencatat pekerjaan Anda pada sebuah task."
        />

        <div v-else>
          <p class="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-400">
            <ClockIcon class="h-3.5 w-3.5 shrink-0" />
            Menampilkan timesheet hari ini · {{ todayLabel }}
          </p>
          <ul class="divide-y divide-slate-100">
            <li
              v-for="row in sortedRows"
              :key="row.id"
              class="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-3"
            >
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="max-w-full truncate font-medium text-slate-800">
                    {{ row.task?.title || 'Tanpa judul' }}
                  </span>
                  <BaseBadge :color="stateMeta(row).color" size="sm" dot>
                    {{ stateMeta(row).label }}
                  </BaseBadge>
                </div>
                <p class="mt-0.5 flex items-center gap-1 truncate text-xs text-slate-400">
                  <FolderIcon v-if="row.project" class="h-3.5 w-3.5" />
                  {{ row.project?.name || 'Common task' }}
                </p>
              </div>

              <div class="flex items-center justify-between gap-3 sm:justify-end">
                <span
                  class="text-sm font-bold tabular-nums"
                  :class="stateOf(row) === 'running' ? 'text-success' : 'text-slate-700'"
                >
                  {{ formatDuration(liveSeconds(row)) }}
                </span>
                <div class="flex flex-wrap items-center gap-1.5">
                  <BaseButton
                    v-if="canStart(row)"
                    variant="primary"
                    size="sm"
                    @click="openAction(row, 'start')"
                  >
                    <PlayIcon class="h-4 w-4" /> Start
                  </BaseButton>
                  <BaseButton
                    v-if="canHold(row)"
                    variant="outline"
                    size="sm"
                    @click="openAction(row, 'hold')"
                  >
                    <PauseIcon class="h-4 w-4" /> Hold
                  </BaseButton>
                  <BaseButton
                    v-if="canClose(row)"
                    variant="outline"
                    size="sm"
                    @click="openAction(row, 'close')"
                  >
                    <StopIcon class="h-4 w-4" /> Done
                  </BaseButton>
                </div>
              </div>
            </li>
          </ul>
        </div>
      </template>
    </template>

    <!-- ======================= CREATE ======================= -->
    <form
      v-else-if="view === 'create'"
      id="office-ts-create"
      class="space-y-4"
      @submit.prevent="submitCreate"
    >
      <BaseSelect
        v-model="createForm.taskId"
        label="Task"
        :placeholder="loadingTasks ? 'Memuat task…' : 'Pilih task…'"
        :options="taskOptions"
        :disabled="loadingTasks || !taskOptions.length"
        :error="createError"
      />
      <BaseTextarea
        v-model="createForm.description"
        label="Deskripsi"
        placeholder="Catatan (opsional)"
        :rows="2"
      />
    </form>

    <!-- ======================= ACTION (start/hold/close) ======================= -->
    <div v-else-if="view === 'action'" class="space-y-4">
      <p class="text-sm text-slate-500">
        {{ actionMeta.verb }} timesheet untuk
        <strong class="text-slate-700">{{ actionRow?.task?.title || 'task ini' }}</strong
        >.
      </p>
      <BaseTextarea
        v-model="actionNote"
        label="Catatan (opsional)"
        placeholder="Tambahkan catatan untuk aktivitas ini…"
        :rows="3"
      />
      <div v-if="actionAllowsFile" class="space-y-3">
        <div>
          <label class="mb-1 block text-sm font-medium text-slate-700">Lampiran (opsional)</label>
          <input
            type="file"
            class="block w-full text-sm text-slate-500 file:mr-3 file:rounded-lg file:border-0 file:bg-primary-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-primary-600 hover:file:bg-primary-100"
            @change="onActionFile"
          />
          <p v-if="actionFile" class="mt-1 truncate text-xs text-slate-500">
            {{ actionFile.name }}
          </p>
        </div>
        <BaseInput
          v-model="actionAttachmentDesc"
          label="Deskripsi lampiran (opsional)"
          placeholder="Keterangan singkat untuk file ini…"
        />
      </div>
    </div>

    <template #footer>
      <!-- Footer: list -->
      <div v-if="view === 'list'" class="flex justify-between gap-2">
        <BaseButton variant="outline" type="button" @click="close">Tutup</BaseButton>
        <BaseButton v-if="canCreate" variant="primary" type="button" @click="openCreate">
          <PlusIcon class="h-4 w-4" /> Buat Timesheet
        </BaseButton>
      </div>

      <!-- Footer: create -->
      <div v-else-if="view === 'create'" class="flex justify-between gap-2">
        <BaseButton variant="outline" type="button" @click="view = 'list'">
          <ArrowLeftIcon class="h-4 w-4" /> Kembali
        </BaseButton>
        <BaseButton variant="primary" type="submit" form="office-ts-create" :loading="creating">
          Buat Timesheet
        </BaseButton>
      </div>

      <!-- Footer: action -->
      <div v-else class="flex justify-between gap-2">
        <BaseButton variant="outline" type="button" @click="view = 'list'">
          <ArrowLeftIcon class="h-4 w-4" /> Kembali
        </BaseButton>
        <BaseButton variant="primary" :loading="actionSaving" @click="confirmAction">
          {{ actionMeta.verb }}
        </BaseButton>
      </div>
    </template>
  </BaseModal>
</template>
