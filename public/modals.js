// Floating bottom progress sheet, Document Viewer modal (with built-in report auto-save),
// and Edit / Note Editor modal (with auto-save & live sandboxed preview).

import {
  BUILTIN_BY_DRAFT_ID,
  MAX_HTML_CHARS,
  SAVE_DEBOUNCE_MS,
  STANDARD_FOLDERS,
  applyIframeFormValues,
  buildDefaultNoteHtml,
  buildStandardShortName,
  captureBuiltInReportHtml,
  clamp,
  copyTextToClipboard,
  el,
  formatBytes,
  getDocFolderId,
  getDocStandardIndex,
  isSafeHttpUrl,
  loadReportDraftValues,
  readIframeFormValues,
  sanitizeClientHtmlForPreview,
  saveReportDraftValues,
  showToast,
  toLatinDigits,
  triggerBlobDownload,
  wrapNoteBodyAsHtml,
} from './utils.js';

let activeBlobUrls = [];
let pendingModalCleanup = null;
let progressHideTimer = null;

// --- Floating Bottom Progress Sheet ---
export function setProgress({ title, pct = 0, detail = '', right = '' }) {
  const root = document.getElementById('progress-root');
  if (!root) return;
  clearTimeout(progressHideTimer);
  const safePct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));

  let card = root.querySelector('.progress-card');
  if (!card) {
    root.textContent = '';
    card = el('div', { class: 'progress-card', role: 'status', 'aria-live': 'polite' }, [
      el('div', { class: 'progress-top' }, [
        el('div', { class: 'progress-title' }, [
          el('span', { class: 'progress-ring' }, [el('span', { class: 'spinner' })]),
          el('span', { class: 'progress-title-text', text: '' }),
        ]),
        el('span', { class: 'progress-pct', text: '0%' }),
      ]),
      el('div', { class: 'progress-track' }, [
        el('div', { class: 'progress-fill', style: { width: '0%' } }),
      ]),
      el('div', { class: 'progress-bot' }, [
        el('span', { class: 'progress-detail', text: '' }),
        el('span', { class: 'progress-right', text: '' }),
      ]),
    ]);
    root.appendChild(card);
  }

  const titleEl = card.querySelector('.progress-title-text');
  const pctEl = card.querySelector('.progress-pct');
  const fillEl = card.querySelector('.progress-fill');
  const detailEl = card.querySelector('.progress-detail');
  const rightEl = card.querySelector('.progress-right');
  if (titleEl) titleEl.textContent = String(title || 'កំពុងដំណើរការ...');
  if (pctEl) pctEl.textContent = `${safePct}%`;
  if (fillEl) fillEl.style.width = `${safePct}%`;
  if (detailEl) detailEl.textContent = String(detail || '');
  if (rightEl) rightEl.textContent = String(right || '');

  root.hidden = false;
}

export function clearProgress(delayMs = 0) {
  const root = document.getElementById('progress-root');
  if (!root) return;
  clearTimeout(progressHideTimer);
  const hide = () => {
    root.hidden = true;
    root.textContent = '';
  };
  if (delayMs > 0) {
    progressHideTimer = setTimeout(hide, delayMs);
  } else {
    hide();
  }
}

// --- Modal Lifecycle ---
export function closeModal() {
  if (typeof pendingModalCleanup === 'function') {
    const fn = pendingModalCleanup;
    pendingModalCleanup = null;
    try {
      fn();
    } catch {
      // ignore cleanup errors
    }
  }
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

// --- Document Viewer Modal ---
export async function openDocumentViewer(docItem, ctx) {
  closeModal();
  const root = document.getElementById('modal-root');
  if (!root || !docItem) return;

  // Record open timestamp & count (non-blocking)
  if (typeof ctx.onRecordOpened === 'function') {
    ctx.onRecordOpened(docItem);
  }

  const actions = el('div', { class: 'modal-actions' });
  const body = el('div', { class: 'modal-body' });
  const titleEl = el('div', { class: 'modal-title', text: docItem.title });
  const modal = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, [
    el('div', { class: 'modal-head' }, [titleEl, actions]),
    body,
  ]);
  const closeBtn = el('button', { type: 'button', class: 'btn', text: '✕ បិទ', onclick: closeModal });

  root.onclick = (e) => {
    if (e.target === root) closeModal();
  };
  root.appendChild(modal);
  root.hidden = false;

  // 1. Built-in interactive HTML report or PDF
  if (docItem.builtin) {
    if (docItem.interactive) {
      const savePill = el('span', { class: 'save-pill', text: 'រក្សាទុកស្វ័យប្រវត្តិ' });
      const iframe = el('iframe', {
        src: docItem.src,
        title: docItem.title,
        sandbox: 'allow-scripts allow-same-origin allow-modals allow-downloads',
      });
      body.appendChild(iframe);

      let draftTimer = null;
      let dirty = false;

      const setPill = (text, cls = '') => {
        savePill.textContent = text;
        savePill.className = `save-pill${cls ? ` ${cls}` : ''}`;
      };

      const flushDraft = async () => {
        clearTimeout(draftTimer);
        draftTimer = null;
        if (!dirty) return;
        dirty = false;
        const values = readIframeFormValues(iframe);
        if (values && docItem.draftId) {
          saveReportDraftValues(docItem.draftId, values);
        }
        const user = ctx.getUser();
        if (!user || !docItem.draftId || typeof ctx.saveReportDraft !== 'function') {
          setPill('✓ រក្សាទុកក្នុងឧបករណ៍', '');
          return;
        }
        const liveHtml = captureBuiltInReportHtml(iframe);
        if (!liveHtml) return;
        setPill('កំពុងរក្សាទុក Firestore...', 'saving');
        const ok = await ctx.saveReportDraft(docItem, liveHtml);
        if (ok) {
          setPill('✓ រក្សាទុកស្វ័យប្រវត្តិ (Firestore)', '');
        } else {
          setPill('✓ រក្សាទុកក្នុងឧបករណ៍', 'warn');
        }
      };

      const scheduleDraft = () => {
        dirty = true;
        const values = readIframeFormValues(iframe);
        if (values && docItem.draftId) {
          saveReportDraftValues(docItem.draftId, values);
        }
        setPill(ctx.getUser() ? 'កំពុងរក្សាទុកស្វ័យប្រវត្តិ...' : '✓ រក្សាទុកក្នុងឧបករណ៍', ctx.getUser() ? 'saving' : '');
        clearTimeout(draftTimer);
        draftTimer = setTimeout(() => {
          flushDraft();
        }, 1500);
      };

      iframe.addEventListener('load', () => {
        try {
          const idoc = iframe.contentDocument;
          if (!idoc) return;
          if (docItem.draftId) {
            const savedVals = loadReportDraftValues(docItem.draftId);
            if (savedVals && applyIframeFormValues(iframe, savedVals)) {
              setPill('✓ បានស្ដារព្រាងចុងក្រោយ', '');
            }
          }
          idoc.addEventListener('input', scheduleDraft, true);
          idoc.addEventListener('change', scheduleDraft, true);
        } catch {
          // cross-origin guard
        }
      });

      pendingModalCleanup = () => {
        if (dirty) flushDraft();
        else clearTimeout(draftTimer);
      };

      actions.appendChild(savePill);
      actions.appendChild(
        el('button', {
          type: 'button',
          class: 'btn btn-sm',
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
          class: 'btn btn-ok btn-sm',
          text: '⬇ HTML',
          onclick: async () => {
            const liveHtml = captureBuiltInReportHtml(iframe);
            if (liveHtml) {
              triggerBlobDownload(new Blob([liveHtml], { type: 'text/html;charset=utf-8' }), docItem.fileName);
            } else {
              await ctx.downloadDoc(docItem);
            }
          },
        }),
      );
      actions.appendChild(
        el('button', {
          type: 'button',
          class: 'btn btn-primary btn-sm',
          text: '💾 រក្សាទុកច្បាប់ថ្មី',
          onclick: async () => {
            if (!ctx.getUser()) {
              showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីរក្សាទុកចូល Firestore។', 'err');
              return;
            }
            const liveHtml = captureBuiltInReportHtml(iframe);
            if (!liveHtml) {
              showToast('សូមរង់ចាំឱ្យរបាយការណ៍ផ្ទុកចប់ជាមុនសិន។', 'err');
              return;
            }
            await ctx.saveReportSnapshot(docItem, liveHtml, ctx.indicatorKey || docItem.indicatorKey);
          },
        }),
      );
    } else {
      const iframe = el('iframe', { src: docItem.src, title: docItem.title });
      body.appendChild(iframe);
      actions.appendChild(
        el('button', {
          type: 'button',
          class: 'btn btn-sm',
          text: '🖨 បោះពុម្ព',
          onclick: () => {
            try {
              iframe.contentWindow?.print();
            } catch {
              ctx.downloadDoc(docItem);
            }
          },
        }),
      );
      actions.appendChild(
        el('button', {
          type: 'button',
          class: 'btn btn-ok btn-sm',
          text: '⬇ ទាញយក PDF',
          onclick: () => ctx.downloadDoc(docItem),
        }),
      );
    }
    actions.appendChild(closeBtn);
    return;
  }

  // 2. External link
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
              const ok = await copyTextToClipboard(docItem.url);
              showToast(ok ? 'បានចម្លងតំណ!' : 'មិនអាចចម្លងបានទេ។', ok ? 'ok' : 'err');
            },
          }),
          el('button', {
            type: 'button',
            class: 'btn btn-ok',
            text: '⬇ ទាញយក HTML',
            onclick: () => ctx.downloadDoc(docItem),
          }),
        ]),
      ]),
    );
    actions.appendChild(
      el('button', {
        type: 'button',
        class: 'btn btn-sm',
        text: '✏️ កែ',
        onclick: () => openEditDocumentModal(docItem, ctx),
      }),
    );
    actions.appendChild(closeBtn);
    return;
  }

  // 3. Firestore payload document
  body.appendChild(el('div', { class: 'loading-card', text: 'កំពុងទាញឯកសារពី Firestore...' }));
  actions.appendChild(closeBtn);

  const payload = await ctx.getPayload(docItem);
  // Abort rendering if modal was closed/switched while loading
  if (!root.contains(modal)) return;

  body.textContent = '';
  if (!payload) {
    body.appendChild(el('div', { class: 'modal-card', text: 'មិនអាចបើកឯកសារបានទេ។' }));
    return;
  }

  actions.textContent = '';
  const linkedBuiltin = docItem.isDraft ? BUILTIN_BY_DRAFT_ID[docItem.id] : null;
  if (linkedBuiltin) {
    actions.appendChild(
      el('button', {
        type: 'button',
        class: 'btn btn-primary btn-sm',
        text: '📝 បំពេញបន្តក្នុងទម្រង់ដើម',
        onclick: () => openDocumentViewer(linkedBuiltin, ctx),
      }),
    );
  }
  actions.appendChild(
    el('button', {
      type: 'button',
      class: 'btn btn-sm',
      text: '✏️ កែ',
      onclick: () => openEditDocumentModal(docItem, ctx),
    }),
  );

  const dlLabel = docItem.format === 'html' ? '⬇ ទាញយក HTML' : `⬇ ទាញយក ${docItem.format.toUpperCase()}`;

  if (payload.encoding === 'utf8' && docItem.format === 'html') {
    // Strictly sandboxed iframe: no scripts, no same-origin access
    const iframe = el('iframe', {
      sandbox: '',
      srcdoc: payload.htmlContent,
      title: docItem.title,
    });
    body.appendChild(iframe);
  } else if (payload.encoding === 'utf8') {
    body.appendChild(
      el('pre', {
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
      }),
    );
  } else if (payload.bytes && docItem.format === 'pdf') {
    const blobUrl = URL.createObjectURL(new Blob([payload.bytes], { type: 'application/pdf' }));
    activeBlobUrls.push(blobUrl);
    const iframe = el('iframe', { src: blobUrl, title: docItem.title });
    body.appendChild(iframe);
    actions.appendChild(
      el('button', {
        type: 'button',
        class: 'btn btn-sm',
        text: '🖨 បោះពុម្ព',
        onclick: () => {
          try {
            iframe.contentWindow?.print();
          } catch {
            ctx.downloadDoc(docItem);
          }
        },
      }),
    );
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
            onclick: () => ctx.downloadDoc(docItem),
          }),
        ]),
      ]),
    );
  }

  actions.appendChild(
    el('button', {
      type: 'button',
      class: 'btn btn-ok btn-sm',
      text: dlLabel,
      onclick: () => ctx.downloadDoc(docItem),
    }),
  );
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

// --- Edit Document & Note Editor Modal (with Auto-Save) ---
export async function openEditDocumentModal(initialDoc, ctx, defaults = {}) {
  if (!ctx.getUser()) {
    showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីកែសម្រួល ឬបង្កើតកំណត់ត្រាក្នុង Firestore។', 'err');
    return;
  }
  if (initialDoc && initialDoc.builtin) {
    openDocumentViewer(initialDoc, ctx);
    return;
  }

  closeModal();
  const root = document.getElementById('modal-root');
  if (!root) return;

  const isNewNote = !initialDoc;
  let currentDoc = initialDoc ? { ...initialDoc } : null;
  const isTextEditable = isNewNote
    || currentDoc.kind === 'note'
    || currentDoc.kind === 'html'
    || currentDoc.kind === 'ai_html'
    || currentDoc.format === 'html'
    || currentDoc.format === 'txt'
    || currentDoc.format === 'csv';
  const isHtmlContent = isNewNote
    || currentDoc.kind === 'note'
    || currentDoc.format === 'html';

  let loadedContent = '';
  if (isNewNote) {
    const ws = ctx.getWorkspace();
    loadedContent = buildDefaultNoteHtml('', ws.schoolName, ws.academicYear);
  }

  const savePill = el('span', { class: 'save-pill', text: 'រក្សាទុកស្វ័យប្រវត្តិ' });
  const setPill = (text, cls = '') => {
    savePill.textContent = text;
    savePill.className = `save-pill${cls ? ` ${cls}` : ''}`;
  };

  const titleHeading = el('div', {
    class: 'modal-title',
    text: isNewNote ? '📝 បង្កើតកំណត់ត្រាថ្មី (Auto-save)' : '✏️ កែសម្រួលឯកសារ (Auto-save)',
  });
  const body = el('div', { class: 'modal-body padded' });
  const actions = el('div', { class: 'modal-actions' }, [
    savePill,
    el('button', { type: 'button', class: 'btn btn-sm', text: '✕ បិទ', onclick: closeModal }),
  ]);
  const modal = el('div', { class: 'modal modal-md', role: 'dialog', 'aria-modal': 'true' }, [
    el('div', { class: 'modal-head' }, [titleHeading, actions]),
    body,
  ]);

  root.onclick = (e) => {
    if (e.target === root) closeModal();
  };
  root.appendChild(modal);
  root.hidden = false;

  if (!isNewNote && isTextEditable && currentDoc.hasPayload) {
    body.appendChild(el('div', { class: 'loading-card', text: 'កំពុងផ្ទុកមាតិកា...' }));
    const payload = await ctx.getPayload(currentDoc);
    if (!root.contains(modal)) return;
    loadedContent = payload?.encoding === 'utf8' ? (payload.htmlContent || '') : '';
    body.textContent = '';
  }

  const standards = ctx.getStandards();
  const customFolders = ctx.getFolders();

  const initStd = currentDoc
    ? getDocStandardIndex(currentDoc)
    : Number.isInteger(defaults.standardIndex) ? defaults.standardIndex : -1;
  const initIndicator = currentDoc
    ? currentDoc.indicatorKey
    : defaults.indicatorKey || (initStd >= 0 ? `s${initStd + 1}_general` : 'general');
  const initFolder = currentDoc
    ? getDocFolderId(currentDoc)
    : defaults.folderId || (initStd >= 0 ? `std_${initStd + 1}` : 'general');
  const isCustomInitFolder = customFolders.some((f) => f.id === initFolder);

  const titleInput = el('input', {
    type: 'text',
    maxlength: 200,
    placeholder: isNewNote ? 'ឧ. កំណត់ហេតុប្រជុំគណៈកម្មការសាលា...' : 'ចំណងជើងឯកសារ',
    value: currentDoc ? currentDoc.title : '',
  });
  const summaryInput = el('input', {
    type: 'text',
    maxlength: 600,
    placeholder: 'កំណត់ចំណាំខ្លី (ស្រេចចិត្ត)',
    value: currentDoc ? (currentDoc.summary || '') : '',
  });

  const stdSelect = el('select', {}, [
    el('option', { value: '-1', text: 'ទូទៅ (មិនកំណត់ស្តង់ដា)', selected: initStd === -1 }),
    ...STANDARD_FOLDERS.map((sf, i) =>
      el('option', {
        value: String(i),
        text: `${sf.title}៖ ${buildStandardShortName(standards[i]?.n, i)}`,
        selected: initStd === i,
      }),
    ),
  ]);

  const indSelect = el('select');
  function populateIndicators(si, chosenKey) {
    indSelect.textContent = '';
    if (si < 0 || !standards[si]) {
      indSelect.appendChild(el('option', { value: 'general', text: 'ទូទៅ (មិនភ្ជាប់សូចនាករ)', selected: true }));
      return;
    }
    const genKey = `s${si + 1}_general`;
    indSelect.appendChild(el('option', {
      value: genKey,
      text: `ទូទៅក្នុង${STANDARD_FOLDERS[si].title}`,
      selected: chosenKey === genKey,
    }));
    for (const it of standards[si].items || []) {
      const label = `${toLatinDigits(it.id)} — ${it.name}`;
      indSelect.appendChild(el('option', {
        value: it.key,
        text: label.length > 82 ? `${label.slice(0, 80)}…` : label,
        selected: chosenKey === it.key,
      }));
    }
  }
  populateIndicators(initStd, initIndicator);

  const folderSelect = el('select', {}, [
    el('option', { value: '', text: 'តាមស្តង់ដា (លំនាំដើម)', selected: !isCustomInitFolder }),
    ...customFolders.map((f) =>
      el('option', { value: f.id, text: `📁 ${f.name}`, selected: isCustomInitFolder && initFolder === f.id }),
    ),
  ]);

  let urlInput = null;
  let fmtSelect = null;
  if (currentDoc && currentDoc.kind === 'link') {
    urlInput = el('input', {
      type: 'url',
      maxlength: 1000,
      placeholder: 'https://...',
      value: currentDoc.url || '',
    });
    fmtSelect = el('select', {}, [
      ['pdf', 'PDF (.pdf)'],
      ['docx', 'Word (.docx)'],
      ['doc', 'Word (.doc)'],
      ['xlsx', 'Excel (.xlsx)'],
      ['xls', 'Excel (.xls)'],
      ['html', 'HTML / គេហទំព័រ'],
      ['image', 'រូបភាព'],
      ['other', 'ផ្សេងៗ'],
    ].map(([v, t]) => el('option', { value: v, text: t, selected: currentDoc.format === v })));
  }

  let contentArea = null;
  let editorSection = null;
  let editorTab = 'write';

  const getFormState = () => {
    const si = Number(stdSelect.value);
    const chosenCustom = folderSelect.value;
    const folderId = chosenCustom || (si >= 0 ? `std_${si + 1}` : 'general');
    return {
      title: clamp(titleInput.value, 200),
      summary: clamp(summaryInput.value, 600),
      standardIndex: Number.isInteger(si) ? si : -1,
      indicatorKey: indSelect.value || 'general',
      folderId,
      url: urlInput ? clamp(urlInput.value, 1000) : '',
      format: fmtSelect ? fmtSelect.value : currentDoc?.format || 'html',
      content: contentArea ? contentArea.value : '',
    };
  };

  let lastSavedSig = '';
  let lastSavedContent = loadedContent;
  let saveTimer = null;
  let savingPromise = null;
  let dirty = false;

  if (!isNewNote) {
    // Wait until contentArea is initialized below to snapshot initial signature
  }

  const doSave = async () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (savingPromise) return savingPromise;

    const state = getFormState();
    const sig = JSON.stringify(state);
    if (sig === lastSavedSig) {
      dirty = false;
      setPill('✓ រក្សាទុកក្នុង Firestore', '');
      return;
    }

    if (isNewNote && !currentDoc) {
      const hasBody = state.content.replace(/<[^>]*>/g, '').replace(/\s+/g, '').length > 0;
      if (!state.title && !hasBody) {
        dirty = false;
        setPill('រង់ចាំបញ្ចូលទិន្នន័យ...', '');
        return;
      }
    }
    if (!state.title && currentDoc) {
      setPill('⚠ ត្រូវការចំណងជើង', 'warn');
      return;
    }
    if (currentDoc?.kind === 'link' && !isSafeHttpUrl(state.url)) {
      setPill('⚠ តំណ URL ត្រូវមាន https://', 'warn');
      return;
    }
    if (contentArea && state.content.length > MAX_HTML_CHARS) {
      setPill('⚠ មាតិកាធំពេក', 'warn');
      return;
    }

    dirty = false;
    setPill('កំពុងរក្សាទុក...', 'saving');

    savingPromise = (async () => {
      try {
        if (!currentDoc) {
          const noteTitle = state.title || 'កំណត់ត្រាថ្មី';
          const html = wrapNoteBodyAsHtml(noteTitle, state.content);
          const created = await ctx.createNoteDoc({
            indicatorKey: state.indicatorKey,
            standardIndex: state.standardIndex,
            folderId: state.folderId,
            title: noteTitle,
            fileName: `${noteTitle.slice(0, 120)}.html`,
            summary: state.summary,
            htmlContent: html,
          });
          if (created) {
            currentDoc = created;
            lastSavedSig = sig;
            lastSavedContent = state.content;
            titleHeading.textContent = '✏️ កែសម្រួលកំណត់ត្រា (Auto-save)';
            setPill('✓ បានរក្សាទុកក្នុង Firestore', '');
          } else {
            setPill('⚠ រក្សាទុកមិនបាន', 'warn');
          }
          return;
        }

        const contentChanged = Boolean(contentArea) && state.content !== lastSavedContent;
        if (contentChanged && currentDoc.hasPayload) {
          const finalContent = isHtmlContent
            ? wrapNoteBodyAsHtml(state.title, state.content)
            : state.content;
          const updated = await ctx.updateDocWithPayload(currentDoc, {
            title: state.title,
            summary: state.summary,
            fileName: currentDoc.fileName,
            standardIndex: state.standardIndex,
            indicatorKey: state.indicatorKey,
            folderId: state.folderId,
            htmlContent: finalContent,
          });
          if (updated) {
            currentDoc = updated;
            lastSavedSig = sig;
            lastSavedContent = state.content;
            setPill('✓ បានរក្សាទុកក្នុង Firestore', '');
          } else {
            setPill('⚠ រក្សាទុកមិនបាន', 'warn');
          }
        } else {
          const updated = await ctx.updateDocMeta(currentDoc, {
            title: state.title,
            summary: state.summary,
            fileName: currentDoc.fileName,
            standardIndex: state.standardIndex,
            indicatorKey: state.indicatorKey,
            folderId: state.folderId,
            url: state.url,
            format: state.format,
          });
          if (updated) {
            currentDoc = updated;
            lastSavedSig = sig;
            setPill('✓ បានរក្សាទុកក្នុង Firestore', '');
          } else {
            setPill('⚠ រក្សាទុកមិនបាន', 'warn');
          }
        }
      } finally {
        savingPromise = null;
        if (dirty) scheduleSave();
      }
    })();

    return savingPromise;
  };

  const scheduleSave = () => {
    dirty = true;
    setPill('កំពុងរក្សាទុកស្វ័យប្រវត្តិ...', 'saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      doSave();
    }, SAVE_DEBOUNCE_MS);
  };

  if (isTextEditable) {
    contentArea = el('textarea', {
      class: 'note-editor-area',
      maxlength: MAX_HTML_CHARS,
      placeholder: isHtmlContent
        ? 'សរសេរខ្លឹមសារកំណត់ត្រា ឬកូដ HTML...'
        : 'សរសេរអត្ថបទ...',
      value: loadedContent,
      oninput: scheduleSave,
    });

    const insertSnippet = (snippet) => {
      if (!contentArea) return;
      const start = contentArea.selectionStart ?? contentArea.value.length;
      const end = contentArea.selectionEnd ?? contentArea.value.length;
      const val = contentArea.value;
      contentArea.value = `${val.slice(0, start)}${snippet}${val.slice(end)}`;
      contentArea.selectionStart = contentArea.selectionEnd = start + snippet.length;
      contentArea.focus();
      scheduleSave();
    };

    const contentHost = el('div');
    const renderEditorBody = () => {
      contentHost.textContent = '';
      if (editorTab === 'write') {
        if (isHtmlContent) {
          const today = new Date();
          const dateStr = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
          contentHost.appendChild(
            el('div', { class: 'note-toolbar' }, [
              el('button', { type: 'button', class: 'btn btn-sm', text: '+ ចំណងជើង', onclick: () => insertSnippet('\n<h2>ចំណងជើងរង</h2>\n') }),
              el('button', { type: 'button', class: 'btn btn-sm', text: '+ បញ្ជី', onclick: () => insertSnippet('\n<ul>\n  <li>ចំណុចទី១</li>\n  <li>ចំណុចទី២</li>\n</ul>\n') }),
              el('button', { type: 'button', class: 'btn btn-sm', text: '+ តារាង', onclick: () => insertSnippet('\n<table>\n  <tr><th>ល.រ</th><th>បរិយាយ</th><th>ចំនួន</th><th>ផ្សេងៗ</th></tr>\n  <tr><td>១</td><td>...</td><td>...</td><td>...</td></tr>\n</table>\n') }),
              el('button', { type: 'button', class: 'btn btn-sm', text: '+ កាលបរិច្ឆេទ', onclick: () => insertSnippet(`ថ្ងៃទី ${dateStr}`) }),
              el('button', { type: 'button', class: 'btn btn-sm', text: '+ ហត្ថលេខា', onclick: () => insertSnippet('\n<div style="display:flex;justify-content:space-between;margin-top:32px;text-align:center"><div>អ្នករៀបចំ<br><br><br>....................</div><div>នាយកសាលា<br><br><br>....................</div></div>\n') }),
            ]),
          );
        }
        contentHost.appendChild(contentArea);
      } else {
        const previewHtml = sanitizeClientHtmlForPreview(
          wrapNoteBodyAsHtml(titleInput.value || 'មើលជាមុន', contentArea.value),
        );
        contentHost.appendChild(
          el('iframe', {
            class: 'preview-frame',
            style: { height: '320px' },
            sandbox: '',
            srcdoc: previewHtml,
            title: 'Note Preview',
          }),
        );
      }
    };

    const btnWrite = el('button', { type: 'button', class: 'sub-tab on', text: '✏️ សរសេរ / កែសម្រួល' });
    const btnPrev = el('button', { type: 'button', class: 'sub-tab', text: '👁 មើលជាមុន' });
    btnWrite.onclick = () => {
      editorTab = 'write';
      btnWrite.classList.add('on');
      btnPrev.classList.remove('on');
      renderEditorBody();
    };
    btnPrev.onclick = () => {
      editorTab = 'preview';
      btnPrev.classList.add('on');
      btnWrite.classList.remove('on');
      renderEditorBody();
    };

    editorSection = el('div', { style: { marginTop: '12px' } }, [
      isHtmlContent ? el('div', { class: 'sub-tabs' }, [btnWrite, btnPrev]) : el('label', { text: 'មាតិកាអត្ថបទ' }),
      contentHost,
    ]);
    renderEditorBody();
  }

  titleInput.addEventListener('input', scheduleSave);
  summaryInput.addEventListener('input', scheduleSave);
  stdSelect.addEventListener('change', () => {
    const nextSi = Number(stdSelect.value);
    populateIndicators(nextSi, nextSi >= 0 ? `s${nextSi + 1}_general` : 'general');
    scheduleSave();
  });
  indSelect.addEventListener('change', scheduleSave);
  folderSelect.addEventListener('change', scheduleSave);
  if (urlInput) urlInput.addEventListener('input', scheduleSave);
  if (fmtSelect) fmtSelect.addEventListener('change', scheduleSave);

  if (!isNewNote) {
    lastSavedSig = JSON.stringify(getFormState());
  }

  pendingModalCleanup = () => {
    if (dirty || saveTimer) {
      doSave();
    }
  };

  const grid = el('div', { class: 'form-grid' }, [
    el('div', { class: 'full' }, [el('label', { text: 'ចំណងជើងឯកសារ *' }), titleInput]),
    el('div', {}, [el('label', { text: 'ថតស្តង់ដា' }), stdSelect]),
    el('div', {}, [el('label', { text: 'ថតផ្ទាល់ខ្លួន' }), folderSelect]),
    el('div', { class: 'full' }, [el('label', { text: 'សូចនាករ' }), indSelect]),
    urlInput ? el('div', {}, [el('label', { text: 'តំណ URL (https://...) *' }), urlInput]) : null,
    fmtSelect ? el('div', {}, [el('label', { text: 'ប្រភេទឯកសារ' }), fmtSelect]) : null,
    el('div', { class: 'full' }, [el('label', { text: 'កំណត់ចំណាំ / សេចក្តីសង្ខេប' }), summaryInput]),
  ]);

  body.appendChild(grid);
  if (editorSection) body.appendChild(editorSection);
  body.appendChild(
    el('div', { class: 'bt', style: { marginTop: '12px', justifyContent: 'space-between', alignItems: 'center' } }, [
      el('span', { class: 'note', style: { margin: 0 }, text: 'រាល់ការផ្លាស់ប្តូរត្រូវបានរក្សាទុកស្វ័យប្រវត្តិក្រោយ 1.2 វិនាទី និងពេលបិទផ្ទាំង។' }),
      el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: '💾 រក្សាទុកឥឡូវ', onclick: () => doSave() }),
    ]),
  );

  titleInput.focus();
}
