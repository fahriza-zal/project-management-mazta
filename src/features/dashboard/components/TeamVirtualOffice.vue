<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { formatDate, clampPercent } from '@/shared/utils/format'
import {
  XMarkIcon,
  ArrowTopRightOnSquareIcon,
  ArrowLeftIcon,
  UsersIcon,
  BuildingOffice2Icon,
  ClockIcon,
  ArrowDownTrayIcon,
  ClipboardDocumentListIcon,
} from '@heroicons/vue/24/solid'

/**
 * Virtual Office (desktop) — denah pixel-art top-down landscape. Dibuka sebagai tab
 * "Virtual Office" di dashboard; tombol "Display" di HUD meng-emit `close`.
 *
 * Dua ruangan terpisah menurut status: yang punya task = **bekerja** duduk di meja
 * di **Ruang Kerja** (kiri); yang idle berkeliaran di **Ruang Tunggu** (kanan). Saat
 * seseorang mulai/berhenti timesheet, karakternya **berjalan** antar-ruangan (animasi
 * di-drive requestAnimationFrame yang menulis transform SVG langsung). Penempatan
 * kursi stabil per employee id. Tampilan (`look`) di-seed dari id (deterministik).
 *
 * Pemilih unit (chip bar) memfilter karakter per unit/divisi (data `employee.units`),
 * untuk memantau satu unit. "Semua unit" menampilkan seluruh anggota. Tidak ada
 * endpoint baru — hanya mengkonsumsi `members` dari parent.
 */
const props = defineProps({
  members: { type: Array, default: () => [] },
  selfId: { type: [Number, String], default: null },
  // Pemilih unit dikontrol parent (yang menarik roster per unit): daftar unit
  // `[{ id, name }]`, unit aktif (`null` = Semua Unit), dan status loading roster.
  unitOptions: { type: Array, default: () => [] },
  selectedUnit: { type: [Number, String], default: null },
  membersLoading: { type: Boolean, default: false },
  // Peta { [statusId]: percent } untuk progress task berbasis tahap workflow.
  statusProgress: { type: Object, default: () => ({}) },
  // Gating tombol di kartu detail employee (dari parent, berbasis izin timesheet).
  canCalc: { type: Boolean, default: false },
  canExport: { type: Boolean, default: false },
  // Kelola timesheet (buat/start/hold/done) — hanya relevan untuk diri sendiri,
  // karena create & lifecycle di backend di-scope ke user yang login.
  canManageTimesheet: { type: Boolean, default: false },
  // Employee yang login { id, fullName } — untuk tombol akses cepat "Timesheet Saya"
  // di HUD, yang selalu tersedia tanpa perlu klik karakter / memilih unit dulu.
  selfEmployee: { type: Object, default: null },
})
const emit = defineEmits([
  'open-task',
  'close',
  'select-unit',
  'calculate',
  'export',
  'manage-timesheet',
])

/* -------------------------------------------------------------------------- */
/* look(): tampilan deterministik per employee id (FNV-1a + finalizer).         */
/* -------------------------------------------------------------------------- */
const HAIR = ['hs', 'hl', 'hp', 'hj']
const HAIRC = [
  '#6b4226',
  '#8b3a2a',
  '#d9893b',
  '#e8d27a',
  '#4ca394',
  '#7c5cbf',
  '#ef8fa0',
  '#5f7389',
]
const SHIRT = [
  '#233a8c',
  '#e89a1c',
  '#6a9a3b',
  '#4f7cac',
  '#7c5cbf',
  '#ffffff',
  '#d9893b',
  '#2f8a85',
]
const PANTS = ['#3d4a6b', '#4a3a2a', '#2f2a35', '#5f7389']
const SKIN = ['#f6d1b0', '#f2c79a', '#e0a878', '#c68a5a', '#a8703f', '#8a5a3a']

function look(rawId) {
  const id = String(rawId ?? '')
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x45d9f3b)
  h ^= h >>> 16
  h = h >>> 0
  const at = (a, k) => a[(h >>> k) % a.length]
  const hair = at(HAIR, 0)
  return {
    hairF: '#h-' + hair + '-f',
    hairB: '#h-' + hair + '-b',
    hairColor: at(HAIRC, 4),
    shirt: at(SHIRT, 9),
    pants: at(PANTS, 14),
    skin: at(SKIN, 18),
  }
}

/* ---- Bentuk data per anggota (tanpa posisi; posisi diatur engine) ---- */
const STATUS = {
  working: { text: 'Sedang bekerja', bg: '#dff3e4', badge: 'success' },
  idle: { text: 'Idle', bg: '#e6ecfa', badge: 'slate' },
}

function toChar(m) {
  const emp = m?.employee || {}
  const task = m?.task || null
  const title = task?.title || m?.currentTask || null
  const working = !!title
  const isProjectTask = task?.priority != null
  const est = Number(task?.estimatedSeconds) || 0
  const act = Number(task?.actualSeconds) || 0
  // Progress: utamakan tahap status workflow (currentStatus); fallback rasio waktu.
  const statusId = task?.currentStatus?.id
  const statusPct = statusId != null ? props.statusProgress[statusId] : undefined
  const progress = statusPct != null ? statusPct : est > 0 ? clampPercent((act / est) * 100) : null
  const st = working ? STATUS.working : STATUS.idle
  return {
    id: emp.id ?? Math.random().toString(36).slice(2),
    name: emp.fullName || 'Tanpa nama',
    role: emp.roleName || 'Anggota tim',
    isSelf: props.selfId != null && String(emp.id) === String(props.selfId),
    units: (emp.units || []).map((u) => ({ id: u.id, name: u.name })),
    working,
    look: look(emp.id ?? emp.fullName ?? 'x'),
    statusText: st.text,
    statusBg: st.bg,
    statusBadge: st.badge,
    task: title,
    taskKind: title ? (isProjectTask ? 'Project task' : 'Common task') : null,
    statusName: task?.currentStatus?.name || null,
    projectName: task?.milestone?.project?.name || null,
    due: task?.dueDate ? formatDate(task.dueDate) : null,
    progress,
    segs:
      progress == null
        ? []
        : Array.from({ length: 10 }, (_, i) => (i < Math.round(progress / 10) ? 1 : 0)),
    raw: m,
  }
}

/* ---- Karakter dari `members` (parent sudah men-scope per unit terpilih) ---- */
const chars = computed(() => (props.members || []).map(toChar))
const workingCount = computed(() => chars.value.filter((c) => c.working).length)
const idleCount = computed(() => chars.value.length - workingCount.value)
const selectedUnitName = computed(() =>
  props.selectedUnit == null
    ? 'Tim Saya'
    : (props.unitOptions.find((u) => u.id === props.selectedUnit)?.name ?? 'Unit'),
)

/* ---- Konteks panel kanan: "Tim Saya" (scope login) vs unit terpilih ---- */
// Scope login (selectedUnit null) = diri + bawahan (tree). Unit terpilih = roster unit.
const isMyScope = computed(() => props.selectedUnit == null)
// Punya tim bila scope login berisi lebih dari satu orang (ada bawahan).
const hasTeam = computed(() => chars.value.length > 1)
const panelTitle = computed(() => {
  if (!isMyScope.value) return selectedUnitName.value
  return hasTeam.value ? 'Tim Saya' : 'Kehadiran Saya'
})
const panelSubtitle = computed(() => {
  const n = chars.value.length
  if (!isMyScope.value) return `${n} anggota unit`
  return hasTeam.value ? `Anda & ${n - 1} anggota tim` : 'Hanya Anda — belum punya tim'
})

// Ganti unit → minta parent tarik roster unit itu; tutup kartu detail yang terbuka.
function selectUnit(id) {
  if (id === props.selectedUnit) return
  selectedId.value = null
  emit('select-unit', id)
}

/* -------------------------------------------------------------------------- */
/* Engine gerak (non-reaktif). Koordinat pixel-art landscape (0..400 × 0..220). */
/* -------------------------------------------------------------------------- */
// Kursi kerja: 6 meja di Ruang Kerja (kiri), semua menghadap monitor (tampak
// belakang, pose mengetik). Koordinat = sudut kiri-atas sprite di titik duduk.
const WORK_SEATS = [
  { x: 73, y: 70, view: 'back', anim: 'type' },
  { x: 131, y: 70, view: 'back', anim: 'type' },
  { x: 189, y: 70, view: 'back', anim: 'type' },
  { x: 73, y: 160, view: 'back', anim: 'type' },
  { x: 131, y: 160, view: 'back', anim: 'type' },
  { x: 189, y: 160, view: 'back', anim: 'type' },
]
// Zona idle: area lounge di Ruang Tunggu (kanan).
const IDLE_ZONE = { xMin: 258, xMax: 374, yMin: 102, yMax: 168 }
// Pintu di dinding pemisah — titik masuk/keluar antar-ruangan.
const ENTRANCE = { x: 241, y: 120 }

const rand = (a, b) => a + Math.random() * (b - a)
const wanderPoint = () => ({
  x: rand(IDLE_ZONE.xMin, IDLE_ZONE.xMax),
  y: rand(IDLE_ZONE.yMin, IDLE_ZONE.yMax),
})

const S = new Map() // id -> state engine
const occupied = new Map() // index WORK_SEATS -> id (penempatan stabil)
let rafId = null
let lastTs = 0
let firstReconcile = true
const reduceMotion =
  typeof window !== 'undefined' &&
  window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

function assignWorkSeat(id) {
  for (const [i, occ] of occupied) if (occ === id) return WORK_SEATS[i]
  for (let i = 0; i < WORK_SEATS.length; i++) {
    if (!occupied.has(i)) {
      occupied.set(i, id)
      return WORK_SEATS[i]
    }
  }
  // Melebihi slot meja → berdiri di Ruang Kerja (dianggap front/bob).
  return { x: rand(20, 210), y: rand(190, 204), view: 'front', anim: 'bob' }
}
function releaseSeat(id) {
  for (const [i, occ] of [...occupied]) if (occ === id) occupied.delete(i)
}

function reconcile(list) {
  const first = firstReconcile
  const alive = new Set()
  for (const c of list) {
    alive.add(c.id)
    let st = S.get(c.id)
    if (!st) {
      st = {
        id: c.id,
        x: 0,
        y: 0,
        tx: 0,
        ty: 0,
        speed: rand(26, 34),
        kind: c.working ? 'work' : 'idle',
        seat: null,
        moving: false,
        seated: false,
        back: false,
        pauseUntil: 0,
        node: null,
        poseEl: null,
        label: null,
        curBack: null,
        curPose: null,
      }
      if (c.working) {
        st.seat = assignWorkSeat(c.id)
        st.tx = st.seat.x
        st.ty = st.seat.y
      } else {
        const w = wanderPoint()
        st.tx = w.x
        st.ty = w.y
      }
      if (first || reduceMotion) {
        // Muat pertama: langsung di tempat (tanpa semua orang berjalan masuk).
        st.x = st.tx
        st.y = st.ty
        if (c.working) {
          st.seated = true
          st.back = st.seat.view === 'back'
        }
      } else {
        // Baru muncul live → berjalan masuk dari pintu.
        st.x = ENTRANCE.x
        st.y = ENTRANCE.y
      }
      S.set(c.id, st)
    } else {
      const wasWork = st.kind === 'work'
      if (c.working && !wasWork) {
        // Mulai timesheet → berjalan ke meja (Ruang Kerja).
        st.seat = assignWorkSeat(c.id)
        st.tx = st.seat.x
        st.ty = st.seat.y
        st.kind = 'work'
        st.seated = false
      } else if (!c.working && wasWork) {
        // Berhenti → tinggalkan meja, pindah ke Ruang Tunggu.
        releaseSeat(c.id)
        st.seat = null
        const w = wanderPoint()
        st.tx = w.x
        st.ty = w.y
        st.kind = 'idle'
        st.seated = false
      }
    }
  }
  // Buang yang keluar tim / unit.
  for (const id of [...S.keys()]) {
    if (!alive.has(id)) {
      releaseSeat(id)
      S.delete(id)
    }
  }
  // Snapshot pertama yang berisi orang = "muat awal" (langsung di tempat).
  // Setelahnya, perubahan = live (karakter berjalan ke/ dari meja).
  if (list.length) firstReconcile = false
}

function applyPose(st) {
  if (!st.node) return
  if (st.curBack !== st.back) {
    st.node.setAttribute('class', 'vo-char' + (st.back ? ' is-back' : ''))
    st.curBack = st.back
  }
  let pose
  if (st.moving) pose = 'step'
  else if (st.kind === 'work' && st.seated) pose = st.seat?.anim || 'type'
  else pose = 'bob'
  if (st.curPose !== pose && st.poseEl) {
    st.poseEl.setAttribute('class', 'vo-pose ' + pose)
    st.curPose = pose
  }
}
function paint(st) {
  if (st.node) st.node.setAttribute('transform', `translate(${st.x} ${st.y})`)
  if (st.label) {
    st.label.style.left = ((st.x + 6) / 400) * 100 + '%'
    st.label.style.top = (st.y / 220) * 100 + '%'
  }
}

function tick(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0)
  lastTs = ts
  for (const st of S.values()) {
    if (!st.node) continue
    const frozen = selectedId.value === st.id
    if (st.kind === 'idle' && !frozen && !st.moving && ts > st.pauseUntil) {
      const w = wanderPoint()
      st.tx = w.x
      st.ty = w.y
    }
    if (!frozen) {
      const dx = st.tx - st.x
      const dy = st.ty - st.y
      const dist = Math.hypot(dx, dy)
      if (dist < 1) {
        if (st.moving) {
          st.moving = false
          if (st.kind === 'work') {
            st.seated = true
            st.back = st.seat?.view === 'back'
          } else {
            st.seated = false
            st.back = false
            st.pauseUntil = ts + rand(1600, 4800)
          }
        }
      } else {
        const step = Math.min(dist, st.speed * dt)
        st.x += (dx / dist) * step
        st.y += (dy / dist) * step
        st.moving = true
        st.seated = false
        st.back = false
      }
    } else {
      st.moving = false
    }
    applyPose(st)
    paint(st)
  }
  rafId = requestAnimationFrame(tick)
}

/* ---- Ref callback untuk node karakter & label ---- */
function setNode(id, el) {
  const st = S.get(id)
  if (!st) return
  if (el) {
    st.node = el
    st.poseEl = el.querySelector('.vo-pose')
    st.curBack = null
    st.curPose = null
    applyPose(st)
    paint(st)
  } else {
    st.node = null
    st.poseEl = null
  }
}
function setLabel(id, el) {
  const st = S.get(id)
  if (!st) return
  st.label = el || null
  if (el) paint(st)
}

/* ---- Reconcile saat daftar (ter-filter unit) berubah + jalankan engine ---- */
watch(chars, (list) => reconcile(list), { immediate: true })

onMounted(() => {
  if (reduceMotion) return // statis; CSS media sudah mematikan animasi
  lastTs = performance.now()
  rafId = requestAnimationFrame(tick)
})
onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId)
  if (clockId) clearInterval(clockId)
  S.clear()
  occupied.clear()
})

/* ---- Seleksi (mode virtual) ---- */
const selectedId = ref(null)
const selected = computed(() => chars.value.find((c) => c.id === selectedId.value) || null)
function select(id) {
  selectedId.value = id
}
function close() {
  selectedId.value = null
}
// Kalau orang terpilih tak lagi ada di daftar (ganti unit / keluar tim), tutup kartu.
watch(chars, (list) => {
  if (selectedId.value != null && !list.some((c) => c.id === selectedId.value)) {
    selectedId.value = null
  }
})

const spotStyle = computed(() => {
  const st = S.get(selectedId.value)
  if (!st) return {}
  const cx = ((st.x + 6) / 400) * 100
  const cy = ((st.y + 10) / 220) * 100
  return {
    background: `radial-gradient(circle at ${cx}% ${cy}%, rgba(19,25,45,0) 0 7%, rgba(19,25,45,.62) 21%)`,
  }
})
function openTask() {
  if (selected.value) emit('open-task', selected.value.raw)
}
/** Employee ringkas {id, fullName} dari karakter terpilih — untuk aksi timesheet. */
function selectedEmployee() {
  return selected.value ? { id: selected.value.id, fullName: selected.value.name } : null
}
function calcSelected() {
  const e = selectedEmployee()
  if (e) emit('calculate', e)
}
function exportSelected() {
  const e = selectedEmployee()
  if (e) emit('export', e)
}
function manageSelected() {
  const e = selectedEmployee()
  if (e) emit('manage-timesheet', e)
}
// Akses cepat dari HUD: kelola timesheet diri sendiri tanpa harus klik karakter.
function manageSelf() {
  if (props.selfEmployee?.id != null) emit('manage-timesheet', props.selfEmployee)
}

/* ---- Jam HUD (live) ---- */
const now = ref(new Date())
let clockId = null
const dateLabel = computed(() => formatDate(now.value, { weekday: 'short', year: undefined }))
const timeLabel = computed(() => {
  const d = now.value
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
})
onMounted(() => {
  clockId = setInterval(() => (now.value = new Date()), 30000)
})
</script>

<template>
  <div class="vo-root">
    <!-- Sprite defs (dipakai peta & avatar kartu) -->
    <svg class="vo-defs" aria-hidden="true" width="0" height="0" shape-rendering="crispEdges">
      <defs>
        <pattern id="wood" width="16" height="16" patternUnits="userSpaceOnUse">
          <rect width="16" height="16" fill="#c4874e" />
          <path fill="#a86f3c" d="M0 7h16v1h-16zM0 15h16v1h-16zM11 0h1v7h-1zM4 8h1v7h-1z" />
          <path fill="#d39a60" d="M2 2h5v1h-5zM7 11h5v1h-5z" />
        </pattern>
        <pattern id="wp" width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="#e6ecfa" />
          <path fill="#d3ddf3" d="M0 0h1v8h-1zM4 4h1v1h-1z" />
        </pattern>
        <pattern id="tile" width="16" height="16" patternUnits="userSpaceOnUse">
          <rect width="16" height="16" fill="#f2f4f8" />
          <path fill="#e3e8f2" d="M0 0h8v8h-8zM8 8h8v8h-8z" />
        </pattern>
        <pattern id="rugp" width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="#2f8a85" />
          <path fill="#36978f" d="M0 0h4v4h-4zM4 4h4v4h-4z" />
        </pattern>
        <g id="ol">
          <path fill="#000" fill-opacity=".18" d="M1 19h10v2h-10z" />
          <path fill="#13192d" d="M2 0h8v9h1v6h-1v5h-8v-5h-1v-6h1z" />
          <path fill="#2a3350" d="M3 18h2v1h-2zM7 18h2v1h-2z" />
        </g>
        <g id="sk"><path d="M3 2h6v6h-6zM5 8h2v1h-2zM2 12h1v2h-1zM9 12h1v2h-1z" /></g>
        <g id="ey"><path fill="#13192d" d="M4 5h1v1h-1zM7 5h1v1h-1z" /></g>
        <g id="sh"><path d="M2 9h8v3h-8zM3 12h6v2h-6z" /></g>
        <g id="pa"><path d="M3 14h6v2h-6zM3 16h2v2h-2zM7 16h2v2h-2z" /></g>
        <g id="h-hs-f"><path d="M3 1h6v2h-6zM3 3h1v1h-1zM8 3h1v1h-1z" /></g>
        <g id="h-hs-b"><path d="M3 1h6v7h-6z" /></g>
        <g id="h-hl-f"><path d="M3 1h6v2h-6zM3 3h1v6h-1zM8 3h1v6h-1z" /></g>
        <g id="h-hl-b"><path d="M3 1h6v8h-6zM2 3h1v6h-1zM9 3h1v6h-1z" /></g>
        <g id="h-hp-f"><path d="M3 1h6v2h-6zM3 0h1v1h-1zM5 0h1v1h-1zM7 0h1v1h-1zM3 3h1v1h-1z" /></g>
        <g id="h-hp-b"><path d="M3 1h6v7h-6zM3 0h1v1h-1zM5 0h1v1h-1zM7 0h1v1h-1z" /></g>
        <g id="h-hj-f">
          <path d="M3 1h6v2h-6zM2 2h1v7h-1zM9 2h1v7h-1zM3 3h1v5h-1zM8 3h1v5h-1zM4 8h4v1h-4z" />
        </g>
        <g id="h-hj-b"><path d="M2 1h8v9h-8z" /></g>
        <g id="plant">
          <path fill="#13192d" d="M3 19h11v11h-11z" />
          <path fill="#ffffff" d="M4 20h9v9h-9z" />
          <path fill="#e3e8f2" d="M4 20h9v2h-9z" />
          <path fill="#557d2f" d="M1 8h5v8h-5zM11 6h6v10h-6zM5 12h8v8h-8z" />
          <path fill="#6a9a3b" d="M2 4h5v6h-5zM8 0h5v8h-5zM12 9h4v4h-4zM6 9h4v6h-4zM0 12h4v4h-4z" />
          <path fill="#8cc063" d="M9 1h2v2h-2zM3 5h2v2h-2zM13 10h2v1h-2z" />
        </g>
        <g id="desk">
          <path fill="#5b3a1e" d="M0 0h44v22h-44z" />
          <path fill="#c98b4b" d="M1 1h42v12h-42z" />
          <path fill="#d9a066" d="M1 1h42v1h-42z" />
          <path fill="#8b5a2b" d="M1 13h42v8h-42z" />
          <path fill="#6b4226" d="M19 15h6v4h-6z" />
        </g>
        <g id="mon">
          <path fill="#2f2a35" d="M0 0h18v12h-18z" />
          <path class="flick" fill="#3f8f88" d="M1 1h16v9h-16z" />
          <path fill="#f2d24b" d="M2 2h7v1h-7zM2 5h9v1h-9z" />
          <path fill="#ef8fa0" d="M2 7h6v1h-6z" />
          <path fill="#4a4452" d="M7 12h4v2h-4z" />
        </g>
      </defs>
    </svg>

    <!-- HUD header + pemilih mode -->
    <header class="vo-hud">
      <div class="vo-hud-logo">
        <BuildingOffice2Icon class="h-6 w-6" style="color: #233a8c" />
      </div>
      <div class="vo-hud-title">
        <div class="vo-hud-name">Kantor Virtual</div>
        <div class="vo-hud-sub">
          {{ selectedUnitName }} · {{ chars.length }} orang · {{ workingCount }} bekerja
        </div>
      </div>

      <button
        v-if="canManageTimesheet && selfEmployee?.id != null"
        type="button"
        class="vo-back vo-ts"
        @click="manageSelf"
      >
        <ClipboardDocumentListIcon class="h-4 w-4" />
        Timesheet Saya
      </button>

      <button type="button" class="vo-back" @click="emit('close')">
        <ArrowLeftIcon class="h-4 w-4" />
        Display
      </button>

      <div class="vo-hud-clock">
        <div style="font-size: 11px; font-weight: 600">{{ dateLabel }}</div>
        <div class="vo-hud-time"><span class="vo-clock-ico" />{{ timeLabel }}</div>
      </div>
    </header>

    <!-- Pemilih unit / divisi -->
    <div v-if="unitOptions.length" class="vo-unitbar" role="tablist" aria-label="Pilih unit">
      <span class="vo-unit-lbl">UNIT</span>
      <button
        type="button"
        class="vo-uchip"
        :class="{ active: selectedUnit == null }"
        role="tab"
        :aria-selected="selectedUnit == null"
        @click="selectUnit(null)"
      >
        Tim Saya
      </button>
      <button
        v-for="u in unitOptions"
        :key="u.id"
        type="button"
        class="vo-uchip"
        :class="{ active: selectedUnit === u.id }"
        role="tab"
        :aria-selected="selectedUnit === u.id"
        @click="selectUnit(u.id)"
      >
        {{ u.name }}
      </button>
      <span v-if="membersLoading" class="vo-unit-loading">memuat anggota…</span>
    </div>

    <!-- Kantor pixel-art -->
    <div class="vo-body">
      <!-- Panggung peta: mengisi ruang kiri; peta landscape mengisi lebar penuh. -->
      <div class="vo-stage">
        <!-- Peta kantor -->
        <div class="vo-map">
          <svg
            class="vo-svg"
            viewBox="0 0 400 220"
            shape-rendering="crispEdges"
            role="img"
            aria-label="Denah kantor: Ruang Kerja (kiri) untuk yang bekerja, Ruang Tunggu (kanan) untuk yang idle"
          >
            <rect width="400" height="220" fill="#13192d" />

            <!-- ===================== RUANG KERJA (kiri) ===================== -->
            <rect x="6" y="10" width="232" height="200" fill="url(#wood)" />
            <rect x="6" y="10" width="232" height="26" fill="url(#wp)" />
            <path fill="#233a8c" d="M6 10h232v2h-232z" />
            <path fill="#2c4290" d="M6 34h232v4h-232z" />
            <path fill="#000" fill-opacity=".14" d="M6 38h232v2h-232z" />
            <!-- jendela -->
            <path fill="#2c4290" d="M150 14h34v18h-34zM196 14h34v18h-34z" />
            <path fill="#9fd3e6" d="M152 16h30v14h-30zM198 16h30v14h-30z" />
            <path fill="#fff" d="M156 18h8v2h-8zM202 20h8v2h-8z" />
            <path fill="#557d2f" d="M152 27h30v3h-30zM198 27h30v3h-30z" />
            <!-- papan tulis -->
            <path fill="#7d8790" d="M14 48h34v24h-34z" />
            <path fill="#f4f1e8" d="M15 49h32v21h-32z" />
            <path fill="#4f7cac" d="M18 52h12v1h-12zM18 56h18v1h-18z" />
            <path fill="#f2d24b" d="M18 60h8v5h-8z" />
            <path fill="#ef8fa0" d="M28 60h8v5h-8z" />
            <path fill="#9cd17a" d="M38 60h6v5h-6z" />
            <!-- jam (jarum berputar di poros via transform-origin 50% 100%) -->
            <g transform="translate(112 14)">
              <circle cx="9" cy="9" r="8" fill="#fff" stroke="#233a8c" stroke-width="1.5" />
              <circle cx="9" cy="9" r="1.2" fill="#13192d" />
              <g class="hand"><rect x="8.3" y="4" width="1.4" height="5" fill="#233a8c" /></g>
            </g>

            <!-- 6 meja (2 baris × 3) -->
            <g transform="translate(60 50)">
              <use href="#mon" x="13" />
              <use href="#desk" y="14" />
            </g>
            <g transform="translate(118 50)">
              <use href="#mon" x="13" />
              <use href="#desk" y="14" />
            </g>
            <g transform="translate(176 50)">
              <use href="#mon" x="13" />
              <use href="#desk" y="14" />
            </g>
            <g transform="translate(60 140)">
              <use href="#mon" x="13" />
              <use href="#desk" y="14" />
            </g>
            <g transform="translate(118 140)">
              <use href="#mon" x="13" />
              <use href="#desk" y="14" />
            </g>
            <g transform="translate(176 140)">
              <use href="#mon" x="13" />
              <use href="#desk" y="14" />
            </g>

            <g transform="translate(10 180)"><use class="sway" href="#plant" /></g>
            <g transform="translate(212 180)"><use class="sway" href="#plant" /></g>

            <!-- ===================== DINDING PEMISAH ===================== -->
            <path fill="#13192d" d="M238 10h6v200h-6z" />
            <path fill="#374e9a" d="M238 104h6v34h-6z" />
            <path fill="#172866" d="M238 104h6v2h-6zM238 136h6v2h-6z" />

            <!-- ===================== RUANG TUNGGU (kanan) ===================== -->
            <rect x="244" y="10" width="150" height="200" fill="url(#tile)" />
            <rect x="244" y="10" width="150" height="26" fill="url(#wp)" />
            <path fill="#233a8c" d="M244 10h150v2h-150z" />
            <path fill="#2c4290" d="M244 34h150v4h-150z" />
            <path fill="#000" fill-opacity=".14" d="M244 38h150v2h-150z" />
            <!-- TV dinding -->
            <path fill="#13192d" d="M322 14h40v18h-40z" />
            <path fill="#f6f1e3" d="M324 16h36v14h-36z" />
            <path fill="#233a8c" d="M328 24h4v4h-4zM336 20h4v8h-4zM346 22h4v6h-4z" />
            <path fill="#e89a1c" d="M341 18h3v10h-3z" />
            <!-- karpet lounge -->
            <rect x="268" y="96" width="108" height="78" fill="url(#rugp)" />
            <path fill="#1f6e6a" d="M268 96h108v4h-108zM268 170h108v4h-108z" />
            <path
              fill="#f0ba62"
              d="M276 104h92v1h-92zM276 165h92v1h-92zM276 104h1v62h-1zM367 104h1v62h-1z"
            />
            <!-- sofa bentuk-L -->
            <path fill="#374e9a" d="M262 178h100v18h-100z" />
            <path fill="#4f7cac" d="M264 180h96v10h-96z" />
            <path fill="#233a8c" d="M262 172h100v6h-100z" />
            <path fill="#374e9a" d="M364 104h24v92h-24z" />
            <path fill="#4f7cac" d="M366 106h20v88h-20z" />
            <path fill="#233a8c" d="M358 104h8v90h-8z" />
            <path fill="#e89a1c" d="M276 180h10v8h-10z" />
            <path fill="#ef8fa0" d="M340 180h10v8h-10z" />
            <!-- meja kopi -->
            <path fill="#8b5a2b" d="M298 130h44v20h-44z" />
            <path fill="#c98b4b" d="M299 131h42v7h-42z" />
            <path fill="#d9a066" d="M299 131h42v1h-42z" />
            <path fill="#f6f1e3" d="M306 140h6v5h-6z" />
            <path fill="#4fa3a5" d="M324 140h6v5h-6z" />
            <!-- coffee corner -->
            <path fill="#5b3a1e" d="M250 44h40v12h-40z" />
            <path fill="#c98b4b" d="M251 45h38v5h-38z" />
            <path fill="#8b5a2b" d="M251 50h38v5h-38z" />
            <path fill="#2f8a85" d="M254 30h14v14h-14z" />
            <path fill="#4ca394" d="M254 30h14v2h-14z" />
            <path fill="#2f2a35" d="M256 33h10v3h-10z" />
            <path class="steam" fill="#f6f1e3" d="M258 40h6v4h-6z" />
            <!-- dispenser air -->
            <path fill="#13192d" d="M300 44h12v14h-12zM298 58h16v30h-16z" />
            <path fill="#9fd3e6" d="M301 45h10v12h-10z" />
            <path fill="#e9eef0" d="M299 59h14v28h-14z" />
            <path fill="#4f7cac" d="M301 68h4v2h-4z" />
            <path fill="#c94f3d" d="M307 68h4v2h-4z" />

            <g transform="translate(246 150)"><use class="sway" href="#plant" /></g>
            <g transform="translate(372 44)"><use class="sway" href="#plant" /></g>
            <!-- kipas langit-langit (translate di luar, putar di dalam —
                 jangan taruh translate & animasi rotate di elemen yang sama) -->
            <g transform="translate(320 96)">
              <g class="spin" style="animation-duration: 1.6s">
                <path fill="#233a8c" d="M-9 -1h18v2h-18zM-1 -9h2v18h-2z" />
                <path fill="#13192d" d="M-2 -2h4v4h-4z" />
              </g>
            </g>

            <!-- Karakter tim (posisi di-drive engine) -->
            <g v-for="c in chars" :key="c.id" :ref="(el) => setNode(c.id, el)" class="vo-char">
              <g class="vo-pose bob">
                <g class="vo-front">
                  <use href="#ol" />
                  <use href="#sh" :fill="c.look.shirt" />
                  <use href="#pa" :fill="c.look.pants" />
                  <use href="#sk" :fill="c.look.skin" />
                  <use href="#ey" />
                  <use :href="c.look.hairF" :fill="c.look.hairColor" />
                </g>
                <g class="vo-back">
                  <use href="#ol" />
                  <use href="#sh" :fill="c.look.shirt" />
                  <use href="#pa" :fill="c.look.pants" />
                  <use href="#sk" :fill="c.look.skin" />
                  <use :href="c.look.hairB" :fill="c.look.hairColor" />
                </g>
              </g>
            </g>
          </svg>

          <!-- Plaket nama ruangan + jumlah orang -->
          <div class="vo-room-label" style="left: 30.5%; top: 4%">
            RUANG KERJA <span class="cnt">{{ workingCount }}</span>
          </div>
          <div class="vo-room-label wait" style="left: 79.5%; top: 4%">
            RUANG TUNGGU <span class="cnt">{{ idleCount }}</span>
          </div>

          <!-- Backdrop untuk menutup -->
          <button
            v-if="selected"
            class="vo-backdrop"
            type="button"
            aria-label="Tutup"
            @click="close"
          />
          <!-- Spotlight -->
          <div v-if="selected" class="vo-spot" :style="spotStyle" />

          <!-- Label nama (overlay, posisi di-drive engine) -->
          <button
            v-for="c in chars"
            :key="'tag-' + c.id"
            :ref="(el) => setLabel(c.id, el)"
            type="button"
            class="vo-tag"
            :class="{ 'is-self': c.isSelf, flo: selectedId === c.id }"
            :style="{ background: c.isSelf ? '#4ca394' : '#ffffff' }"
            :aria-label="`Lihat task ${c.name}`"
            @click="select(c.id)"
          >
            <i class="vo-tagdot" :style="{ background: c.working ? '#6a9a3b' : '#9aa4ad' }" />
            {{ c.name }}
          </button>

          <div v-if="!chars.length" class="vo-empty">
            {{ membersLoading ? 'Memuat anggota unit…' : 'Belum ada anggota di unit ini.' }}
          </div>
        </div>
      </div>

      <!-- Panel samping -->
      <aside class="vo-side">
        <section v-if="selected" class="vo-card">
          <button type="button" class="vo-close" aria-label="Tutup" @click="close">
            <XMarkIcon class="h-4 w-4" style="color: #fff" />
          </button>
          <div class="vo-card-head">
            <div class="vo-portrait">
              <svg viewBox="1 -1 10 11" shape-rendering="crispEdges" aria-hidden="true">
                <use href="#ol" />
                <use href="#sh" :fill="selected.look.shirt" />
                <use href="#sk" :fill="selected.look.skin" />
                <use href="#ey" />
                <use :href="selected.look.hairF" :fill="selected.look.hairColor" />
              </svg>
            </div>
            <div class="vo-card-id">
              <div class="vo-card-name">
                {{ selected.name }}
                <span v-if="selected.isSelf" class="vo-self-tag">Anda</span>
              </div>
              <div class="vo-card-role">{{ selected.role }}</div>
              <!-- Unit/tim asal orang yang diklik -->
              <div v-if="selected.units.length" class="vo-card-units">
                <span v-for="u in selected.units" :key="u.id" class="vo-unit-tag">{{
                  u.name
                }}</span>
              </div>
              <span class="vo-chip" :style="{ background: selected.statusBg }">
                {{ selected.statusText }}
              </span>
            </div>
          </div>

          <div class="vo-working">
            <template v-if="selected.task">
              <div class="vo-working-label">SEDANG MENGERJAKAN</div>
              <div v-if="selected.projectName" class="vo-working-project">
                {{ selected.projectName }}
              </div>
              <div class="vo-working-title">{{ selected.task }}</div>
              <div v-if="selected.taskKind" class="vo-working-sub">
                {{ selected.taskKind
                }}<template v-if="selected.statusName"> · {{ selected.statusName }}</template>
              </div>
              <div v-if="selected.progress != null" class="vo-progress-row">
                <div class="vo-progress" role="progressbar" :aria-valuenow="selected.progress">
                  <div v-for="(s, i) in selected.segs" :key="i" class="vo-seg" :class="{ on: s }" />
                </div>
                <span class="vo-progress-pct">{{ selected.progress }}%</span>
              </div>
              <div v-if="selected.due" class="vo-due">Tenggat {{ selected.due }}</div>
            </template>
            <div v-else class="vo-working-empty">Tidak ada task aktif saat ini.</div>
          </div>

          <div class="vo-actions">
            <button
              v-if="selected.task"
              type="button"
              class="vo-btn vo-btn-primary"
              @click="openTask"
            >
              <ArrowTopRightOnSquareIcon class="h-4 w-4" />
              Buka task
            </button>
            <button
              v-if="canManageTimesheet && selected.isSelf"
              type="button"
              class="vo-btn vo-btn-primary"
              @click="manageSelected"
            >
              <ClipboardDocumentListIcon class="h-4 w-4" />
              Timesheet
            </button>
            <button v-if="canCalc" type="button" class="vo-btn vo-btn-ghost" @click="calcSelected">
              <ClockIcon class="h-4 w-4" />
              Jam Kerja
            </button>
            <button
              v-if="canExport"
              type="button"
              class="vo-btn vo-btn-ghost"
              @click="exportSelected"
            >
              <ArrowDownTrayIcon class="h-4 w-4" />
              Export
            </button>
            <button type="button" class="vo-btn vo-btn-ghost" @click="close">Tutup</button>
          </div>
        </section>

        <section v-else class="vo-panel">
          <div class="vo-panel-head">
            <UsersIcon class="h-4 w-4" style="color: #233a8c" />
            <div class="vo-panel-head-text">
              <span class="vo-panel-title">{{ panelTitle }}</span>
              <span class="vo-panel-sub">{{ panelSubtitle }}</span>
            </div>
          </div>
          <div class="vo-legend">
            <span class="vo-legend-item"
              ><i class="vo-tagdot" style="background: #6a9a3b" /> Bekerja</span
            >
            <span class="vo-legend-item"
              ><i class="vo-tagdot" style="background: #9aa4ad" /> Idle</span
            >
          </div>
          <p class="vo-hint">Klik karakter di peta untuk melihat task-nya.</p>
          <ul class="vo-list">
            <li v-for="c in chars" :key="'row-' + c.id">
              <button type="button" class="vo-row" @click="select(c.id)">
                <i class="vo-tagdot" :style="{ background: c.working ? '#6a9a3b' : '#9aa4ad' }" />
                <span class="vo-row-name">
                  {{ c.name }}
                  <span v-if="c.isSelf" class="vo-row-you">Anda</span>
                </span>
                <span class="vo-row-task">{{ c.task || 'Idle' }}</span>
              </button>
            </li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
/* ---- Keyframes (port desain) ---- */
@keyframes bob {
  0%,
  49% {
    transform: none;
  }
  50%,
  100% {
    transform: translateY(1px);
  }
}
@keyframes flo {
  0%,
  49% {
    transform: none;
  }
  50%,
  100% {
    transform: translateY(-2px);
  }
}
@keyframes flick {
  0%,
  47%,
  53%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.7;
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes sway {
  0%,
  100% {
    transform: none;
  }
  50% {
    transform: skewX(-3deg);
  }
}
@keyframes rise {
  0% {
    opacity: 0;
    transform: none;
  }
  30% {
    opacity: 0.9;
  }
  100% {
    opacity: 0;
    transform: translateY(-6px);
  }
}

.vo-pose.bob {
  animation: bob 1.4s infinite;
}
.vo-pose.type {
  animation: bob 0.45s infinite;
}
.vo-pose.talk {
  animation: bob 0.3s infinite;
}
.vo-pose.step {
  animation: bob 0.22s infinite;
}
.flo {
  animation: flo 1.2s infinite;
}
.flick {
  animation: flick 2.8s infinite;
}
.hand {
  transform-box: fill-box;
  transform-origin: 50% 100%;
  animation: spin 12s steps(12) infinite;
}
.steam {
  animation: rise 1.6s steps(6) infinite;
}
.sway,
.spin {
  transform-box: fill-box;
}
.sway {
  transform-origin: 50% 100%;
  animation: sway 3.5s ease-in-out infinite;
}
.spin {
  transform-origin: center;
  animation: spin 1.4s linear infinite;
}

/* ---- Karakter: tampak depan/belakang ---- */
.vo-char {
  pointer-events: none;
}
.vo-back {
  display: none;
}
.vo-char.is-back .vo-front {
  display: none;
}
.vo-char.is-back .vo-back {
  display: inline;
}

/* ---- Root & HUD ---- */
.vo-root {
  font-family: 'Pixelify Sans', ui-monospace, 'Courier New', monospace;
  color: #1b2333;
  border: 4px solid #13192d;
  background: #13192d;
}
.vo-defs {
  position: absolute;
  width: 0;
  height: 0;
}
.vo-hud {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 64px;
  padding: 8px 12px;
  flex-wrap: wrap;
  background: #233a8c;
  box-shadow: inset 0 3px 0 #374e9a;
  border-bottom: 4px solid #13192d;
}
.vo-hud-logo {
  flex: none;
  width: 42px;
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  border: 3px solid #13192d;
}
.vo-hud-title {
  flex: 1;
  min-width: 120px;
}
.vo-hud-name {
  font-size: 18px;
  font-weight: 700;
  color: #fff;
  line-height: 1;
}
.vo-hud-sub {
  margin-top: 3px;
  font-size: 12px;
  color: #c7d2f0;
}
.vo-back {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  background: #fff;
  color: #233a8c;
  border: 3px solid #13192d;
  box-shadow: inset 0 -3px 0 #c7d2f0;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
/* Tombol akses cepat "Timesheet Saya" — aksen teal, selalu tampil di HUD. */
.vo-ts {
  background: #2f8a85;
  color: #fff;
  box-shadow: inset 0 -3px 0 #1f6e6a;
}
.vo-hud-clock {
  flex: none;
  min-width: 86px;
  height: 44px;
  padding: 0 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  background: #fff;
  border: 3px solid #13192d;
  line-height: 1;
}
.vo-hud-time {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 15px;
  font-weight: 700;
}
.vo-clock-ico {
  width: 10px;
  height: 10px;
  background: #e89a1c;
  clip-path: polygon(
    40% 0,
    60% 0,
    60% 40%,
    100% 40%,
    100% 60%,
    60% 60%,
    60% 100%,
    40% 100%,
    40% 60%,
    0 60%,
    0 40%,
    40% 40%
  );
}

/* ---- Pemilih unit ---- */
.vo-unitbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  background: #172866;
  border-bottom: 4px solid #13192d;
  overflow-x: auto;
}
.vo-unit-lbl {
  flex: none;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1.5px;
  color: #c7d2f0;
}
.vo-unit-loading {
  flex: none;
  font-size: 11px;
  color: #c7d2f0;
  font-style: italic;
}
.vo-uchip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border: 3px solid #13192d;
  background: #fff;
  color: #13192d;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}
.vo-uchip-n {
  background: #e6ecfa;
  border: 2px solid #13192d;
  padding: 0 5px;
  font-size: 11px;
}
.vo-uchip.active {
  background: #233a8c;
  color: #fff;
  box-shadow:
    inset 0 2px 0 #374e9a,
    0 3px 0 #172866;
}
.vo-uchip.active .vo-uchip-n {
  background: #f0ba62;
  color: #13192d;
}

/* ---- Kantor pixel-art ---- */
.vo-body {
  display: flex;
  flex-direction: column;
  background: #13192d;
}
@media (min-width: 1024px) {
  .vo-body {
    flex-direction: row;
    align-items: stretch;
  }
}
.vo-stage {
  background: #13192d;
}
@media (min-width: 1024px) {
  .vo-stage {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    background:
      radial-gradient(130% 80% at 50% 0%, rgba(35, 58, 140, 0.3), transparent 62%),
      linear-gradient(180deg, #121a30, #0e1322);
  }
}
.vo-map {
  position: relative;
  aspect-ratio: 400 / 220;
  width: 100%;
  margin: 0 auto;
}
@media (min-width: 1024px) {
  /* Peta landscape mengisi lebar penuh panggung (tidak melebar: rasio dijaga). */
  .vo-map {
    box-shadow: 0 14px 46px rgba(0, 0, 0, 0.45);
  }
}
.vo-svg {
  display: block;
  width: 100%;
  height: 100%;
}
.vo-room-label {
  position: absolute;
  z-index: 10;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border: 3px solid #13192d;
  background: #233a8c;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1.5px;
  box-shadow:
    inset 0 2px 0 #374e9a,
    0 3px 0 rgba(0, 0, 0, 0.3);
  white-space: nowrap;
  pointer-events: none;
}
.vo-room-label.wait {
  background: #2f8a85;
}
.vo-room-label .cnt {
  background: #fff;
  color: #13192d;
  border: 2px solid #13192d;
  padding: 0 5px;
  font-size: 10px;
}
.vo-backdrop {
  position: absolute;
  inset: 0;
  z-index: 5;
  border: 0;
  padding: 0;
  background: transparent;
  cursor: pointer;
}
.vo-spot {
  position: absolute;
  inset: 0;
  z-index: 8;
  pointer-events: none;
}
.vo-tag {
  position: absolute;
  z-index: 12;
  transform: translate(-50%, -118%);
  padding: 1px 4px;
  border: 2px solid #13192d;
  box-shadow: 0 2px 0 rgba(19, 25, 45, 0.4);
  color: #13192d;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.15;
  white-space: nowrap;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.vo-tagdot {
  width: 6px;
  height: 6px;
  flex: none;
}
.vo-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  text-align: center;
  color: #c7d2f0;
  font-size: 13px;
}

/* ---- Panel samping ---- */
.vo-side {
  flex: 1;
  min-width: 0;
  padding: 12px;
  background: #13192d;
}
@media (min-width: 1024px) {
  /* Panel daftar dikunci sempit supaya denah jadi sisi yang dominan. */
  .vo-side {
    flex: 0 0 300px;
    max-width: 300px;
  }
}
.vo-panel,
.vo-card {
  position: relative;
  background: #fff;
  border: 3px solid #13192d;
  box-shadow: inset 0 3px 0 #e6ecfa;
  padding: 12px;
}
.vo-panel-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 700;
  color: #233a8c;
}
.vo-panel-head-text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}
.vo-panel-title {
  font-size: 14px;
  font-weight: 700;
  color: #233a8c;
}
.vo-panel-sub {
  font-size: 11px;
  font-weight: 600;
  color: #646b78;
}
.vo-legend {
  display: flex;
  gap: 14px;
  margin-top: 10px;
  font-size: 12px;
  font-weight: 600;
  color: #646b78;
}
.vo-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.vo-hint {
  margin: 8px 0 10px;
  font-size: 12px;
  color: #646b78;
}
.vo-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 460px;
  overflow-y: auto;
}
.vo-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 2px solid #e6ecfa;
  background: #f7f9fe;
  cursor: pointer;
  text-align: left;
}
.vo-row:hover {
  border-color: #233a8c;
}
.vo-row-name {
  flex: none;
  font-size: 13px;
  font-weight: 700;
  color: #1b2333;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.vo-row-you {
  padding: 0 4px;
  background: #4ca394;
  color: #fff;
  font-size: 10px;
}
.vo-row-task {
  flex: 1;
  min-width: 0;
  text-align: right;
  font-size: 12px;
  color: #646b78;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ---- Kartu detail ---- */
.vo-card {
  background: #233a8c;
  box-shadow: inset 0 3px 0 #374e9a;
  color: #fff;
}
.vo-close {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #c94f3d;
  border: 3px solid #13192d;
  cursor: pointer;
  padding: 0;
}
.vo-card-head {
  display: flex;
  gap: 10px;
  align-items: center;
  padding-right: 32px;
}
.vo-card-id {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.vo-card-name {
  font-size: 20px;
  font-weight: 700;
  color: #fff;
  line-height: 1;
}
.vo-card-role {
  font-size: 13px;
  color: #c7d2f0;
}
.vo-self-tag {
  margin-left: 6px;
  padding: 1px 6px;
  background: #4ca394;
  color: #fff;
  border: 2px solid #13192d;
  font-size: 11px;
  font-weight: 700;
  vertical-align: middle;
}
.vo-card-units {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.vo-unit-tag {
  padding: 1px 6px;
  background: #e6ecfa;
  color: #233a8c;
  border: 2px solid #13192d;
  font-size: 11px;
  font-weight: 700;
}
.vo-chip {
  align-self: flex-start;
  padding: 2px 6px;
  border: 2px solid #13192d;
  color: #13192d;
  font-size: 12px;
  font-weight: 700;
}
.vo-working {
  margin-top: 10px;
  padding: 10px 12px;
  background: #fff;
  border: 3px solid #13192d;
  color: #1b2333;
}
.vo-working-label {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #233a8c;
}
.vo-working-project {
  margin-top: 3px;
  font-size: 12px;
  font-weight: 700;
  color: #2f8a85;
}
.vo-working-title {
  margin-top: 3px;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.2;
}
.vo-working-sub {
  margin-top: 2px;
  font-size: 13px;
  color: #646b78;
}
.vo-working-empty {
  font-size: 13px;
  color: #646b78;
}
.vo-progress-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.vo-progress {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 2px;
  padding: 2px;
  background: #13192d;
}
.vo-seg {
  height: 10px;
  background: #e6ecfa;
}
.vo-seg.on {
  background: #4ca394;
}
.vo-progress-pct {
  flex: none;
  min-width: 36px;
  text-align: right;
  font-size: 15px;
  font-weight: 700;
}
.vo-due {
  margin-top: 8px;
  font-size: 13px;
  color: #646b78;
}
.vo-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.vo-btn {
  flex: 1 1 120px;
  height: 42px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 3px solid #13192d;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}
.vo-btn-primary {
  background: #233a8c;
  box-shadow:
    inset 0 3px 0 #374e9a,
    inset 0 -4px 0 #172866;
  color: #fff;
}
.vo-btn-ghost {
  background: #fff;
  color: #233a8c;
  font-weight: 600;
}

/* ---- Avatar pixel (dipakai kartu display & dialog) ---- */
.vo-portrait {
  flex: none;
  width: 64px;
  height: 68px;
  background: #e6ecfa;
  border: 3px solid #13192d;
  overflow: hidden;
}
.vo-portrait.idle {
  background: #eef2fb;
  filter: saturate(0.7);
}
.vo-card .vo-portrait {
  width: 80px;
  height: 84px;
}
.vo-portrait svg {
  display: block;
  width: 100%;
  height: 100%;
}

@media (prefers-reduced-motion: reduce) {
  .vo-root :where(.vo-pose, .flo, .flick, .hand, .steam, .sway, .spin) {
    animation: none !important;
  }
}
</style>
