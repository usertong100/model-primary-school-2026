// Firebase Auth & Firestore data layer (CDN ESM v11.4.0)
// Passes firebaseConfig.firestoreDatabaseId explicitly and validates payloads against firestore.rules.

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
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

import {
  ALLOWED_FORMATS,
  FOLDER_COLORS,
  FORMAT_MIME_MAP,
  MAX_FILE_BYTES,
  MAX_HTML_CHARS,
  clamp,
  formatBytes,
  isSafeHttpUrl,
  isValidDocIndicatorKey,
  makeDocId,
  parseStandardIndexFromKey,
  showToast,
} from './utils.js';

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

let firebaseConfig = null;
let auth = null;
let db = null;
let googleProvider = null;
let authReady = false;
let currentUser = null;

export function getFirebaseConfig() {
  return firebaseConfig;
}

export function getCurrentUser() {
  return currentUser;
}

export function isAuthReady() {
  return authReady;
}

export function handleFirestoreError(error, operationType, path) {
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

export function surfaceErrorToUser(err, fallbackMsg) {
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

export async function initFirebase(onUserChanged) {
  const resp = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
  if (!resp.ok) throw new Error('Could not load Firebase config.');
  firebaseConfig = await resp.json();
  const app = initializeApp(firebaseConfig);
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  auth = getAuth(app);
  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });

  testConnection();

  onAuthStateChanged(auth, (user) => {
    authReady = true;
    currentUser = user && user.emailVerified ? user : null;
    onUserChanged(currentUser);
  });
}

export function markAuthUnavailable() {
  authReady = true;
  currentUser = null;
}

export async function signInWithGoogle() {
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

export async function signOutUser() {
  if (!auth) return;
  try {
    await signOut(auth);
    showToast('បានចាកចេញពីគណនី។');
  } catch (err) {
    console.error('Sign-out failed:', err);
    showToast('មិនអាចចាកចេញបានទេ។', 'err');
  }
}

// --- Workspace ---
export async function ensureWorkspace(user) {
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
      return { schoolName: '', academicYear: '២០២៥-២០២៦' };
    }
    const data = snap.data();
    return {
      schoolName: String(data.schoolName || ''),
      academicYear: String(data.academicYear || '២០២៥-២០២៦'),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
    return { schoolName: '', academicYear: '២០២៥-២០២៦' };
  }
}

export async function updateWorkspace(uid, schoolName, academicYear) {
  const userPath = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      schoolName: clamp(schoolName, 200),
      academicYear: clamp(academicYear, 30),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }
}

// --- Evaluations ---
export async function loadEvaluations(uid) {
  const evalsPath = `users/${uid}/evaluations`;
  try {
    const q = query(collection(db, 'users', uid, 'evaluations'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    const map = {};
    const keys = new Set();
    snap.forEach((d) => {
      const data = d.data();
      map[d.id] = {
        v: data.value ?? '',
        a: data.numerator ?? '',
        b: data.denominator ?? '',
        c: Array.isArray(data.checks) ? data.checks : [],
        r: data.choice || 0,
      };
      keys.add(d.id);
    });
    return { map, keys };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, evalsPath);
    return { map: {}, keys: new Set() };
  }
}

export async function batchCreateEvaluations(uid, items) {
  if (!items.length) return;
  const evalsPath = `users/${uid}/evaluations`;
  try {
    for (let i = 0; i < items.length; i += 200) {
      const batch = writeBatch(db);
      for (const { it, fields } of items.slice(i, i + 200)) {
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
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, evalsPath);
  }
}

export async function saveEvaluation(uid, it, fields, exists) {
  const docPath = `users/${uid}/evaluations/${it.key}`;
  const ref = doc(db, 'users', uid, 'evaluations', it.key);
  try {
    if (exists) {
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
    }
  } catch (err) {
    handleFirestoreError(err, exists ? OperationType.UPDATE : OperationType.CREATE, docPath);
  }
}

// --- Custom Folders ---
export async function loadFolders(uid) {
  const path = `users/${uid}/folders`;
  try {
    const q = query(collection(db, 'users', uid, 'folders'), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function createFolder(uid, { name, parentStandard = -1, color = 'blue' }) {
  const cleanName = clamp(name, 120);
  if (!cleanName) throw new Error('សូមបញ្ចូលឈ្មោះថត។');
  const cleanParent = Number.isInteger(parentStandard) && parentStandard >= -1 && parentStandard <= 4 ? parentStandard : -1;
  const cleanColor = FOLDER_COLORS.includes(color) ? color : 'blue';
  const folderId = makeDocId('fld');
  const path = `users/${uid}/folders/${folderId}`;
  const record = {
    ownerId: uid,
    name: cleanName,
    parentStandard: cleanParent,
    color: cleanColor,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'users', uid, 'folders', folderId), record);
    return { id: folderId, ...record, _localUpdatedAt: Date.now() };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
    return null;
  }
}

export async function deleteFolder(uid, folderId) {
  const path = `users/${uid}/folders/${folderId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'folders', folderId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Documents & Payloads ---
function normalizeIndicatorAndFolder({ indicatorKey, standardIndex, folderId }) {
  let cleanKey = isValidDocIndicatorKey(indicatorKey) ? indicatorKey : 'general';
  let cleanStd = Number.isInteger(standardIndex) && standardIndex >= -1 && standardIndex <= 4
    ? standardIndex
    : parseStandardIndexFromKey(cleanKey);

  if (cleanKey !== 'general' && !cleanKey.endsWith('_general')) {
    cleanStd = parseStandardIndexFromKey(cleanKey);
  } else if (cleanStd >= 0 && cleanStd <= 4 && cleanKey === 'general') {
    cleanKey = `s${cleanStd + 1}_general`;
  }

  let cleanFolder = typeof folderId === 'string'
    ? folderId.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128)
    : '';
  if (!cleanFolder) {
    cleanFolder = cleanStd >= 0 ? `std_${cleanStd + 1}` : 'general';
  }
  return { indicatorKey: cleanKey, standardIndex: cleanStd, folderId: cleanFolder };
}

export async function loadDocuments(uid) {
  const docsPath = `users/${uid}/documents`;
  try {
    const dq = query(collection(db, 'users', uid, 'documents'), where('ownerId', '==', uid), limit(250));
    const snap = await getDocs(dq);
    return snap.docs.map((d) => ({
      id: d.id,
      builtin: false,
      ...d.data(),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, docsPath);
    return [];
  }
}

export async function createLinkDocument(uid, params) {
  if (!isSafeHttpUrl(params.url)) {
    throw Object.assign(new Error('តំណ URL ត្រូវចាប់ផ្តើមដោយ https:// ឬ http://'), { userFacing: true });
  }
  const cleanTitle = clamp(params.title, 200);
  if (!cleanTitle) {
    throw Object.assign(new Error('សូមបញ្ចូលចំណងជើងឯកសារ។'), { userFacing: true });
  }
  const cleanUrl = clamp(params.url, 1000);
  const cleanFormat = ALLOWED_FORMATS.includes(params.format) ? params.format : 'other';
  const mimeType = FORMAT_MIME_MAP[cleanFormat] || 'application/octet-stream';
  const loc = normalizeIndicatorAndFolder(params);
  const docId = makeDocId();
  const docPath = `users/${uid}/documents/${docId}`;
  const ext = cleanFormat === 'other' || cleanFormat === 'image' ? 'url' : cleanFormat;
  const now = Date.now();

  const record = {
    ownerId: uid,
    indicatorKey: loc.indicatorKey,
    standardIndex: loc.standardIndex,
    folderId: loc.folderId,
    title: cleanTitle,
    fileName: clamp(`${cleanTitle.slice(0, 190)}.${ext}`, 200),
    kind: 'link',
    format: cleanFormat,
    mimeType,
    sizeBytes: 0,
    url: cleanUrl,
    summary: clamp(params.summary || '', 600),
    sourceUrls: [],
    sourceTitles: [],
    hasPayload: false,
    openCount: 0,
    isDraft: false,
    lastEditedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'documents', docId), record);
    return { id: docId, builtin: false, ...record, _localUpdatedAt: now, _localEditedAt: now };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
    return null;
  }
}

export async function createPayloadDocument(uid, params) {
  const encoding = params.encoding === 'bytes' ? 'bytes' : 'utf8';
  let sizeBytes = 0;
  let cleanHtml = '';
  let fileBytes = Bytes.fromUint8Array(new Uint8Array(0));
  let rawBytes = null;

  if (encoding === 'utf8') {
    const content = String(params.htmlContent ?? '');
    if (content.length > MAX_HTML_CHARS) {
      throw Object.assign(
        new Error(`ឯកសារ HTML ធំពេក (អតិបរមា ${MAX_HTML_CHARS.toLocaleString()} តួអក្សរ)។`),
        { userFacing: true },
      );
    }
    const byteLen = new TextEncoder().encode(content).byteLength;
    if (byteLen > MAX_FILE_BYTES) {
      throw Object.assign(
        new Error(`ទំហំឯកសារលើសកំណត់ ${formatBytes(MAX_FILE_BYTES)} សម្រាប់ Firestore។ សូមប្រើតំណ (Link) ជំនួស។`),
        { userFacing: true },
      );
    }
    cleanHtml = content;
    sizeBytes = byteLen;
  } else {
    rawBytes = params.uint8Array instanceof Uint8Array ? params.uint8Array : new Uint8Array(0);
    if (rawBytes.byteLength > MAX_FILE_BYTES) {
      throw Object.assign(
        new Error(`ទំហំឯកសារលើស ${formatBytes(MAX_FILE_BYTES)}។ សូមផ្ទុកលើ Google Drive រួចភ្ជាប់ជាតំណ (Link)។`),
        { userFacing: true },
      );
    }
    fileBytes = Bytes.fromUint8Array(rawBytes);
    sizeBytes = rawBytes.byteLength;
  }

  const cleanSources = (Array.isArray(params.sources) ? params.sources : [])
    .filter((s) => s && isSafeHttpUrl(s.url))
    .slice(0, 10)
    .map((s) => ({
      url: clamp(s.url, 1000),
      title: clamp(s.title || s.url, 200),
    }));

  const allowedKinds = ['html', 'ai_html', 'file', 'note'];
  const cleanKind = allowedKinds.includes(params.kind) ? params.kind : 'file';
  const cleanFormat = ALLOWED_FORMATS.includes(params.format) ? params.format : 'other';
  const cleanTitle = clamp(params.title || params.fileName || 'ឯកសារគ្មានឈ្មោះ', 200) || 'ឯកសារគ្មានឈ្មោះ';
  const cleanFileName = clamp(params.fileName || `${cleanTitle.slice(0, 190)}.${cleanFormat}`, 200) || `document.${cleanFormat}`;
  const cleanMime = clamp(params.mimeType || FORMAT_MIME_MAP[cleanFormat] || 'application/octet-stream', 120);
  const loc = normalizeIndicatorAndFolder(params);
  const docId = params.docId && /^[a-zA-Z0-9_\-]{1,128}$/.test(params.docId) ? params.docId : makeDocId();
  const docPath = `users/${uid}/documents/${docId}`;
  const now = Date.now();

  const metaRecord = {
    ownerId: uid,
    indicatorKey: loc.indicatorKey,
    standardIndex: loc.standardIndex,
    folderId: loc.folderId,
    title: cleanTitle,
    fileName: cleanFileName,
    kind: cleanKind,
    format: cleanFormat,
    mimeType: cleanMime,
    sizeBytes,
    url: '',
    summary: clamp(params.summary || '', 600),
    sourceUrls: cleanSources.map((s) => s.url),
    sourceTitles: cleanSources.map((s) => s.title),
    hasPayload: true,
    openCount: 0,
    isDraft: Boolean(params.isDraft),
    lastEditedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const payloadRecord = {
    ownerId: uid,
    documentId: docId,
    indicatorKey: loc.indicatorKey,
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

    return {
      record: { id: docId, builtin: false, ...metaRecord, _localUpdatedAt: now, _localEditedAt: now },
      payload: { encoding, htmlContent: cleanHtml, bytes: encoding === 'bytes' ? rawBytes : null },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
    return null;
  }
}

export async function updateDocumentMetadata(uid, docItem, patch) {
  const docPath = `users/${uid}/documents/${docItem.id}`;
  const cleanTitle = clamp(patch.title ?? docItem.title, 200);
  if (!cleanTitle) {
    throw Object.assign(new Error('សូមបញ្ចូលចំណងជើងឯកសារ។'), { userFacing: true });
  }
  const loc = normalizeIndicatorAndFolder({
    indicatorKey: patch.indicatorKey ?? docItem.indicatorKey,
    standardIndex: patch.standardIndex !== undefined ? patch.standardIndex : docItem.standardIndex,
    folderId: patch.folderId !== undefined ? patch.folderId : docItem.folderId,
  });
  const now = Date.now();

  if (docItem.kind === 'link') {
    const nextUrl = clamp(patch.url ?? docItem.url, 1000);
    if (!isSafeHttpUrl(nextUrl)) {
      throw Object.assign(new Error('តំណ URL ត្រូវចាប់ផ្តើមដោយ https:// ឬ http://'), { userFacing: true });
    }
    const nextFmt = ALLOWED_FORMATS.includes(patch.format) ? patch.format : docItem.format;
    const nextMime = FORMAT_MIME_MAP[nextFmt] || 'application/octet-stream';
    // Action 2: link update (note: fileName is NOT in Action 2 affectedKeys)
    const update = {
      title: cleanTitle,
      summary: clamp(patch.summary ?? docItem.summary ?? '', 600),
      url: nextUrl,
      format: nextFmt,
      mimeType: nextMime,
      folderId: loc.folderId,
      standardIndex: loc.standardIndex,
      indicatorKey: loc.indicatorKey,
      lastEditedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await updateDoc(doc(db, 'users', uid, 'documents', docItem.id), update);
      return { ...docItem, ...update, _localUpdatedAt: now, _localEditedAt: now };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
      return null;
    }
  }

  // Action 1: non-link metadata rename/move (do NOT touch documentPayloads)
  const update = {
    title: cleanTitle,
    summary: clamp(patch.summary ?? docItem.summary ?? '', 600),
    fileName: clamp(patch.fileName ?? docItem.fileName, 200) || docItem.fileName,
    folderId: loc.folderId,
    standardIndex: loc.standardIndex,
    indicatorKey: loc.indicatorKey,
    lastEditedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'users', uid, 'documents', docItem.id), update);
    return { ...docItem, ...update, _localUpdatedAt: now, _localEditedAt: now };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
    return null;
  }
}

export async function updateDocumentWithPayload(uid, docItem, patch) {
  const content = String(patch.htmlContent ?? '');
  if (content.length > MAX_HTML_CHARS) {
    throw Object.assign(
      new Error(`មាតិកាធំពេក (អតិបរមា ${MAX_HTML_CHARS.toLocaleString()} តួអក្សរ)។`),
      { userFacing: true },
    );
  }
  const sizeBytes = new TextEncoder().encode(content).byteLength;
  if (sizeBytes > MAX_FILE_BYTES) {
    throw Object.assign(
      new Error(`ទំហំលើសកំណត់ ${formatBytes(MAX_FILE_BYTES)} សម្រាប់ Firestore។`),
      { userFacing: true },
    );
  }
  const cleanTitle = clamp(patch.title ?? docItem.title, 200);
  if (!cleanTitle) {
    throw Object.assign(new Error('សូមបញ្ចូលចំណងជើងឯកសារ។'), { userFacing: true });
  }
  const loc = normalizeIndicatorAndFolder({
    indicatorKey: patch.indicatorKey ?? docItem.indicatorKey,
    standardIndex: patch.standardIndex !== undefined ? patch.standardIndex : docItem.standardIndex,
    folderId: patch.folderId !== undefined ? patch.folderId : docItem.folderId,
  });
  const docPath = `users/${uid}/documents/${docItem.id}`;
  const now = Date.now();

  // Action 3 on documents + payload update (documentPayloads.indicatorKey stays immutable!)
  const metaUpdate = {
    title: cleanTitle,
    summary: clamp(patch.summary ?? docItem.summary ?? '', 600),
    fileName: clamp(patch.fileName ?? docItem.fileName, 200) || docItem.fileName,
    sizeBytes,
    folderId: loc.folderId,
    standardIndex: loc.standardIndex,
    indicatorKey: loc.indicatorKey,
    lastEditedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const payloadUpdate = {
    encoding: 'utf8',
    htmlContent: content,
    fileBytes: Bytes.fromUint8Array(new Uint8Array(0)),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'documents', docItem.id), metaUpdate);
    batch.update(doc(db, 'users', uid, 'documentPayloads', docItem.id), payloadUpdate);
    await batch.commit();
    return {
      record: { ...docItem, ...metaUpdate, _localUpdatedAt: now, _localEditedAt: now },
      payload: { encoding: 'utf8', htmlContent: content, bytes: null },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
    return null;
  }
}

export async function upsertDraftDocument(uid, existingDoc, params) {
  if (existingDoc) {
    return updateDocumentWithPayload(uid, existingDoc, {
      title: params.title,
      summary: params.summary,
      fileName: params.fileName,
      folderId: params.folderId,
      standardIndex: params.standardIndex,
      indicatorKey: params.indicatorKey,
      htmlContent: params.htmlContent,
    });
  }
  // Check server once in case draft exists from another device before creating
  const ref = doc(db, 'users', uid, 'documents', params.draftId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = { id: snap.id, builtin: false, ...snap.data() };
      return updateDocumentWithPayload(uid, existing, {
        title: params.title,
        summary: params.summary,
        fileName: params.fileName,
        folderId: params.folderId,
        standardIndex: params.standardIndex,
        indicatorKey: params.indicatorKey,
        htmlContent: params.htmlContent,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}/documents/${params.draftId}`);
  }

  return createPayloadDocument(uid, {
    docId: params.draftId,
    indicatorKey: params.indicatorKey,
    standardIndex: params.standardIndex,
    folderId: params.folderId,
    title: params.title,
    fileName: params.fileName,
    kind: 'html',
    format: 'html',
    mimeType: 'text/html',
    encoding: 'utf8',
    htmlContent: params.htmlContent,
    summary: params.summary,
    isDraft: true,
  });
}

export async function markDocumentOpened(uid, docItem) {
  if (!uid || !docItem || docItem.builtin) return;
  const docPath = `users/${uid}/documents/${docItem.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'documents', docItem.id), {
      lastOpenedAt: serverTimestamp(),
      openCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    // Log structured error but do not block user from viewing their document
    try {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    } catch {
      // handled in console
    }
  }
}

export async function fetchPayload(uid, docId, payloadCache) {
  if (payloadCache && payloadCache.has(docId)) return payloadCache.get(docId);
  const pPath = `users/${uid}/documentPayloads/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'documentPayloads', docId));
    if (!snap.exists()) return null;
    const data = snap.data();
    const cached = {
      encoding: data.encoding,
      htmlContent: data.htmlContent || '',
      bytes: data.fileBytes && typeof data.fileBytes.toUint8Array === 'function' ? data.fileBytes.toUint8Array() : null,
    };
    if (payloadCache) payloadCache.set(docId, cached);
    return cached;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, pPath);
    return null;
  }
}

export async function deleteDocuments(uid, docItems) {
  const targets = docItems.filter((d) => d && !d.builtin);
  if (targets.length === 0) return [];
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
    return targets.map((t) => t.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, basePath);
    return [];
  }
}

export async function syncAllFromFirestore(user, onProgress) {
  const report = (pct, detail, right = '') => {
    if (typeof onProgress === 'function') {
      onProgress({
        title: 'កំពុងផ្ទៀងផ្ទាត់ និងសមកាល Firestore...',
        pct,
        detail,
        right,
      });
    }
  };
  const uid = user.uid;
  report(15, 'កំពុងផ្ទៀងផ្ទាត់ព័ត៌មានសាលា និងគណនី...', 'ជំហាន 1/4');
  const workspace = await ensureWorkspace(user);

  report(42, 'កំពុងផ្ទុកពិន្ទុវាយតម្លៃសូចនាករ...', 'ជំហាន 2/4');
  const evaluations = await loadEvaluations(uid);

  report(68, 'កំពុងផ្ទុកថតឯកសារ...', 'ជំហាន 3/4');
  const folders = await loadFolders(uid);

  report(88, 'កំពុងផ្ទុកបញ្ជីឯកសារទាំងអស់...', 'ជំហាន 4/4');
  const documents = await loadDocuments(uid);

  report(100, `សមកាលរួចរាល់ • ${documents.length} ឯកសារ • ${folders.length} ថតផ្ទាល់ខ្លួន`, 'រួចរាល់');
  return { workspace, evaluations, folders, documents };
}
