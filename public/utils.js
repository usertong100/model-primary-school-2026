// Shared constants, safe DOM helpers, SVG icons, formatting, and localStorage mirrors.
// Never uses innerHTML on untrusted data.

export const LOCAL_STORAGE_KEY = 'moeys_model_v3';
export const LEGACY_STORAGE_KEY = 'moeys_model_v2';
export const UI_STATE_KEY = 'moeys_ui_state_v1';
export const WORKSPACE_LOCAL_KEY = 'moeys_workspace_v1';
export const BUILTIN_ACTIVITY_KEY = 'moeys_builtin_activity_v1';
export const AI_DRAFT_KEY = 'moeys_ai_drafts_v1';
export const REPORT_DRAFT_PREFIX = 'moeys_report_draft_v1:';

// Synced with firebase-blueprint.json & firestore.rules
export const MAX_FILE_BYTES = 650000;
export const MAX_HTML_CHARS = 250000;
export const SAVE_DEBOUNCE_MS = 1200;

export const ALLOWED_FORMATS = Object.freeze([
  'html', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'image', 'other',
]);

export const FOLDER_COLORS = Object.freeze(['blue', 'green', 'amber', 'purple', 'slate']);

export const FORMAT_MIME_MAP = Object.freeze({
  html: 'text/html',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  txt: 'text/plain',
  image: 'image/png',
  other: 'application/octet-stream',
});

export const DOC_TEMPLATES = Object.freeze([
  { value: 'report', label: 'ទម្រង់របាយការណ៍ផ្លូវការ' },
  { value: 'checklist', label: 'បញ្ជីផ្ទៀងផ្ទាត់ / តារាងស្ថិតិ' },
  { value: 'minutes', label: 'កំណត់ហេតុប្រជុំ / ផែនការសកម្មភាព' },
  { value: 'letter', label: 'លិខិតបញ្ជាក់ / ទម្រង់សង្ខេប' },
]);

// Virtual built-in folders for Standards 1-5 (zero auto-seeding writes on mount)
export const STANDARD_FOLDERS = Object.freeze([
  { id: 'std_1', standardIndex: 0, title: 'ស្តង់ដាទី១', shortName: 'លទ្ធផលសិក្សាសិស្ស', color: 'blue' },
  { id: 'std_2', standardIndex: 1, title: 'ស្តង់ដាទី២', shortName: 'ការបង្រៀន និងរៀន', color: 'green' },
  { id: 'std_3', standardIndex: 2, title: 'ស្តង់ដាទី៣', shortName: 'ការចូលរួមសហគមន៍', color: 'amber' },
  { id: 'std_4', standardIndex: 3, title: 'ស្តង់ដាទី៤', shortName: 'អភិបាលកិច្ចសាលា', color: 'purple' },
  { id: 'std_5', standardIndex: 4, title: 'ស្តង់ដាទី៥', shortName: 'គណនេយ្យភាព', color: 'slate' },
]);

// Built-in reports placed strictly inside Standard 1 sub-indicators 1.1, 2.1, and 2.2
const BUILTIN_1_1_HTML = Object.freeze({
  id: 'builtin_s1_1_1_html',
  draftId: 'draft_s1_1_1',
  builtin: true,
  indicatorKey: 's1_1_1',
  indicatorLabel: '១.១',
  standardIndex: 0,
  folderId: 'std_1',
  title: 'របាយការណ៍ ១.១ — តារាងចុះឈ្មោះសិស្សថ្នាក់ទី១',
  fileName: 'report 1.1.html',
  kind: 'html',
  format: 'html',
  mimeType: 'text/html',
  src: '/report-1-1',
  interactive: true,
  summary: 'តារាងបញ្ចូលទិន្នន័យកុមារអាយុ ៦ឆ្នាំ និងគណនាភាគរយចូលរៀនស្វ័យប្រវត្តិ (គំរូភ្ជាប់ស្រាប់)',
});

const BUILTIN_1_1_PDF = Object.freeze({
  id: 'builtin_s1_1_1_pdf',
  builtin: true,
  indicatorKey: 's1_1_1',
  indicatorLabel: '១.១',
  standardIndex: 0,
  folderId: 'std_1',
  title: 'ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១ (PDF)',
  fileName: 'ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១.pdf',
  kind: 'file',
  format: 'pdf',
  mimeType: 'application/pdf',
  src: '/verification-1-1.pdf',
  interactive: false,
  summary: 'ឯកសារ PDF ផ្ទៀងផ្ទាត់ដើមសម្រាប់សូចនាករ ១.១',
});

const BUILTIN_2_1_HTML = Object.freeze({
  id: 'builtin_s1_2_1_html',
  draftId: 'draft_s1_2_1_2_2',
  builtin: true,
  indicatorKey: 's1_2_1',
  indicatorLabel: '២.១ & ២.២',
  standardIndex: 0,
  folderId: 'std_1',
  title: 'របាយការណ៍ ២.១ & ២.២ — លទ្ធផលសិក្សាប្រចាំឆ្នាំ',
  fileName: 'report 2.1 & 2.2.html',
  kind: 'html',
  format: 'html',
  mimeType: 'text/html',
  src: '/report-2-1-2-2',
  interactive: true,
  summary: 'តារាងលទ្ធផលសិក្សាប្រចាំឆ្នាំមុន និងឆ្នាំបច្ចុប្បន្ន ព្រមទាំងតារាងប្រៀបធៀប (គំរូភ្ជាប់ស្រាប់)',
});

export const BUILTIN_DOCS_BY_KEY = Object.freeze({
  s1_1_1: [BUILTIN_1_1_HTML, BUILTIN_1_1_PDF],
  s1_2_1: [BUILTIN_2_1_HTML],
  s1_2_2: [{ ...BUILTIN_2_1_HTML, id: 'builtin_s1_2_2_html', indicatorKey: 's1_2_2' }],
});

export const ALL_BUILTIN_DOCS_DEDUPED = Object.freeze([
  BUILTIN_1_1_HTML,
  BUILTIN_1_1_PDF,
  BUILTIN_2_1_HTML,
]);

export const BUILTIN_BY_DRAFT_ID = Object.freeze({
  draft_s1_1_1: BUILTIN_1_1_HTML,
  draft_s1_2_1_2_2: BUILTIN_2_1_HTML,
});

// --- Digit & String Helpers ---
export function toLatinDigits(s) {
  return String(s ?? '').replace(/[០-៩]/g, (d) => String('០១២៣៤៥៦៧៨៩'.indexOf(d)));
}

export function toKhmerDigits(s) {
  return String(s ?? '').replace(/[0-9]/g, (d) => '០១២៣៤៥៦៧៨៩'[Number(d)]);
}

export function makeIndicatorKey(standardIndex, khmerId) {
  return `s${standardIndex + 1}_${toLatinDigits(khmerId).replace(/\./g, '_')}`;
}

export function isValidDocIndicatorKey(key) {
  return typeof key === 'string' && key.length >= 6 && key.length <= 32
    && /^(general|s[1-5]_general|s[1-5]_[0-9]+_[0-9]+)$/.test(key);
}

export function parseStandardIndexFromKey(indicatorKey) {
  const m = String(indicatorKey || '').match(/^s([1-5])_/);
  return m ? Number(m[1]) - 1 : -1;
}

export function getDocStandardIndex(docItem) {
  if (Number.isInteger(docItem?.standardIndex) && docItem.standardIndex >= -1 && docItem.standardIndex <= 4) {
    return docItem.standardIndex;
  }
  return parseStandardIndexFromKey(docItem?.indicatorKey);
}

export function getDocFolderId(docItem) {
  if (typeof docItem?.folderId === 'string' && docItem.folderId.length > 0) {
    return docItem.folderId;
  }
  const si = getDocStandardIndex(docItem);
  return si >= 0 ? `std_${si + 1}` : 'general';
}

export function makeDocId(prefix = '') {
  const cleanPrefix = String(prefix || '').replace(/[^a-zA-Z0-9_\-]/g, '');
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    const raw = globalThis.crypto.randomUUID().replace(/-/g, '');
    return cleanPrefix ? `${cleanPrefix}_${raw}`.slice(0, 120) : raw;
  }
  const raw = `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  return cleanPrefix ? `${cleanPrefix}_${raw}`.slice(0, 120) : `doc_${raw}`;
}

export function clamp(str, max) {
  return String(str ?? '').trim().slice(0, max);
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSafeHttpUrl(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatBytes(n) {
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  if (ts instanceof Date) return ts.getTime();
  return 0;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatDateTime(ms) {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatShortDateTime(ms) {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatRelativeKhmer(ms) {
  if (!ms || ms <= 0) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'ទើបតែថ្មីៗ';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} នាទីមុន`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ម៉ោងមុន`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} ថ្ងៃមុន`;
  const diffMo = Math.floor(diffDay / 30);
  return `${diffMo} ខែមុន`;
}

export function buildStandardShortName(rawTitle, index) {
  const s = String(rawTitle || '');
  const afterColon = s.includes('៖') ? s.split('៖')[1] : s;
  const beforeParen = afterColon.split('(')[0].trim();
  if (beforeParen) return beforeParen;
  return STANDARD_FOLDERS[index]?.shortName || `ស្តង់ដាទី${toKhmerDigits(index + 1)}`;
}

export function sanitizeZipFileName(name, fallback = 'document') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return cleaned || fallback;
}

// --- Format & Filter Helpers ---
export function detectFormatFromName(fileName, mime = '') {
  const lower = String(fileName || '').toLowerCase();
  const base = lower.split(/[?#]/)[0];
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : '';
  if (ext === 'html' || ext === 'htm' || mime === 'text/html') return 'html';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'doc') return 'doc';
  if (ext === 'docx') return 'docx';
  if (ext === 'xls') return 'xls';
  if (ext === 'xlsx') return 'xlsx';
  if (ext === 'csv') return 'csv';
  if (ext === 'txt') return 'txt';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext) || String(mime).startsWith('image/')) {
    return 'image';
  }
  return 'other';
}

export function formatBadgeInfo(docItem) {
  if (docItem.kind === 'note') return { label: 'NOTE', color: '#4f46e5', key: 'note' };
  if (docItem.kind === 'ai_html') return { label: 'AI', color: '#6d28d9', key: 'ai' };
  if (docItem.kind === 'link') {
    const f = docItem.format && docItem.format !== 'other' ? docItem.format.toUpperCase() : 'LINK';
    return { label: f === 'LINK' ? 'LINK' : `LINK`, color: '#0284c7', key: 'link' };
  }
  switch (docItem.format) {
    case 'pdf': return { label: 'PDF', color: '#dc2626', key: 'pdf' };
    case 'doc': return { label: 'DOC', color: '#2563eb', key: 'word' };
    case 'docx': return { label: 'DOCX', color: '#2563eb', key: 'word' };
    case 'xls': return { label: 'XLS', color: '#16a34a', key: 'excel' };
    case 'xlsx': return { label: 'XLSX', color: '#16a34a', key: 'excel' };
    case 'csv': return { label: 'CSV', color: '#16a34a', key: 'excel' };
    case 'html': return { label: 'HTML', color: '#ea580c', key: 'html' };
    case 'image': return { label: 'IMG', color: '#0d9488', key: 'image' };
    case 'txt': return { label: 'TXT', color: '#475569', key: 'txt' };
    default: return { label: 'FILE', color: '#475569', key: 'other' };
  }
}

export function matchesFormatFilter(docItem, filter) {
  if (filter === 'all') return true;
  if (filter === 'html') return docItem.format === 'html' || docItem.kind === 'html' || docItem.kind === 'ai_html' || docItem.kind === 'note';
  if (filter === 'pdf') return docItem.format === 'pdf';
  if (filter === 'word') return docItem.format === 'doc' || docItem.format === 'docx';
  if (filter === 'excel') return docItem.format === 'xls' || docItem.format === 'xlsx' || docItem.format === 'csv';
  if (filter === 'link') return docItem.kind === 'link';
  if (filter === 'other') return docItem.format === 'image' || docItem.format === 'txt' || docItem.format === 'other';
  return true;
}

// --- Safe DOM & SVG Builders ---
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'checked') node.checked = Boolean(v);
    else if (k === 'disabled') node.disabled = Boolean(v);
    else if (k === 'hidden') node.hidden = Boolean(v);
    else if (k === 'selected') node.selected = Boolean(v);
    else if (k === 'value') node.value = String(v);
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) {
        if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
      }
    } else if (k === 'style' && typeof v === 'object') {
      Object.assign(node.style, v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v !== null && v !== undefined && v !== false) {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child) node.appendChild(child);
  }
  return node;
}

export function docTypeSvg(docItem) {
  const info = formatBadgeInfo(docItem);
  const stroke = info.color;
  const common = {
    class: 'af-svg-ico',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke,
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  };

  if (info.key === 'link') {
    return svgEl('svg', common, [
      svgEl('path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }),
      svgEl('path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' }),
    ]);
  }
  if (info.key === 'image') {
    return svgEl('svg', common, [
      svgEl('rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }),
      svgEl('circle', { cx: '8.5', cy: '8.5', r: '1.5' }),
      svgEl('path', { d: 'm21 15-5-5L5 21' }),
    ]);
  }
  if (info.key === 'ai') {
    return svgEl('svg', common, [
      svgEl('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }),
      svgEl('path', { d: 'M14 2v6h6' }),
      svgEl('path', { d: 'm12 11 .8 2.2L15 14l-2.2.8L12 17l-.8-2.2L9 14l2.2-.8z' }),
    ]);
  }
  if (info.key === 'excel') {
    return svgEl('svg', common, [
      svgEl('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }),
      svgEl('path', { d: 'M14 2v6h6' }),
      svgEl('path', { d: 'M8 13h8' }),
      svgEl('path', { d: 'M8 17h8' }),
      svgEl('path', { d: 'M12 11v8' }),
    ]);
  }
  if (info.key === 'html') {
    return svgEl('svg', common, [
      svgEl('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }),
      svgEl('path', { d: 'M14 2v6h6' }),
      svgEl('path', { d: 'm10 13-2 2 2 2' }),
      svgEl('path', { d: 'm14 17 2-2-2-2' }),
    ]);
  }
  return svgEl('svg', common, [
    svgEl('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }),
    svgEl('path', { d: 'M14 2v6h6' }),
    svgEl('line', { x1: '8', y1: '13', x2: '16', y2: '13' }),
    svgEl('line', { x1: '8', y1: '17', x2: '13', y2: '17' }),
  ]);
}

const MINI_PATHS = {
  eye: [
    ['path', { d: 'M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z' }],
    ['circle', { cx: '12', cy: '12', r: '3' }],
  ],
  edit: [
    ['path', { d: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' }],
    ['path', { d: 'M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z' }],
  ],
  link: [
    ['path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }],
    ['path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' }],
  ],
  print: [
    ['polyline', { points: '6 9 6 2 18 2 18 9' }],
    ['path', { d: 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2' }],
    ['rect', { x: '6', y: '14', width: '12', height: '8' }],
  ],
  download: [
    ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
    ['polyline', { points: '7 10 12 15 17 10' }],
    ['line', { x1: '12', y1: '15', x2: '12', y2: '3' }],
  ],
  trash: [
    ['polyline', { points: '3 6 5 6 21 6' }],
    ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }],
    ['path', { d: 'M10 11v6' }],
    ['path', { d: 'M14 11v6' }],
    ['path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' }],
  ],
  folder: [
    ['path', { d: 'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z' }],
  ],
  sync: [
    ['polyline', { points: '23 4 23 10 17 10' }],
    ['polyline', { points: '1 20 1 14 7 14' }],
    ['path', { d: 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15' }],
  ],
  clock: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['polyline', { points: '12 6 12 12 16 14' }],
  ],
  upload: [
    ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
    ['polyline', { points: '17 8 12 3 7 8' }],
    ['line', { x1: '12', y1: '3', x2: '12', y2: '15' }],
  ],
  note: [
    ['path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }],
    ['polyline', { points: '14 2 14 8 20 8' }],
    ['line', { x1: '16', y1: '13', x2: '8', y2: '13' }],
    ['line', { x1: '16', y1: '17', x2: '8', y2: '17' }],
  ],
  search: [
    ['circle', { cx: '11', cy: '11', r: '8' }],
    ['line', { x1: '21', y1: '21', x2: '16.65', y2: '16.65' }],
  ],
};

export function miniSvg(name, size = 13) {
  const specs = MINI_PATHS[name] || [];
  return svgEl(
    'svg',
    {
      width: String(size),
      height: String(size),
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      style: 'flex:none;display:block;',
    },
    specs.map(([tag, attrs]) => svgEl(tag, attrs)),
  );
}

// --- Local Storage Helpers ---
function safeReadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadUiState() {
  return safeReadJson(UI_STATE_KEY, {});
}

export function saveUiState(partial) {
  const current = loadUiState();
  safeWriteJson(UI_STATE_KEY, { ...current, ...partial });
}

export function loadLocalWorkspace() {
  return safeReadJson(WORKSPACE_LOCAL_KEY, { schoolName: '', academicYear: '២០២៥-២០២៦' });
}

export function saveLocalWorkspace(ws) {
  safeWriteJson(WORKSPACE_LOCAL_KEY, {
    schoolName: clamp(ws?.schoolName || '', 200),
    academicYear: clamp(ws?.academicYear || '២០២៥-២០២៦', 30),
  });
}

export function loadBuiltinActivity() {
  return safeReadJson(BUILTIN_ACTIVITY_KEY, {});
}

export function recordBuiltinOpened(docId) {
  const canonicalId = docId === 'builtin_s1_2_2_html' ? 'builtin_s1_2_1_html' : docId;
  const all = loadBuiltinActivity();
  const prev = all[canonicalId] || { lastOpenedAt: 0, openCount: 0 };
  all[canonicalId] = {
    lastOpenedAt: Date.now(),
    openCount: Number(prev.openCount || 0) + 1,
  };
  safeWriteJson(BUILTIN_ACTIVITY_KEY, all);
  return all;
}

export function getDocActivity(docItem, builtinActivityMap) {
  if (docItem.builtin) {
    const canonicalId = docItem.id === 'builtin_s1_2_2_html' ? 'builtin_s1_2_1_html' : docItem.id;
    const rec = builtinActivityMap?.[canonicalId] || {};
    const openedAt = Number(rec.lastOpenedAt || 0);
    return {
      openedAt,
      editedAt: 0,
      updatedAt: 0,
      latestAt: openedAt,
      openCount: Number(rec.openCount || 0),
    };
  }
  const openedAt = Math.max(toMillis(docItem.lastOpenedAt), Number(docItem._localOpenedAt || 0));
  const editedAt = Math.max(toMillis(docItem.lastEditedAt), Number(docItem._localEditedAt || 0));
  const updatedAt = Math.max(toMillis(docItem.updatedAt), toMillis(docItem.createdAt), Number(docItem._localUpdatedAt || 0));
  const latestAt = Math.max(openedAt, editedAt, updatedAt);
  return {
    openedAt,
    editedAt,
    updatedAt,
    latestAt,
    openCount: Number(docItem.openCount || 0),
  };
}

export function loadAiDraft(key) {
  const all = safeReadJson(AI_DRAFT_KEY, {});
  return all[key] || null;
}

export function saveAiDraft(key, draft) {
  const all = safeReadJson(AI_DRAFT_KEY, {});
  const keys = Object.keys(all);
  if (keys.length > 80) {
    delete all[keys[0]];
  }
  all[key] = draft;
  safeWriteJson(AI_DRAFT_KEY, all);
}

export function loadReportDraftValues(draftId) {
  if (!draftId) return null;
  return safeReadJson(`${REPORT_DRAFT_PREFIX}${draftId}`, null);
}

export function saveReportDraftValues(draftId, values) {
  if (!draftId) return;
  safeWriteJson(`${REPORT_DRAFT_PREFIX}${draftId}`, values);
}

// --- HTML / Built-in Report Capture & Sanitization ---
export function stripProxyScript(html) {
  return String(html || '').replace(
    /<script[^>]*src=["'][^"']*_aistudio-iframe\.js[^"']*["'][^>]*><\/script>/gi,
    '',
  );
}

export function sanitizeClientHtmlForPreview(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<base\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(href|src|action|formaction)\s*=\s*(["'])\s*(javascript|vbscript|data:text\/html)[\s\S]*?\2/gi, '$1="#"');
}

export function captureBuiltInReportHtml(iframe) {
  try {
    const docObj = iframe?.contentDocument;
    if (!docObj || !docObj.documentElement) return null;
    const clone = docObj.documentElement.cloneNode(true);
    clone.querySelectorAll('script[src*="_aistudio-iframe.js"]').forEach((s) => s.remove());

    const origInputs = docObj.querySelectorAll('input, textarea, select');
    const cloneInputs = clone.querySelectorAll('input, textarea, select');
    origInputs.forEach((orig, idx) => {
      const target = cloneInputs[idx];
      if (!target) return;
      if (orig.tagName === 'TEXTAREA') {
        target.textContent = orig.value;
      } else if (orig.tagName === 'SELECT') {
        Array.from(target.options).forEach((opt, oi) => {
          if (orig.options[oi]?.selected) opt.setAttribute('selected', 'selected');
          else opt.removeAttribute('selected');
        });
      } else if (orig.type === 'checkbox' || orig.type === 'radio') {
        if (orig.checked) target.setAttribute('checked', 'checked');
        else target.removeAttribute('checked');
      } else {
        target.setAttribute('value', orig.value);
      }
    });

    return `<!DOCTYPE html>\n${clone.outerHTML}`;
  } catch {
    return null;
  }
}

export function readIframeFormValues(iframe) {
  try {
    const docObj = iframe?.contentDocument;
    if (!docObj) return null;
    const values = {};
    const fields = docObj.querySelectorAll('input, textarea, select');
    fields.forEach((f, idx) => {
      if (f.type === 'button' || f.type === 'submit' || f.type === 'file') return;
      const key = f.id ? `id:${f.id}` : f.name ? `name:${f.name}:${idx}` : `idx:${idx}`;
      if (f.type === 'checkbox' || f.type === 'radio') {
        values[key] = { t: 'c', v: Boolean(f.checked) };
      } else {
        values[key] = { t: 'v', v: String(f.value ?? '') };
      }
    });
    return values;
  } catch {
    return null;
  }
}

export function applyIframeFormValues(iframe, values) {
  if (!values || typeof values !== 'object') return false;
  try {
    const docObj = iframe?.contentDocument;
    if (!docObj) return false;
    let restored = 0;
    const fields = docObj.querySelectorAll('input, textarea, select');
    fields.forEach((f, idx) => {
      if (f.type === 'button' || f.type === 'submit' || f.type === 'file') return;
      const key = f.id ? `id:${f.id}` : f.name ? `name:${f.name}:${idx}` : `idx:${idx}`;
      const saved = values[key];
      if (!saved) return;
      if (saved.t === 'c' && (f.type === 'checkbox' || f.type === 'radio')) {
        if (f.checked !== Boolean(saved.v)) {
          f.checked = Boolean(saved.v);
          f.dispatchEvent(new Event('change', { bubbles: true }));
          restored += 1;
        }
      } else if (saved.t === 'v' && f.type !== 'checkbox' && f.type !== 'radio') {
        if (String(f.value ?? '') !== String(saved.v ?? '')) {
          f.value = String(saved.v ?? '');
          f.dispatchEvent(new Event('input', { bubbles: true }));
          f.dispatchEvent(new Event('change', { bubbles: true }));
          restored += 1;
        }
      }
    });
    return restored > 0;
  } catch {
    return false;
  }
}

export function buildLinkShortcutHtml(title, url) {
  const safeUrl = escapeHtml(url);
  const safeTitle = escapeHtml(title);
  return `<!DOCTYPE html><html lang="km"><head><meta charset="utf-8"><title>${safeTitle}</title></head><body style="font-family:'Noto Sans Khmer',sans-serif;padding:28px;line-height:1.7"><h1>${safeTitle}</h1><p><a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a></p></body></html>`;
}

export function buildDefaultNoteHtml(title = 'កំណត់ត្រាថ្មី', schoolName = '', academicYear = '២០២៥-២០២៦') {
  const safeTitle = escapeHtml(title);
  const safeSchool = escapeHtml(schoolName || 'សាលាបឋមសិក្សា ................................');
  const safeYear = escapeHtml(academicYear || '២០២៥-២០២៦');
  const today = new Date();
  const dateStr = `${pad2(today.getDate())}/${pad2(today.getMonth() + 1)}/${today.getFullYear()}`;
  return `<!DOCTYPE html>
<html lang="km">
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>
  body { font-family: 'Noto Sans Khmer', 'Battambang', sans-serif; margin: 28px; color: #1b2440; line-height: 1.75; }
  h1 { font-size: 18px; text-align: center; margin: 8px 0 4px; }
  .sub { text-align: center; font-size: 12px; color: #475569; margin-bottom: 18px; }
  table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; }
  th { background: #f1f5f9; }
  @media print { body { margin: 14mm; } }
</style>
</head>
<body>
  <h1>${safeTitle}</h1>
  <div class="sub">${safeSchool} • ឆ្នាំសិក្សា ${safeYear} • ថ្ងៃទី ${dateStr}</div>
  <p>សរសេរខ្លឹមសារកំណត់ត្រា ឬចំណុចផ្ទៀងផ្ទាត់នៅទីនេះ...</p>
</body>
</html>`;
}

export function wrapNoteBodyAsHtml(title, bodyHtmlOrText) {
  const trimmed = String(bodyHtmlOrText || '').trim();
  if (/^<!DOCTYPE\s+html|^<html[\s>]/i.test(trimmed)) {
    return sanitizeClientHtmlForPreview(trimmed);
  }
  const safeTitle = escapeHtml(title || 'កំណត់ត្រា');
  const cleanedBody = sanitizeClientHtmlForPreview(trimmed);
  return `<!DOCTYPE html>
<html lang="km">
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>
  body { font-family: 'Noto Sans Khmer', 'Battambang', sans-serif; margin: 28px; color: #1b2440; line-height: 1.75; }
  h1 { font-size: 18px; margin-bottom: 12px; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; }
  th, td { border: 1px solid #cbd5e1; padding: 7px; }
  th { background: #f1f5f9; }
  @media print { body { margin: 14mm; } }
</style>
</head>
<body>
  <h1>${safeTitle}</h1>
  <div>${cleanedBody}</div>
</body>
</html>`;
}

export function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'document.html';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(String(text));
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = String(text);
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}

let toastTimer = null;

export function showToast(message, type = '', linkUrl = '', linkText = '') {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = '';
  toast.className = `toast${type ? ` ${type}` : ''}`;
  toast.appendChild(document.createTextNode(String(message)));
  if (linkUrl && isSafeHttpUrl(linkUrl)) {
    toast.appendChild(
      el('a', { href: linkUrl, target: '_blank', rel: 'noopener noreferrer', text: linkText || 'បើក' }),
    );
  }
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, type === 'err' ? 6000 : 3200);
}
