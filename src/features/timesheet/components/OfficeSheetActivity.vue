<script setup>
import { computed } from 'vue'
import { ClockIcon, PaperClipIcon } from '@heroicons/vue/24/outline'
import { attachmentFiles } from '@/features/timesheet/utils/sheetAttachments'

/**
 * Detail aktivitas satu timesheet bergaya pixel-art (Kantor Virtual): timeline
 * `activities` (status, durasi, catatan, waktu) + lampiran sheet + info
 * mulai/selesai/approval. Padanan panel expand di TimesheetListPage.
 */
const props = defineProps({
  row: { type: Object, required: true },
  // (status) → 'new' | 'running' | 'hold' | 'closed' — dari parent agar konsisten.
  classify: { type: Function, required: true },
})

function humanize(name) {
  if (!name) return ''
  return String(name)
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}
function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}
/** ISO datetime → label lokal ringkas (mis. "08 Jul 14.30"). */
function formatDateTime(v) {
  if (!v) return null
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return v
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// Terbaru di atas, seperti log aktivitas.
const activities = computed(() => [...(props.row.activities ?? [])].reverse())
const files = computed(() => attachmentFiles(props.row))
const approver = computed(() => props.row.approvedBy?.email || '')
</script>

<template>
  <div class="osa">
    <div v-if="row.startTime || row.endTime || row.approvedAt" class="osa-meta">
      <span v-if="row.startTime">Mulai: {{ formatDateTime(row.startTime) }}</span>
      <span v-if="row.endTime">Selesai: {{ formatDateTime(row.endTime) }}</span>
      <span v-if="row.approvedAt">
        Disetujui {{ formatDateTime(row.approvedAt)
        }}<template v-if="approver"> · {{ approver }}</template>
      </span>
    </div>

    <div class="osa-label">AKTIVITAS</div>
    <ol v-if="activities.length" class="osa-list">
      <li v-for="a in activities" :key="a.id" class="osa-item">
        <span class="osa-dot" :class="classify(a.status)" aria-hidden="true" />
        <div class="osa-body">
          <div class="osa-head">
            <span class="osa-status">{{ humanize(a.status) }}</span>
            <span v-if="a.totalTime != null && Number(a.totalTime) !== 0" class="osa-time">
              <ClockIcon class="osa-ico" />{{ formatDuration(a.totalTime) }}
            </span>
            <span v-if="a.updatedAt" class="osa-when">{{ formatDateTime(a.updatedAt) }}</span>
          </div>
          <div v-if="a.description" class="osa-note">{{ a.description }}</div>
        </div>
      </li>
    </ol>
    <p v-else class="osa-empty">Belum ada aktivitas.</p>

    <template v-if="files.length">
      <div class="osa-label osa-label-gap">LAMPIRAN</div>
      <div class="osa-files">
        <template v-for="f in files" :key="f.key">
          <a
            v-if="f.isImage"
            :href="f.url"
            target="_blank"
            rel="noopener"
            class="osa-thumb"
            :title="f.description || f.name"
          >
            <img :src="f.url" :alt="f.name" />
          </a>
          <a
            v-else
            :href="f.url"
            target="_blank"
            rel="noopener"
            class="osa-file"
            :title="f.description || f.name"
          >
            <PaperClipIcon class="osa-ico" />
            <span class="osa-file-name">{{ f.name }}</span>
          </a>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.osa {
  padding: 10px;
  border-top: 3px solid #13192d;
  background: #fff;
}
.osa-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-bottom: 8px;
  font-size: 11px;
  font-weight: 600;
  color: #646b78;
}
.osa-label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 1.5px;
  color: #233a8c;
}
.osa-label-gap {
  margin-top: 10px;
}
.osa-list {
  list-style: none;
  margin: 6px 0 0;
  padding: 0 0 0 4px;
  border-left: 3px solid #e6ecfa;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.osa-item {
  display: flex;
  gap: 8px;
  margin-left: -9px;
}
.osa-dot {
  flex: none;
  width: 12px;
  height: 12px;
  margin-top: 2px;
  border: 2px solid #13192d;
  background: #c7d2f0;
}
.osa-dot.running {
  background: #4ca394;
}
.osa-dot.hold {
  background: #f0ba62;
}
.osa-dot.closed {
  background: #7d93d6;
}
.osa-body {
  flex: 1;
  min-width: 0;
}
.osa-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 10px;
  font-size: 13px;
}
.osa-status {
  font-weight: 700;
  color: #1b2333;
}
.osa-time {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #2f8a85;
}
.osa-when {
  font-size: 11px;
  color: #646b78;
}
.osa-ico {
  width: 13px;
  height: 13px;
  flex: none;
}
.osa-note {
  margin-top: 3px;
  padding: 4px 8px;
  border: 2px solid #13192d;
  background: #f7f9fe;
  font-size: 12px;
  color: #1b2333;
  word-break: break-word;
}
.osa-empty {
  margin: 6px 0 0;
  font-size: 12px;
  color: #646b78;
}
.osa-files {
  margin-top: 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.osa-thumb {
  display: block;
  width: 60px;
  height: 60px;
  border: 3px solid #13192d;
  background: #e6ecfa;
  overflow: hidden;
}
.osa-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.osa-file {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 11rem;
  padding: 4px 8px;
  border: 3px solid #13192d;
  background: #fff;
  color: #233a8c;
  font-size: 12px;
  font-weight: 700;
  text-decoration: none;
  box-shadow: inset 0 -3px 0 #c7d2f0;
}
.osa-file-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
