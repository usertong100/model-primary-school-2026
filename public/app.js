// Main application orchestrator: evaluation flow, ថតផ្ទុកឯកសារ archive, report dashboard,
// indicator document page, ZIP export, and auto-save across all areas.

import {
  BUILTIN_DOCS_BY_KEY,
  FORMAT_MIME_MAP,
  LEGACY_STORAGE_KEY,
  LOCAL_STORAGE_KEY,
  MAX_FILE_BYTES,
  SAVE_DEBOUNCE_MS,
  STANDARD_FOLDERS,
  buildLinkShortcutHtml,
  clamp,
  copyTextToClipboard,
  detectFormatFromName,
  el,
  formatBytes,
  getDocActivity,
  getDocStandardIndex,
  isSafeHttpUrl,
  loadAiDraft,
  loadBuiltinActivity,
  loadLocalWorkspace,
  loadUiState,
  makeIndicatorKey,
  matchesFormatFilter,
  recordBuiltinOpened,
  sanitizeZipFileName,
  saveAiDraft,
  saveLocalWorkspace,
  saveUiState,
  showToast,
  stripProxyScript,
  toLatinDigits,
  triggerBlobDownload,
} from './utils.js';

import {
  batchCreateEvaluations,
  createFolder,
  createLinkDocument,
  createPayloadDocument,
  deleteDocuments,
  deleteFolder,
  fetchPayload,
  getCurrentUser,
  initFirebase,
  isAuthReady,
  markAuthUnavailable,
  markDocumentOpened,
  saveEvaluation,
  signInWithGoogle,
  signOutUser,
  surfaceErrorToUser,
  syncAllFromFirestore,
  updateDocumentMetadata,
  updateDocumentWithPayload,
  updateWorkspace,
  upsertDraftDocument,
} from './firebase-store.js';

import {
  clearProgress,
  closeModal,
  openDocumentViewer,
  openEditDocumentModal,
  setProgress,
} from './modals.js';

import {
  isDocEdited,
  renderAiAssistantCard,
  renderArchiveView,
  renderDocCard,
} from './archive-view.js';

// --- Application State ---
const savedUi = loadUiState();
let D = { S: [] };
let all = [];
const indicatorByKey = new Map();

let st = {};
let workspace = loadLocalWorkspace();
let workspaceSaveTimer = null;
let workspaceSaveState = ''; // '', 'saving', 'saved', 'local'

const savedEvalKeys = new Set();
const lastSavedEvalSig = new Map();
const evalTimers = new Map();
const pendingEvalItems = new Map();

let savedDocs = [];
let customFolders = [];
const payloadCache = new Map();
let builtinActivity = loadBuiltinActivity();

// Indicator doc page state
const selectedDocIds = new Set();
let confirmDeleteId = null;
let confirmBulkDelete = false;
let docFilter = 'all';
let addTab = 'upload';

// Archive tab state
const archiveSelectedIds = new Set();
const archiveState = {
  activeFolder: typeof savedUi.activeFolder === 'string' ? savedUi.activeFolder : 'all',
  statusFilter: ['all', 'recent', 'edited', 'opened'].includes(savedUi.statusFilter) ? savedUi.statusFilter : 'all',
  searchQuery: '',
  compact: Boolean(savedUi.compact),
  openPanel: null, // null | 'newFolder' | 'dups' | 'add'
  addSubTab: 'upload', // 'upload' | 'link' | 'ai'
  aiIndicatorKey: 's1_general',
  confirmDeleteId: null,
  confirmDeleteFolderId: null,
  confirmBulkDelete: false,
};

// AI panel state cache
const aiStateByKey = new Map();
let aiBusy = false;

let tab = ['a', 'f', 'r'].includes(savedUi.tab) ? savedUi.tab : 'a';
let step = Number.isInteger(savedUi.step) && savedUi.step >= 0 && savedUi.step <= 4 ? savedUi.step : 0;
let activeDocIndex = null;
let saveMsg = '';
let totals = [0, 0];

// --- Local Storage Mirror for Evaluations ---
function loadLocalEvaluations() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
    const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      const migrated = {};
      if (legacy && typeof legacy === 'object') {
        const s1 = D.S[0]?.items || [];
        for (const it of s1) {
          if (legacy[it.id] && typeof legacy[it.id] === 'object') {
            migrated[it.key] = legacy[it.id];
          }
        }
      }
      return migrated;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function saveLocalEvaluations(data) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

// --- Scoring Logic (preserved verbatim) ---
const pass = (o, v, x) => (o === '≤' ? v <= x : o === '≥' ? v >= x : o === '<' ? v < x : o === '>' ? v > x : v === x);

function calc(it) {
  const s = st[it.key] || {};
  if (it.k === 's') {
    if (it.cum) {
      const n = (Array.isArray(s.c) ? s.c : []).filter(Boolean).length;
      return n ? { sc: n, n } : null;
    }
    const r = Number(s.r);
    return r >= 1 && r <= 5 ? { sc: r } : null;
  }
  const v = parseFloat(s.v);
  if (Number.isNaN(v) || s.v === '' || s.v === undefined || s.v === null) return null;
  if (it.k === 'p' && (v > 100 || v < 0)) return { bad: 1 };
  for (const i of it.d === 'up' ? [4, 3, 2, 1, 0] : [0, 1, 2, 3, 4]) {
    if (pass(it.c[i][0], v, it.c[i][1])) return { sc: i + 1 };
  }
  return { sc: it.d === 'up' ? 1 : 5 };
}

function getScore(it) {
  const r = calc(it);
  return r && r.sc ? r.sc : 0;
}

function badgeInfo(it) {
  const r = calc(it);
  if (!r) return ['មិនទាន់បញ្ចូល', true];
  if (r.bad) return ['ភាគរយត្រូវ ០–១០០', true];
  if (it.k === 's') {
    return [it.cum ? `បានយក ${r.n}/5 (${r.sc}/5)` : `ជម្រើស ${r.sc} (${r.sc}/5)`, false];
  }
  return [`ស្វ័យប្រវត្តិ៖ ${toLatinDigits(it.lv[r.sc - 1])} (${r.sc}/5)`, false];
}

function buildEvaluationFields(it, rawEntry) {
  const checks = Array.isArray(rawEntry?.c) && rawEntry.c.length > 0
    ? [0, 1, 2, 3, 4].map((i) => Boolean(rawEntry.c[i]))
    : [];
  const choiceRaw = Number(rawEntry?.r);
  const choice = Number.isInteger(choiceRaw) && choiceRaw >= 1 && choiceRaw <= 5 ? choiceRaw : 0;
  return {
    value: clamp(rawEntry?.v ?? '', 40),
    numerator: clamp(rawEntry?.a ?? '', 40),
    denominator: clamp(rawEntry?.b ?? '', 40),
    checks,
    choice,
    score: getScore(it),
  };
}

// --- Evaluation Auto-Save (with Flush) ---
async function persistSingleEvaluation(it) {
  const user = getCurrentUser();
  if (!user) return;
  const fields = buildEvaluationFields(it, st[it.key]);
  const sig = JSON.stringify(fields);
  if (lastSavedEvalSig.get(it.key) === sig) {
    if (pendingEvalItems.size === 0) {
      saveMsg = '✓ រក្សាទុកក្នុង Firestore';
      paintBar();
    }
    return;
  }
  try {
    const exists = savedEvalKeys.has(it.key);
    await saveEvaluation(user.uid, it, fields, exists);
    savedEvalKeys.add(it.key);
    lastSavedEvalSig.set(it.key, sig);
    if (pendingEvalItems.size === 0) {
      saveMsg = '✓ រក្សាទុកក្នុង Firestore';
    }
  } catch (err) {
    saveMsg = '⚠ រក្សាទុក Firestore មិនបាន';
    surfaceErrorToUser(err, 'មិនអាចរក្សាទុកពិន្ទុទៅ Firestore បានទេ។');
  }
  paintBar();
}

function touchEvaluation(it) {
  st[it.key] = st[it.key] || {};
  saveLocalEvaluations(st);
  refreshScores();

  if (!getCurrentUser()) {
    saveMsg = '✓ រក្សាទុកក្នុងឧបករណ៍';
    paintBar();
    return;
  }

  saveMsg = 'កំពុងរក្សាទុក...';
  paintBar();
  pendingEvalItems.set(it.key, it);
  clearTimeout(evalTimers.get(it.key));
  evalTimers.set(
    it.key,
    setTimeout(async () => {
      evalTimers.delete(it.key);
      pendingEvalItems.delete(it.key);
      await persistSingleEvaluation(it);
    }, SAVE_DEBOUNCE_MS),
  );
}

async function flushPendingEvaluations() {
  const items = Array.from(pendingEvalItems.values());
  for (const t of evalTimers.values()) clearTimeout(t);
  evalTimers.clear();
  pendingEvalItems.clear();
  for (const it of items) {
    await persistSingleEvaluation(it);
  }
}

// --- Workspace (School Info) Auto-Save ---
function scheduleWorkspaceSave(schoolName, academicYear) {
  workspace = {
    schoolName: clamp(schoolName, 200),
    academicYear: clamp(academicYear, 30),
  };
  saveLocalWorkspace(workspace);
  const pill = document.getElementById('ws-save-pill');

  if (!getCurrentUser()) {
    workspaceSaveState = 'local';
    if (pill) {
      pill.textContent = '✓ រក្សាទុកក្នុងឧបករណ៍';
      pill.className = 'save-pill';
    }
    return;
  }

  workspaceSaveState = 'saving';
  if (pill) {
    pill.textContent = 'កំពុងរក្សាទុកស្វ័យប្រវត្តិ...';
    pill.className = 'save-pill saving';
  }
  clearTimeout(workspaceSaveTimer);
  workspaceSaveTimer = setTimeout(async () => {
    const user = getCurrentUser();
    if (!user) return;
    try {
      await updateWorkspace(user.uid, workspace.schoolName, workspace.academicYear);
      workspaceSaveState = 'saved';
      const p = document.getElementById('ws-save-pill');
      if (p) {
        p.textContent = '✓ រក្សាទុកក្នុង Firestore';
        p.className = 'save-pill';
      }
    } catch (err) {
      surfaceErrorToUser(err, 'មិនអាចរក្សាទុកព័ត៌មានសាលាបានទេ។');
      const p = document.getElementById('ws-save-pill');
      if (p) {
        p.textContent = '⚠ រក្សាទុកមិនបាន';
        p.className = 'save-pill warn';
      }
    }
  }, 1000);
}

// --- Firestore Sync & Auth Handling ---
function sortSavedDocs() {
  savedDocs.sort((a, b) => getDocActivity(b, builtinActivity).latestAt - getDocActivity(a, builtinActivity).latestAt);
}

function sortCustomFolders() {
  customFolders.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

async function runFullSync(user, showSheet = false) {
  if (!user) return;
  try {
    await flushPendingEvaluations();
    const res = await syncAllFromFirestore(user, showSheet ? setProgress : null);

    // Preserve any unsaved local schoolName if remote is empty
    const localWs = loadLocalWorkspace();
    workspace = {
      schoolName: res.workspace.schoolName || localWs.schoolName || '',
      academicYear: res.workspace.academicYear || localWs.academicYear || '២០២៥-២០២៦',
    };
    saveLocalWorkspace(workspace);

    savedEvalKeys.clear();
    lastSavedEvalSig.clear();
    for (const k of res.evaluations.keys) savedEvalKeys.add(k);

    const localMap = loadLocalEvaluations();
    const toMigrate = [];
    st = { ...res.evaluations.map };
    for (const it of all) {
      if (savedEvalKeys.has(it.key)) {
        lastSavedEvalSig.set(it.key, JSON.stringify(buildEvaluationFields(it, st[it.key])));
      } else if (localMap[it.key]) {
        st[it.key] = localMap[it.key];
        const fields = buildEvaluationFields(it, st[it.key]);
        if (fields.value || fields.numerator || fields.denominator || fields.checks.some(Boolean) || fields.choice) {
          toMigrate.push({ it, fields });
        }
      }
    }

    if (toMigrate.length > 0) {
      await batchCreateEvaluations(user.uid, toMigrate);
      for (const { it, fields } of toMigrate) {
        savedEvalKeys.add(it.key);
        lastSavedEvalSig.set(it.key, JSON.stringify(fields));
      }
      showToast(`បានផ្ទេរពិន្ទុ ${toMigrate.length} សូចនាករទៅ Firestore!`, 'ok');
    }

    saveLocalEvaluations(st);
    customFolders = res.folders;
    sortCustomFolders();
    savedDocs = res.documents;
    sortSavedDocs();

    // Reset activeFolder if it pointed to a deleted custom folder
    if (
      archiveState.activeFolder !== 'all'
      && archiveState.activeFolder !== 'general'
      && !/^std_[1-5]$/.test(archiveState.activeFolder)
      && !customFolders.some((f) => f.id === archiveState.activeFolder)
    ) {
      archiveState.activeFolder = 'all';
    }

    saveMsg = '✓ ភ្ជាប់ Firestore រួចរាល់';
    if (showSheet) {
      clearProgress(650);
      showToast(`សមកាលរួចរាល់ (${savedDocs.length} ឯកសារ)`, 'ok');
    }
  } catch (err) {
    clearProgress();
    saveMsg = '⚠ មិនអាចផ្ទុកពី Firestore';
    surfaceErrorToUser(err, 'មិនអាចផ្ទុកទិន្នន័យពី Firestore បានទេ។');
  }
  render(false);
}

async function handleUserChanged(user) {
  savedDocs = [];
  customFolders = [];
  payloadCache.clear();
  savedEvalKeys.clear();
  lastSavedEvalSig.clear();
  selectedDocIds.clear();
  archiveSelectedIds.clear();
  confirmDeleteId = null;
  confirmBulkDelete = false;
  archiveState.confirmDeleteId = null;
  archiveState.confirmDeleteFolderId = null;
  renderAuthSlot();

  if (user) {
    saveMsg = 'កំពុងភ្ជាប់ Firestore...';
    paintBar();
    await runFullSync(user, false);
  } else {
    workspace = loadLocalWorkspace();
    st = loadLocalEvaluations();
    saveMsg = 'រក្សាទុកក្នុងឧបករណ៍ (ចូល Google ដើម្បីរក្សាទុក Firestore)';
    render(false);
  }
}

// --- Document Operations (wrapped with UI feedback) ---
function upsertLocalDoc(record, payload = null) {
  if (!record) return;
  const idx = savedDocs.findIndex((d) => d.id === record.id);
  if (idx >= 0) savedDocs[idx] = record;
  else savedDocs.unshift(record);
  sortSavedDocs();
  if (payload) payloadCache.set(record.id, payload);
}

async function doGetPayload(docItem) {
  const user = getCurrentUser();
  if (!user || !docItem.hasPayload) return null;
  try {
    const p = await fetchPayload(user.uid, docItem.id, payloadCache);
    if (!p) showToast('រកមិនឃើញមាតិកាឯកសារទេ។', 'err');
    return p;
  } catch (err) {
    surfaceErrorToUser(err, 'មិនអាចទាញមាតិកាឯកសារពី Firestore បានទេ។');
    return null;
  }
}

async function doCreateLink(params) {
  const user = getCurrentUser();
  if (!user) {
    showToast('សូមចូលគណនី Google ជាមុនសិន។', 'err');
    return null;
  }
  try {
    const created = await createLinkDocument(user.uid, params);
    if (created) {
      upsertLocalDoc(created);
      showToast('បានភ្ជាប់តំណចូល Firestore!', 'ok');
      render(false);
    }
    return created;
  } catch (err) {
    showToast(err?.userFacing ? err.message : 'មិនអាចរក្សាទុកតំណបានទេ។', 'err');
    if (!err?.userFacing) surfaceErrorToUser(err);
    return null;
  }
}

async function doCreatePayload(params, silent = false) {
  const user = getCurrentUser();
  if (!user) {
    if (!silent) showToast('សូមចូលគណនី Google ជាមុនសិន។', 'err');
    return null;
  }
  try {
    const res = await createPayloadDocument(user.uid, params);
    if (res?.record) {
      upsertLocalDoc(res.record, res.payload);
      if (!silent) showToast('បានរក្សាទុកឯកសារចូល Firestore!', 'ok');
      return res.record;
    }
    return null;
  } catch (err) {
    if (err?.userFacing) showToast(err.message, 'err');
    else surfaceErrorToUser(err, 'មិនអាចរក្សាទុកឯកសារទៅ Firestore បានទេ។');
    return null;
  }
}

async function doUpdateDocMeta(docItem, patch) {
  const user = getCurrentUser();
  if (!user) return null;
  try {
    const updated = await updateDocumentMetadata(user.uid, docItem, patch);
    if (updated) {
      updated._wasEdited = true;
      upsertLocalDoc(updated);
      render(false);
    }
    return updated;
  } catch (err) {
    if (err?.userFacing) showToast(err.message, 'err');
    else surfaceErrorToUser(err, 'មិនអាចកែសម្រួលឯកសារបានទេ។');
    return null;
  }
}

async function doUpdateDocWithPayload(docItem, patch) {
  const user = getCurrentUser();
  if (!user) return null;
  try {
    const res = await updateDocumentWithPayload(user.uid, docItem, patch);
    if (res?.record) {
      res.record._wasEdited = true;
      upsertLocalDoc(res.record, res.payload);
      render(false);
      return res.record;
    }
    return null;
  } catch (err) {
    if (err?.userFacing) showToast(err.message, 'err');
    else surfaceErrorToUser(err, 'មិនអាចរក្សាទុកមាតិកាបានទេ។');
    return null;
  }
}

async function doSaveReportDraft(builtinDoc, liveHtml) {
  const user = getCurrentUser();
  if (!user || !builtinDoc.draftId) return false;
  const existing = savedDocs.find((d) => d.id === builtinDoc.draftId) || null;
  const stamp = new Date().toLocaleDateString('km-KH');
  try {
    const res = await upsertDraftDocument(user.uid, existing, {
      draftId: builtinDoc.draftId,
      indicatorKey: builtinDoc.indicatorKey,
      standardIndex: builtinDoc.standardIndex,
      folderId: builtinDoc.folderId || 'std_1',
      title: `${builtinDoc.title} (ព្រាង)`,
      fileName: builtinDoc.fileName,
      htmlContent: liveHtml,
      summary: `រក្សាទុកស្វ័យប្រវត្តិចុងក្រោយ (${stamp})`,
    });
    if (res?.record) {
      res.record._wasEdited = true;
      upsertLocalDoc(res.record, res.payload);
      render(false);
      return true;
    }
    return false;
  } catch (err) {
    surfaceErrorToUser(err, 'មិនអាចរក្សាទុកព្រាងទៅ Firestore បានទេ។');
    return false;
  }
}

async function doSaveReportSnapshot(builtinDoc, liveHtml, indicatorKey) {
  const stamp = new Date().toISOString().slice(0, 10);
  const saved = await doCreatePayload({
    indicatorKey: indicatorKey || builtinDoc.indicatorKey,
    standardIndex: 0,
    folderId: 'std_1',
    title: `${builtinDoc.title} (${stamp})`,
    fileName: builtinDoc.fileName,
    kind: 'html',
    format: 'html',
    mimeType: 'text/html',
    encoding: 'utf8',
    htmlContent: liveHtml,
    summary: `រក្សាទុកច្បាប់ថ្មីពីទម្រង់ដើមនៅថ្ងៃទី ${stamp}`,
  });
  if (saved) render(false);
}

async function doUploadFiles(fileList, target, titleOverride = '') {
  const user = getCurrentUser();
  if (!user) {
    showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីបង្ហោះឯកសារ។', 'err');
    return;
  }
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const showBar = files.length > 1;
  let uploaded = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (showBar) {
      setProgress({
        title: 'កំពុងបញ្ចូលឯកសារទៅ Firestore...',
        pct: Math.round(((i) / files.length) * 100),
        detail: `កំពុងផ្ទុក ${file.name} (${i + 1}/${files.length})`,
        right: `${i + 1}/${files.length}`,
      });
    }
    const format = detectFormatFromName(file.name, file.type);
    const mimeType = file.type || FORMAT_MIME_MAP[format] || 'application/octet-stream';
    const title = files.length === 1 && titleOverride ? titleOverride : file.name;
    const isText = format === 'html' || format === 'txt' || format === 'csv';

    if (file.size > MAX_FILE_BYTES) {
      showToast(`${file.name} (${formatBytes(file.size)}) ធំជាង ${formatBytes(MAX_FILE_BYTES)}។ សូមប្រើផ្ទាំង "ភ្ជាប់តំណ" ជំនួស។`, 'err');
      continue;
    }

    let created = null;
    if (isText) {
      const text = await file.text();
      created = await doCreatePayload({
        indicatorKey: target.indicatorKey,
        standardIndex: target.standardIndex,
        folderId: target.folderId,
        title,
        fileName: file.name,
        kind: format === 'html' ? 'html' : 'file',
        format,
        mimeType,
        encoding: 'utf8',
        htmlContent: text,
        summary: `ឯកសារបង្ហោះផ្ទាល់ (${formatBytes(file.size)})`,
      }, true);
    } else {
      const buf = await file.arrayBuffer();
      created = await doCreatePayload({
        indicatorKey: target.indicatorKey,
        standardIndex: target.standardIndex,
        folderId: target.folderId,
        title,
        fileName: file.name,
        kind: 'file',
        format,
        mimeType,
        encoding: 'bytes',
        uint8Array: new Uint8Array(buf),
        summary: `ឯកសារបង្ហោះផ្ទាល់ (${formatBytes(file.size)})`,
      }, true);
    }
    if (created) uploaded += 1;
  }

  if (showBar) {
    setProgress({
      title: 'កំពុងបញ្ចូលឯកសារទៅ Firestore...',
      pct: 100,
      detail: `បានបញ្ចូល ${uploaded}/${files.length} ឯកសារ`,
      right: 'រួចរាល់',
    });
    clearProgress(550);
  }
  if (uploaded > 0) {
    showToast(`បានបញ្ចូលឯកសារ ${uploaded} ចូល Firestore!`, 'ok');
    render(false);
  }
}

async function doDeleteDocs(items) {
  const user = getCurrentUser();
  if (!user) return;
  try {
    const removedIds = await deleteDocuments(user.uid, items);
    if (removedIds.length > 0) {
      const removed = new Set(removedIds);
      savedDocs = savedDocs.filter((d) => !removed.has(d.id));
      for (const id of removed) {
        payloadCache.delete(id);
        selectedDocIds.delete(id);
        archiveSelectedIds.delete(id);
      }
      confirmDeleteId = null;
      confirmBulkDelete = false;
      archiveState.confirmDeleteId = null;
      archiveState.confirmBulkDelete = false;
      showToast(`បានលុបឯកសារ ${removedIds.length} ពី Firestore។`, 'ok');
      render(false);
    }
  } catch (err) {
    surfaceErrorToUser(err, 'មិនអាចលុបឯកសារបានទេ។');
  }
}

async function doCreateFolder(params) {
  const user = getCurrentUser();
  if (!user) {
    showToast('សូមចូលគណនី Google ជាមុនសិន។', 'err');
    return false;
  }
  try {
    const created = await createFolder(user.uid, params);
    if (created) {
      customFolders.push(created);
      sortCustomFolders();
      archiveState.activeFolder = created.id;
      showToast(`បានបង្កើតថត «${created.name}»!`, 'ok');
      return true;
    }
    return false;
  } catch (err) {
    if (err?.message && !err.message.startsWith('{')) showToast(err.message, 'err');
    else surfaceErrorToUser(err, 'មិនអាចបង្កើតថតថ្មីបានទេ។');
    return false;
  }
}

async function doDeleteFolder(folder) {
  const user = getCurrentUser();
  if (!user || !folder) return;
  try {
    await deleteFolder(user.uid, folder.id);
    customFolders = customFolders.filter((f) => f.id !== folder.id);
    showToast(`បានលុបថត «${folder.name}» (ឯកសារខាងក្នុងនៅរក្សាទុកក្នុងស្តង់ដារបស់វា)។`, 'ok');
  } catch (err) {
    surfaceErrorToUser(err, 'មិនអាចលុបថតបានទេ។');
  }
}

function handleRecordOpened(docItem) {
  if (!docItem) return;
  if (docItem.builtin) {
    builtinActivity = recordBuiltinOpened(docItem.id);
    render(false);
    return;
  }
  const now = Date.now();
  docItem._localOpenedAt = now;
  docItem.openCount = Number(docItem.openCount || 0) + 1;
  sortSavedDocs();
  render(false);
  const user = getCurrentUser();
  if (user) {
    markDocumentOpened(user.uid, docItem);
  }
}

// --- Download, Copy Link, Print & ZIP Export ---
async function resolveDocBlob(docItem) {
  if (docItem.builtin) {
    const resp = await fetch(docItem.src);
    if (!resp.ok) throw new Error('Download failed');
    if (docItem.format === 'html') {
      const text = stripProxyScript(await resp.text());
      return { blob: new Blob([text], { type: 'text/html;charset=utf-8' }), name: docItem.fileName };
    }
    return { blob: await resp.blob(), name: docItem.fileName };
  }
  if (docItem.kind === 'link') {
    if (!isSafeHttpUrl(docItem.url)) return null;
    const html = buildLinkShortcutHtml(docItem.title, docItem.url);
    return {
      blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
      name: `${sanitizeZipFileName(docItem.title, 'link').slice(0, 80)}.html`,
    };
  }
  const payload = await doGetPayload(docItem);
  if (!payload) return null;
  if (payload.encoding === 'utf8') {
    const outName = docItem.fileName.toLowerCase().endsWith('.html') || docItem.format !== 'html'
      ? docItem.fileName
      : `${docItem.fileName}.html`;
    return { blob: new Blob([payload.htmlContent], { type: `${docItem.mimeType};charset=utf-8` }), name: outName };
  }
  if (payload.bytes) {
    return { blob: new Blob([payload.bytes], { type: docItem.mimeType }), name: docItem.fileName };
  }
  return null;
}

async function downloadDocumentItem(docItem) {
  try {
    const resolved = await resolveDocBlob(docItem);
    if (!resolved) return;
    triggerBlobDownload(resolved.blob, resolved.name);
  } catch {
    showToast('មិនអាចទាញយកឯកសារបានទេ។', 'err');
  }
}

async function downloadDocsAsZip(docs, zipBaseName) {
  if (!docs || docs.length === 0) return;
  const JSZipCtor = window.JSZip;
  if (typeof JSZipCtor !== 'function') {
    showToast('កំពុងផ្ទុកម៉ាស៊ីនបង្ហាប់ ZIP សូមព្យាយាមម្តងទៀតបន្តិចទៀត។', 'err');
    return;
  }
  const zip = new JSZipCtor();
  const usedPaths = new Set();
  const customMap = new Map(customFolders.map((f) => [f.id, f]));
  let added = 0;

  try {
    for (let i = 0; i < docs.length; i++) {
      const d = docs[i];
      setProgress({
        title: 'កំពុងរៀបចំឯកសារជា ZIP...',
        pct: Math.round((i / docs.length) * 85),
        detail: `កំពុងទាញ ${d.title}`,
        right: `${i + 1}/${docs.length}`,
      });
      let resolved = null;
      try {
        resolved = await resolveDocBlob(d);
      } catch {
        continue;
      }
      if (!resolved) continue;

      const si = getDocStandardIndex(d);
      const cf = customMap.get(d.folderId);
      const subDir = cf
        ? sanitizeZipFileName(cf.name, 'folder')
        : si >= 0
          ? sanitizeZipFileName(STANDARD_FOLDERS[si].title, `std_${si + 1}`)
          : 'ទូទៅ';
      let fileName = sanitizeZipFileName(resolved.name, `file_${i + 1}`);
      let fullPath = `${subDir}/${fileName}`;
      let suffix = 2;
      while (usedPaths.has(fullPath.toLowerCase())) {
        const dot = fileName.lastIndexOf('.');
        fullPath = dot > 0
          ? `${subDir}/${fileName.slice(0, dot)} (${suffix})${fileName.slice(dot)}`
          : `${subDir}/${fileName} (${suffix})`;
        suffix += 1;
      }
      usedPaths.add(fullPath.toLowerCase());
      zip.file(fullPath, resolved.blob);
      added += 1;
    }

    if (added === 0) {
      clearProgress();
      showToast('មិនមានឯកសារដែលអាចបញ្ចូលក្នុង ZIP បានទេ។', 'err');
      return;
    }

    setProgress({
      title: 'កំពុងបង្ហាប់ឯកសារ ZIP...',
      pct: 94,
      detail: `កំពុងបង្កើតឯកសារ ZIP (${added} ឯកសារ)...`,
      right: '94%',
    });

    const blob = await zip.generateAsync({ type: 'blob' });
    triggerBlobDownload(blob, `${sanitizeZipFileName(zipBaseName, 'documents')}.zip`);
    setProgress({
      title: 'ទាញយក ZIP រួចរាល់!',
      pct: 100,
      detail: `បានបញ្ចូល ${added} ឯកសារ`,
      right: 'រួចរាល់',
    });
    clearProgress(650);
  } catch (err) {
    clearProgress();
    console.error('ZIP export error:', err);
    showToast('មិនអាចបង្កើតឯកសារ ZIP បានទេ។', 'err');
  }
}

async function handleCopyLink(docItem) {
  let text = '';
  if (docItem.kind === 'link' && isSafeHttpUrl(docItem.url)) {
    text = docItem.url;
  } else if (docItem.builtin && docItem.src) {
    text = `${window.location.origin}${docItem.src}`;
  } else {
    text = `${docItem.title} (${docItem.fileName})`;
  }
  const ok = await copyTextToClipboard(text);
  showToast(ok ? (docItem.kind === 'link' || docItem.builtin ? 'បានចម្លងតំណ!' : 'បានចម្លងឈ្មោះឯកសារ!') : 'មិនអាចចម្លងបានទេ។', ok ? 'ok' : 'err');
}

function handlePrintDoc(docItem) {
  if (docItem.builtin || docItem.format === 'pdf') {
    openDocumentViewer(docItem, getModalCtx());
    showToast('សូមចុចប៊ូតុង "🖨 បោះពុម្ព" នៅខាងលើផ្ទាំងបើកមើល។');
    return;
  }
  if (docItem.format === 'html' || docItem.kind === 'link') {
    downloadDocumentItem(docItem);
    showToast('បានទាញយកឯកសារ HTML — សូមបើកដើម្បីបោះពុម្ព (Ctrl/Cmd+P)។');
    return;
  }
  openDocumentViewer(docItem, getModalCtx());
}

// --- Modal Context ---
function getModalCtx(indicatorKey = null) {
  return {
    indicatorKey,
    getUser: getCurrentUser,
    getWorkspace: () => workspace,
    getStandards: () => D.S,
    getFolders: () => customFolders,
    getPayload: doGetPayload,
    downloadDoc: downloadDocumentItem,
    onRecordOpened: handleRecordOpened,
    saveReportDraft: doSaveReportDraft,
    saveReportSnapshot: doSaveReportSnapshot,
    createNoteDoc: async (params) => {
      const created = await doCreatePayload({ ...params, kind: 'note', format: 'html', mimeType: 'text/html', encoding: 'utf8' }, true);
      if (created) render(false);
      return created;
    },
    updateDocMeta: doUpdateDocMeta,
    updateDocWithPayload: doUpdateDocWithPayload,
  };
}

// --- AI Assistant State & Actions ---
function getAiState(key, verificationItems = []) {
  if (!aiStateByKey.has(key)) {
    const saved = loadAiDraft(key) || {};
    aiStateByKey.set(key, {
      query: typeof saved.query === 'string' ? saved.query : '',
      siteFocus: ['all', 'moeys', 'plp', 'schools'].includes(saved.siteFocus) ? saved.siteFocus : 'all',
      docTemplate: ['report', 'checklist', 'minutes', 'letter'].includes(saved.docTemplate) ? saved.docTemplate : 'report',
      selectedVerifIdx: Array.isArray(saved.selectedVerifIdx) ? saved.selectedVerifIdx : verificationItems.map((_, i) => i),
      autoSave: saved.autoSave !== false,
      result: null,
      error: '',
      savedSourceUrls: new Set(),
      draftTitle: '',
      autoSavedDocId: null,
    });
  }
  return aiStateByKey.get(key);
}

let aiDraftSaveTimer = null;
function handleAiDraftChange(key, state) {
  clearTimeout(aiDraftSaveTimer);
  aiDraftSaveTimer = setTimeout(() => {
    saveAiDraft(key, {
      query: state.query,
      siteFocus: state.siteFocus,
      docTemplate: state.docTemplate,
      selectedVerifIdx: state.selectedVerifIdx,
      autoSave: state.autoSave,
    });
  }, 300);
}

async function handleRunAi(aiKey, mode, payload, saveTarget) {
  const user = getCurrentUser();
  if (!user) {
    showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីប្រើមុខងារ AI។', 'err');
    return;
  }
  if (aiBusy) return;
  const state = getAiState(aiKey, payload.verificationItems);
  aiBusy = true;
  state.error = '';
  state.autoSavedDocId = null;
  render(false);

  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/ai/documents', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        mode,
        standardName: payload.standardName || '',
        indicatorId: payload.indicatorId || '',
        indicatorName: payload.indicatorName || '',
        verificationItems: payload.verificationItems || [],
        selectedVerifications: payload.selectedVerifications || [],
        docTemplate: state.docTemplate || 'report',
        query: state.query || '',
        schoolName: workspace.schoolName,
        academicYear: workspace.academicYear,
        siteFocus: state.siteFocus || 'all',
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      state.error = data.error || 'មិនអាចដំណើរការ AI បានទេ។ សូមព្យាយាមម្តងទៀត។';
    } else {
      state.result = data;
      state.draftTitle = data.title || `ឯកសារផ្ទៀងផ្ទាត់ ${payload.indicatorId || ''}`.trim();
      state.savedSourceUrls = new Set();
      if (mode === 'generate' && state.autoSave !== false && data.html) {
        const saved = await doCreatePayload({
          ...saveTarget,
          title: clamp(state.draftTitle, 200),
          fileName: `${saveTarget.indicatorKey}-ai-report.html`,
          kind: 'ai_html',
          format: 'html',
          mimeType: 'text/html',
          encoding: 'utf8',
          htmlContent: data.html,
          summary: data.summary || '',
          sources: Array.isArray(data.sources) ? data.sources : [],
        }, true);
        if (saved) {
          state.autoSavedDocId = saved.id;
          showToast('AI បានផលិត និងរក្សាទុកស្វ័យប្រវត្តិចូល Firestore!', 'ok');
        } else {
          showToast('AI បានផលិតឯកសាររួចរាល់!', 'ok');
        }
      } else {
        showToast(mode === 'search' ? 'AI បានស្វែងរករួចរាល់!' : 'AI បានផលិតឯកសារ HTML រួចរាល់!', 'ok');
      }
    }
  } catch (err) {
    console.error('AI request failed:', err);
    state.error = 'មិនអាចភ្ជាប់ទៅម៉ាស៊ីនមេ AI បានទេ។ សូមពិនិត្យអ៊ីនធឺណិត។';
  } finally {
    aiBusy = false;
    render(false);
  }
}

async function handleSaveAiGenerated(aiKey, title, res, saveTarget) {
  const saved = await doCreatePayload({
    ...saveTarget,
    title: title || res.title || 'ឯកសារ AI',
    fileName: `${saveTarget.indicatorKey}-ai-report.html`,
    kind: 'ai_html',
    format: 'html',
    mimeType: 'text/html',
    encoding: 'utf8',
    htmlContent: res.html,
    summary: res.summary || '',
    sources: Array.isArray(res.sources) ? res.sources : [],
  });
  if (saved) {
    const state = aiStateByKey.get(aiKey);
    if (state) state.autoSavedDocId = saved.id;
    render(false);
  }
}

function handleDownloadAiGenerated(indicatorKey, res) {
  triggerBlobDownload(new Blob([res.html], { type: 'text/html;charset=utf-8' }), `${indicatorKey}-ai-report.html`);
}

async function handleSaveAiSource(aiKey, src, saveTarget) {
  const fmt = detectFormatFromName(src.url);
  const saved = await doCreateLink({
    ...saveTarget,
    title: src.title,
    url: src.url,
    format: fmt,
    summary: 'រកឃើញដោយ AI ពីគេហទំព័រ',
  });
  if (saved) {
    const state = aiStateByKey.get(aiKey);
    if (state) state.savedSourceUrls.add(src.url);
    render(false);
  }
}

// --- Rendering Helpers ---
function getDocsForIndicator(indicatorKey) {
  const builtins = BUILTIN_DOCS_BY_KEY[indicatorKey] || [];
  const userDocs = savedDocs.filter((d) => d.indicatorKey === indicatorKey);
  return [...builtins, ...userDocs];
}

function renderAuthSlot() {
  const slot = document.getElementById('auth-slot');
  if (!slot) return;
  slot.textContent = '';

  if (!isAuthReady()) {
    slot.appendChild(el('span', { class: 'note', style: { margin: 0 }, text: '...' }));
    return;
  }

  const user = getCurrentUser();
  if (user) {
    slot.appendChild(
      el('div', { class: 'auth-user', title: user.email || '' }, [
        el('span', { class: 'auth-dot' }),
        el('span', { text: user.displayName || user.email || 'Google' }),
      ]),
    );
    slot.appendChild(
      el('button', {
        type: 'button',
        class: 'auth-btn',
        text: 'ចាកចេញ',
        onclick: async () => {
          await flushPendingEvaluations();
          await signOutUser();
        },
      }),
    );
  } else {
    slot.appendChild(
      el('button', { type: 'button', class: 'auth-btn primary', text: 'ចូល Google', onclick: signInWithGoogle }),
    );
  }
}

function renderIndicatorCard(it) {
  const s = st[it.key] || {};
  const id = it.ix;
  const docsCount = getDocsForIndicator(it.key).length;

  const [bText, bNo] = badgeInfo(it);
  const badgeEl = el('div', { class: `badge${bNo ? ' no' : ''}`, id: `b${id}`, text: bText });

  const pvEl = el('div', { class: 'pn', id: `pv${id}`, hidden: true }, [
    el('ul', {}, (it.v || []).map((t) => el('li', { text: t }))),
  ]);

  const fbChildren = [el('b', { text: it.name })];
  if (it.k === 'p') {
    fbChildren.push(el('div', { class: 'fx', text: `${it.name.replace(/^ភាគរយ/, 'ចំនួន')} ÷ ចំនួនសរុប × 100` }));
    const recalcRatio = () => {
      const a = parseFloat(st[it.key].a);
      const b = parseFloat(st[it.key].b);
      if (b > 0 && a >= 0) {
        st[it.key].v = String(Math.round((a / b) * 1000) / 10);
        const vInput = document.querySelector(`[data-v="${id}"]`);
        if (vInput) vInput.value = st[it.key].v;
      }
      touchEvaluation(it);
    };
    fbChildren.push(
      el('div', { class: 'help' }, [
        el('div', {}, [
          el('label', { text: 'ភាគយក (ជំនួយគណនា)' }),
          el('input', {
            inputmode: 'decimal',
            value: s.a ?? '',
            oninput: (e) => {
              st[it.key] = st[it.key] || {};
              st[it.key].a = e.target.value;
              recalcRatio();
            },
          }),
        ]),
        el('div', {}, [
          el('label', { text: 'ភាគបែង' }),
          el('input', {
            inputmode: 'decimal',
            value: s.b ?? '',
            oninput: (e) => {
              st[it.key] = st[it.key] || {};
              st[it.key].b = e.target.value;
              recalcRatio();
            },
          }),
        ]),
      ]),
    );
  } else {
    const formulaText =
      it.k === 'n'
        ? 'បញ្ចូលចំនួនផ្ទាល់ ហើយប្រព័ន្ធប្រៀបធៀបនឹងកម្រិត ១–៥'
        : it.cum
          ? 'ពិន្ទុ = ចំនួនលក្ខខណ្ឌដែលបានគូសធីក (ឧ. 3 ធីក = 3 ពិន្ទុ)'
          : 'ពិន្ទុ = ជម្រើសដែលបានជ្រើស (១–៥)';
    fbChildren.push(el('div', { class: 'fx', text: formulaText }));
    if (it.k === 's') {
      fbChildren.push(
        el(
          'ul',
          { style: { margin: '8px 0 0', paddingLeft: '20px', fontSize: '12px' } },
          it.lv.map((t, i) => el('li', { text: `ពិន្ទុ ${i + 1}៖ ${t}` })),
        ),
      );
    }
  }
  const pcEl = el('div', { id: `pc${id}`, hidden: true }, [el('div', { class: 'fb' }, fbChildren)]);

  const btnV = el('button', {
    type: 'button',
    class: 'v',
    text: `មធ្យោបាយផ្ទៀងផ្ទាត់ (${(it.v || []).length})`,
    onclick: () => {
      const opening = pvEl.hidden;
      pvEl.hidden = !opening;
      pcEl.hidden = true;
      btnV.classList.toggle('on', opening);
      btnC.classList.remove('on');
    },
  });
  const btnC = el('button', {
    type: 'button',
    text: 'វិធីគណនា',
    onclick: () => {
      const opening = pcEl.hidden;
      pcEl.hidden = !opening;
      pvEl.hidden = true;
      btnC.classList.toggle('on', opening);
      btnV.classList.remove('on');
    },
  });
  const btnDoc = el('button', {
    type: 'button',
    class: 'w',
    onclick: () => {
      flushPendingEvaluations();
      activeDocIndex = id;
      selectedDocIds.clear();
      confirmDeleteId = null;
      confirmBulkDelete = false;
      docFilter = 'all';
      render(true);
    },
  }, [
    '↗ បើកទំព័រថ្មី (របាយការណ៍)',
    docsCount > 0 ? el('span', { class: 'cnt', text: String(docsCount) }) : null,
  ]);

  let answerEl;
  let warnEl = null;
  if (it.k === 's') {
    const ck = el('div', { class: `ck${it.cum ? '' : ' r'}` });
    it.cl.forEach((t, i) => {
      if (it.cum) {
        const checked = Boolean((s.c || [])[i]);
        const b = el('button', {
          type: 'button',
          class: checked ? 'on' : '',
          text: `${checked ? '☑' : '☐'} ${t}`,
          onclick: () => {
            st[it.key] = st[it.key] || {};
            st[it.key].c = Array.isArray(st[it.key].c) ? [...st[it.key].c] : [false, false, false, false, false];
            st[it.key].c[i] = !st[it.key].c[i];
            b.classList.toggle('on', st[it.key].c[i]);
            b.textContent = `${st[it.key].c[i] ? '☑' : '☐'} ${t}`;
            touchEvaluation(it);
          },
        });
        ck.appendChild(b);
      } else {
        const active = Number(s.r) === i + 1;
        const b = el('button', {
          type: 'button',
          class: active ? 'on' : '',
          text: `${i + 1}. ${t}`,
          onclick: () => {
            st[it.key] = st[it.key] || {};
            st[it.key].r = i + 1;
            ck.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
            b.classList.add('on');
            touchEvaluation(it);
          },
        });
        ck.appendChild(b);
      }
    });
    answerEl = ck;
  } else {
    const curScore = getScore(it);
    answerEl = el('div', { class: 'ans' }, [
      el('input', {
        class: 'in',
        inputmode: 'decimal',
        dataset: { v: id },
        value: s.v ?? '',
        oninput: (e) => {
          st[it.key] = st[it.key] || {};
          st[it.key].v = e.target.value;
          touchEvaluation(it);
        },
      }),
      el('span', { class: 'u', text: it.k === 'p' ? '%' : 'ចំនួន' }),
      ...it.lv.map((t, i) =>
        el('span', {
          class: `lv${i + 1 === curScore ? ' on' : ''}`,
          dataset: { lv: `${id}:${i}` },
          text: toLatinDigits(t),
        }),
      ),
    ]);
    warnEl = el('div', { class: 'warn-text', id: `w${id}` });
  }

  return el('div', { class: 'card' }, [
    it.g ? el('div', { class: 'g', text: it.g }) : null,
    el('div', { class: 'hd' }, [
      el('div', { class: 'nm' }, [el('i', { text: toLatinDigits(it.id) }), it.name]),
      badgeEl,
    ]),
    el('div', { class: 'bt' }, [btnV, btnC, btnDoc]),
    pvEl,
    pcEl,
    answerEl,
    warnEl,
  ]);
}

function renderDocumentPage(it) {
  const frag = document.createDocumentFragment();
  const user = getCurrentUser();
  const [bText, bNo] = badgeInfo(it);
  const allItems = getDocsForIndicator(it.key);
  const filteredItems = allItems.filter((d) => matchesFormatFilter(d, docFilter));
  const selectedFiltered = filteredItems.filter((d) => selectedDocIds.has(d.id));
  const selectedDeletable = selectedFiltered.filter((d) => !d.builtin);
  const allChecked = filteredItems.length > 0 && selectedFiltered.length === filteredItems.length;
  const customFolderById = new Map(customFolders.map((f) => [f.id, f]));
  const modalCtx = getModalCtx(it.key);
  const target = { indicatorKey: it.key, standardIndex: it.si, folderId: `std_${it.si + 1}` };

  // Sort with recently opened/edited first
  const enriched = filteredItems.map((docItem) => {
    const activity = getDocActivity(docItem, builtinActivity);
    const edited = isDocEdited(docItem, activity);
    return { doc: docItem, activity, edited, recent: activity.openedAt > 0 || edited };
  });
  enriched.sort((a, b) => {
    const aAct = Math.max(a.activity.openedAt, a.edited ? a.activity.editedAt : 0);
    const bAct = Math.max(b.activity.openedAt, b.edited ? b.activity.editedAt : 0);
    if (aAct !== bAct) return bAct - aAct;
    return b.activity.latestAt - a.activity.latestAt;
  });
  const latestDocId = enriched.find((e) => e.recent)?.doc.id || null;

  frag.appendChild(
    el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' } }, [
      el('button', {
        type: 'button',
        class: 'back',
        style: { marginBottom: 0 },
        text: '← ត្រឡប់ទៅវាយតម្លៃ',
        onclick: () => {
          activeDocIndex = null;
          render(true);
        },
      }),
      el('button', {
        type: 'button',
        class: 'btn',
        text: `📁 បើកក្នុងថត ${STANDARD_FOLDERS[it.si]?.title || ''}`,
        onclick: () => {
          archiveState.activeFolder = `std_${it.si + 1}`;
          tab = 'f';
          activeDocIndex = null;
          saveUiState({ tab, activeFolder: archiveState.activeFolder });
          render(true);
        },
      }),
      el('button', {
        type: 'button',
        class: 'btn',
        text: '📝 បង្កើតកំណត់ត្រា',
        onclick: () => openEditDocumentModal(null, modalCtx, target),
      }),
    ]),
  );

  // Header & verification criteria card
  frag.appendChild(
    el('div', { class: 'card' }, [
      el('div', { class: 'g', text: D.S[it.si]?.n || '' }),
      el('div', { class: 'hd' }, [
        el('div', { class: 'nm' }, [el('i', { text: toLatinDigits(it.id) }), it.name]),
        el('div', { class: `badge${bNo ? ' no' : ''}`, id: `b${it.ix}`, text: bText }),
      ]),
      el('h3', { style: { marginTop: '12px' }, text: 'មធ្យោបាយផ្ទៀងផ្ទាត់' }),
      el('div', { class: 'pn' }, [el('ul', {}, (it.v || []).map((t) => el('li', { text: t })))]),
    ]),
  );

  if (!user) {
    frag.appendChild(
      el('div', { class: 'notice-bar warn' }, [
        el('span', {
          text: 'អ្នកអាចបើកមើល និងទាញយកគំរូដើមបានភ្លាម។ សូមចូលគណនី Google ដើម្បីរក្សាទុកចូល Firestore បង្ហោះឯកសារ ភ្ជាប់តំណ និងប្រើ AI ស្វែងរក/ផលិតឯកសារ។',
        }),
        el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: 'ចូល Google', onclick: signInWithGoogle }),
      ]),
    );
  }

  // Document card grid
  const filterDefs = [
    ['all', `ទាំងអស់ (${allItems.length})`],
    ['html', 'HTML / AI / កំណត់ត្រា'],
    ['pdf', 'PDF'],
    ['word', 'Word'],
    ['excel', 'Excel'],
    ['link', 'តំណ (Link)'],
    ['other', 'រូបភាព/ផ្សេងៗ'],
  ];

  const toolbarRight = el('div', { class: 'doc-toolbar-right' });
  if (selectedFiltered.length > 0) {
    toolbarRight.appendChild(
      el('button', {
        type: 'button',
        class: 'btn btn-ok btn-sm',
        text: `⬇ ទាញយក ZIP (${selectedFiltered.length})`,
        onclick: () => downloadDocsAsZip(selectedFiltered, `indicator-${toLatinDigits(it.id)}`),
      }),
    );
    if (selectedDeletable.length > 0) {
      if (confirmBulkDelete) {
        toolbarRight.appendChild(
          el('button', {
            type: 'button',
            class: 'btn btn-danger btn-sm',
            text: `បញ្ជាក់លុប (${selectedDeletable.length})?`,
            onclick: () => doDeleteDocs(selectedDeletable),
          }),
        );
        toolbarRight.appendChild(
          el('button', {
            type: 'button',
            class: 'btn btn-sm',
            text: 'បោះបង់',
            onclick: () => {
              confirmBulkDelete = false;
              render(false);
            },
          }),
        );
      } else {
        toolbarRight.appendChild(
          el('button', {
            type: 'button',
            class: 'btn btn-danger btn-sm',
            text: `🗑 លុប (${selectedDeletable.length})`,
            onclick: () => {
              confirmBulkDelete = true;
              render(false);
            },
          }),
        );
      }
    }
  } else if (filteredItems.length > 0) {
    toolbarRight.appendChild(
      el('button', {
        type: 'button',
        class: 'btn btn-sm',
        text: '⬇ ទាញយកទាំងអស់ (ZIP)',
        onclick: () => downloadDocsAsZip(filteredItems, `indicator-${toLatinDigits(it.id)}`),
      }),
    );
  }

  let contentEl;
  if (enriched.length === 0) {
    contentEl = el('div', {
      class: 'empty-state',
      text: allItems.length === 0
        ? 'មិនទាន់មានឯកសារសម្រាប់សូចនាករនេះនៅឡើយទេ។ សូមបង្ហោះឯកសារ ភ្ជាប់តំណ ឬប្រើជំនួយការ AI ខាងក្រោមដើម្បីស្វែងរក និងផលិតឯកសារផ្ទៀងផ្ទាត់។'
        : 'គ្មានឯកសារត្រូវនឹងតម្រងនេះទេ។',
    });
  } else {
    contentEl = el(
      'div',
      { class: 'af-grid' },
      enriched.map((entry) =>
        renderDocCard(entry.doc, {
          activity: entry.activity,
          isLatest: entry.doc.id === latestDocId,
          isSelected: selectedDocIds.has(entry.doc.id),
          confirmDeleteId,
          standards: D.S,
          indicatorByKey,
          customFolderById,
          onToggleSelect: (docItem, checked) => {
            if (checked) selectedDocIds.add(docItem.id);
            else selectedDocIds.delete(docItem.id);
            confirmBulkDelete = false;
            render(false);
          },
          onView: (d) => openDocumentViewer(d, modalCtx),
          onEdit: (d) => openEditDocumentModal(d, modalCtx, target),
          onCopyLink: handleCopyLink,
          onPrint: handlePrintDoc,
          onDownload: downloadDocumentItem,
          onRequestDelete: (d) => {
            confirmDeleteId = d.id;
            render(false);
          },
          onConfirmDelete: (d) => doDeleteDocs([d]),
          onCancelDelete: () => {
            confirmDeleteId = null;
            render(false);
          },
        }),
      ),
    );
  }

  frag.appendChild(
    el('div', { class: 'card' }, [
      el('h2', { text: `ឯកសារ & របាយការណ៍ (${allItems.length})` }),
      el(
        'div',
        { class: 'filter-row' },
        filterDefs.map(([key, label]) =>
          el('button', {
            type: 'button',
            class: `filter-chip${docFilter === key ? ' on' : ''}`,
            text: label,
            onclick: () => {
              docFilter = key;
              selectedDocIds.clear();
              confirmBulkDelete = false;
              render(false);
            },
          }),
        ),
      ),
      filteredItems.length > 0
        ? el('div', { class: 'doc-toolbar' }, [
            el('div', { class: 'doc-toolbar-left' }, [
              el('label', { class: 'check-label' }, [
                el('input', {
                  type: 'checkbox',
                  checked: allChecked,
                  onchange: (e) => {
                    if (e.target.checked) filteredItems.forEach((d) => selectedDocIds.add(d.id));
                    else filteredItems.forEach((d) => selectedDocIds.delete(d.id));
                    confirmBulkDelete = false;
                    render(false);
                  },
                }),
                `ជ្រើសទាំងអស់ (${selectedFiltered.length}/${filteredItems.length})`,
              ]),
            ]),
            toolbarRight,
          ])
        : null,
      contentEl,
    ]),
  );

  // Add Document Card (Upload / Link)
  const addBody = el('div');
  if (addTab === 'upload') {
    const titleInput = el('input', {
      type: 'text',
      placeholder: 'ចំណងជើងផ្ទាល់ខ្លួន (ទុកទទេប្រើឈ្មោះឯកសារដើម)',
      maxlength: 200,
    });
    const fileInput = el('input', {
      type: 'file',
      multiple: true,
      accept: '.html,.htm,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,image/*',
      onchange: async (e) => {
        await doUploadFiles(e.target.files, target, titleInput.value.trim());
        e.target.value = '';
      },
    });
    const dropzone = el('div', {
      class: 'dropzone',
      ondragover: (e) => {
        e.preventDefault();
        dropzone.classList.add('drag');
      },
      ondragleave: () => dropzone.classList.remove('drag'),
      ondrop: async (e) => {
        e.preventDefault();
        dropzone.classList.remove('drag');
        await doUploadFiles(e.dataTransfer?.files, target, titleInput.value.trim());
      },
    }, [
      el('div', { style: { fontWeight: '700', fontSize: '13px' }, text: 'ជ្រើសរើស ឬអូសឯកសារមកដាក់ទីនេះ' }),
      el('div', { class: 'note', text: 'គាំទ្រ HTML, PDF, Word (.doc/.docx), Excel (.xls/.xlsx), CSV, TXT និងរូបភាព' }),
      fileInput,
    ]);
    addBody.appendChild(el('div', { style: { marginBottom: '8px' } }, [el('label', { text: 'ចំណងជើង (ស្រេចចិត្ត)' }), titleInput]));
    addBody.appendChild(dropzone);
    addBody.appendChild(
      el('p', {
        class: 'note',
        text: `ឯកសារទំហំ ≤ ${formatBytes(MAX_FILE_BYTES)} ត្រូវបានរក្សាទុកផ្ទាល់ក្នុង Firestore។ សម្រាប់ឯកសារធំជាងនេះ សូមផ្ទុកលើ Google Drive រួចប្រើផ្ទាំង "ភ្ជាប់តំណ (Link)"។`,
      }),
    );
  } else {
    const lTitle = el('input', { type: 'text', placeholder: 'ឧ. របាយការណ៍សិស្ស ២០២៦ (Google Drive)', maxlength: 200 });
    const lUrl = el('input', { type: 'url', placeholder: 'https://...', maxlength: 1000 });
    const lFmt = el('select', {}, [
      ['pdf', 'PDF (.pdf)'],
      ['docx', 'Word (.docx)'],
      ['doc', 'Word (.doc)'],
      ['xlsx', 'Excel (.xlsx)'],
      ['xls', 'Excel (.xls)'],
      ['html', 'HTML / គេហទំព័រ'],
      ['image', 'រូបភាព'],
      ['other', 'ផ្សេងៗ'],
    ].map(([v, t]) => el('option', { value: v, text: t })));
    const lNote = el('input', { type: 'text', placeholder: 'កំណត់ចំណាំខ្លី (ស្រេចចិត្ត)', maxlength: 600 });

    addBody.appendChild(
      el('form', {
        class: 'form-grid',
        onsubmit: async (e) => {
          e.preventDefault();
          const saved = await doCreateLink({
            ...target,
            title: lTitle.value,
            url: lUrl.value,
            format: lFmt.value,
            summary: lNote.value,
          });
          if (saved) {
            lTitle.value = '';
            lUrl.value = '';
            lNote.value = '';
          }
        },
      }, [
        el('div', {}, [el('label', { text: 'ចំណងជើងឯកសារ *' }), lTitle]),
        el('div', {}, [el('label', { text: 'ប្រភេទឯកសារ' }), lFmt]),
        el('div', { class: 'full' }, [el('label', { text: 'តំណ URL (https://...) *' }), lUrl]),
        el('div', { class: 'full' }, [el('label', { text: 'កំណត់ចំណាំ' }), lNote]),
        el('div', { class: 'full' }, [
          el('button', { type: 'submit', class: 'btn btn-primary', text: '+ រក្សាទុកតំណចូល Firestore' }),
        ]),
      ]),
    );
  }

  frag.appendChild(
    el('div', { class: 'card' }, [
      el('h2', { text: 'បន្ថែមឯកសារចូល Firestore' }),
      el('div', { class: 'sub-tabs' }, [
        el('button', {
          type: 'button',
          class: `sub-tab${addTab === 'upload' ? ' on' : ''}`,
          text: '⬆ បង្ហោះឯកសារ (PDF/Word/Excel/HTML)',
          onclick: () => {
            addTab = 'upload';
            render(false);
          },
        }),
        el('button', {
          type: 'button',
          class: `sub-tab${addTab === 'link' ? ' on' : ''}`,
          text: '🔗 ភ្ជាប់តំណ (Link URL)',
          onclick: () => {
            addTab = 'link';
            render(false);
          },
        }),
      ]),
      addBody,
    ]),
  );

  // Verification-means-focused AI Assistant Card
  const aiState = getAiState(it.key, it.v || []);
  frag.appendChild(
    renderAiAssistantCard({
      contextKey: it.key,
      standardName: D.S[it.si]?.n || '',
      indicatorId: toLatinDigits(it.id),
      indicatorName: it.name,
      verificationItems: it.v || [],
      aiState,
      aiBusy,
      isSignedIn: Boolean(user),
      onDraftChange: handleAiDraftChange,
      onRun: (mode, payload) => handleRunAi(it.key, mode, payload, target),
      onSaveGenerated: (title, res) => handleSaveAiGenerated(it.key, title, res, target),
      onDownloadGenerated: (res) => handleDownloadAiGenerated(it.key, res),
      onSaveSource: (src) => handleSaveAiSource(it.key, src, target),
    }),
  );

  return frag;
}

function renderReportTab() {
  const frag = document.createDocumentFragment();
  let sum = 0;
  const ss = D.S.map(() => [0, 0, 0]);
  for (const it of all) {
    const sc = getScore(it);
    sum += sc;
    if (sc) {
      ss[it.si][0] += sc;
      ss[it.si][1] += 1;
    }
    ss[it.si][2] += 5;
  }

  frag.appendChild(
    el('div', { class: 'card big' }, [
      el('b', { id: 'rt', text: String(sum) }),
      el('div', {}, ['/ 350 ពិន្ទុ · ', el('span', { id: 'rp', text: String(Math.round((sum / 350) * 100)) }), '%']),
      el('span', {
        class: `pill${sum >= 245 ? ' ok' : ''}`,
        id: 'rs',
        text: sum >= 245 ? '✔ ឈានដល់កម្រិតសាលាគំរូ (≥ 245)' : `មិនទាន់ដល់ 245 ពិន្ទុ (70%) · នៅខ្វះ ${245 - sum}`,
      }),
    ]),
  );

  // School info card with auto-save
  const sName = el('input', {
    type: 'text',
    value: workspace.schoolName,
    placeholder: 'ឧ. សាលាបឋមសិក្សា...',
    maxlength: 200,
    oninput: () => scheduleWorkspaceSave(sName.value, sYear.value),
  });
  const sYear = el('input', {
    type: 'text',
    value: workspace.academicYear,
    placeholder: '២០២៥-២០២៦',
    maxlength: 30,
    oninput: () => scheduleWorkspaceSave(sName.value, sYear.value),
  });
  const pillText = workspaceSaveState === 'saving'
    ? 'កំពុងរក្សាទុកស្វ័យប្រវត្តិ...'
    : workspaceSaveState === 'saved'
      ? '✓ រក្សាទុកក្នុង Firestore'
      : 'រក្សាទុកស្វ័យប្រវត្តិ';
  frag.appendChild(
    el('div', { class: 'card' }, [
      el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' } }, [
        el('h2', { style: { margin: 0 }, text: 'ព័ត៌មានសាលារៀន (ប្រើក្នុងរបាយការណ៍ AI & កំណត់ត្រា)' }),
        el('span', { id: 'ws-save-pill', class: `save-pill${workspaceSaveState === 'saving' ? ' saving' : ''}`, text: pillText }),
      ]),
      el('div', { class: 'form-grid' }, [
        el('div', {}, [el('label', { text: 'ឈ្មោះសាលា' }), sName]),
        el('div', {}, [el('label', { text: 'ឆ្នាំសិក្សា' }), sYear]),
      ]),
    ]),
  );

  // Per-standard breakdown (with quick link to each standard folder)
  frag.appendChild(
    el('div', { class: 'card' }, [
      el('h2', { text: 'តាមស្តង់ដា' }),
      ...D.S.map((s, i) => {
        const x = ss[i];
        const builtinCount = i === 0 ? 3 : 0;
        const userCount = savedDocs.filter((d) => getDocStandardIndex(d) === i || d.folderId === `std_${i + 1}`).length;
        return el('div', { class: 'sr' }, [
          el('div', { class: 'l' }, [
            el('span', { text: `ស្តង់ដាទី ${i + 1}` }),
            el('span', { text: `${x[0]} / ${x[2]}` }),
          ]),
          el('div', { class: 'b' }, [el('i', { style: { width: `${(x[0] / (x[2] || 1)) * 100}%` } })]),
          el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '3px', gap: '8px', flexWrap: 'wrap' } }, [
            el('small', { text: `បញ្ចូលរួច ${x[1]}/${s.items.length} • ឯកសារ ${builtinCount + userCount}` }),
            el('button', {
              type: 'button',
              class: 'btn btn-sm',
              text: `📁 បើកថត ${STANDARD_FOLDERS[i].title}`,
              onclick: () => {
                archiveState.activeFolder = `std_${i + 1}`;
                tab = 'f';
                saveUiState({ tab, activeFolder: archiveState.activeFolder });
                render(true);
              },
            }),
          ]),
        ]);
      }),
    ]),
  );

  // Needs improvement
  const weak = all.filter((it) => {
    const sc = getScore(it);
    return sc && sc <= 2;
  });
  frag.appendChild(
    el('div', { class: 'card' }, [
      el('h2', { text: 'ត្រូវកែលម្អ (ពិន្ទុ ១–២)' }),
      weak.length === 0
        ? el('span', { class: 'note', text: 'មិនទាន់មាន' })
        : el(
            'div',
            {},
            weak.map((it) =>
              el('button', {
                type: 'button',
                class: 'li',
                onclick: () => {
                  step = it.si;
                  tab = 'a';
                  activeDocIndex = null;
                  saveUiState({ tab, step });
                  render(true);
                },
              }, [
                el('span', { text: `${toLatinDigits(it.id)} ${it.name}` }),
                el('span', { text: `ស្តង់ដា ${it.si + 1}` }),
              ]),
            ),
          ),
    ]),
  );

  // Remaining indicators
  frag.appendChild(
    el('div', { class: 'card' }, [
      el('h2', { text: 'មិនទាន់បញ្ចូល' }),
      ...ss.map((x, i) =>
        el('div', { class: 'li' }, [
          el('span', { text: `ស្តង់ដាទី ${i + 1}` }),
          el('span', { text: `${D.S[i].items.length - x[1]} សូចនាករ` }),
        ]),
      ),
    ]),
  );

  frag.appendChild(el('p', { class: 'note', text: saveMsg || 'ទិន្នន័យរក្សាទុកស្វ័យប្រវត្តិរាល់ពេលបញ្ចូល' }));
  return frag;
}

function refreshScores() {
  let sum = 0;
  let done = 0;
  for (const it of all) {
    const r = calc(it);
    const sc = r && r.sc ? r.sc : 0;
    sum += sc;
    if (sc) done += 1;

    const bEl = document.getElementById(`b${it.ix}`);
    if (bEl) {
      const [t, n] = badgeInfo(it);
      bEl.textContent = t;
      bEl.className = `badge${n ? ' no' : ''}`;
    }
    document.querySelectorAll(`[data-lv^="${it.ix}:"]`).forEach((c) => {
      c.classList.toggle('on', Number(c.dataset.lv.split(':')[1]) + 1 === sc);
    });
    const wEl = document.getElementById(`w${it.ix}`);
    if (wEl) {
      wEl.textContent = r && r.bad ? 'ភាគរយត្រូវនៅចន្លោះ ០ ដល់ ១០០' : '';
    }
  }
  totals = [sum, done];
  paintBar();
}

function paintBar() {
  const bar = document.getElementById('bar');
  if (!bar) return;
  if (activeDocIndex !== null || tab !== 'a' || D.S.length === 0) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  bar.textContent = '';
  const [sum] = totals;

  bar.appendChild(
    el('button', {
      type: 'button',
      disabled: step === 0,
      text: 'ថយក្រោយ',
      onclick: () => {
        if (step > 0) {
          step -= 1;
          saveUiState({ step });
          render(true);
        }
      },
    }),
  );
  bar.appendChild(
    el('div', { class: 'mid' }, [
      `ជំហាន ${step + 1} / ${D.S.length}`,
      el('small', { text: `${sum}/350 · ${saveMsg || 'រក្សាទុកស្វ័យប្រវត្តិ'}` }),
    ]),
  );
  bar.appendChild(
    el('button', {
      type: 'button',
      class: 'nx',
      text: step === D.S.length - 1 ? 'របាយការណ៍' : 'បន្ទាប់',
      onclick: () => {
        if (step < D.S.length - 1) {
          step += 1;
          saveUiState({ step });
        } else {
          tab = 'r';
          saveUiState({ tab });
        }
        render(true);
      },
    }),
  );
}

function render(scrollTop = false) {
  document.querySelectorAll('#seg button').forEach((b) => {
    b.classList.toggle('on', b.dataset.t === tab && activeDocIndex === null);
  });

  const app = document.getElementById('app');
  if (!app) return;
  app.textContent = '';
  app.classList.toggle('doc-view', activeDocIndex !== null);
  app.classList.toggle('wide-view', activeDocIndex === null && tab === 'f');
  if (scrollTop) window.scrollTo(0, 0);

  if (D.S.length === 0) {
    app.appendChild(el('div', { class: 'card loading-card', text: 'កំពុងផ្ទុកទិន្នន័យសូចនាករ...' }));
    paintBar();
    return;
  }

  if (activeDocIndex !== null && all[activeDocIndex]) {
    app.appendChild(renderDocumentPage(all[activeDocIndex]));
    refreshScores();
    return;
  }

  if (tab === 'f') {
    const modalCtx = getModalCtx();
    app.appendChild(
      renderArchiveView({
        standards: D.S,
        allIndicators: all,
        indicatorByKey,
        savedDocs,
        customFolders,
        builtinActivity,
        archiveState,
        selectedIds: archiveSelectedIds,
        user: getCurrentUser(),
        aiBusy,
        getAiState,
        onAiDraftChange: handleAiDraftChange,
        onRunAi: handleRunAi,
        onSaveAiGenerated: handleSaveAiGenerated,
        onDownloadAiGenerated: handleDownloadAiGenerated,
        onSaveAiSource: handleSaveAiSource,
        onStateChange: (scroll, persistOnly = false) => {
          saveUiState({
            activeFolder: archiveState.activeFolder,
            statusFilter: archiveState.statusFilter,
            compact: archiveState.compact,
          });
          if (!persistOnly) render(Boolean(scroll));
        },
        onUploadFiles: doUploadFiles,
        onCreateLink: doCreateLink,
        onCreateFolder: doCreateFolder,
        onDeleteFolder: doDeleteFolder,
        onOpenNewNote: (target) => openEditDocumentModal(null, modalCtx, target),
        onViewDoc: (d) => openDocumentViewer(d, modalCtx),
        onEditDoc: (d) => openEditDocumentModal(d, modalCtx),
        onCopyLink: handleCopyLink,
        onPrintDoc: handlePrintDoc,
        onDownloadDoc: downloadDocumentItem,
        onDeleteDocs: doDeleteDocs,
        onSyncFirestore: () => {
          const user = getCurrentUser();
          if (!user) {
            showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីសមកាល Firestore។', 'err');
            return;
          }
          runFullSync(user, true);
        },
        onDownloadZip: downloadDocsAsZip,
        onSignIn: signInWithGoogle,
      }),
    );
    paintBar();
    return;
  }

  if (tab === 'r') {
    app.appendChild(renderReportTab());
    paintBar();
    return;
  }

  const chips = el(
    'div',
    { class: 'chips' },
    D.S.map((_, i) =>
      el('button', {
        type: 'button',
        class: i === step ? 'on' : '',
        text: `ស្តង់ដា ${i + 1}`,
        onclick: () => {
          step = i;
          saveUiState({ step });
          render(false);
        },
      }),
    ),
  );
  app.appendChild(chips);
  app.appendChild(el('div', { class: 'stt', text: D.S[step].n }));
  for (const it of D.S[step].items) {
    app.appendChild(renderIndicatorCard(it));
  }
  refreshScores();
}

// --- Bootstrap ---
async function bootstrap() {
  document.querySelectorAll('#seg button').forEach((b) => {
    b.addEventListener('click', () => {
      flushPendingEvaluations();
      tab = b.dataset.t;
      activeDocIndex = null;
      saveUiState({ tab });
      render(true);
    });
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  window.addEventListener('beforeunload', () => {
    flushPendingEvaluations();
  });

  try {
    const resp = await fetch('/public/indicators.json');
    if (!resp.ok) throw new Error('Failed to load indicators.json');
    D = await resp.json();
    all = [];
    indicatorByKey.clear();
    D.S.forEach((s, si) => {
      s.items.forEach((it) => {
        it.si = si;
        it.ix = all.length;
        it.key = makeIndicatorKey(si, it.id);
        all.push(it);
        indicatorByKey.set(it.key, it);
      });
    });
    if (step >= D.S.length) step = 0;
    st = loadLocalEvaluations();
    render(false);
  } catch (err) {
    console.error('Failed to load indicator data:', err);
    const app = document.getElementById('app');
    if (app) {
      app.textContent = '';
      app.appendChild(el('div', { class: 'card loading-card', text: 'មិនអាចផ្ទុកទិន្នន័យសូចនាករបានទេ។ សូមផ្ទុកទំព័រឡើងវិញ។' }));
    }
    return;
  }

  try {
    await initFirebase(handleUserChanged);
  } catch (err) {
    console.error('Firebase initialization error:', err);
    markAuthUnavailable();
    renderAuthSlot();
    saveMsg = 'រក្សាទុកក្នុងឧបករណ៍ (មិនអាចភ្ជាប់ Firebase)';
    paintBar();
  }
}

bootstrap();
