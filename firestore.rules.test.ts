/**
 * Phase 0 Firestore Security Rules Test Suite (Dirty Dozen).
 * Run against the Firebase Firestore Emulator with @firebase/rules-unit-testing.
 */
import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Bytes,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-model-primary-school-2026';

async function run() {
  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });

  const alice = testEnv.authenticatedContext('alice', {
    email: 'alice@example.com',
    email_verified: true,
  });
  const unverified = testEnv.authenticatedContext('unverified', {
    email: 'u@example.com',
    email_verified: false,
  });
  const anon = testEnv.unauthenticatedContext();

  const aliceDb = alice.firestore();
  const unverifiedDb = unverified.firestore();
  const anonDb = anon.firestore();

  const workspacePayload = (uid: string) => ({
    ownerId: uid,
    displayName: 'Alice',
    email: `${uid}@example.com`,
    schoolName: 'សាលាបឋមសិក្សាគំរូ',
    academicYear: '2025-2026',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const evalPayload = (uid: string, key = 's1_1_1') => ({
    ownerId: uid,
    indicatorKey: key,
    standardIndex: 0,
    value: '96',
    numerator: '48',
    denominator: '50',
    checks: [],
    choice: 0,
    score: 3,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    // Seed Bob's workspace via admin bypass
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'bob'), workspacePayload('bob'));
    });

    // 1. Unauthenticated read denied
    await assertFails(getDoc(doc(anonDb, 'users', 'bob', 'evaluations', 's1_1_1')));

    // 2. Unverified email create denied
    await assertFails(setDoc(doc(unverifiedDb, 'users', 'unverified'), workspacePayload('unverified')));

    // 3. Cross-tenant PII read denied
    await assertFails(getDoc(doc(aliceDb, 'users', 'bob')));

    // 4. Users collection list scrape denied
    await assertFails(getDocs(collection(aliceDb, 'users')));

    // 7. Orphaned subcollection write denied before workspace exists
    await assertFails(setDoc(doc(aliceDb, 'users', 'alice', 'evaluations', 's1_1_1'), evalPayload('alice')));

    // 6. Shadow field denied
    await assertFails(setDoc(doc(aliceDb, 'users', 'alice'), { ...workspacePayload('alice'), isAdmin: true }));

    // Valid workspace creation succeeds
    await assertSucceeds(setDoc(doc(aliceDb, 'users', 'alice'), workspacePayload('alice')));

    // 5. Identity spoofing denied
    await assertFails(setDoc(doc(aliceDb, 'users', 'alice', 'evaluations', 's1_1_1'), evalPayload('bob')));

    // Valid evaluation creation succeeds
    await assertSucceeds(setDoc(doc(aliceDb, 'users', 'alice', 'evaluations', 's1_1_1'), evalPayload('alice')));

    // 8. Backdated timestamp denied
    await assertFails(
      setDoc(doc(aliceDb, 'users', 'alice', 'documents', 'doc1'), {
        ownerId: 'alice',
        indicatorKey: 's1_1_1',
        title: 'Test',
        fileName: 'test.pdf',
        kind: 'link',
        format: 'pdf',
        mimeType: 'application/pdf',
        sizeBytes: 0,
        url: 'https://moeys.gov.kh/doc.pdf',
        summary: '',
        sourceUrls: [],
        sourceTitles: [],
        hasPayload: false,
        createdAt: Timestamp.fromMillis(1000),
        updatedAt: serverTimestamp(),
      }),
    );

    // 9. Malicious URL scheme denied
    await assertFails(
      setDoc(doc(aliceDb, 'users', 'alice', 'documents', 'doc2'), {
        ownerId: 'alice',
        indicatorKey: 's1_1_1',
        title: 'Bad',
        fileName: 'bad.html',
        kind: 'link',
        format: 'html',
        mimeType: 'text/html',
        sizeBytes: 0,
        url: 'javascript:alert(1)',
        summary: '',
        sourceUrls: [],
        sourceTitles: [],
        hasPayload: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    // 10. Oversized doc ID denied
    await assertFails(
      setDoc(doc(aliceDb, 'users', 'alice', 'documents', 'a'.repeat(200)), {
        ownerId: 'alice',
        indicatorKey: 's1_1_1',
        title: 'Long ID',
        fileName: 'a.pdf',
        kind: 'link',
        format: 'pdf',
        mimeType: 'application/pdf',
        sizeBytes: 0,
        url: 'https://moeys.gov.kh/a.pdf',
        summary: '',
        sourceUrls: [],
        sourceTitles: [],
        hasPayload: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    // 11. Non-atomic create with hasPayload=true denied
    await assertFails(
      setDoc(doc(aliceDb, 'users', 'alice', 'documents', 'doc3'), {
        ownerId: 'alice',
        indicatorKey: 's1_1_1',
        title: 'Orphan',
        fileName: 'orphan.html',
        kind: 'html',
        format: 'html',
        mimeType: 'text/html',
        sizeBytes: 12,
        url: '',
        summary: '',
        sourceUrls: [],
        sourceTitles: [],
        hasPayload: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    // Valid atomic create of document + payload succeeds
    const batch = writeBatch(aliceDb);
    batch.set(doc(aliceDb, 'users', 'alice', 'documents', 'doc_ok'), {
      ownerId: 'alice',
      indicatorKey: 's1_1_1',
      title: 'Valid Report',
      fileName: 'report.html',
      kind: 'html',
      format: 'html',
      mimeType: 'text/html',
      sizeBytes: 15,
      url: '',
      summary: 'Sample',
      sourceUrls: [],
      sourceTitles: [],
      hasPayload: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(aliceDb, 'users', 'alice', 'documentPayloads', 'doc_ok'), {
      ownerId: 'alice',
      documentId: 'doc_ok',
      indicatorKey: 's1_1_1',
      encoding: 'utf8',
      htmlContent: '<h1>Report</h1>',
      fileBytes: Bytes.fromUint8Array(new Uint8Array(0)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(batch.commit());

    // Valid scoped list query succeeds
    await assertSucceeds(
      getDocs(query(collection(aliceDb, 'users', 'alice', 'documents'), where('ownerId', '==', 'alice'))),
    );

    // 12. Value poisoning update & listing documentPayloads denied
    await assertFails(
      updateDoc(doc(aliceDb, 'users', 'alice', 'evaluations', 's1_1_1'), {
        score: 99,
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(getDocs(collection(aliceDb, 'users', 'alice', 'documentPayloads')));

    console.log('All Dirty Dozen Firestore rules tests passed.');
  } finally {
    await testEnv.cleanup();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
