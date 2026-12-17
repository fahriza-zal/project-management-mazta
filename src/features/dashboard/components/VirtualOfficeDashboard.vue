<script setup>
import { computed, ref, onMounted } from 'vue'
import { useAuthStore } from '@/features/auth/stores/auth'
import { useSheetDashboard } from '@/features/dashboard/composables/useDashboard'
import { useTimesheetStore } from '@/features/timesheet/stores/timesheet'
import { PERM as TS_PERM } from '@/features/timesheet/permissions'
import { useToast } from '@/shared/composables/useToast'
import { apolloClient } from '@/shared/graphql/apolloClient'
import { LIST_UNIT, LIST_UNIT_EMPLOYEES, LIST_TASK_STATUS_DEF } from '@/features/dashboard/graphql'
import { ExclamationTriangleIcon } from '@heroicons/vue/24/outline'
import TeamVirtualOffice from '@/features/dashboard/components/TeamVirtualOffice.vue'
import TimesheetManagerModal from '@/features/timesheet/components/TimesheetManagerModal.vue'
import BaseModal from '@/shared/components/base/BaseModal.vue'
import BaseButton from '@/shared/components/base/BaseButton.vue'
import BaseInput from '@/shared/components/base/BaseInput.vue'
import BaseDatePicker from '@/shared/components/base/BaseDatePicker.vue'

/**
 * Tab "Virtual Office" — layar penuh kantor virtual. Menggabungkan dua sumber data:
 * 1. `sheetDashboard` (subscription live) = status siapa yang sedang bekerja/idle.
 * 2. Pemilih unit (chip bar): "Semua Unit" = tampilan live (diri + tim/tree); pilih
 *    satu unit → tarik **roster lengkap** unit itu via `listEmployee(unitIds)` lalu
 *    gabung status live, sehingga anggota yang tak punya timesheet pun tampil (idle).
 * Subscription ikut hidup/mati bersama tab. Tombol "Display" di HUD → `exit`.
 */
const emit = defineEmits(['exit'])

const auth = useAuthStore()
auth.hydrate()

const employeeId = computed(() => auth.employee?.id ?? null)
// Unit milik user login — "Tim Saya" = roster lengkap unit-unit ini (sama seperti
// mengklik unit tersebut di chip bar), bukan hierarki tree.
const selfUnitIds = computed(() =>
  (auth.employee?.units ?? []).map((u) => Number(u.id)).filter(Boolean),
)
const { metrics, tree, loading, error } = useSheetDashboard(employeeId)

/* -------------------------------------------------------------------------- */
/* Pemilih unit (semua unit perusahaan) + roster per unit                      */
/* -------------------------------------------------------------------------- */
const unitOptions = ref([]) // [{ id, name, code }] — semua unit (sumber chip bar)
const selectedUnit = ref(null) // null = "Tim Saya" (roster unit user login)

// Hanya unit ini yang boleh melihat SELURUH unit perusahaan di chip bar: MRDC (MRD)
// & Management (MAN). User di unit lain hanya melihat unit miliknya sendiri.
const ALL_UNITS_CODES = ['MRD', 'MAN']
const roster = ref([]) // employees roster aktif (listEmployee), overlay status live
const rosterLoading = ref(false)

async function loadUnits() {
  try {
    const { data } = await apolloClient.query({
      query: LIST_UNIT,
      variables: { params: { page: 1, pageSize: 100, search: null } },
      fetchPolicy: 'network-only',
    })
    unitOptions.value = data?.listUnit?.data?.results ?? []
  } catch {
    unitOptions.value = []
  }
}
onMounted(loadUnits)

// Kode unit milik user login — dicocokkan dari daftar unit lengkap (yang punya `code`),
// karena units dari profil login hanya membawa id & name.
const selfUnitCodes = computed(() => {
  const ids = new Set(selfUnitIds.value)
  return unitOptions.value
    .filter((u) => ids.has(Number(u.id)))
    .map((u) => String(u.code || '').toUpperCase())
})
// Boleh melihat semua unit hanya bila user ada di unit MRD / MAN.
const canSeeAllUnits = computed(() => selfUnitCodes.value.some((c) => ALL_UNITS_CODES.includes(c)))
// Chip bar: semua unit untuk yang berhak; selain itu hanya unit milik user sendiri.
const visibleUnitOptions = computed(() => {
  if (canSeeAllUnits.value) return unitOptions.value
  const ids = new Set(selfUnitIds.value)
  return unitOptions.value.filter((u) => ids.has(Number(u.id)))
})

/* -------------------------------------------------------------------------- */
/* Progress task berbasis status workflow (posisi currentStatus di pipeline)   */
/* -------------------------------------------------------------------------- */
// Daftar status terurut `ordering`; indeks → persen (status pertama 0%, terakhir
// 100%). Status `isClosed` dipaksa 100% (sudah selesai).
const statusList = ref([])
async function loadStatuses() {
  try {
    const { data } = await apolloClient.query({
      query: LIST_TASK_STATUS_DEF,
      variables: { params: { page: 1, pageSize: 100, search: null } },
      fetchPolicy: 'network-only',
    })
    statusList.value = [...(data?.listTaskStatusDefinition?.data?.results ?? [])].sort(
      (a, b) => (a.ordering ?? 0) - (b.ordering ?? 0),
    )
  } catch {
    statusList.value = []
  }
}
onMounted(loadStatuses)

// { [statusId]: percent } — dikirim ke office untuk mengisi bar progress task.
const statusProgress = computed(() => {
  const list = statusList.value
  const n = list.length
  const out = {}
  list.forEach((s, i) => {
    out[s.id] = s.isClosed ? 100 : n > 1 ? Math.round((i / (n - 1)) * 100) : 0
  })
  return out
})

// Tarik roster employee untuk satu/beberapa unit (listEmployee + unitIds).
async function loadRoster(unitIds) {
  const ids = (unitIds || []).map(Number).filter(Boolean)
  if (!ids.length) {
    roster.value = []
    return
  }
  rosterLoading.value = true
  try {
    const { data } = await apolloClient.query({
      query: LIST_UNIT_EMPLOYEES,
      variables: { params: { page: 1, pageSize: 200, unitIds: ids } },
      fetchPolicy: 'network-only',
    })
    roster.value = data?.listEmployee?.data?.results ?? []
  } catch {
    roster.value = []
  } finally {
    rosterLoading.value = false
  }
}

// "Tim Saya" (null) = roster unit user login; selain itu = roster unit terpilih.
function onSelectUnit(id) {
  selectedUnit.value = id
  loadRoster(id == null ? selfUnitIds.value : [id])
}
// Muat "Tim Saya" (roster unit sendiri) begitu tab dibuka.
onMounted(() => loadRoster(selfUnitIds.value))

/** Depth-first list of employee ids from the `tree` hierarchy (root → leaves). */
function flattenTree(node, depth = 0, acc = []) {
  if (!node || node.id == null) return acc
  acc.push({ id: node.id, depth })
  for (const child of node.childrens || []) flattenTree(child, depth + 1, acc)
  return acc
}

// Metrics ordered by the tree (hierarchy top-down); any employee not in the tree is
// appended so nothing is silently dropped.
const ordered = computed(() => {
  const byId = new Map((metrics.value || []).map((m) => [m.employee?.id, m]))
  const seen = new Set()
  const out = []
  for (const { id } of flattenTree(tree.value)) {
    const m = byId.get(id)
    if (m && !seen.has(id)) {
      out.push(m)
      seen.add(id)
    }
  }
  for (const m of metrics.value || []) {
    const id = m.employee?.id
    if (!seen.has(id)) {
      out.push(m)
      seen.add(id)
    }
  }
  return out
})

// Semua orang di kantor virtual (mode "Semua Unit"): diri sendiri lalu tim.
const selfMetric = computed(
  () => ordered.value.find((m) => m.employee?.id === employeeId.value) || null,
)
const officeMembers = computed(() =>
  selfMetric.value
    ? [selfMetric.value, ...ordered.value.filter((m) => m !== selfMetric.value)]
    : ordered.value,
)

// Status live per employee id (dari sheetDashboard) — untuk overlay ke roster unit.
const liveById = computed(() => {
  const map = new Map()
  for (const m of metrics.value || []) {
    const id = m?.employee?.id
    if (id != null) map.set(id, m)
  }
  return map
})

// Daftar yang dikirim ke office: roster unit aktif (Tim Saya = unit user login,
// atau unit terpilih) di-overlay status live — yang tak punya metric jadi "idle"
// (employee saja, tanpa task). Fallback ke scope live (diri + tree) saat roster
// belum termuat / user tak punya unit, supaya diri sendiri tetap tampil.
const members = computed(() => {
  if (selectedUnit.value == null && !roster.value.length) return officeMembers.value
  return roster.value.map(
    (emp) => liveById.value.get(emp.id) ?? { employee: emp, task: null, currentTask: null },
  )
})

/* -------------------------------------------------------------------------- */
/* Aksi per employee (dari kartu detail office): Hitung Jam Kerja & Export     */
/* -------------------------------------------------------------------------- */
const timesheetStore = useTimesheetStore()
const { success: toastOk, error: toastError } = useToast()
const canCalc = computed(() => auth.can(TS_PERM.LIST))
const canExport = computed(() => auth.can(TS_PERM.EXPORT))
// Kelola timesheet dari office (buat/start/hold/done) — tampil bila user boleh
// create atau salah satu aksi lifecycle; hanya untuk diri sendiri (TeamVirtualOffice
// hanya memunculkan tombolnya pada karakter `isSelf`).
const canManageTimesheet = computed(() =>
  auth.can([TS_PERM.CREATE, TS_PERM.START, TS_PERM.HOLD, TS_PERM.CLOSE]),
)

/* --- Kelola timesheet diri sendiri --- */
const manageOpen = ref(false)
const manageEmployee = ref(null)
// Employee login untuk tombol akses cepat "Timesheet Saya" di HUD office.
const selfEmployee = computed(() =>
  auth.employee?.id != null ? { id: auth.employee.id, fullName: auth.employee.fullName } : null,
)
function openManage(employee) {
  manageEmployee.value = employee || null
  manageOpen.value = true
}

function todayStr() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function monthStartStr() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`
}
function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}
function humanDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  return `${Math.floor(s / 3600)} jam ${Math.floor((s % 3600) / 60)} menit`
}

/* --- Hitung Jam Kerja --- */
const calcOpen = ref(false)
const calcLoading = ref(false)
const calcEmployee = ref(null)
const workDateGte = ref(monthStartStr())
const workDateLte = ref(todayStr())
const calcResult = ref(null)

function openCalc(employee) {
  calcEmployee.value = employee || null
  calcResult.value = null
  workDateGte.value = monthStartStr()
  workDateLte.value = todayStr()
  calcOpen.value = true
}
async function runCalc() {
  const id = calcEmployee.value?.id
  if (id == null) return
  calcLoading.value = true
  try {
    calcResult.value = await timesheetStore.fetchTotalSeconds({
      employeeId: Number(id),
      workDateGte: workDateGte.value || null,
      workDateLte: workDateLte.value || null,
    })
  } catch (err) {
    toastError(err.message)
  } finally {
    calcLoading.value = false
  }
}
const calcSplit = computed(() => {
  const r = calcResult.value
  if (!r) return null
  const total = Number(r.totalSeconds) || 0
  const pct = (v) => (total ? Math.round(((Number(v) || 0) / total) * 100) : 0)
  return [
    {
      label: 'Project',
      seconds: r.projectSeconds,
      count: r.projectCount,
      pct: pct(r.projectSeconds),
      bar: 'bg-brand',
    },
    {
      label: 'Common',
      seconds: r.commonSeconds,
      count: r.commonCount,
      pct: pct(r.commonSeconds),
      bar: 'bg-blue-500',
    },
  ]
})

/* --- Export Timesheet (async → email) --- */
const exportOpen = ref(false)
const exportSubmitting = ref(false)
const exportEmployee = ref(null)
const exportDateFrom = ref('')
const exportDateTo = ref('')
const exportEmail = ref('')
const exportResult = ref(null)
const emailValid = computed(() => /^\S+@\S+\.\S+$/.test(exportEmail.value.trim()))

function openExport(employee) {
  exportEmployee.value = employee || null
  exportResult.value = null
  exportDateFrom.value = monthStartStr()
  exportDateTo.value = todayStr()
  exportOpen.value = true
}
async function submitExport() {
  const email = exportEmail.value.trim()
  if (!emailValid.value) {
    toastError('Masukkan email tujuan yang valid.')
    return
  }
  const id = exportEmployee.value?.id
  exportSubmitting.value = true
  try {
    const res = await timesheetStore.exportTimeSheet({
      dateFrom: exportDateFrom.value || null,
      dateTo: exportDateTo.value || null,
      email,
      employeeIds: id != null ? [Number(id)] : null,
    })
    exportResult.value = res
    toastOk(res?.detail || `Permintaan export dikirim. Hasil akan dikirim ke ${email}.`)
  } catch (err) {
    toastError(err.message)
  } finally {
    exportSubmitting.value = false
  }
}
</script>

<template>
  <div>
    <!-- No employee profile -->
    <div
      v-if="employeeId == null"
      class="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-warning"
    >
      <ExclamationTriangleIcon class="h-5 w-5 shrink-0" />
      Profil employee tidak ditemukan. Silakan login ulang.
    </div>

    <template v-else>
      <!-- Subscription error -->
      <div
        v-if="error"
        class="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger"
      >
        <ExclamationTriangleIcon class="h-5 w-5 shrink-0" />
        Gagal memuat kantor virtual secara langsung. Koneksi akan dicoba ulang otomatis.
      </div>

      <!-- Loading (first payload not in yet) -->
      <div
        v-else-if="loading && !ordered.length"
        class="surface px-4 py-16 text-center text-sm text-slate-400"
      >
        Menyambungkan data langsung…
      </div>

      <!-- Kantor virtual -->
      <TeamVirtualOffice
        v-else
        :members="members"
        :self-id="employeeId"
        :unit-options="visibleUnitOptions"
        :selected-unit="selectedUnit"
        :members-loading="rosterLoading"
        :status-progress="statusProgress"
        :can-calc="canCalc"
        :can-export="canExport"
        :can-manage-timesheet="canManageTimesheet"
        :self-employee="selfEmployee"
        @select-unit="onSelectUnit"
        @calculate="openCalc"
        @export="openExport"
        @manage-timesheet="openManage"
        @close="emit('exit')"
      />
    </template>

    <!-- Hitung jam kerja employee terpilih (rentang tanggal) -->
    <BaseModal
      :model-value="calcOpen"
      size="sm"
      title="Hitung Jam Kerja"
      :subtitle="
        calcEmployee?.fullName
          ? `${calcEmployee.fullName} · rentang tanggal terpilih`
          : 'Total waktu kerja pada rentang tanggal terpilih'
      "
      @update:model-value="calcOpen = $event"
    >
      <div class="space-y-4">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <BaseDatePicker v-model="workDateGte" label="Dari tanggal" placeholder="Mulai" />
          <BaseDatePicker v-model="workDateLte" label="Sampai tanggal" placeholder="Selesai" />
        </div>
        <div v-if="calcResult" class="space-y-3">
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
            <p class="text-caption">Total jam kerja</p>
            <p class="mt-1 text-3xl font-bold tabular-nums text-slate-800">
              {{ formatDuration(calcResult.totalSeconds) }}
            </p>
            <p class="mt-1 text-sm text-slate-500">{{ humanDuration(calcResult.totalSeconds) }}</p>
            <p class="mt-1 text-xs text-slate-400">{{ calcResult.count }} timesheet</p>
          </div>
          <div v-if="calcResult.totalSeconds > 0" class="rounded-xl border border-slate-200 p-4">
            <p class="mb-2 text-xs font-medium text-slate-500">Distribusi Waktu</p>
            <div class="flex h-2.5 overflow-hidden rounded-full bg-slate-100">
              <div
                v-for="row in calcSplit"
                :key="row.label"
                class="h-full first:rounded-l-full last:rounded-r-full"
                :class="row.bar"
                :style="{ width: row.pct + '%' }"
              />
            </div>
            <ul class="mt-3 space-y-1.5">
              <li v-for="row in calcSplit" :key="row.label" class="flex items-center gap-2 text-xs">
                <span class="h-2 w-2 shrink-0 rounded-full" :class="row.bar" />
                <span class="text-slate-500">{{ row.label }}</span>
                <span class="text-slate-400">({{ row.count }})</span>
                <span class="ml-auto font-semibold tabular-nums text-slate-700">
                  {{ formatDuration(row.seconds) }}
                </span>
                <span class="w-10 text-right font-semibold tabular-nums text-slate-500">
                  {{ row.pct }}%
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <BaseButton variant="outline" type="button" @click="calcOpen = false">Tutup</BaseButton>
          <BaseButton variant="primary" :loading="calcLoading" @click="runCalc">Hitung</BaseButton>
        </div>
      </template>
    </BaseModal>

    <!-- Export timesheet employee terpilih (async → email) -->
    <BaseModal
      :model-value="exportOpen"
      size="sm"
      title="Export Timesheet"
      :subtitle="
        exportEmployee?.fullName
          ? `${exportEmployee.fullName} · hasil dikirim ke email`
          : 'Hasil export dikirim ke email'
      "
      @update:model-value="exportOpen = $event"
    >
      <div class="space-y-4">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <BaseDatePicker v-model="exportDateFrom" label="Dari tanggal" placeholder="Mulai" />
          <BaseDatePicker v-model="exportDateTo" label="Sampai tanggal" placeholder="Selesai" />
        </div>
        <BaseInput
          v-model="exportEmail"
          type="email"
          label="Email tujuan"
          placeholder="nama@perusahaan.com"
        />
        <div
          v-if="exportResult"
          class="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700"
        >
          {{ exportResult.detail || 'Permintaan export dikirim.' }}
          <span v-if="exportResult.timeSheetCount != null">
            ({{ exportResult.timeSheetCount }} timesheet)
          </span>
        </div>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <BaseButton variant="outline" type="button" @click="exportOpen = false">Tutup</BaseButton>
          <BaseButton
            variant="primary"
            :loading="exportSubmitting"
            :disabled="!emailValid"
            @click="submitExport"
          >
            Kirim Export
          </BaseButton>
        </div>
      </template>
    </BaseModal>

    <!-- Kelola timesheet diri sendiri (buat / start / hold / done) -->
    <TimesheetManagerModal v-model="manageOpen" :employee="manageEmployee" />
  </div>
</template>
