import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

// --- Constants (synced with firebase-blueprint.json & firestore.rules) ---
const LOCAL_STORAGE_KEY = 'moeys_model_v3';
const LEGACY_STORAGE_KEY = 'moeys_model_v2';
const MAX_FILE_BYTES = 650000;
const MAX_HTML_CHARS = 250000;
const SAVE_DEBOUNCE_MS = 1200;

const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

// Built-in reports placed strictly inside Standard 1 sub-indicators 1.1, 2.1, and 2.2
const BUILTIN_DOCS_BY_KEY = Object.freeze({
  s1_1_1: [
    {
      id: 'builtin_s1_1_1_html',
      builtin: true,
      indicatorKey: 's1_1_1',
      title: 'របាយការណ៍ ១.១ — តារាងចុះឈ្មោះសិស្សថ្នាក់ទី១',
      fileName: 'report 1.1.html',
      kind: 'html',
      format: 'html',
      mimeType: 'text/html',
      src: '/report-1-1',
      interactive: true,
      summary: 'តារាងបញ្ចូលទិន្នន័យកុមារអាយុ ៦ឆ្នាំ និងគណនាភាគរយចូលរៀនស្វ័យប្រវត្តិ (គំរូភ្ជាប់ស្រាប់)',
    },
    {
      id: 'builtin_s1_1_1_pdf',
      builtin: true,
      indicatorKey: 's1_1_1',
      title: 'ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១ (PDF)',
      fileName: 'ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១.pdf',
      kind: 'file',
      format: 'pdf',
      mimeType: 'application/pdf',
      src: '/verification-1-1.pdf',
      interactive: false,
      summary: 'ឯកសារ PDF ផ្ទៀងផ្ទាត់ដើមសម្រាប់សូចនាករ ១.១',
    },
  ],
  s1_2_1: [
    {
      id: 'builtin_s1_2_1_html',
      builtin: true,
      indicatorKey: 's1_2_1',
      title: 'របាយការណ៍ ២.១ & ២.២ — លទ្ធផលសិក្សាប្រចាំឆ្នាំ',
      fileName: 'report 2.1 & 2.2.html',
      kind: 'html',
      format: 'html',
      mimeType: 'text/html',
      src: '/report-2-1-2-2',
      interactive: true,
      summary: 'តារាងលទ្ធផលសិក្សាប្រចាំឆ្នាំមុន និងឆ្នាំបច្ចុប្បន្ន ព្រមទាំងតារាងប្រៀបធៀប (គំរូភ្ជាប់ស្រាប់)',
    },
  ],
  s1_2_2: [
    {
      id: 'builtin_s1_2_2_html',
      builtin: true,
      indicatorKey: 's1_2_2',
      title: 'របាយការណ៍ ២.១ & ២.២ — លទ្ធផលសិក្សាប្រចាំឆ្នាំ',
      fileName: 'report 2.1 & 2.2.html',
      kind: 'html',
      format: 'html',
      mimeType: 'text/html',
      src: '/report-2-1-2-2',
      interactive: true,
      summary: 'តារាងលទ្ធផលសិក្សាប្រចាំឆ្នាំមុន និងឆ្នាំបច្ចុប្បន្ន ព្រមទាំងតារាងប្រៀបធៀប (គំរូភ្ជាប់ស្រាប់)',
    },
  ],
});

const FORMAT_MIME_MAP = Object.freeze({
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

// --- Application State ---
let firebaseConfig = null;
let auth = null;
let db = null;
let googleProvider = null;
let authReady = false;
let currentUser = null;
let workspace = { schoolName: '', academicYear: '២០២៥-២០២៦' };

let D = { S: [] };
let all = [];
let st = {};
const savedEvalKeys = new Set();
const lastSavedEvalSig = new Map();
const evalTimers = new Map();

let savedDocs = []; // Metadata records loaded from users/{uid}/documents
const payloadCache = new Map(); // docId -> payload record
const selectedDocIds = new Set();
let confirmDeleteId = null;
let confirmBulkDelete = false;
let docFilter = 'all';
let addTab = 'upload';

// AI panel state keyed by indicatorKey so switching views keeps draft
const aiStateByKey = new Map();
let aiBusy = false;

let tab = 'a';
let step = 0;
let activeDocIndex = null;
let saveMsg = '';
let activeBlobUrls = [];
let toastTimer = null;

// --- Helpers ---
const toLatinDigits = (s) =>
  String(s).replace(/[០-៩]/g, (d) => '០១២៣៤៥៦៧៨៩'.indexOf(d));

function makeIndicatorKey(standardIndex, khmerId) {
  return `s${standardIndex + 1}_${toLatinDigits(khmerId).replace(/\./g, '_')}`;
}

function makeDocId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().replace(/-/g, '');
  }
  return `doc_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function clamp(str, max) {
  return String(str ?? '').trim().slice(0, max);
}

function isSafeHttpUrl(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatBytes(n) {
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function detectFormatFromName(fileName, mime = '') {
  const lower = String(fileName || '').toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  if (ext === 'html' || ext === 'htm' || mime === 'text/html') return 'html';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'doc') return 'doc';
  if (ext === 'docx') return 'docx';
  if (ext === 'xls') return 'xls';
  if (ext === 'xlsx') return 'xlsx';
  if (ext === 'csv') return 'csv';
  if (ext === 'txt') return 'txt';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext) || mime.startsWith('image/')) {
    return 'image';
  }
  return 'other';
}

function formatBadgeInfo(docItem) {
  if (docItem.kind === 'ai_html') return { label: 'AI HTML', cls: 'ai' };
  if (docItem.kind === 'link') {
    const f = docItem.format;
    if (f && f !== 'other') return { label: `LINK · ${f.toUpperCase()}`, cls: 'link' };
    return { label: 'LINK', cls: 'link' };
  }
  switch (docItem.format) {
    case 'pdf':
      return { label: 'PDF', cls: 'pdf' };
    case 'doc':
    case 'docx':
      return { label: docItem.format.toUpperCase(), cls: 'word' };
    case 'xls':
    case 'xlsx':
    case 'csv':
      return { label: docItem.format.toUpperCase(), cls: 'excel' };
    case 'html':
      return { label: 'HTML', cls: 'html' };
    case 'image':
      return { label: 'IMG', cls: '' };
    case 'txt':
      return { label: 'TXT', cls: '' };
    default:
      return { label: 'FILE', cls: '' };
  }
}

function matchesFilter(docItem, filter) {
  if (filter === 'all') return true;
  if (filter === 'html') return docItem.format === 'html' || docItem.kind === 'html' || docItem.kind === 'ai_html';
  if (filter === 'pdf') return docItem.format === 'pdf';
  if (filter === 'word') return docItem.format === 'doc' || docItem.format === 'docx';
  if (filter === 'excel') return docItem.format === 'xls' || docItem.format === 'xlsx' || docItem.format === 'csv';
  if (filter === 'link') return docItem.kind === 'link';
  if (filter === 'other') return docItem.format === 'image' || docItem.format === 'txt' || docItem.format === 'other';
  return true;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'checked') node.checked = Boolean(v);
    else if (k === 'disabled') node.disabled = Boolean(v);
    else if (k === 'hidden') node.hidden = Boolean(v);
    else if (k === 'value') node.value = String(v);
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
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

function showToast(message, type = '', linkUrl = '', linkText = '') {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = '';
  toast.className = `toast${type ? ` ${type}` : ''}`;
  toast.appendChild(document.createTextNode(message));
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

// --- Canonical Firestore Error Handler ---
function handleFirestoreError(error, operationType, path) {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo = {
    error: rawMessage,
    authInfo: {
      userId: auth?.currentUser?.uid ?? null,
      email: auth?.currentUser?.email ?? null,
      emailVerified: auth?.currentUser?.emailVerified ?? null,
      isAnonymous: auth?.currentUser?.isAnonymous ?? null,
      tenantId: auth?.currentUser?.tenantId ?? null,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function surfaceErrorToUser(err, fallbackMsg) {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('Free daily') && msg.includes('free tier database') && firebaseConfig) {
    const upgradeUrl = `https://console.firebase.google.com/project/${encodeURIComponent(firebaseConfig.projectId)}/firestore/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/data?openUpgradeDialog=true`;
    showToast('កូតា Firestore ប្រចាំថ្ងៃពេញហើយ (កំណត់ឡើងវិញនៅថ្ងៃស្អែក)។', 'err', upgradeUrl, 'ពិនិត្យកូតា');
    return;
  }
  if (msg.toLowerCase().includes('quota exceeded')) {
    showToast('កូតា Firestore ប្រចាំថ្ងៃពេញហើយ។ សូមព្យាយាមម្តងទៀតនៅថ្ងៃស្អែក។', 'err');
    return;
  }
  if (msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied')) {
    showToast('មិនមានសិទ្ធិចូលប្រើ Firestore។ សូមចូលគណនី Google ដែលបានផ្ទៀងផ្ទាត់អ៊ីមែល។', 'err');
    return;
  }
  showToast(fallbackMsg || 'មានបញ្ហាកើតឡើង។ សូមព្យាយាមម្តងទៀត។', 'err');
}

// --- Firebase Init & Connection Validation ---
async function initFirebase() {
  const resp = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error('Could not load Firebase config.');
  }
  firebaseConfig = await resp.json();
  const app = initializeApp(firebaseConfig);
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  auth = getAuth(app);
  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });

  testConnection();

  onAuthStateChanged(auth, async (user) => {
    authReady = true;
    currentUser = user && user.emailVerified ? user : null;
    savedDocs = [];
    payloadCache.clear();
    savedEvalKeys.clear();
    lastSavedEvalSig.clear();
    selectedDocIds.clear();
    confirmDeleteId = null;
    confirmBulkDelete = false;

    renderAuthSlot();

    if (currentUser) {
      saveMsg = 'កំពុងភ្ជាប់ Firestore...';
      paintBar();
      try {
        await ensureWorkspaceAndLoad(currentUser);
        saveMsg = '✓ ភ្ជាប់ Firestore រួចរាល់';
      } catch (err) {
        saveMsg = '⚠ មិនអាចផ្ទុកពី Firestore';
        surfaceErrorToUser(err, 'មិនអាចផ្ទុកទិន្នន័យពី Firestore បានទេ។');
      }
      render();
    } else {
      workspace = { schoolName: '', academicYear: '២០២៥-២០២៦' };
      st = loadLocalEvaluations();
      saveMsg = 'រក្សាទុកក្នុងឧបករណ៍ (ចូល Google ដើម្បីរក្សាទុក Firestore)';
      render();
    }
  });
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      showToast('មិនអាចភ្ជាប់ទៅ Firestore បានទេ (offline)។ សូមពិនិត្យអ៊ីនធឺណិត។', 'err');
    }
  }
}

async function handleSignIn() {
  if (!auth || !googleProvider) {
    showToast('ប្រព័ន្ធ Firebase មិនទាន់រួចរាល់ទេ។', 'err');
    return;
  }
  try {
    const res = await signInWithPopup(auth, googleProvider);
    if (res.user && !res.user.emailVerified) {
      showToast('សូមប្រើគណនី Google ដែលបានផ្ទៀងផ្ទាត់អ៊ីមែល។', 'err');
      await signOut(auth);
      return;
    }
    showToast('ចូលគណនី Google ជោគជ័យ!', 'ok');
  } catch (err) {
    if (err?.code === 'auth/popup-closed-by-user') return;
    console.error('Sign-in failed:', err);
    showToast('មិនអាចចូលគណនី Google បានទេ។ សូមអនុញ្ញាត Popup រួចព្យាយាមម្តងទៀត។', 'err');
  }
}

async function handleSignOut() {
  if (!auth) return;
  try {
    await signOut(auth);
    showToast('បានចាកចេញពីគណនី។');
  } catch (err) {
    console.error('Sign-out failed:', err);
    showToast('មិនអាចចាកចេញបានទេ។', 'err');
  }
}

// --- Local Storage Mirror ---
function loadLocalEvaluations() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
    // One-time read of legacy moeys_model_v2 (mapped to Standard 1 keys if matching)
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

// --- Scoring Logic (preserved from original app) ---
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

// --- Firestore Data Operations ---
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

function evalSignature(fields) {
  return JSON.stringify(fields);
}

async function ensureWorkspaceAndLoad(user) {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        ownerId: uid,
        displayName: clamp(user.displayName || '', 120),
        email: clamp(user.email || '', 200),
        schoolName: '',
        academicYear: '២០២៥-២០២៦',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      workspace = { schoolName: '', academicYear: '២០២៥-២០២៦' };
    } else {
      const data = snap.data();
      workspace = {
        schoolName: String(data.schoolName || ''),
        academicYear: String(data.academicYear || '២០២៥-២០២៦'),
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }

  // Load evaluations (single bounded query aligned with allow list)
  const evalsPath = `users/${uid}/evaluations`;
  const remoteMap = {};
  try {
    const q = query(collection(db, 'users', uid, 'evaluations'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    snap.forEach((d) => {
      const data = d.data();
      const key = d.id;
      remoteMap[key] = {
        v: data.value ?? '',
        a: data.numerator ?? '',
        b: data.denominator ?? '',
        c: Array.isArray(data.checks) ? data.checks : [],
        r: data.choice || 0,
      };
      savedEvalKeys.add(key);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, evalsPath);
  }

  // Merge local scores only for indicators missing from Firestore, then sync once
  const localMap = loadLocalEvaluations();
  const toMigrate = [];
  st = { ...remoteMap };
  for (const it of all) {
    if (savedEvalKeys.has(it.key)) {
      lastSavedEvalSig.set(it.key, evalSignature(buildEvaluationFields(it, st[it.key])));
    } else if (localMap[it.key]) {
      st[it.key] = localMap[it.key];
      const fields = buildEvaluationFields(it, st[it.key]);
      if (fields.value || fields.numerator || fields.denominator || fields.checks.some(Boolean) || fields.choice) {
        toMigrate.push({ it, fields });
      }
    }
  }

  if (toMigrate.length > 0) {
    try {
      const batch = writeBatch(db);
      for (const { it, fields } of toMigrate) {
        batch.set(doc(db, 'users', uid, 'evaluations', it.key), {
          ownerId: uid,
          indicatorKey: it.key,
          standardIndex: it.si,
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      for (const { it, fields } of toMigrate) {
        savedEvalKeys.add(it.key);
        lastSavedEvalSig.set(it.key, evalSignature(fields));
      }
      showToast(`បានផ្ទេរពិន្ទុ ${toMigrate.length} សូចនាករទៅ Firestore!`, 'ok');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, evalsPath);
    }
  }

  saveLocalEvaluations(st);

  // Load document metadata (single bounded query)
  const docsPath = `users/${uid}/documents`;
  try {
    const dq = query(collection(db, 'users', uid, 'documents'), where('ownerId', '==', uid), limit(250));
    const dSnap = await getDocs(dq);
    savedDocs = dSnap.docs.map((d) => ({
      id: d.id,
      builtin: false,
      ...d.data(),
    }));
    sortSavedDocs();
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, docsPath);
  }
}

function sortSavedDocs() {
  savedDocs.sort((a, b) => {
    const ta = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : Number(a._localUpdatedAt || 0);
    const tb = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : Number(b._localUpdatedAt || 0);
    return tb - ta;
  });
}

async function saveWorkspaceInfo(schoolName, academicYear) {
  if (!currentUser) {
    workspace = { schoolName: clamp(schoolName, 200), academicYear: clamp(academicYear, 30) };
    showToast('សូមចូលគណនី Google ដើម្បីរក្សាទុកក្នុង Firestore។');
    return;
  }
  const cleanSchool = clamp(schoolName, 200);
  const cleanYear = clamp(academicYear, 30);
  const uid = currentUser.uid;
  const userPath = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      schoolName: cleanSchool,
      academicYear: cleanYear,
      updatedAt: serverTimestamp(),
    });
    workspace = { schoolName: cleanSchool, academicYear: cleanYear };
    showToast('បានរក្សាទុកព័ត៌មានសាលាក្នុង Firestore!', 'ok');
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, userPath);
    } catch (wrapped) {
      surfaceErrorToUser(wrapped, 'មិនអាចរក្សាទុកព័ត៌មានសាលាបានទេ។');
    }
  }
}

function touchEvaluation(it) {
  st[it.key] = st[it.key] || {};
  saveLocalEvaluations(st);
  refreshScores();

  if (!currentUser) {
    saveMsg = '✓ រក្សាទុកក្នុងឧបករណ៍';
    paintBar();
    return;
  }

  saveMsg = 'កំពុងរក្សាទុក...';
  paintBar();

  clearTimeout(evalTimers.get(it.key));
  evalTimers.set(
    it.key,
    setTimeout(async () => {
      evalTimers.delete(it.key);
      if (!currentUser) return;
      const fields = buildEvaluationFields(it, st[it.key]);
      const sig = evalSignature(fields);
      if (lastSavedEvalSig.get(it.key) === sig) {
        saveMsg = '✓ រក្សាទុកក្នុង Firestore';
        paintBar();
        return;
      }
      const uid = currentUser.uid;
      const docPath = `users/${uid}/evaluations/${it.key}`;
      const ref = doc(db, 'users', uid, 'evaluations', it.key);
      try {
        if (savedEvalKeys.has(it.key)) {
          await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
        } else {
          await setDoc(ref, {
            ownerId: uid,
            indicatorKey: it.key,
            standardIndex: it.si,
            ...fields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          savedEvalKeys.add(it.key);
        }
        lastSavedEvalSig.set(it.key, sig);
        saveMsg = '✓ រក្សាទុកក្នុង Firestore';
      } catch (err) {
        saveMsg = '⚠ រក្សាទុក Firestore មិនបាន';
        try {
          handleFirestoreError(err, savedEvalKeys.has(it.key) ? OperationType.UPDATE : OperationType.CREATE, docPath);
        } catch (wrapped) {
          surfaceErrorToUser(wrapped, 'មិនអាចរក្សាទុកពិន្ទុទៅ Firestore បានទេ។');
        }
      }
      paintBar();
    }, SAVE_DEBOUNCE_MS),
  );
}

async function createLinkDocument({ indicatorKey, title, url, format, summary }) {
  if (!currentUser) {
    showToast('សូមចូលគណនី Google ជាមុនសិន។', 'err');
    return null;
  }
  if (!isSafeHttpUrl(url)) {
    showToast('តំណ URL ត្រូវចាប់ផ្តើមដោយ https:// ឬ http://', 'err');
    return null;
  }
  const cleanUrl = clamp(url, 1000);
  const cleanTitle = clamp(title, 200);
  if (!cleanTitle) {
    showToast('សូមបញ្ចូលចំណងជើងឯកសារ។', 'err');
    return null;
  }
  const allowedFormats = ['html', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'image', 'other'];
  const cleanFormat = allowedFormats.includes(format) ? format : 'other';
  const mimeType = FORMAT_MIME_MAP[cleanFormat] || 'application/octet-stream';
  const uid = currentUser.uid;
  const docId = makeDocId();
  const docPath = `users/${uid}/documents/${docId}`;

  const record = {
    ownerId: uid,
    indicatorKey,
    title: cleanTitle,
    fileName: clamp(`${cleanTitle}.${cleanFormat === 'other' || cleanFormat === 'image' ? 'url' : cleanFormat}`, 200),
    kind: 'link',
    format: cleanFormat,
    mimeType,
    sizeBytes: 0,
    url: cleanUrl,
    summary: clamp(summary || '', 600),
    sourceUrls: [],
    sourceTitles: [],
    hasPayload: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'documents', docId), record);
    const localRec = { id: docId, builtin: false, ...record, _localUpdatedAt: Date.now() };
    savedDocs.unshift(localRec);
    sortSavedDocs();
    showToast('បានភ្ជាប់តំណចូល Firestore!', 'ok');
    return localRec;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    } catch (wrapped) {
      surfaceErrorToUser(wrapped, 'មិនអាចរក្សាទុកតំណបានទេ។');
    }
    return null;
  }
}

async function createPayloadDocument({
  indicatorKey,
  title,
  fileName,
  kind,
  format,
  mimeType,
  encoding,
  htmlContent = '',
  uint8Array = null,
  summary = '',
  sources = [],
}) {
  if (!currentUser) {
    showToast('សូមចូលគណនី Google ជាមុនសិន។', 'err');
    return null;
  }

  let sizeBytes = 0;
  let cleanHtml = '';
  let fileBytes = Bytes.fromUint8Array(new Uint8Array(0));

  if (encoding === 'utf8') {
    if (htmlContent.length > MAX_HTML_CHARS) {
      showToast(`ឯកសារ HTML ធំពេក (អតិបរមា ${MAX_HTML_CHARS.toLocaleString()} តួអក្សរ)។`, 'err');
      return null;
    }
    const byteLen = new TextEncoder().encode(htmlContent).byteLength;
    if (byteLen > MAX_FILE_BYTES) {
      showToast(`ទំហំឯកសារលើសកំណត់ ${formatBytes(MAX_FILE_BYTES)} សម្រាប់ Firestore។ សូមប្រើតំណ (Link) ជំនួស។`, 'err');
      return null;
    }
    cleanHtml = htmlContent;
    sizeBytes = byteLen;
  } else {
    const bytes = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(0);
    if (bytes.byteLength > MAX_FILE_BYTES) {
      showToast(`ទំហំឯកសារលើស ${formatBytes(MAX_FILE_BYTES)}។ សូមផ្ទុកលើ Google Drive រួចភ្ជាប់ជាតំណ (Link)។`, 'err');
      return null;
    }
    fileBytes = Bytes.fromUint8Array(bytes);
    sizeBytes = bytes.byteLength;
  }

  const cleanSources = (Array.isArray(sources) ? sources : [])
    .filter((s) => s && isSafeHttpUrl(s.url))
    .slice(0, 10)
    .map((s) => ({
      url: clamp(s.url, 1000),
      title: clamp(s.title || s.url, 200),
    }));

  const uid = currentUser.uid;
  const docId = makeDocId();
  const docPath = `users/${uid}/documents/${docId}`;
  const cleanTitle = clamp(title || fileName || 'ឯកសារគ្មានឈ្មោះ', 200);
  const cleanFileName = clamp(fileName || `${cleanTitle}.${format}`, 200);
  const cleanMime = clamp(mimeType || FORMAT_MIME_MAP[format] || 'application/octet-stream', 120);

  const metaRecord = {
    ownerId: uid,
    indicatorKey,
    title: cleanTitle,
    fileName: cleanFileName,
    kind,
    format,
    mimeType: cleanMime,
    sizeBytes,
    url: '',
    summary: clamp(summary, 600),
    sourceUrls: cleanSources.map((s) => s.url),
    sourceTitles: cleanSources.map((s) => s.title),
    hasPayload: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const payloadRecord = {
    ownerId: uid,
    documentId: docId,
    indicatorKey,
    encoding,
    htmlContent: cleanHtml,
    fileBytes,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'documents', docId), metaRecord);
    batch.set(doc(db, 'users', uid, 'documentPayloads', docId), payloadRecord);
    await batch.commit();

    const localRec = { id: docId, builtin: false, ...metaRecord, _localUpdatedAt: Date.now() };
    savedDocs.unshift(localRec);
    sortSavedDocs();
    payloadCache.set(docId, {
      encoding,
      htmlContent: cleanHtml,
      bytes: encoding === 'bytes' ? uint8Array : null,
    });
    showToast('បានរក្សាទុកឯកសារចូល Firestore!', 'ok');
    return localRec;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    } catch (wrapped) {
      surfaceErrorToUser(wrapped, 'មិនអាចរក្សាទុកឯកសារទៅ Firestore បានទេ។');
    }
    return null;
  }
}

async function fetchPayload(docItem) {
  if (!currentUser || !docItem.hasPayload) return null;
  if (payloadCache.has(docItem.id)) return payloadCache.get(docItem.id);
  const uid = currentUser.uid;
  const pPath = `users/${uid}/documentPayloads/${docItem.id}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'documentPayloads', docItem.id));
    if (!snap.exists()) {
      showToast('រកមិនឃើញមាតិកាឯកសារទេ។', 'err');
      return null;
    }
    const data = snap.data();
    const cached = {
      encoding: data.encoding,
      htmlContent: data.htmlContent || '',
      bytes: data.fileBytes && typeof data.fileBytes.toUint8Array === 'function' ? data.fileBytes.toUint8Array() : null,
    };
    payloadCache.set(docItem.id, cached);
    return cached;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.GET, pPath);
    } catch (wrapped) {
      surfaceErrorToUser(wrapped, 'មិនអាចទាញមាតិកាឯកសារពី Firestore បានទេ។');
    }
    return null;
  }
}

async function deleteDocuments(docItems) {
  if (!currentUser) return;
  const targets = docItems.filter((d) => !d.builtin);
  if (targets.length === 0) return;
  const uid = currentUser.uid;
  const basePath = `users/${uid}/documents`;
  try {
    // Chunk up to 200 docs per batch (<= 400 writes, under Firestore 500 limit)
    for (let i = 0; i < targets.length; i += 200) {
      const slice = targets.slice(i, i + 200);
      if (slice.length === 1 && !slice[0].hasPayload) {
        await deleteDoc(doc(db, 'users', uid, 'documents', slice[0].id));
      } else {
        const batch = writeBatch(db);
        for (const item of slice) {
          batch.delete(doc(db, 'users', uid, 'documents', item.id));
          if (item.hasPayload) {
            batch.delete(doc(db, 'users', uid, 'documentPayloads', item.id));
          }
        }
        await batch.commit();
      }
    }
    const removed = new Set(targets.map((t) => t.id));
    savedDocs = savedDocs.filter((d) => !removed.has(d.id));
    for (const id of removed) {
      payloadCache.delete(id);
      selectedDocIds.delete(id);
    }
    confirmDeleteId = null;
    confirmBulkDelete = false;
    showToast(`បានលុបឯកសារ ${targets.length} ពី Firestore។`, 'ok');
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.DELETE, basePath);
    } catch (wrapped) {
      surfaceErrorToUser(wrapped, 'មិនអាចលុបឯកសារបានទេ។');
    }
  }
}

// --- Upload, Download & Report Capture ---
async function handleUploadFiles(fileList, indicatorKey, titleOverride) {
  if (!currentUser) {
    showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីបង្ហោះឯកសារ។', 'err');
    return;
  }
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  let uploadedCount = 0;
  for (const file of files) {
    const format = detectFormatFromName(file.name, file.type);
    const mimeType = file.type || FORMAT_MIME_MAP[format] || 'application/octet-stream';
    const title = files.length === 1 && titleOverride ? titleOverride : file.name;
    const isTextFormat = format === 'html' || format === 'txt' || format === 'csv';

    if (file.size > MAX_FILE_BYTES) {
      showToast(`${file.name} (${formatBytes(file.size)}) ធំជាង ${formatBytes(MAX_FILE_BYTES)}។ សូមប្រើផ្ទាំង "ភ្ជាប់តំណ" ជំនួស។`, 'err');
      continue;
    }

    let created = null;
    if (isTextFormat) {
      const text = await file.text();
      created = await createPayloadDocument({
        indicatorKey,
        title,
        fileName: file.name,
        kind: format === 'html' ? 'html' : 'file',
        format,
        mimeType,
        encoding: 'utf8',
        htmlContent: text,
        summary: `ឯកសារបង្ហោះផ្ទាល់ (${formatBytes(file.size)})`,
      });
    } else {
      const buf = await file.arrayBuffer();
      created = await createPayloadDocument({
        indicatorKey,
        title,
        fileName: file.name,
        kind: 'file',
        format,
        mimeType,
        encoding: 'bytes',
        uint8Array: new Uint8Array(buf),
        summary: `ឯកសារបង្ហោះផ្ទាល់ (${formatBytes(file.size)})`,
      });
    }
    if (created) uploadedCount += 1;
  }

  if (uploadedCount > 0) {
    render();
  }
}

function triggerBlobDownload(blob, fileName) {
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

function captureBuiltInReportHtml(iframe) {
  try {
    const docObj = iframe?.contentDocument;
    if (!docObj || !docObj.documentElement) return null;
    const clone = docObj.documentElement.cloneNode(true);

    // Strip preview iframe helper script injected by proxy if present
    clone.querySelectorAll('script[src*="_aistudio-iframe.js"]').forEach((s) => s.remove());

    // Copy live input/textarea/select states so saved/downloaded HTML keeps filled values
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

async function downloadDocumentItem(docItem) {
  if (docItem.builtin) {
    try {
      const resp = await fetch(docItem.src);
      if (!resp.ok) throw new Error('Download failed');
      if (docItem.format === 'html') {
        const text = (await resp.text()).replace(/<script[^>]*src=["'][^"']*_aistudio-iframe\.js[^"']*["'][^>]*><\/script>/gi, '');
        triggerBlobDownload(new Blob([text], { type: 'text/html;charset=utf-8' }), docItem.fileName);
      } else {
        const blob = await resp.blob();
        triggerBlobDownload(blob, docItem.fileName);
      }
    } catch {
      showToast('មិនអាចទាញយកឯកសារបានទេ។', 'err');
    }
    return;
  }
  if (docItem.kind === 'link') {
    if (!isSafeHttpUrl(docItem.url)) return;
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const safeUrl = esc(docItem.url);
    const safeTitle = esc(docItem.title);
    const html = `<!DOCTYPE html><html lang="km"><head><meta charset="utf-8"><title>${safeTitle}</title></head><body style="font-family:'Noto Sans Khmer',sans-serif;padding:24px"><h1>${safeTitle}</h1><p><a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a></p></body></html>`;
    triggerBlobDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), `${docItem.title.slice(0, 60)}.html`);
    return;
  }
  const payload = await fetchPayload(docItem);
  if (!payload) return;
  if (payload.encoding === 'utf8') {
    const outName = docItem.fileName.toLowerCase().endsWith('.html') || docItem.format !== 'html'
      ? docItem.fileName
      : `${docItem.fileName}.html`;
    triggerBlobDownload(new Blob([payload.htmlContent], { type: `${docItem.mimeType};charset=utf-8` }), outName);
  } else if (payload.bytes) {
    triggerBlobDownload(new Blob([payload.bytes], { type: docItem.mimeType }), docItem.fileName);
  }
}

async function downloadSelectedDocs(items) {
  const chosen = items.filter((d) => selectedDocIds.has(d.id));
  if (chosen.length === 0) return;
  showToast(`កំពុងទាញយកឯកសារ ${chosen.length}...`);
  for (let i = 0; i < chosen.length; i++) {
    await downloadDocumentItem(chosen[i]);
    if (i < chosen.length - 1) {
      await new Promise((r) => setTimeout(r, 280));
    }
  }
}

// --- AI Search & Document Generator ---
function getAiState(key) {
  if (!aiStateByKey.has(key)) {
    aiStateByKey.set(key, {
      query: '',
      siteFocus: 'all',
      result: null,
      error: '',
      savedSourceUrls: new Set(),
      draftTitle: '',
    });
  }
  return aiStateByKey.get(key);
}

async function runAiAction(it, mode) {
  if (!currentUser) {
    showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីប្រើមុខងារ AI។', 'err');
    return;
  }
  if (aiBusy) return;
  const state = getAiState(it.key);
  aiBusy = true;
  state.error = '';
  render();

  try {
    const idToken = await currentUser.getIdToken();
    const resp = await fetch('/api/ai/documents', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        mode,
        standardName: D.S[it.si]?.n || '',
        indicatorId: toLatinDigits(it.id),
        indicatorName: it.name,
        verificationItems: it.v || [],
        query: state.query,
        schoolName: workspace.schoolName,
        academicYear: workspace.academicYear,
        siteFocus: state.siteFocus,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      state.error = data.error || 'មិនអាចដំណើរការ AI បានទេ។ សូមព្យាយាមម្តងទៀត។';
    } else {
      state.result = data;
      state.draftTitle = data.title || `របាយការណ៍ ${toLatinDigits(it.id)}`;
      state.savedSourceUrls = new Set();
      showToast(mode === 'search' ? 'AI បានស្វែងរករួចរាល់!' : 'AI បានបង្កើតទម្រង់ HTML រួចរាល់!', 'ok');
    }
  } catch (err) {
    console.error('AI request failed:', err);
    state.error = 'មិនអាចភ្ជាប់ទៅម៉ាស៊ីនមេ AI បានទេ។ សូមពិនិត្យអ៊ីនធឺណិត។';
  } finally {
    aiBusy = false;
    render();
  }
}

// --- Modal Document Viewer ---
function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) {
    root.hidden = true;
    root.textContent = '';
  }
  for (const url of activeBlobUrls) {
    URL.revokeObjectURL(url);
  }
  activeBlobUrls = [];
}

async function openDocumentViewer(docItem, indicatorKey) {
  closeModal();
  const root = document.getElementById('modal-root');
  if (!root) return;

  const actions = el('div', { class: 'modal-actions' });
  const body = el('div', { class: 'modal-body' });
  const modal = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, [
    el('div', { class: 'modal-head' }, [
      el('div', { class: 'modal-title', text: docItem.title }),
      actions,
    ]),
    body,
  ]);

  const closeBtn = el('button', { type: 'button', class: 'btn', text: '✕ បិទ', onclick: closeModal });

  root.onclick = (e) => {
    if (e.target === root) closeModal();
  };
  root.appendChild(modal);
  root.hidden = false;

  // Built-in interactive HTML report or PDF
  if (docItem.builtin) {
    if (docItem.interactive) {
      const iframe = el('iframe', {
        src: docItem.src,
        title: docItem.title,
        sandbox: 'allow-scripts allow-same-origin allow-modals allow-downloads',
      });
      body.appendChild(iframe);

      actions.appendChild(
        el('button', {
          type: 'button',
          class: 'btn',
          text: '🖨 បោះពុម្ព',
          onclick: () => {
            try {
              iframe.contentWindow?.print();
            } catch {
              window.print();
            }
          },
        }),
      );
      actions.appendChild(
        el('button', {
          type: 'button',
          class: 'btn btn-ok',
          text: '⬇ ទាញយក HTML',
          onclick: async () => {
            const liveHtml = captureBuiltInReportHtml(iframe);
            if (liveHtml) {
              triggerBlobDownload(new Blob([liveHtml], { type: 'text/html;charset=utf-8' }), docItem.fileName);
            } else {
              await downloadDocumentItem(docItem);
            }
          },
        }),
      );
      actions.appendChild(
        el('button', {
          type: 'button',
          class: 'btn btn-primary',
          text: '💾 រក្សាទុកចូល Firestore',
          onclick: async () => {
            if (!currentUser) {
              showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីរក្សាទុកចូល Firestore។', 'err');
              return;
            }
            const liveHtml = captureBuiltInReportHtml(iframe);
            if (!liveHtml) {
              showToast('សូមរង់ចាំឱ្យរបាយការណ៍ផ្ទុកចប់ជាមុនសិន។', 'err');
              return;
            }
            const stamp = new Date().toISOString().slice(0, 10);
            const saved = await createPayloadDocument({
              indicatorKey: indicatorKey || docItem.indicatorKey,
              title: `${docItem.title} (${stamp})`,
              fileName: docItem.fileName,
              kind: 'html',
              format: 'html',
              mimeType: 'text/html',
              encoding: 'utf8',
              htmlContent: liveHtml,
              summary: `រក្សាទុកពីទម្រង់ដើមនៅថ្ងៃទី ${stamp}`,
            });
            if (saved) render();
          },
        }),
      );
    } else {
      body.appendChild(el('iframe', { src: docItem.src, title: docItem.title }));
      actions.appendChild(
        el('button', {
          type: 'button',
          class: 'btn btn-ok',
          text: '⬇ ទាញយក PDF',
          onclick: () => downloadDocumentItem(docItem),
        }),
      );
    }
    actions.appendChild(closeBtn);
    return;
  }

  // External link
  if (docItem.kind === 'link') {
    const safe = isSafeHttpUrl(docItem.url);
    body.appendChild(
      el('div', { class: 'modal-card' }, [
        el('h2', { text: docItem.title }),
        docItem.summary ? el('p', { class: 'note', text: docItem.summary }) : null,
        el('p', { class: 'doc-meta', style: { margin: '12px 0' }, text: docItem.url }),
        el('div', { class: 'bt', style: { justifyContent: 'center' } }, [
          safe
            ? el('a', {
                href: docItem.url,
                target: '_blank',
                rel: 'noopener noreferrer',
                class: 'btn btn-primary',
                text: '↗ បើកតំណក្នុងផ្ទាំងថ្មី',
              })
            : el('span', { class: 'warn-text', text: 'តំណ URL មិនត្រឹមត្រូវ' }),
          el('button', {
            type: 'button',
            class: 'btn',
            text: '📋 ចម្លងតំណ',
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(docItem.url);
                showToast('បានចម្លងតំណ!', 'ok');
              } catch {
                showToast('មិនអាចចម្លងបានទេ។', 'err');
              }
            },
          }),
          el('button', {
            type: 'button',
            class: 'btn btn-ok',
            text: '⬇ ទាញយក HTML',
            onclick: () => downloadDocumentItem(docItem),
          }),
        ]),
      ]),
    );
    actions.appendChild(closeBtn);
    return;
  }

  // Firestore payload document
  body.appendChild(el('div', { class: 'loading-card', text: 'កំពុងទាញឯកសារពី Firestore...' }));
  actions.appendChild(closeBtn);

  const payload = await fetchPayload(docItem);
  body.textContent = '';
  if (!payload) {
    body.appendChild(el('div', { class: 'modal-card', text: 'មិនអាចបើកឯកសារបានទេ។' }));
    return;
  }

  actions.textContent = '';
  const dlLabel = docItem.format === 'html' ? '⬇ ទាញយក HTML' : `⬇ ទាញយក ${docItem.format.toUpperCase()}`;
  actions.appendChild(
    el('button', {
      type: 'button',
      class: 'btn btn-ok',
      text: dlLabel,
      onclick: () => downloadDocumentItem(docItem),
    }),
  );

  if (payload.encoding === 'utf8' && docItem.format === 'html') {
    // Strictly sandboxed iframe: no scripts, no same-origin access
    const iframe = el('iframe', {
      sandbox: '',
      srcdoc: payload.htmlContent,
      title: docItem.title,
    });
    body.appendChild(iframe);
  } else if (payload.encoding === 'utf8') {
    const pre = el('pre', {
      style: {
        margin: '16px',
        padding: '16px',
        background: 'var(--card)',
        borderRadius: '12px',
        border: '1px solid var(--bd)',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        fontSize: '13px',
      },
      text: payload.htmlContent,
    });
    body.appendChild(pre);
  } else if (payload.bytes && docItem.format === 'pdf') {
    const blobUrl = URL.createObjectURL(new Blob([payload.bytes], { type: 'application/pdf' }));
    activeBlobUrls.push(blobUrl);
    body.appendChild(el('iframe', { src: blobUrl, title: docItem.title }));
  } else if (payload.bytes && docItem.format === 'image') {
    const blobUrl = URL.createObjectURL(new Blob([payload.bytes], { type: docItem.mimeType }));
    activeBlobUrls.push(blobUrl);
    body.appendChild(el('img', { src: blobUrl, alt: docItem.title }));
  } else {
    body.appendChild(
      el('div', { class: 'modal-card' }, [
        el('h2', { text: docItem.fileName }),
        el('p', {
          class: 'note',
          text: `ប្រភេទ៖ ${docItem.format.toUpperCase()} • ទំហំ៖ ${formatBytes(docItem.sizeBytes)}`,
        }),
        el('p', {
          class: 'note',
          style: { marginTop: '10px' },
          text: 'កម្មវិធីរុករកមិនអាចបង្ហាញឯកសារ Word / Excel ដោយផ្ទាល់បានទេ។ សូមចុច "ទាញយក" ដើម្បីបើកក្នុង Microsoft Word ឬ Excel។',
        }),
        el('div', { class: 'bt', style: { justifyContent: 'center', marginTop: '14px' } }, [
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            text: dlLabel,
            onclick: () => downloadDocumentItem(docItem),
          }),
        ]),
      ]),
    );
  }

  actions.appendChild(closeBtn);

  // Citations footer for AI-generated documents
  if (Array.isArray(docItem.sourceUrls) && docItem.sourceUrls.length > 0) {
    const foot = el('div', { class: 'modal-foot' }, [el('strong', { text: 'ប្រភពយោងពីគេហទំព័រ៖ ' })]);
    docItem.sourceUrls.forEach((url, idx) => {
      if (!isSafeHttpUrl(url)) return;
      if (idx > 0) foot.appendChild(document.createTextNode(' • '));
      foot.appendChild(
        el('a', {
          href: url,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: { color: 'var(--ac)' },
          text: docItem.sourceTitles?.[idx] || url,
        }),
      );
    });
    modal.appendChild(foot);
  }
}

// --- Rendering ---
function getDocsForIndicator(indicatorKey) {
  const builtins = BUILTIN_DOCS_BY_KEY[indicatorKey] || [];
  const userDocs = savedDocs.filter((d) => d.indicatorKey === indicatorKey);
  return [...builtins, ...userDocs];
}

function renderAuthSlot() {
  const slot = document.getElementById('auth-slot');
  if (!slot) return;
  slot.textContent = '';

  if (!authReady) {
    slot.appendChild(el('span', { class: 'note', style: { margin: 0 }, text: '...' }));
    return;
  }

  if (currentUser) {
    slot.appendChild(
      el('div', { class: 'auth-user', title: currentUser.email || '' }, [
        el('span', { class: 'auth-dot' }),
        el('span', { text: currentUser.displayName || currentUser.email || 'Google' }),
      ]),
    );
    slot.appendChild(
      el('button', { type: 'button', class: 'auth-btn', text: 'ចាកចេញ', onclick: handleSignOut }),
    );
  } else {
    slot.appendChild(
      el('button', { type: 'button', class: 'auth-btn primary', text: 'ចូល Google', onclick: handleSignIn }),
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
    const inA = el('input', {
      inputmode: 'decimal',
      value: s.a ?? '',
      oninput: (e) => {
        st[it.key] = st[it.key] || {};
        st[it.key].a = e.target.value;
        const a = parseFloat(st[it.key].a);
        const b = parseFloat(st[it.key].b);
        if (b > 0 && a >= 0) {
          st[it.key].v = String(Math.round((a / b) * 1000) / 10);
          const vInput = document.querySelector(`[data-v="${id}"]`);
          if (vInput) vInput.value = st[it.key].v;
        }
        touchEvaluation(it);
      },
    });
    const inB = el('input', {
      inputmode: 'decimal',
      value: s.b ?? '',
      oninput: (e) => {
        st[it.key] = st[it.key] || {};
        st[it.key].b = e.target.value;
        const a = parseFloat(st[it.key].a);
        const b = parseFloat(st[it.key].b);
        if (b > 0 && a >= 0) {
          st[it.key].v = String(Math.round((a / b) * 1000) / 10);
          const vInput = document.querySelector(`[data-v="${id}"]`);
          if (vInput) vInput.value = st[it.key].v;
        }
        touchEvaluation(it);
      },
    });
    fbChildren.push(
      el('div', { class: 'help' }, [
        el('div', {}, [el('label', { text: 'ភាគយក (ជំនួយគណនា)' }), inA]),
        el('div', {}, [el('label', { text: 'ភាគបែង' }), inB]),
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
  const btnDoc = el(
    'button',
    {
      type: 'button',
      class: 'w',
      onclick: () => {
        activeDocIndex = id;
        selectedDocIds.clear();
        confirmDeleteId = null;
        confirmBulkDelete = false;
        docFilter = 'all';
        render(true);
      },
    },
    [
      '↗ បើកទំព័រថ្មី (របាយការណ៍)',
      docsCount > 0 ? el('span', { class: 'cnt', text: String(docsCount) }) : null,
    ],
  );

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
  const [bText, bNo] = badgeInfo(it);
  const allItems = getDocsForIndicator(it.key);
  const filteredItems = allItems.filter((d) => matchesFilter(d, docFilter));
  const selectedFiltered = filteredItems.filter((d) => selectedDocIds.has(d.id));
  const selectedSavableDelete = selectedFiltered.filter((d) => !d.builtin);
  const allChecked = filteredItems.length > 0 && selectedFiltered.length === filteredItems.length;

  frag.appendChild(
    el('button', {
      type: 'button',
      class: 'back',
      text: '← ត្រឡប់ទៅវាយតម្លៃ',
      onclick: () => {
        activeDocIndex = null;
        render(true);
      },
    }),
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

  // Sign-in prompt if signed out
  if (!currentUser) {
    frag.appendChild(
      el('div', { class: 'notice-bar warn' }, [
        el('span', {
          text: 'អ្នកអាចបើកមើល និងទាញយកគំរូដើមបានភ្លាម។ សូមចូលគណនី Google ដើម្បីរក្សាទុកចូល Firestore បង្ហោះឯកសារ ភ្ជាប់តំណ និងប្រើ AI ស្វែងរក/បង្កើតឯកសារ។',
        }),
        el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: 'ចូល Google', onclick: handleSignIn }),
      ]),
    );
  }

  // --- Document List Card ---
  const filterDefs = [
    ['all', `ទាំងអស់ (${allItems.length})`],
    ['html', 'HTML / AI'],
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
        text: `⬇ ទាញយក (${selectedFiltered.length})`,
        onclick: () => downloadSelectedDocs(filteredItems),
      }),
    );
    if (selectedSavableDelete.length > 0) {
      if (confirmBulkDelete) {
        toolbarRight.appendChild(
          el('button', {
            type: 'button',
            class: 'btn btn-danger btn-sm',
            text: `បញ្ជាក់លុប (${selectedSavableDelete.length})?`,
            onclick: async () => {
              await deleteDocuments(selectedSavableDelete);
              render();
            },
          }),
        );
        toolbarRight.appendChild(
          el('button', {
            type: 'button',
            class: 'btn btn-sm',
            text: 'បោះបង់',
            onclick: () => {
              confirmBulkDelete = false;
              render();
            },
          }),
        );
      } else {
        toolbarRight.appendChild(
          el('button', {
            type: 'button',
            class: 'btn btn-danger btn-sm',
            text: `🗑 លុប (${selectedSavableDelete.length})`,
            onclick: () => {
              confirmBulkDelete = true;
              render();
            },
          }),
        );
      }
    }
  }

  const listEl = el('div', { class: 'doc-list' });
  if (filteredItems.length === 0) {
    listEl.appendChild(
      el('div', {
        class: 'empty-state',
        text: allItems.length === 0
          ? 'មិនទាន់មានឯកសារសម្រាប់សូចនាករនេះនៅឡើយទេ។ សូមបង្ហោះឯកសារ ភ្ជាប់តំណ ឬប្រើ AI ខាងក្រោមដើម្បីស្វែងរក និងបង្កើតទម្រង់របាយការណ៍។'
          : 'គ្មានឯកសារត្រូវនឹងតម្រងនេះទេ។',
      }),
    );
  } else {
    for (const item of filteredItems) {
      const isSelected = selectedDocIds.has(item.id);
      const fmt = formatBadgeInfo(item);
      const originLabel = item.builtin ? 'គំរូដើមភ្ជាប់ស្រាប់' : item.kind === 'ai_html' ? 'AI + Firestore' : 'Firestore';
      const metaParts = [];
      if (item.fileName && item.kind !== 'link') metaParts.push(item.fileName);
      if (item.sizeBytes) metaParts.push(formatBytes(item.sizeBytes));
      if (item.kind === 'link' && item.url) metaParts.push(item.url);
      if (item.summary) metaParts.push(item.summary);

      const rowActions = el('div', { class: 'doc-actions' }, [
        el('button', {
          type: 'button',
          class: 'btn btn-primary btn-sm',
          text: '👁 បើកមើល',
          onclick: () => openDocumentViewer(item, it.key),
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-ok btn-sm',
          text: item.format === 'html' || item.kind === 'link' ? '⬇ HTML' : '⬇ ទាញយក',
          onclick: () => downloadDocumentItem(item),
        }),
      ]);

      if (!item.builtin) {
        if (confirmDeleteId === item.id) {
          rowActions.appendChild(
            el('button', {
              type: 'button',
              class: 'btn btn-danger btn-sm',
              text: 'បញ្ជាក់លុប?',
              onclick: async () => {
                await deleteDocuments([item]);
                render();
              },
            }),
          );
          rowActions.appendChild(
            el('button', {
              type: 'button',
              class: 'btn btn-sm',
              text: 'ទេ',
              onclick: () => {
                confirmDeleteId = null;
                render();
              },
            }),
          );
        } else {
          rowActions.appendChild(
            el('button', {
              type: 'button',
              class: 'btn btn-danger btn-sm',
              text: '🗑 លុប',
              onclick: () => {
                confirmDeleteId = item.id;
                render();
              },
            }),
          );
        }
      }

      listEl.appendChild(
        el('div', { class: `doc-row${isSelected ? ' selected' : ''}` }, [
          el('input', {
            type: 'checkbox',
            class: 'doc-check',
            checked: isSelected,
            'aria-label': `Select ${item.title}`,
            onchange: (e) => {
              if (e.target.checked) selectedDocIds.add(item.id);
              else selectedDocIds.delete(item.id);
              confirmBulkDelete = false;
              render();
            },
          }),
          el('div', { class: 'doc-row-main' }, [
            el('div', { class: 'doc-row-top' }, [
              el('span', { class: `fmt-tag ${fmt.cls}`, text: fmt.label }),
              el('span', { class: 'origin-tag', text: originLabel }),
              Array.isArray(item.sourceUrls) && item.sourceUrls.length > 0
                ? el('span', { class: 'origin-tag', text: `${item.sourceUrls.length} ប្រភព` })
                : null,
            ]),
            el('div', { class: 'doc-title', text: item.title }),
            el('div', { class: 'doc-meta', text: metaParts.join(' • ') }),
          ]),
          rowActions,
        ]),
      );
    }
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
              render();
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
                    if (e.target.checked) {
                      filteredItems.forEach((d) => selectedDocIds.add(d.id));
                    } else {
                      filteredItems.forEach((d) => selectedDocIds.delete(d.id));
                    }
                    confirmBulkDelete = false;
                    render();
                  },
                }),
                `ជ្រើសទាំងអស់ (${selectedFiltered.length}/${filteredItems.length})`,
              ]),
            ]),
            toolbarRight,
          ])
        : null,
      listEl,
    ]),
  );

  // --- Add Document Card (Upload File / Add Link) ---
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
        await handleUploadFiles(e.target.files, it.key, titleInput.value.trim());
        e.target.value = '';
      },
    });
    const dropzone = el(
      'div',
      {
        class: 'dropzone',
        ondragover: (e) => {
          e.preventDefault();
          dropzone.classList.add('drag');
        },
        ondragleave: () => dropzone.classList.remove('drag'),
        ondrop: async (e) => {
          e.preventDefault();
          dropzone.classList.remove('drag');
          await handleUploadFiles(e.dataTransfer?.files, it.key, titleInput.value.trim());
        },
      },
      [
        el('div', { style: { fontWeight: '700', fontSize: '13px' }, text: 'ជ្រើសរើស ឬអូសឯកសារមកដាក់ទីនេះ' }),
        el('div', { class: 'note', text: 'គាំទ្រ HTML, PDF, Word (.doc/.docx), Excel (.xls/.xlsx), CSV, TXT និងរូបភាព' }),
        fileInput,
      ],
    );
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

    const form = el(
      'form',
      {
        class: 'form-grid',
        onsubmit: async (e) => {
          e.preventDefault();
          const saved = await createLinkDocument({
            indicatorKey: it.key,
            title: lTitle.value,
            url: lUrl.value,
            format: lFmt.value,
            summary: lNote.value,
          });
          if (saved) render();
        },
      },
      [
        el('div', {}, [el('label', { text: 'ចំណងជើងឯកសារ *' }), lTitle]),
        el('div', {}, [el('label', { text: 'ប្រភេទឯកសារ' }), lFmt]),
        el('div', { class: 'full' }, [el('label', { text: 'តំណ URL (https://...) *' }), lUrl]),
        el('div', { class: 'full' }, [el('label', { text: 'កំណត់ចំណាំ' }), lNote]),
        el('div', { class: 'full' }, [
          el('button', { type: 'submit', class: 'btn btn-primary', text: '+ រក្សាទុកតំណចូល Firestore' }),
        ]),
      ],
    );
    addBody.appendChild(form);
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
            render();
          },
        }),
        el('button', {
          type: 'button',
          class: `sub-tab${addTab === 'link' ? ' on' : ''}`,
          text: '🔗 ភ្ជាប់តំណ (Link URL)',
          onclick: () => {
            addTab = 'link';
            render();
          },
        }),
      ]),
      addBody,
    ]),
  );

  // --- AI Search & Document Generator Card ---
  const aiState = getAiState(it.key);
  const aiQueryInput = el('textarea', {
    placeholder: 'ឧ. ស្វែងរកសេចក្តីណែនាំ ឬបង្កើតទម្រង់របាយការណ៍ប្រចាំឆ្នាំ មានតារាងតាមថ្នាក់ទី១-៦...',
    maxlength: 500,
    value: aiState.query,
    oninput: (e) => {
      aiState.query = e.target.value;
    },
  });
  const aiFocusSelect = el(
    'select',
    {
      onchange: (e) => {
        aiState.siteFocus = e.target.value;
      },
    },
    [
      ['all', 'ទាំងអស់ (ក្រសួង ស្ថាប័ន សាលានានា)'],
      ['moeys', 'ក្រសួងអប់រំ យុវជន និងកីឡា (moeys.gov.kh)'],
      ['plp', 'ថ្នាលបឋម PLP / ស្ថាប័នរដ្ឋ'],
      ['schools', 'សាលាបឋមសិក្សា និងមន្ទីរ/ការិយាល័យអប់រំ'],
    ].map(([v, t]) => el('option', { value: v, text: t, ...(aiState.siteFocus === v ? { selected: 'selected' } : {}) })),
  );

  const aiResultBox = el('div');
  if (aiState.error) {
    aiResultBox.appendChild(el('div', { class: 'notice-bar warn', style: { marginTop: '10px' }, text: aiState.error }));
  }

  if (aiState.result) {
    const res = aiState.result;
    const sources = Array.isArray(res.sources) ? res.sources : [];
    const resCard = el('div', { class: 'ai-result' });

    if (res.mode === 'search') {
      resCard.appendChild(el('h3', { text: 'លទ្ធផលស្វែងរកពីគេហទំព័រ' }));
      resCard.appendChild(el('div', { class: 'ai-summary', text: res.summary || 'មិនមានសេចក្តីសង្ខេប។' }));
    } else if (res.mode === 'generate') {
      resCard.appendChild(el('h3', { text: 'ទម្រង់របាយការណ៍ HTML ដែល AI បានបង្កើត' }));
      if (res.summary) {
        resCard.appendChild(el('p', { class: 'note', text: res.summary }));
      }
      const draftTitleInput = el('input', {
        type: 'text',
        value: aiState.draftTitle,
        maxlength: 200,
        style: { marginTop: '8px' },
        oninput: (e) => {
          aiState.draftTitle = e.target.value;
        },
      });
      resCard.appendChild(el('label', { style: { marginTop: '8px' }, text: 'ចំណងជើងសម្រាប់រក្សាទុក' }));
      resCard.appendChild(draftTitleInput);
      resCard.appendChild(
        el('div', { class: 'bt' }, [
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            text: '💾 រក្សាទុកចូល Firestore',
            onclick: async () => {
              const title = clamp(aiState.draftTitle || res.title || `របាយការណ៍ ${toLatinDigits(it.id)}`, 200);
              const saved = await createPayloadDocument({
                indicatorKey: it.key,
                title,
                fileName: `${it.key}-ai-report.html`,
                kind: 'ai_html',
                format: 'html',
                mimeType: 'text/html',
                encoding: 'utf8',
                htmlContent: res.html,
                summary: res.summary || '',
                sources,
              });
              if (saved) render();
            },
          }),
          el('button', {
            type: 'button',
            class: 'btn btn-ok',
            text: '⬇ ទាញយក HTML',
            onclick: () => {
              triggerBlobDownload(new Blob([res.html], { type: 'text/html;charset=utf-8' }), `${it.key}-ai-report.html`);
            },
          }),
        ]),
      );
      // Strictly sandboxed preview: no scripts, no same-origin
      resCard.appendChild(
        el('iframe', {
          class: 'preview-frame',
          sandbox: '',
          srcdoc: res.html,
          title: 'AI Generated Report Preview',
        }),
      );
    }

    if (sources.length > 0) {
      resCard.appendChild(el('h3', { style: { marginTop: '12px' }, text: `ប្រភពគេហទំព័រដែលរកឃើញ (${sources.length})` }));
      const sList = el('div', { class: 'source-list' });
      for (const src of sources) {
        if (!isSafeHttpUrl(src.url)) continue;
        const alreadySaved = aiState.savedSourceUrls.has(src.url);
        sList.appendChild(
          el('div', { class: 'source-item' }, [
            el('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer', text: `${src.title} — ${src.url}` }),
            el('button', {
              type: 'button',
              class: `btn btn-sm${alreadySaved ? ' btn-ok' : ''}`,
              disabled: alreadySaved,
              text: alreadySaved ? '✓ បានរក្សាទុក' : '+ រក្សាទុកតំណ',
              onclick: async () => {
                const fmt = detectFormatFromName(src.url);
                const saved = await createLinkDocument({
                  indicatorKey: it.key,
                  title: src.title,
                  url: src.url,
                  format: fmt,
                  summary: 'រកឃើញដោយ AI ពីគេហទំព័រ',
                });
                if (saved) {
                  aiState.savedSourceUrls.add(src.url);
                  render();
                }
              },
            }),
          ]),
        );
      }
      resCard.appendChild(sList);
    }

    aiResultBox.appendChild(resCard);
  }

  frag.appendChild(
    el('div', { class: 'card ai-card' }, [
      el('div', { class: 'ai-head' }, [
        el('h2', { style: { margin: 0 }, text: 'AI ស្វែងរក & បង្កើតឯកសារ' }),
        el('span', { class: 'ai-badge', text: 'Google Search Grounding' }),
      ]),
      el('p', {
        class: 'note',
        style: { marginTop: 0, marginBottom: '10px' },
        text: 'ស្វែងរកសេចក្តីណែនាំ ឬឯកសារគំរូពីគេហទំព័រក្រសួងអប់រំ (MoEYS) ស្ថាប័ន និងសាលានានា ឬឱ្យ AI បង្កើតទម្រង់របាយការណ៍ HTML ត្រឹមត្រូវតាមរដ្ឋបាលខ្មែរសម្រាប់សូចនាករនេះ។',
      }),
      el('div', { class: 'form-grid' }, [
        el('div', { class: 'full' }, [el('label', { text: 'ប្រភពអាទិភាពសម្រាប់ស្វែងរក' }), aiFocusSelect]),
        el('div', { class: 'full' }, [el('label', { text: 'ពាក្យគន្លឹះ ឬសំណើបន្ថែម (ស្រេចចិត្ត)' }), aiQueryInput]),
      ]),
      el('div', { class: 'bt', style: { marginTop: '10px' } }, [
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            disabled: aiBusy,
            onclick: () => runAiAction(it, 'search'),
          },
          [aiBusy ? el('span', { class: 'spinner' }) : null, '🔍 AI ស្វែងរកឯកសារពីគេហទំព័រ'],
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ai',
            disabled: aiBusy,
            onclick: () => runAiAction(it, 'generate'),
          },
          [aiBusy ? el('span', { class: 'spinner' }) : null, '✨ AI បង្កើតទម្រង់របាយការណ៍ HTML'],
        ),
      ]),
      aiResultBox,
    ]),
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

  // School info card
  const sName = el('input', { type: 'text', value: workspace.schoolName, placeholder: 'ឧ. សាលាបឋមសិក្សា...', maxlength: 200 });
  const sYear = el('input', { type: 'text', value: workspace.academicYear, placeholder: '២០២៥-២០២៦', maxlength: 30 });
  frag.appendChild(
    el('div', { class: 'card' }, [
      el('h2', { text: 'ព័ត៌មានសាលារៀន (ប្រើក្នុងរបាយការណ៍ AI)' }),
      el(
        'form',
        {
          class: 'form-grid',
          onsubmit: async (e) => {
            e.preventDefault();
            await saveWorkspaceInfo(sName.value, sYear.value);
          },
        },
        [
          el('div', {}, [el('label', { text: 'ឈ្មោះសាលា' }), sName]),
          el('div', {}, [el('label', { text: 'ឆ្នាំសិក្សា' }), sYear]),
          el('div', { class: 'full' }, [
            el('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: '💾 រក្សាទុកព័ត៌មានសាលា' }),
          ]),
        ],
      ),
    ]),
  );

  // Per-standard breakdown
  frag.appendChild(
    el('div', { class: 'card' }, [
      el('h2', { text: 'តាមស្តង់ដា' }),
      ...D.S.map((s, i) => {
        const x = ss[i];
        const docsInStd = s.items.reduce((acc, it) => acc + getDocsForIndicator(it.key).length, 0);
        return el('div', { class: 'sr' }, [
          el('div', { class: 'l' }, [
            el('span', { text: `ស្តង់ដាទី ${i + 1}` }),
            el('span', { text: `${x[0]} / ${x[2]}` }),
          ]),
          el('div', { class: 'b' }, [el('i', { style: { width: `${(x[0] / (x[2] || 1)) * 100}%` } })]),
          el('small', { text: `បញ្ចូលរួច ${x[1]}/${s.items.length} • ឯកសារភ្ជាប់ ${docsInStd}` }),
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
              el(
                'button',
                {
                  type: 'button',
                  class: 'li',
                  onclick: () => {
                    step = it.si;
                    tab = 'a';
                    activeDocIndex = null;
                    render(true);
                  },
                },
                [
                  el('span', { text: `${toLatinDigits(it.id)} ${it.name}` }),
                  el('span', { text: `ស្តង់ដា ${it.si + 1}` }),
                ],
              ),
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
  window._totals = [sum, done];
  paintBar();
}

function paintBar() {
  const bar = document.getElementById('bar');
  if (!bar) return;
  if (activeDocIndex !== null || tab === 'r' || D.S.length === 0) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  bar.textContent = '';
  const [sum] = window._totals || [0, 0];

  bar.appendChild(
    el('button', {
      type: 'button',
      disabled: step === 0,
      text: 'ថយក្រោយ',
      onclick: () => {
        if (step > 0) {
          step -= 1;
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
        } else {
          tab = 'r';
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
          render();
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
      tab = b.dataset.t;
      activeDocIndex = null;
      render(true);
    });
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  try {
    const resp = await fetch('/public/indicators.json');
    if (!resp.ok) throw new Error('Failed to load indicators.json');
    D = await resp.json();
    all = [];
    D.S.forEach((s, si) => {
      s.items.forEach((it) => {
        it.si = si;
        it.ix = all.length;
        it.key = makeIndicatorKey(si, it.id);
        all.push(it);
      });
    });
    st = loadLocalEvaluations();
    render();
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
    await initFirebase();
  } catch (err) {
    console.error('Firebase initialization error:', err);
    authReady = true;
    renderAuthSlot();
    saveMsg = 'រក្សាទុកក្នុងឧបករណ៍ (មិនអាចភ្ជាប់ Firebase)';
    paintBar();
  }
}

bootstrap();
