// ថតផ្ទុកឯកសារ (Archive View), reusable document card grid, and verification-means-focused AI panel.
// Strictly uses safe DOM helpers (el / svgEl / textContent) — zero innerHTML on untrusted data.

import {
  ALL_BUILTIN_DOCS_DEDUPED,
  DOC_TEMPLATES,
  FOLDER_COLORS,
  MAX_FILE_BYTES,
  STANDARD_FOLDERS,
  buildStandardShortName,
  clamp,
  docTypeSvg,
  el,
  formatBadgeInfo,
  formatBytes,
  formatDateTime,
  formatRelativeKhmer,
  formatShortDateTime,
  getDocActivity,
  getDocFolderId,
  getDocStandardIndex,
  isSafeHttpUrl,
  miniSvg,
  sanitizeZipFileName,
  showToast,
  toKhmerDigits,
  toLatinDigits,
  toMillis,
} from './utils.js';

export function isDocEdited(docItem, activity) {
  if (docItem.builtin) return false;
  if (docItem.isDraft || docItem._wasEdited) return true;
  if (!activity.editedAt) return false;
  const created = toMillis(docItem.createdAt);
  if (created > 0 && Math.abs(activity.editedAt - created) < 2500) return false;
  return true;
}

function getIndicatorPillText(docItem, indicatorByKey, customFolderById, standards) {
  const folderId = getDocFolderId(docItem);
  const custom = customFolderById.get(folderId);
  if (custom) return `📁 ${custom.name}`;
  const si = getDocStandardIndex(docItem);
  if (docItem.indicatorLabel && si >= 0) {
    return `${STANDARD_FOLDERS[si].title} · ${docItem.indicatorLabel}`;
  }
  const ind = indicatorByKey.get(docItem.indicatorKey);
  if (ind && si >= 0) {
    return `${STANDARD_FOLDERS[si].title} · ${ind.id}`;
  }
  if (si >= 0) {
    return STANDARD_FOLDERS[si]?.title || `ស្តង់ដាទី${toKhmerDigits(si + 1)}`;
  }
  return 'ទូទៅ';
}

// --- Reusable Document Card (used in Archive view AND Indicator document page) ---
export function renderDocCard(item, opts) {
  const {
    activity,
    isLatest,
    isSelected,
    confirmDeleteId,
    standards,
    indicatorByKey,
    customFolderById,
    onToggleSelect,
    onView,
    onEdit,
    onCopyLink,
    onPrint,
    onDownload,
    onRequestDelete,
    onConfirmDelete,
    onCancelDelete,
  } = opts;

  const badge = formatBadgeInfo(item);
  const opened = activity.openedAt > 0;
  const edited = isDocEdited(item, activity);
  const si = getDocStandardIndex(item);
  const stdLineText = si >= 0
    ? `${STANDARD_FOLDERS[si].title}៖ ${buildStandardShortName(standards[si]?.n, si)}`
    : 'ថតទូទៅ';

  const topLeft = el('div', { class: 'af-preview-top' }, [
    el('input', {
      type: 'checkbox',
      class: 'af-check',
      checked: isSelected,
      'aria-label': `Select ${item.title}`,
      onclick: (e) => e.stopPropagation(),
      onchange: (e) => onToggleSelect(item, e.target.checked),
    }),
    isLatest ? el('span', { class: 'af-badge latest', text: 'ថ្មីបំផុត' }) : null,
    opened && (!edited || activity.openedAt >= activity.editedAt)
      ? el('span', { class: 'af-badge opened', text: '👁 បានបើក' })
      : null,
    edited
      ? el('span', { class: 'af-badge edited', text: '✏️ បានកែ' })
      : null,
  ]);

  const preview = el(
    'div',
    {
      class: 'af-preview',
      title: 'ចុចដើម្បីបើកមើល',
      onclick: () => onView(item),
    },
    [
      topLeft,
      docTypeSvg(item),
      el('span', { class: 'af-fmt-pill', text: badge.label }),
    ],
  );

  // Timestamp row (matching screenshot)
  let timeRow;
  if (opened && (!edited || activity.openedAt >= activity.editedAt)) {
    timeRow = el('div', { class: 'af-time-line recent' }, [
      miniSvg('eye', 11),
      `បើក៖ ${formatShortDateTime(activity.openedAt)}`,
      el('span', { style: { fontWeight: '500', opacity: '0.85' }, text: `(${formatRelativeKhmer(activity.openedAt)})` }),
    ]);
  } else if (edited && activity.editedAt > 0) {
    timeRow = el('div', { class: 'af-time-line recent-edit' }, [
      miniSvg('edit', 11),
      `កែ៖ ${formatShortDateTime(activity.editedAt)}`,
      el('span', { style: { fontWeight: '500', opacity: '0.85' }, text: `(${formatRelativeKhmer(activity.editedAt)})` }),
    ]);
  } else {
    const stamp = activity.updatedAt > 0 ? formatDateTime(activity.updatedAt) : 'គំរូភ្ជាប់ស្រាប់';
    timeRow = el('div', { class: 'af-time-line' }, [
      miniSvg('clock', 11),
      stamp,
    ]);
  }

  const sizeText = item.sizeBytes ? formatBytes(item.sizeBytes) : item.kind === 'link' ? 'URL' : '';
  const indPillText = getIndicatorPillText(item, indicatorByKey, customFolderById, standards);

  const statusRow = el('div', { class: 'af-status-row' }, [
    item.builtin
      ? el('span', { class: 'af-store-pill builtin', text: 'គំរូដើមភ្ជាប់ស្រាប់' })
      : el('span', { class: 'af-store-pill', text: 'Firestore ✓' }),
    item.isDraft ? el('span', { class: 'af-store-pill draft', text: 'ព្រាងស្វ័យប្រវត្តិ' }) : null,
  ]);

  const body = el('div', { class: 'af-body' }, [
    el('div', {
      class: 'af-doc-title',
      title: item.title,
      text: item.title,
      onclick: () => onView(item),
    }),
    timeRow,
    el('div', { class: 'af-std-line', title: stdLineText, text: stdLineText }),
    el('div', { class: 'af-meta-pills' }, [
      sizeText ? el('span', { text: sizeText }) : null,
      el('span', { class: 'af-ind-pill', title: indPillText, text: indPillText }),
    ]),
    statusRow,
  ]);

  // Footer (cleanly spaced, zero overlap)
  let foot;
  if (!item.builtin && confirmDeleteId === item.id) {
    foot = el('div', { class: 'af-foot' }, [
      el('div', { class: 'af-confirm-row' }, [
        el('button', {
          type: 'button',
          class: 'btn btn-danger btn-sm',
          style: { flex: '1' },
          text: 'បញ្ជាក់លុប?',
          onclick: () => onConfirmDelete(item),
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-sm',
          text: 'ទេ',
          onclick: () => onCancelDelete(),
        }),
      ]),
    ]);
  } else {
    foot = el('div', { class: 'af-foot' }, [
      el('div', { class: 'af-foot-main' }, [
        el('button', {
          type: 'button',
          class: 'af-act-btn',
          title: 'បើកមើល',
          onclick: () => onView(item),
        }, [miniSvg('eye', 12), 'មើល']),
        !item.builtin || item.interactive
          ? el('button', {
              type: 'button',
              class: 'af-act-btn',
              title: item.builtin ? 'បើកបំពេញទម្រង់ដើម' : 'កែសម្រួល',
              onclick: () => onEdit(item),
            }, [miniSvg('edit', 12), 'កែ'])
          : null,
      ]),
      el('div', { class: 'af-foot-icons' }, [
        el('button', {
          type: 'button',
          class: 'af-ico-btn',
          title: 'ចម្លងតំណ / ឈ្មោះ',
          'aria-label': 'ចម្លងតំណ',
          onclick: () => onCopyLink(item),
        }, [miniSvg('link', 12)]),
        el('button', {
          type: 'button',
          class: 'af-ico-btn',
          title: 'បោះពុម្ព',
          'aria-label': 'បោះពុម្ព',
          onclick: () => onPrint(item),
        }, [miniSvg('print', 12)]),
        el('button', {
          type: 'button',
          class: 'af-ico-btn',
          title: 'ទាញយក',
          'aria-label': 'ទាញយក',
          onclick: () => onDownload(item),
        }, [miniSvg('download', 12)]),
        !item.builtin
          ? el('button', {
              type: 'button',
              class: 'af-ico-btn danger',
              title: 'លុប',
              'aria-label': 'លុប',
              onclick: () => onRequestDelete(item),
            }, [miniSvg('trash', 12)])
          : null,
      ]),
    ]);
  }

  return el('div', {
    class: `af-card${isSelected ? ' selected' : isLatest ? ' highlighted' : ''}`,
  }, [preview, body, foot]);
}

// --- Reusable AI Assistant Card (focused on មធ្យោបាយផ្ទៀងផ្ទាត់) ---
export function renderAiAssistantCard({
  contextKey,
  standardName,
  indicatorId,
  indicatorName,
  verificationItems,
  aiState,
  aiBusy,
  isSignedIn,
  onDraftChange,
  onRun,
  onSaveGenerated,
  onDownloadGenerated,
  onSaveSource,
}) {
  const vList = Array.isArray(verificationItems) ? verificationItems : [];
  if (!Array.isArray(aiState.selectedVerifIdx)) {
    aiState.selectedVerifIdx = vList.map((_, i) => i);
  }
  const selectedSet = new Set(aiState.selectedVerifIdx.filter((i) => i >= 0 && i < vList.length));

  const persist = () => onDraftChange(contextKey, aiState);

  let verifBox = null;
  if (vList.length > 0) {
    const countSpan = el('span', { text: '' });
    const toggleBtn = el('button', { type: 'button', class: 'btn btn-sm', text: '' });
    const checkboxEls = [];

    const syncVerifUi = () => {
      const allChecked = selectedSet.size === vList.length;
      countSpan.textContent = `មធ្យោបាយផ្ទៀងផ្ទាត់ដែល AI ត្រូវផ្តោត (${selectedSet.size}/${vList.length})`;
      toggleBtn.textContent = allChecked ? 'ដកធីកទាំងអស់' : 'ជ្រើសទាំងអស់';
      checkboxEls.forEach((cb, idx) => {
        cb.checked = selectedSet.has(idx);
      });
    };

    toggleBtn.onclick = () => {
      if (selectedSet.size === vList.length) selectedSet.clear();
      else vList.forEach((_, i) => selectedSet.add(i));
      aiState.selectedVerifIdx = Array.from(selectedSet).sort((a, b) => a - b);
      syncVerifUi();
      persist();
    };

    const listNode = el(
      'div',
      { class: 'verif-list' },
      vList.map((text, idx) => {
        const cb = el('input', {
          type: 'checkbox',
          checked: selectedSet.has(idx),
          onchange: (e) => {
            if (e.target.checked) selectedSet.add(idx);
            else selectedSet.delete(idx);
            aiState.selectedVerifIdx = Array.from(selectedSet).sort((a, b) => a - b);
            syncVerifUi();
            persist();
          },
        });
        checkboxEls.push(cb);
        return el('label', { class: 'verif-item' }, [cb, el('span', { text })]);
      }),
    );

    syncVerifUi();
    verifBox = el('div', { class: 'verif-box' }, [
      el('div', { class: 'verif-box-head' }, [countSpan, toggleBtn]),
      listNode,
    ]);
  }

  const templateSelect = el(
    'select',
    {
      onchange: (e) => {
        aiState.docTemplate = e.target.value;
        persist();
      },
    },
    DOC_TEMPLATES.map((t) =>
      el('option', { value: t.value, text: t.label, selected: (aiState.docTemplate || 'report') === t.value }),
    ),
  );

  const focusSelect = el(
    'select',
    {
      onchange: (e) => {
        aiState.siteFocus = e.target.value;
        persist();
      },
    },
    [
      ['all', 'ទាំងអស់ (ក្រសួង ស្ថាប័ន សាលានានា)'],
      ['moeys', 'ក្រសួងអប់រំ យុវជន និងកីឡា (moeys.gov.kh)'],
      ['plp', 'ថ្នាលបឋម PLP / ស្ថាប័នរដ្ឋ'],
      ['schools', 'សាលាបឋមសិក្សា និងមន្ទីរ/ការិយាល័យអប់រំ'],
    ].map(([v, t]) =>
      el('option', { value: v, text: t, selected: (aiState.siteFocus || 'all') === v }),
    ),
  );

  const queryInput = el('textarea', {
    placeholder: 'ឧ. ផ្តោតលើតារាងស្ថិតិតាមថ្នាក់ទី១-៦ ឬស្វែងរកសេចក្តីណែនាំផ្លូវការឆ្នាំ២០២៦...',
    maxlength: 500,
    value: aiState.query || '',
    oninput: (e) => {
      aiState.query = e.target.value;
      persist();
    },
  });

  const autoSaveToggle = el('label', { class: 'check-label', style: { marginTop: '8px' } }, [
    el('input', {
      type: 'checkbox',
      checked: aiState.autoSave !== false,
      onchange: (e) => {
        aiState.autoSave = e.target.checked;
        persist();
      },
    }),
    'រក្សាទុកស្វ័យប្រវត្តិចូល Firestore ក្រោយ AI ផលិតឯកសារ HTML រួច',
  ]);

  const resultBox = el('div');
  if (aiState.error) {
    resultBox.appendChild(el('div', { class: 'notice-bar warn', style: { marginTop: '10px' }, text: aiState.error }));
  }

  if (aiState.result) {
    const res = aiState.result;
    const sources = Array.isArray(res.sources) ? res.sources : [];
    const resCard = el('div', { class: 'ai-result' });

    if (res.mode === 'search') {
      resCard.appendChild(el('h3', { text: 'លទ្ធផលស្វែងរកតាមមធ្យោបាយផ្ទៀងផ្ទាត់' }));
      resCard.appendChild(el('div', { class: 'ai-summary', text: res.summary || 'មិនមានសេចក្តីសង្ខេប។' }));
    } else if (res.mode === 'generate') {
      resCard.appendChild(
        el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } }, [
          el('h3', { style: { margin: 0 }, text: 'ឯកសារផ្ទៀងផ្ទាត់ HTML ដែល AI បានផលិត' }),
          aiState.autoSavedDocId
            ? el('span', { class: 'save-pill', text: '✓ បានរក្សាទុកស្វ័យប្រវត្តិចូល Firestore' })
            : null,
        ]),
      );
      if (res.summary) {
        resCard.appendChild(el('p', { class: 'note', text: res.summary }));
      }
      const draftTitleInput = el('input', {
        type: 'text',
        value: aiState.draftTitle || res.title || '',
        maxlength: 200,
        style: { marginTop: '6px' },
        oninput: (e) => {
          aiState.draftTitle = e.target.value;
          persist();
        },
      });
      resCard.appendChild(el('label', { style: { marginTop: '8px' }, text: 'ចំណងជើងសម្រាប់រក្សាទុក' }));
      resCard.appendChild(draftTitleInput);
      resCard.appendChild(
        el('div', { class: 'bt' }, [
          el('button', {
            type: 'button',
            class: 'btn btn-primary btn-sm',
            text: aiState.autoSavedDocId ? '💾 រក្សាទុកច្បាប់បន្ថែម' : '💾 រក្សាទុកចូល Firestore',
            onclick: () => onSaveGenerated(clamp(aiState.draftTitle || res.title, 200), res),
          }),
          el('button', {
            type: 'button',
            class: 'btn btn-ok btn-sm',
            text: '⬇ ទាញយក HTML',
            onclick: () => onDownloadGenerated(res),
          }),
        ]),
      );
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
        const alreadySaved = aiState.savedSourceUrls?.has(src.url);
        sList.appendChild(
          el('div', { class: 'source-item' }, [
            el('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer', text: `${src.title} — ${src.url}` }),
            el('button', {
              type: 'button',
              class: `btn btn-sm${alreadySaved ? ' btn-ok' : ''}`,
              disabled: alreadySaved,
              text: alreadySaved ? '✓ បានរក្សាទុក' : '+ រក្សាទុកតំណ',
              onclick: () => onSaveSource(src),
            }),
          ]),
        );
      }
      resCard.appendChild(sList);
    }

    resultBox.appendChild(resCard);
  }

  return el('div', { class: 'card ai-card', style: { marginBottom: '0' } }, [
    el('div', { class: 'ai-head' }, [
      el('h2', { style: { margin: 0 }, text: 'ជំនួយការ AI ស្វែងរក & ផលិតឯកសារ' }),
      el('span', { class: 'ai-badge', text: 'ផ្តោតលើមធ្យោបាយផ្ទៀងផ្ទាត់' }),
    ]),
    el('p', {
      class: 'note',
      style: { marginTop: 0, marginBottom: '10px' },
      text: 'ជ្រើសចំណុចមធ្យោបាយផ្ទៀងផ្ទាត់ ដើម្បីឱ្យ AI ស្វែងរកប្រភពពីគេហទំព័រក្រសួង/ស្ថាប័ន/សាលានានា ឬផលិតទម្រង់ឯកសារ HTML ត្រឹមត្រូវតាមរដ្ឋបាលខ្មែរ។',
    }),
    verifBox,
    el('div', { class: 'form-grid' }, [
      el('div', {}, [el('label', { text: 'ប្រភេទទម្រង់ឯកសារ' }), templateSelect]),
      el('div', {}, [el('label', { text: 'ប្រភពអាទិភាពសម្រាប់ស្វែងរក' }), focusSelect]),
      el('div', { class: 'full' }, [el('label', { text: 'ពាក្យគន្លឹះ ឬសំណើបន្ថែម (ស្រេចចិត្ត)' }), queryInput]),
    ]),
    isSignedIn ? autoSaveToggle : null,
    el('div', { class: 'bt', style: { marginTop: '10px' } }, [
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        disabled: aiBusy,
        onclick: () => {
          const chosen = vList.filter((_, i) => selectedSet.has(i));
          onRun('search', { standardName, indicatorId, indicatorName, verificationItems: vList, selectedVerifications: chosen });
        },
      }, [aiBusy ? el('span', { class: 'spinner' }) : null, '🔍 ស្វែងរកតាមមធ្យោបាយផ្ទៀងផ្ទាត់']),
      el('button', {
        type: 'button',
        class: 'btn btn-ai',
        disabled: aiBusy,
        onclick: () => {
          const chosen = vList.filter((_, i) => selectedSet.has(i));
          onRun('generate', { standardName, indicatorId, indicatorName, verificationItems: vList, selectedVerifications: chosen });
        },
      }, [aiBusy ? el('span', { class: 'spinner' }) : null, '✨ ផលិតឯកសារ HTML']),
    ]),
    resultBox,
  ]);
}

// --- Full Archive View (ថតផ្ទុកឯកសារ) ---
export function renderArchiveView(ctx) {
  const {
    standards,
    allIndicators,
    indicatorByKey,
    savedDocs,
    customFolders,
    builtinActivity,
    archiveState,
    selectedIds,
    user,
    aiBusy,
    getAiState,
    onAiDraftChange,
    onRunAi,
    onSaveAiGenerated,
    onDownloadAiGenerated,
    onSaveAiSource,
    onStateChange,
    onUploadFiles,
    onCreateLink,
    onCreateFolder,
    onDeleteFolder,
    onOpenNewNote,
    onViewDoc,
    onEditDoc,
    onCopyLink,
    onPrintDoc,
    onDownloadDoc,
    onDeleteDocs,
    onSyncFirestore,
    onDownloadZip,
    onSignIn,
  } = ctx;

  const customFolderById = new Map(customFolders.map((f) => [f.id, f]));
  const allDocs = [...ALL_BUILTIN_DOCS_DEDUPED, ...savedDocs];

  const getFolderDocs = (folderKey) => {
    if (folderKey === 'all') return allDocs;
    if (folderKey === 'general') {
      return allDocs.filter((d) => getDocStandardIndex(d) === -1 && !customFolderById.has(getDocFolderId(d)));
    }
    const stdMatch = /^std_([1-5])$/.exec(folderKey);
    if (stdMatch) {
      const si = Number(stdMatch[1]) - 1;
      return allDocs.filter((d) => getDocFolderId(d) === folderKey || getDocStandardIndex(d) === si);
    }
    return allDocs.filter((d) => getDocFolderId(d) === folderKey);
  };

  const getActiveFolderLabel = () => {
    if (archiveState.activeFolder === 'all') return 'ទាំងអស់';
    if (archiveState.activeFolder === 'general') return 'ទូទៅ';
    const stdMatch = /^std_([1-5])$/.exec(archiveState.activeFolder);
    if (stdMatch) return STANDARD_FOLDERS[Number(stdMatch[1]) - 1]?.title || 'ទាំងអស់';
    const cf = customFolderById.get(archiveState.activeFolder);
    return cf ? cf.name : 'ទូទៅ';
  };

  const getUploadTarget = () => {
    const f = archiveState.activeFolder;
    const stdMatch = /^std_([1-5])$/.exec(f);
    if (stdMatch) {
      const si = Number(stdMatch[1]) - 1;
      return { standardIndex: si, indicatorKey: `s${si + 1}_general`, folderId: f, label: STANDARD_FOLDERS[si].title };
    }
    const cf = customFolderById.get(f);
    if (cf) {
      const si = Number.isInteger(cf.parentStandard) ? cf.parentStandard : -1;
      return {
        standardIndex: si,
        indicatorKey: si >= 0 ? `s${si + 1}_general` : 'general',
        folderId: cf.id,
        label: cf.name,
      };
    }
    return { standardIndex: -1, indicatorKey: 'general', folderId: 'general', label: 'ទូទៅ' };
  };

  // Determine single most recently opened/edited doc across current visible folder
  const computeVisibleList = () => {
    const inFolder = getFolderDocs(archiveState.activeFolder);
    const enriched = inFolder.map((docItem) => {
      const activity = getDocActivity(docItem, builtinActivity);
      const opened = activity.openedAt > 0;
      const edited = isDocEdited(docItem, activity);
      const recent = opened || edited;
      return { doc: docItem, activity, opened, edited, recent };
    });

    const counts = {
      all: enriched.length,
      recent: enriched.filter((e) => e.recent).length,
      edited: enriched.filter((e) => e.edited).length,
      opened: enriched.filter((e) => e.opened).length,
    };

    const q = clamp(archiveState.searchQuery || '', 150).toLowerCase();
    let filtered = enriched.filter((e) => {
      if (archiveState.statusFilter === 'recent' && !e.recent) return false;
      if (archiveState.statusFilter === 'edited' && !e.edited) return false;
      if (archiveState.statusFilter === 'opened' && !e.opened) return false;
      if (!q) return true;
      const d = e.doc;
      const ind = indicatorByKey.get(d.indicatorKey);
      const cf = customFolderById.get(getDocFolderId(d));
      const si = getDocStandardIndex(d);
      const hay = [
        d.title,
        d.fileName,
        d.summary,
        d.format,
        d.indicatorKey,
        ind?.id,
        ind ? toLatinDigits(ind.id) : '',
        ind?.name,
        cf?.name,
        si >= 0 ? STANDARD_FOLDERS[si].title : 'ទូទៅ',
        si >= 0 ? standards[si]?.n : '',
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });

    // Float recently opened/edited docs to the top
    filtered.sort((a, b) => {
      const aAct = Math.max(a.activity.openedAt, a.edited ? a.activity.editedAt : 0);
      const bAct = Math.max(b.activity.openedAt, b.edited ? b.activity.editedAt : 0);
      if (aAct !== bAct) return bAct - aAct;
      if (a.activity.latestAt !== b.activity.latestAt) return b.activity.latestAt - a.activity.latestAt;
      if (a.doc.builtin !== b.doc.builtin) return a.doc.builtin ? -1 : 1;
      return String(a.doc.title || '').localeCompare(String(b.doc.title || ''));
    });

    let latestDocId = null;
    for (const e of filtered) {
      if (e.recent && Math.max(e.activity.openedAt, e.edited ? e.activity.editedAt : 0) > 0) {
        latestDocId = e.doc.id;
        break;
      }
    }
    return { filtered, counts, latestDocId, folderCount: inFolder.length };
  };

  // --- Shell ---
  const shell = el('div', { class: 'af-shell' });

  // 1. Header & Toolbar (matching screenshot)
  const toolbar = el('div', { class: 'af-toolbar' }, [
    el('button', {
      type: 'button',
      class: 'btn',
      onclick: () => {
        const docs = getFolderDocs(archiveState.activeFolder);
        if (docs.length === 0) {
          showToast('គ្មានឯកសារក្នុងថតនេះដើម្បីទាញយកទេ។', 'err');
          return;
        }
        onDownloadZip(docs, sanitizeZipFileName(getActiveFolderLabel(), 'documents'));
      },
    }, [miniSvg('download', 13), 'ដោនឡូតថតនេះជា ZIP']),
    el('button', {
      type: 'button',
      class: `btn${archiveState.openPanel === 'dups' ? ' btn-primary' : ''}`,
      onclick: () => {
        archiveState.openPanel = archiveState.openPanel === 'dups' ? null : 'dups';
        onStateChange(false);
      },
    }, [miniSvg('sync', 13), 'ស្វែងរក & ជម្រះស្ទួន']),
    el('button', {
      type: 'button',
      class: 'btn',
      onclick: () => onSyncFirestore(),
    }, [miniSvg('sync', 13), 'សមកាល & ផ្ទៀងផ្ទាត់ Firestore']),
    el('button', {
      type: 'button',
      class: `btn${archiveState.openPanel === 'newFolder' ? ' btn-primary' : ''}`,
      onclick: () => {
        if (!user) {
          showToast('សូមចូលគណនី Google ជាមុនសិន ដើម្បីបង្កើតថតថ្មី។', 'err');
          return;
        }
        archiveState.openPanel = archiveState.openPanel === 'newFolder' ? null : 'newFolder';
        onStateChange(false);
      },
    }, [miniSvg('folder', 13), 'បង្កើតថតថ្មី']),
    el('button', {
      type: 'button',
      class: 'btn',
      onclick: () => onOpenNewNote(getUploadTarget()),
    }, [miniSvg('note', 13), 'បង្កើតកំណត់ត្រា']),
    el('button', {
      type: 'button',
      class: 'btn btn-emerald',
      onclick: () => {
        archiveState.openPanel = archiveState.openPanel === 'add' ? null : 'add';
        onStateChange(false);
      },
    }, [miniSvg('upload', 13), 'បញ្ចូលឯកសារ']),
  ]);

  shell.appendChild(
    el('div', { class: 'af-header-card' }, [
      el('div', { class: 'af-title-row' }, [
        el('h1', {}, [miniSvg('folder', 18), 'ថតផ្ទុកឯកសារ']),
        el('span', { class: 'note', style: { margin: 0 }, text: `សរុប ${allDocs.length} ឯកសារ • រក្សាទុកស្វ័យប្រវត្តិ` }),
      ]),
      toolbar,
    ]),
  );

  // Sign-in prompt if signed out
  if (!user) {
    shell.appendChild(
      el('div', { class: 'notice-bar warn', style: { marginBottom: 0 } }, [
        el('span', { text: 'អ្នកអាចបើកមើល ទាញយក ZIP និងបំពេញគំរូដើម (រក្សាទុកក្នុងឧបករណ៍)។ ចូលគណនី Google ដើម្បីសមកាល Firestore បង្កើតថត កំណត់ត្រា និងប្រើជំនួយការ AI។' }),
        el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: 'ចូល Google', onclick: onSignIn }),
      ]),
    );
  }

  // 2. Inline collapsible panels (New Folder / Duplicate Finder / Add Document Drawer)
  if (archiveState.openPanel === 'newFolder') {
    const fName = el('input', { type: 'text', maxlength: 120, placeholder: 'ឧ. កំណត់ហេតុប្រជុំ, រូបភាពសកម្មភាព...' });
    const fParent = el('select', {}, [
      el('option', { value: '-1', text: 'ទូទៅ (កម្រិតលើ)' }),
      ...STANDARD_FOLDERS.map((sf, i) => el('option', { value: String(i), text: sf.title })),
    ]);
    const fColor = el('select', {}, [
      ['blue', 'ពណ៌ខៀវ'],
      ['green', 'ពណ៌បៃតង'],
      ['amber', 'ពណ៌លឿង'],
      ['purple', 'ពណ៌ស្វាយ'],
      ['slate', 'ពណ៌ប្រផេះ'],
    ].map(([v, t]) => el('option', { value: v, text: t })));

    shell.appendChild(
      el('div', { class: 'af-panel' }, [
        el('div', { class: 'af-panel-head' }, [
          el('h3', { text: '📁 បង្កើតថតឯកសារថ្មី' }),
          el('button', { type: 'button', class: 'btn btn-sm', text: '✕', onclick: () => { archiveState.openPanel = null; onStateChange(false); } }),
        ]),
        el('form', {
          class: 'form-grid',
          onsubmit: async (e) => {
            e.preventDefault();
            const ok = await onCreateFolder({
              name: fName.value,
              parentStandard: Number(fParent.value),
              color: FOLDER_COLORS.includes(fColor.value) ? fColor.value : 'blue',
            });
            if (ok) {
              archiveState.openPanel = null;
              onStateChange(false);
            }
          },
        }, [
          el('div', { class: 'full' }, [el('label', { text: 'ឈ្មោះថតថ្មី *' }), fName]),
          el('div', {}, [el('label', { text: 'ស្ថិតក្រោមស្តង់ដា' }), fParent]),
          el('div', {}, [el('label', { text: 'ពណ៌សម្គាល់' }), fColor]),
          el('div', { class: 'full' }, [
            el('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: '+ បង្កើតថត' }),
          ]),
        ]),
      ]),
    );
  } else if (archiveState.openPanel === 'dups') {
    const groups = new Map();
    for (const d of savedDocs) {
      if (d.isDraft) continue;
      const key = d.kind === 'link'
        ? `link|${d.indicatorKey}|${String(d.url || '').trim().toLowerCase()}`
        : `file|${d.indicatorKey}|${String(d.fileName || '').trim().toLowerCase()}|${d.sizeBytes || 0}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    }
    const dupGroups = Array.from(groups.values()).filter((g) => g.length > 1);
    const allExtras = [];
    for (const g of dupGroups) {
      g.sort((a, b) => getDocActivity(b, builtinActivity).latestAt - getDocActivity(a, builtinActivity).latestAt);
      allExtras.push(...g.slice(1));
    }

    const panelBody = el('div');
    if (dupGroups.length === 0) {
      panelBody.appendChild(el('p', { class: 'note', text: '✓ រកមិនឃើញឯកសារស្ទួននៅក្នុង Firestore ទេ។' }));
    } else {
      panelBody.appendChild(
        el('div', { class: 'bt', style: { marginTop: 0, marginBottom: '10px', justifyContent: 'space-between', alignItems: 'center' } }, [
          el('span', { class: 'note', style: { margin: 0 }, text: `រកឃើញ ${dupGroups.length} ក្រុមស្ទួន (អាចលុបចេញ ${allExtras.length} ច្បាប់ចាស់ — រក្សាទុកច្បាប់ថ្មីបំផុត)។` }),
          el('button', {
            type: 'button',
            class: 'btn btn-danger btn-sm',
            text: `🗑 ជម្រះច្បាប់ស្ទួនទាំងអស់ (${allExtras.length})`,
            onclick: async () => {
              await onDeleteDocs(allExtras);
            },
          }),
        ]),
      );
      for (const g of dupGroups) {
        panelBody.appendChild(
          el('div', { class: 'dup-group' }, [
            el('div', { style: { fontWeight: '700', fontSize: '12px', marginBottom: '4px' }, text: `${g[0].title} (${g.length} ច្បាប់)` }),
            ...g.map((item, idx) =>
              el('div', { class: 'dup-item' }, [
                el('span', { text: `${idx === 0 ? '★ រក្សាទុក' : '• ស្ទួន'} — ${item.fileName} ${item.sizeBytes ? `(${formatBytes(item.sizeBytes)})` : ''}` }),
                idx > 0
                  ? el('button', {
                      type: 'button',
                      class: 'btn btn-danger btn-sm',
                      text: 'លុប',
                      onclick: () => onDeleteDocs([item]),
                    })
                  : el('span', { class: 'af-store-pill', text: 'ថ្មីបំផុត' }),
              ]),
            ),
          ]),
        );
      }
    }

    shell.appendChild(
      el('div', { class: 'af-panel' }, [
        el('div', { class: 'af-panel-head' }, [
          el('h3', { text: '🔄 ស្វែងរក & ជម្រះឯកសារស្ទួន' }),
          el('button', { type: 'button', class: 'btn btn-sm', text: '✕', onclick: () => { archiveState.openPanel = null; onStateChange(false); } }),
        ]),
        panelBody,
      ]),
    );
  } else if (archiveState.openPanel === 'add') {
    const target = getUploadTarget();
    const drawerBody = el('div');

    if (archiveState.addSubTab === 'upload') {
      const titleInput = el('input', { type: 'text', maxlength: 200, placeholder: 'ចំណងជើង (ទុកទទេប្រើឈ្មោះឯកសារដើម)' });
      const fileInput = el('input', {
        type: 'file',
        multiple: true,
        accept: '.html,.htm,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,image/*',
        onchange: async (e) => {
          await onUploadFiles(e.target.files, target, titleInput.value.trim());
          e.target.value = '';
        },
      });
      drawerBody.appendChild(el('div', { style: { marginBottom: '8px' } }, [el('label', { text: `រក្សាទុកក្នុងថត៖ ${target.label}` }), titleInput]));
      drawerBody.appendChild(fileInput);
      drawerBody.appendChild(el('p', { class: 'note', text: `ទំហំអតិបរមា ${formatBytes(MAX_FILE_BYTES)} ក្នុង១ឯកសារសម្រាប់ Firestore។ ឯកសារធំជាងនេះ សូមប្រើផ្ទាំង "ភ្ជាប់តំណ"។` }));
    } else if (archiveState.addSubTab === 'link') {
      const lTitle = el('input', { type: 'text', maxlength: 200, placeholder: 'ចំណងជើងឯកសារ *' });
      const lUrl = el('input', { type: 'url', maxlength: 1000, placeholder: 'https://...' });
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
      const lNote = el('input', { type: 'text', maxlength: 600, placeholder: 'កំណត់ចំណាំខ្លី (ស្រេចចិត្ត)' });
      drawerBody.appendChild(
        el('form', {
          class: 'form-grid',
          onsubmit: async (e) => {
            e.preventDefault();
            const ok = await onCreateLink({
              ...target,
              title: lTitle.value,
              url: lUrl.value,
              format: lFmt.value,
              summary: lNote.value,
            });
            if (ok) {
              lTitle.value = '';
              lUrl.value = '';
              lNote.value = '';
            }
          },
        }, [
          el('div', {}, [el('label', { text: 'ចំណងជើងឯកសារ *' }), lTitle]),
          el('div', {}, [el('label', { text: 'ប្រភេទ' }), lFmt]),
          el('div', { class: 'full' }, [el('label', { text: 'តំណ URL (https://...) *' }), lUrl]),
          el('div', { class: 'full' }, [el('label', { text: 'កំណត់ចំណាំ' }), lNote]),
          el('div', { class: 'full' }, [
            el('button', { type: 'submit', class: 'btn btn-primary btn-sm', text: `+ ភ្ជាប់តំណចូលថត «${target.label}»` }),
          ]),
        ]),
      );
    } else {
      // AI tab inside drawer — pick indicator (or general standard)
      const chosenIndKey = archiveState.aiIndicatorKey || (target.standardIndex >= 0 ? `s${target.standardIndex + 1}_general` : 'general');
      const indSelect = el('select', {
        style: { marginBottom: '10px' },
        onchange: (e) => {
          archiveState.aiIndicatorKey = e.target.value;
          onStateChange(false);
        },
      }, [
        el('option', { value: 'general', text: 'ទូទៅ (គ្រប់ស្តង់ដា)', selected: chosenIndKey === 'general' }),
        ...STANDARD_FOLDERS.flatMap((sf, si) => [
          el('option', {
            value: `s${si + 1}_general`,
            text: `── ${sf.title} (ទូទៅ) ──`,
            selected: chosenIndKey === `s${si + 1}_general`,
          }),
          ...(standards[si]?.items || []).map((it) =>
            el('option', {
              value: it.key,
              text: `${sf.title} · ${toLatinDigits(it.id)} — ${it.name.slice(0, 62)}`,
              selected: chosenIndKey === it.key,
            }),
          ),
        ]),
      ]);
      const ind = indicatorByKey.get(chosenIndKey);
      const si = ind ? ind.si : (/^s([1-5])_/.test(chosenIndKey) ? Number(chosenIndKey[1]) - 1 : -1);
      const stdName = si >= 0 ? (standards[si]?.n || STANDARD_FOLDERS[si].title) : 'ស្តង់ដាសាលាបឋមសិក្សាគំរូ ២០២៦';
      const aiKey = `arch_${chosenIndKey}`;
      const aiState = getAiState(aiKey, ind?.v || []);
      const saveTarget = {
        indicatorKey: chosenIndKey,
        standardIndex: si,
        folderId: si >= 0 ? `std_${si + 1}` : target.folderId,
      };

      drawerBody.appendChild(el('label', { text: 'ជ្រើសស្តង់ដា / សូចនាករសម្រាប់ AI' }));
      drawerBody.appendChild(indSelect);
      drawerBody.appendChild(
        renderAiAssistantCard({
          contextKey: aiKey,
          standardName: stdName,
          indicatorId: ind ? toLatinDigits(ind.id) : '',
          indicatorName: ind ? ind.name : '',
          verificationItems: ind?.v || [],
          aiState,
          aiBusy,
          isSignedIn: Boolean(user),
          onDraftChange: onAiDraftChange,
          onRun: (mode, payload) => onRunAi(aiKey, mode, payload, saveTarget),
          onSaveGenerated: (title, res) => onSaveAiGenerated(aiKey, title, res, saveTarget),
          onDownloadGenerated: (res) => onDownloadAiGenerated(chosenIndKey, res),
          onSaveSource: (src) => onSaveAiSource(aiKey, src, saveTarget),
        }),
      );
    }

    shell.appendChild(
      el('div', { class: 'af-panel' }, [
        el('div', { class: 'af-panel-head' }, [
          el('h3', { text: `⬆ បញ្ចូលឯកសារ → «${target.label}»` }),
          el('button', { type: 'button', class: 'btn btn-sm', text: '✕', onclick: () => { archiveState.openPanel = null; onStateChange(false); } }),
        ]),
        el('div', { class: 'sub-tabs' }, [
          ['upload', '⬆ បង្ហោះឯកសារ'],
          ['link', '🔗 ភ្ជាប់តំណ (URL)'],
          ['ai', '✨ ជំនួយការ AI'],
        ].map(([k, lbl]) =>
          el('button', {
            type: 'button',
            class: `sub-tab${archiveState.addSubTab === k ? ' on' : ''}`,
            text: lbl,
            onclick: () => {
              archiveState.addSubTab = k;
              onStateChange(false);
            },
          }),
        )),
        drawerBody,
      ]),
    );
  }

  // 3. Five Standard Folders Grid (+ ទាំងអស់) & Custom Folders Row
  const stdGrid = el('div', { class: 'af-std-grid' }, [
    el('button', {
      type: 'button',
      class: `af-folder-btn${archiveState.activeFolder === 'all' ? ' on' : ''}`,
      dataset: { color: 'slate' },
      onclick: () => {
        archiveState.activeFolder = 'all';
        selectedIds.clear();
        onStateChange(false);
      },
    }, [
      el('div', { class: 'af-folder-ico', text: '🗂' }),
      el('div', { class: 'af-folder-info' }, [
        el('div', { class: 'af-folder-name', text: 'ទាំងអស់' }),
        el('div', { class: 'af-folder-sub', text: 'គ្រប់ថតស្តង់ដា' }),
      ]),
      el('span', { class: 'af-folder-cnt', text: String(allDocs.length) }),
    ]),
    ...STANDARD_FOLDERS.map((sf, i) => {
      const cnt = getFolderDocs(sf.id).length;
      const short = buildStandardShortName(standards[i]?.n, i);
      return el('button', {
        type: 'button',
        class: `af-folder-btn${archiveState.activeFolder === sf.id ? ' on' : ''}`,
        dataset: { color: sf.color },
        title: `${sf.title}៖ ${short}`,
        onclick: () => {
          archiveState.activeFolder = sf.id;
          selectedIds.clear();
          onStateChange(false);
        },
      }, [
        el('div', { class: 'af-folder-ico', text: '📁' }),
        el('div', { class: 'af-folder-info' }, [
          el('div', { class: 'af-folder-name', text: sf.title }),
          el('div', { class: 'af-folder-sub', text: short }),
        ]),
        el('span', { class: 'af-folder-cnt', text: String(cnt) }),
      ]);
    }),
  ]);

  const generalCnt = getFolderDocs('general').length;
  const customRow = el('div', { class: 'af-custom-row' });
  if (generalCnt > 0 || customFolders.length > 0 || archiveState.activeFolder === 'general') {
    customRow.appendChild(
      el('div', { class: `af-custom-chip${archiveState.activeFolder === 'general' ? ' on' : ''}` }, [
        el('button', {
          type: 'button',
          class: 'pick',
          text: `📂 ទូទៅ (${generalCnt})`,
          onclick: () => {
            archiveState.activeFolder = 'general';
            selectedIds.clear();
            onStateChange(false);
          },
        }),
      ]),
    );
    for (const cf of customFolders) {
      const cnt = getFolderDocs(cf.id).length;
      const isConfirm = archiveState.confirmDeleteFolderId === cf.id;
      customRow.appendChild(
        el('div', { class: `af-custom-chip${archiveState.activeFolder === cf.id ? ' on' : ''}` }, [
          el('button', {
            type: 'button',
            class: 'pick',
            text: `📁 ${cf.name} (${cnt})`,
            onclick: () => {
              archiveState.activeFolder = cf.id;
              selectedIds.clear();
              onStateChange(false);
            },
          }),
          isConfirm
            ? el('button', {
                type: 'button',
                class: 'btn btn-danger btn-sm',
                style: { padding: '1px 6px', fontSize: '10px' },
                text: 'លុប?',
                onclick: async () => {
                  await onDeleteFolder(cf);
                  if (archiveState.activeFolder === cf.id) archiveState.activeFolder = 'all';
                  archiveState.confirmDeleteFolderId = null;
                  onStateChange(false);
                },
              })
            : el('button', {
                type: 'button',
                class: 'del',
                title: 'លុបថតនេះ',
                'aria-label': `លុបថត ${cf.name}`,
                text: '×',
                onclick: () => {
                  archiveState.confirmDeleteFolderId = cf.id;
                  onStateChange(false);
                },
              }),
        ]),
      );
    }
  }

  shell.appendChild(el('div', { class: 'af-folders-wrap' }, [stdGrid, customRow.childNodes.length ? customRow : null]));

  // 4. Search Bar + Active Folder Pill
  const activePill = el('div', { class: 'af-active-pill', text: '' });
  const resultsHost = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });

  const searchInput = el('input', {
    type: 'search',
    placeholder: 'ស្វែងរកឈ្មោះឯកសារ ថត សូចនាករ ឬខ្លឹមសារ...',
    value: archiveState.searchQuery || '',
    oninput: (e) => {
      archiveState.searchQuery = e.target.value;
      renderDynamicSection();
    },
  });

  shell.appendChild(
    el('div', { class: 'af-search-row' }, [
      el('div', { class: 'af-search-box' }, [
        el('span', { class: 'ico', text: '🔍' }),
        searchInput,
      ]),
      activePill,
    ]),
  );

  // 5. Dynamic section (status filter chips, bulk bar, dropzone, grid) — re-renders without losing search focus
  function renderDynamicSection() {
    const { filtered, counts, latestDocId, folderCount } = computeVisibleList();
    activePill.textContent = `ថត៖ ${getActiveFolderLabel()} (${folderCount})`;
    resultsHost.textContent = '';

    // Status filter chips
    const chipDefs = [
      ['all', `ទាំងអស់ (${counts.all})`],
      ['recent', `⭐ បើក/កែថ្មីៗ (${counts.recent})`],
      ['edited', `✏️ បានកែ (${counts.edited})`],
      ['opened', `👁 បានបើក (${counts.opened})`],
    ];

    resultsHost.appendChild(
      el('div', { class: 'af-filter-bar' }, [
        el(
          'div',
          { class: 'af-status-chips' },
          chipDefs.map(([k, lbl]) =>
            el('button', {
              type: 'button',
              class: `af-chip${archiveState.statusFilter === k ? ' on' : ''}`,
              text: lbl,
              onclick: () => {
                archiveState.statusFilter = k;
                onStateChange(false, true);
                renderDynamicSection();
              },
            }),
          ),
        ),
        el('div', { class: 'af-meta-right' }, [
          el('span', { text: 'ឯកសារទើបបើក/កែអណ្តែតនៅលើគេ' }),
          el('button', {
            type: 'button',
            class: `af-zoom-btn${archiveState.compact ? ' on' : ''}`,
            title: 'ប្តូរទំហំក្រឡាកាត',
            text: `អេក្រង់ ${archiveState.compact ? '75%' : '100%'}`,
            onclick: () => {
              archiveState.compact = !archiveState.compact;
              onStateChange(false, true);
              renderDynamicSection();
            },
          }),
        ]),
      ]),
    );

    // Drag-and-drop upload banner (matching screenshot)
    const target = getUploadTarget();
    const dropInput = el('input', {
      type: 'file',
      multiple: true,
      accept: '.html,.htm,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,image/*',
      onchange: async (e) => {
        await onUploadFiles(e.target.files, target, '');
        e.target.value = '';
      },
    });
    const dropBar = el('div', {
      class: 'af-dropbar',
      onclick: () => dropInput.click(),
      ondragover: (e) => {
        e.preventDefault();
        dropBar.classList.add('drag');
      },
      ondragleave: () => dropBar.classList.remove('drag'),
      ondrop: async (e) => {
        e.preventDefault();
        dropBar.classList.remove('drag');
        await onUploadFiles(e.dataTransfer?.files, target, '');
      },
    }, [
      el('b', { text: 'អូសឯកសារមកទម្លាក់ទីនេះ ឬចុចដើម្បីជ្រើសឯកសារ' }),
      el('span', { text: `គាំទ្រ PDF, រូបភាព, HTML ទម្រង់របាយការណ៍, Word/Excel និងអត្ថបទ (រក្សាទុកក្នុងថត «${target.label}»)` }),
      dropInput,
    ]);
    resultsHost.appendChild(dropBar);

    // Bulk selection bar (when >= 1 item selected)
    const selectedVisible = filtered.map((e) => e.doc).filter((d) => selectedIds.has(d.id));
    if (selectedVisible.length > 0) {
      const deletable = selectedVisible.filter((d) => !d.builtin);
      const allChecked = filtered.length > 0 && selectedVisible.length === filtered.length;
      const bulkRight = el('div', { class: 'doc-toolbar-right' }, [
        el('button', {
          type: 'button',
          class: 'btn btn-ok btn-sm',
          text: `⬇ ទាញយក ZIP (${selectedVisible.length})`,
          onclick: () => onDownloadZip(selectedVisible, `selected-${selectedVisible.length}`),
        }),
      ]);
      if (deletable.length > 0) {
        if (archiveState.confirmBulkDelete) {
          bulkRight.appendChild(
            el('button', {
              type: 'button',
              class: 'btn btn-danger btn-sm',
              text: `បញ្ជាក់លុប (${deletable.length})?`,
              onclick: async () => {
                await onDeleteDocs(deletable);
                archiveState.confirmBulkDelete = false;
              },
            }),
          );
          bulkRight.appendChild(
            el('button', {
              type: 'button',
              class: 'btn btn-sm',
              text: 'បោះបង់',
              onclick: () => {
                archiveState.confirmBulkDelete = false;
                renderDynamicSection();
              },
            }),
          );
        } else {
          bulkRight.appendChild(
            el('button', {
              type: 'button',
              class: 'btn btn-danger btn-sm',
              text: `🗑 លុប (${deletable.length})`,
              onclick: () => {
                archiveState.confirmBulkDelete = true;
                renderDynamicSection();
              },
            }),
          );
        }
      }
      resultsHost.appendChild(
        el('div', { class: 'af-bulk-bar' }, [
          el('label', { class: 'check-label' }, [
            el('input', {
              type: 'checkbox',
              checked: allChecked,
              onchange: (e) => {
                if (e.target.checked) filtered.forEach((x) => selectedIds.add(x.doc.id));
                else filtered.forEach((x) => selectedIds.delete(x.doc.id));
                archiveState.confirmBulkDelete = false;
                renderDynamicSection();
              },
            }),
            `បានជ្រើស ${selectedVisible.length} / ${filtered.length}`,
          ]),
          bulkRight,
        ]),
      );
    }

    // Card Grid
    if (filtered.length === 0) {
      resultsHost.appendChild(
        el('div', {
          class: 'empty-state',
          text: folderCount === 0
            ? `មិនទាន់មានឯកសារក្នុងថត «${getActiveFolderLabel()}» នៅឡើយទេ។ សូមអូសឯកសារមកទម្លាក់ខាងលើ បង្កើតកំណត់ត្រា ឬចុច «បញ្ចូលឯកសារ» ដើម្បីប្រើជំនួយការ AI។`
            : 'គ្មានឯកសារត្រូវនឹងពាក្យស្វែងរក ឬតម្រងនេះទេ។',
        }),
      );
      return;
    }

    const grid = el('div', { class: `af-grid${archiveState.compact ? ' compact' : ''}` });
    for (const entry of filtered) {
      grid.appendChild(
        renderDocCard(entry.doc, {
          activity: entry.activity,
          isLatest: entry.doc.id === latestDocId,
          isSelected: selectedIds.has(entry.doc.id),
          confirmDeleteId: archiveState.confirmDeleteId,
          standards,
          indicatorByKey,
          customFolderById,
          onToggleSelect: (docItem, checked) => {
            if (checked) selectedIds.add(docItem.id);
            else selectedIds.delete(docItem.id);
            archiveState.confirmBulkDelete = false;
            renderDynamicSection();
          },
          onView: onViewDoc,
          onEdit: onEditDoc,
          onCopyLink,
          onPrint: onPrintDoc,
          onDownload: onDownloadDoc,
          onRequestDelete: (docItem) => {
            archiveState.confirmDeleteId = docItem.id;
            renderDynamicSection();
          },
          onConfirmDelete: async (docItem) => {
            archiveState.confirmDeleteId = null;
            await onDeleteDocs([docItem]);
          },
          onCancelDelete: () => {
            archiveState.confirmDeleteId = null;
            renderDynamicSection();
          },
        }),
      );
    }
    resultsHost.appendChild(grid);
  }

  renderDynamicSection();
  shell.appendChild(resultsHost);
  return shell;
}
