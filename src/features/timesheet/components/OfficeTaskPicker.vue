<script setup>
import { ref, computed } from 'vue'
import { MagnifyingGlassIcon } from '@heroicons/vue/24/outline'

/**
 * Pemilih task bergaya pixel-art untuk modal timesheet Kantor Virtual.
 * Menggantikan `<select>` dengan daftar kartu task + pencarian & filter kategori
 * (PROJECT / COMMON). v-model = key task terpilih (`category:id`).
 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  // [{ key, id, title, category, projectName }]
  tasks: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue'])

const query = ref('')
const cat = ref('all')

const CATS = [
  { key: 'all', label: 'Semua' },
  { key: 'PROJECT', label: 'Project' },
  { key: 'COMMON', label: 'Common' },
]

const isProject = (t) => String(t.category || '').toUpperCase() === 'PROJECT'

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return props.tasks.filter((t) => {
    if (cat.value === 'PROJECT' && !isProject(t)) return false
    if (cat.value === 'COMMON' && isProject(t)) return false
    if (!q) return true
    return `${t.title ?? ''} ${t.projectName ?? ''}`.toLowerCase().includes(q)
  })
})
</script>

<template>
  <div class="otp">
    <label for="otp-q" class="otp-label">PILIH TASK <span class="otp-req">*</span></label>
    <div class="otp-bar">
      <div class="otp-search">
        <MagnifyingGlassIcon class="otp-search-ico" aria-hidden="true" />
        <input
          id="otp-q"
          v-model="query"
          type="text"
          class="otp-input"
          placeholder="Cari task atau project…"
          autocomplete="off"
        />
      </div>
      <button
        v-for="c in CATS"
        :key="c.key"
        type="button"
        class="otp-cat"
        :class="{ active: cat === c.key }"
        :aria-pressed="cat === c.key"
        @click="cat = c.key"
      >
        {{ c.label }}
      </button>
    </div>

    <div class="otp-list" role="listbox" aria-label="Daftar task">
      <div v-if="loading" class="otp-empty">Memuat task…</div>
      <div v-else-if="!tasks.length" class="otp-empty">Belum ada task yang bisa dipilih.</div>
      <div v-else-if="!filtered.length" class="otp-empty">Tidak ada task yang cocok.</div>
      <template v-else>
        <button
          v-for="t in filtered"
          :key="t.key"
          type="button"
          role="option"
          class="otp-item"
          :class="{ selected: modelValue === t.key }"
          :aria-selected="modelValue === t.key"
          @click="emit('update:modelValue', t.key)"
        >
          <span class="otp-tag" :class="{ project: isProject(t) }">
            {{ isProject(t) ? 'PROJECT' : 'COMMON' }}
          </span>
          <span class="otp-text">
            <span class="otp-title">{{ t.title || 'Tanpa judul' }}</span>
            <span class="otp-sub">{{ t.projectName || 'Common task' }}</span>
          </span>
          <span class="otp-check" aria-hidden="true" />
        </button>
      </template>
    </div>
    <p v-if="error" class="otp-error">▲ {{ error }}</p>
  </div>
</template>

<style scoped>
.otp-label {
  display: block;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 1.5px;
  color: #233a8c;
}
.otp-req {
  color: #c94f3d;
}
.otp-bar {
  margin-top: 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.otp-search {
  position: relative;
  flex: 1 1 180px;
  min-width: 0;
}
.otp-search-ico {
  position: absolute;
  left: 9px;
  top: 50%;
  width: 16px;
  height: 16px;
  transform: translateY(-50%);
  color: #646b78;
  pointer-events: none;
}
.otp-input {
  width: 100%;
  height: 40px;
  box-sizing: border-box;
  padding: 0 10px 0 32px;
  border: 3px solid #13192d;
  background: #f7f9fe;
  box-shadow: inset 0 3px 0 #e6ecfa;
  font: inherit;
  font-size: 14px;
  color: #1b2333;
}
.otp-input:focus {
  outline: 3px solid #f0ba62;
  outline-offset: 0;
}
.otp-cat {
  flex: none;
  height: 40px;
  padding: 0 10px;
  border: 3px solid #13192d;
  background: #fff;
  color: #13192d;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.otp-cat.active {
  background: #233a8c;
  color: #fff;
  box-shadow: inset 0 2px 0 #374e9a;
}
.otp-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  height: 248px;
  overflow-y: auto;
  padding: 4px;
  border: 3px solid #13192d;
  background: #13192d;
}
.otp-empty {
  padding: 28px 12px;
  text-align: center;
  font-size: 13px;
  color: #c7d2f0;
}
.otp-item {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  text-align: left;
  border: 3px solid #13192d;
  background: #fff;
  font: inherit;
  color: #1b2333;
  cursor: pointer;
}
.otp-item:hover {
  background: #f7f9fe;
}
.otp-item.selected {
  border-color: #f0ba62;
  background: #fdf4e3;
}
.otp-tag {
  flex: none;
  padding: 2px 6px;
  border: 2px solid #13192d;
  background: #e6ecfa;
  color: #233a8c;
  font-size: 10px;
  font-weight: 700;
}
.otp-tag.project {
  background: #233a8c;
  color: #fff;
}
.otp-text {
  flex: 1;
  min-width: 0;
}
.otp-title {
  display: block;
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.otp-sub {
  display: block;
  margin-top: 1px;
  font-size: 11px;
  color: #646b78;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.otp-check {
  flex: none;
  width: 18px;
  height: 18px;
  box-sizing: border-box;
  border: 3px solid #13192d;
  background: #fff;
}
.otp-item.selected .otp-check {
  background: #2f8a85;
}
.otp-error {
  margin: 6px 0 0;
  font-size: 12px;
  font-weight: 700;
  color: #c94f3d;
}
</style>
