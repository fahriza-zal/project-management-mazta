/* Lampiran (foto/file) yang tersimpan di sheet, mis. dari hold/close. */

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif']
const extOf = (name) => String(name).split('.').pop()?.toLowerCase() || ''

/** `files` bisa string URL tunggal, array, atau array ber-JSON-string. */
export function normalizeFiles(files) {
  if (Array.isArray(files)) return files.filter(Boolean)
  if (typeof files === 'string') {
    const s = files.trim()
    if (s.startsWith('[')) {
      try {
        const arr = JSON.parse(s)
        if (Array.isArray(arr)) return arr.filter(Boolean)
      } catch {
        /* fall through to single */
      }
    }
    return s ? [s] : []
  }
  return []
}

/** Ratakan `row.attachments` → satu baris per file URL (untuk thumbnail/preview). */
export function attachmentFiles(row) {
  return (row?.attachments ?? []).flatMap((a) =>
    normalizeFiles(a.files).map((url, i) => {
      const name = String(url).split(/[/\\]/).pop() || 'file'
      return {
        key: `${a.id}-${i}`,
        url,
        name,
        isImage: IMAGE_EXT.includes(extOf(name)),
        description: a.description,
      }
    }),
  )
}
