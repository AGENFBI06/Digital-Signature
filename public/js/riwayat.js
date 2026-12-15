const STORAGE_KEY = 'signflow_history_key';

const accessGate = document.getElementById('accessGate');
const historyPanel = document.getElementById('historyPanel');
const accessForm = document.getElementById('accessForm');
const accessKeyInput = document.getElementById('accessKeyInput');
const accessError = document.getElementById('accessError');
const btnUnlock = document.getElementById('btnUnlock');
const btnLockHistory = document.getElementById('btnLockHistory');
const btnRefreshList = document.getElementById('btnRefreshList');
const searchInput = document.getElementById('searchInput');
const historyList = document.getElementById('historyList');
const historyStats = document.getElementById('historyStats');

let activeKey = '';
let cachedDocs = [];

function formatTime(isoString) {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(isoString));
  } catch {
    return isoString || '-';
  }
}

function showGateError(message) {
  accessError.textContent = message;
  accessError.classList.remove('hidden');
}

function lockSession() {
  activeKey = '';
  cachedDocs = [];
  sessionStorage.removeItem(STORAGE_KEY);
  accessKeyInput.value = '';
  accessError.classList.add('hidden');
  historyPanel.classList.add('hidden');
  btnLockHistory.classList.add('hidden');
  accessGate.classList.remove('hidden');
}

function renderDocuments() {
  const query = searchInput.value.trim().toLowerCase();
  const filtered = query
    ? cachedDocs.filter((doc) =>
        [doc.originalFilename, doc.signerName, doc.docId]
          .filter(Boolean)
          .some((val) => val.toLowerCase().includes(query))
      )
    : cachedDocs;

  historyStats.textContent = `Menampilkan ${filtered.length} dari ${cachedDocs.length} dokumen`;
  historyList.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500';
    empty.textContent = cachedDocs.length === 0
      ? 'Belum ada dokumen tersimpan di database.'
      : 'Tidak ada dokumen yang cocok dengan pencarian.';
    historyList.appendChild(empty);
    return;
  }

  filtered.forEach((doc) => {
    const row = document.createElement('div');
    row.className =
      'bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3';

    const info = document.createElement('div');
    info.className = 'min-w-0 space-y-1';

    const topLine = document.createElement('div');
    topLine.className = 'flex items-center gap-2';

    const badge = document.createElement('span');
    const isWord = doc.docType === 'docx';
    badge.className = isWord
      ? 'px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold'
      : 'px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold';
    badge.textContent = isWord ? 'WORD' : 'PDF';

    const title = document.createElement('p');
    title.className = 'text-sm font-bold text-slate-900 truncate';
    title.textContent = doc.originalFilename;

    topLine.appendChild(badge);
    topLine.appendChild(title);

    const metaLine = document.createElement('p');
    metaLine.className = 'text-xs text-slate-500';
    metaLine.textContent = `Penandatangan: ${doc.signerName} • ${formatTime(doc.signedAt)} • ${doc.docId}`;

    info.appendChild(topLine);
    info.appendChild(metaLine);

    const actions = document.createElement('div');
    actions.className = 'flex items-center gap-2 shrink-0';

    const verifyLink = document.createElement('a');
    verifyLink.href = `/verify/${encodeURIComponent(doc.docId)}`;
    verifyLink.target = '_blank';
    verifyLink.rel = 'noopener noreferrer';
    verifyLink.className =
      'px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700';
    verifyLink.textContent = 'Pratinjau QR';

    const dlLink = document.createElement('a');
    dlLink.href = `/api/documents/${encodeURIComponent(doc.docId)}/file?download=1`;
    dlLink.className =
      'px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white';
    dlLink.textContent = 'Unduh';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className =
      'px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-semibold text-rose-700';
    delBtn.textContent = 'Hapus';
    delBtn.addEventListener('click', () => handleDelete(doc.docId));

    actions.appendChild(verifyLink);
    actions.appendChild(dlLink);
    actions.appendChild(delBtn);

    row.appendChild(info);
    row.appendChild(actions);
    historyList.appendChild(row);
  });
}

async function fetchDocuments(key) {
  const res = await fetch('/api/documents', {
    headers: { 'x-history-key': key },
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Gagal membuka riwayat.');
  }
  return data.documents || [];
}

async function handleDelete(docId) {
  if (!window.confirm(`Hapus dokumen ${docId} dari database?`)) return;
  try {
    const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
      headers: { 'x-history-key': activeKey },
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Gagal menghapus dokumen.');
    }
    cachedDocs = cachedDocs.filter((d) => d.docId !== docId);
    renderDocuments();
  } catch (err) {
    window.alert(err.message || 'Gagal menghapus dokumen.');
  }
}

async function unlockWithKey(key) {
  btnUnlock.disabled = true;
  btnUnlock.textContent = 'Memeriksa...';
  accessError.classList.add('hidden');

  try {
    const docs = await fetchDocuments(key);
    activeKey = key;
    cachedDocs = docs;
    sessionStorage.setItem(STORAGE_KEY, key);

    accessGate.classList.add('hidden');
    historyPanel.classList.remove('hidden');
    btnLockHistory.classList.remove('hidden');
    renderDocuments();
  } catch (err) {
    sessionStorage.removeItem(STORAGE_KEY);
    showGateError(err.message || 'Kode akses salah.');
  } finally {
    btnUnlock.disabled = false;
    btnUnlock.textContent = 'Buka Riwayat';
  }
}

accessForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const key = accessKeyInput.value.trim();
  if (!key) {
    showGateError('Masukkan kode akses khusus.');
    return;
  }
  unlockWithKey(key);
});

btnLockHistory.addEventListener('click', lockSession);
btnRefreshList.addEventListener('click', () => {
  if (activeKey) unlockWithKey(activeKey);
});
searchInput.addEventListener('input', renderDocuments);

const savedKey = sessionStorage.getItem(STORAGE_KEY);
if (savedKey) {
  unlockWithKey(savedKey);
}
