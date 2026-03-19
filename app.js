const SHEET_ID = '1ueQRdtSFgHM24Yy25h3oS3uFy_UHB77XrJK4QNjQKjQ';

// ⚠️ 아래 gid 값을 실제 시트 URL에서 확인해서 업데이트하세요
// 시트 탭 클릭 후 URL의 gid=XXXXXXXX 숫자를 복사해서 넣으세요
const TAB_GIDS = {
  'A4~A3':   '143962756',  // ← 확인됨
  'A2~A0+':  '0',          // ← 실제 gid로 변경 필요
  'RISO':    '0',          // ← 실제 gid로 변경 필요
  'RISO 예약': '0'         // ← 실제 gid로 변경 필요
};

let currentGid = '143962756';
let searchQuery = '';
let refreshTimer = null;
let progressTimer = null;
let prevStatuses = {};
let notifGranted = false;
let countdown = 30;

// ── 알림 권한 요청 ──────────────────────────────────────
async function requestNotify() {
  if (!('Notification' in window)) return;
  const perm = await Notification.requestPermission();
  notifGranted = perm === 'granted';
  if (notifGranted) {
    document.getElementById('notifyBanner').style.display = 'flex';
  }
}

// ── 탭 전환 ─────────────────────────────────────────────
function switchTab(el) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  currentGid = el.dataset.gid;
  if (searchQuery) fetchData();
}

// ── 검색 실행 ────────────────────────────────────────────
function doSearch() {
  searchQuery = document.getElementById('searchInput').value.trim();
  if (!searchQuery) return;
  requestNotify();
  fetchData();
  startAutoRefresh();
}

document.getElementById('searchInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') doSearch();
});

// ── 시트 데이터 fetch ────────────────────────────────────
async function fetchData() {
  setLoading();
  try {
    const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${currentGid}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('fetch fail');
    const text = await res.text();
    const rows = parseCSV(text);
    renderResults(rows);
  } catch (e) {
    setError();
  }
}

// ── CSV 파싱 ─────────────────────────────────────────────
function parseCSV(text) {
  const lines = text.split('\n').filter(l => l.trim());
  return lines.map(line => {
    const cols = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { inQ = !inQ; continue; }
      if (c === ',' && !inQ) { cols.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    cols.push(cur.trim());
    return cols;
  });
}

// ── 상태 판별 ────────────────────────────────────────────
function getStatus(recipientText) {
  if (!recipientText) return 'waiting';
  if (recipientText.includes('수령')) return 'done';
  if (recipientText.includes('출력')) return 'printed';
  if (recipientText.includes('입금')) return 'paid';
  return 'waiting';
}

function getStatusLabel(status) {
  return { waiting: '대기중', paid: '입금확인', printed: '출력완료', done: '수령완료' }[status];
}

// ── 결과 렌더링 ──────────────────────────────────────────
function renderResults(rows) {
  if (!rows.length) { setError(); return; }

  // 헤더 행 찾기
  let headerIdx = 0;
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    if (rows[i].some(c => c.includes('이름') || c.includes('학번'))) {
      headerIdx = i; break;
    }
  }

  const headers = rows[headerIdx];
  const recipIdx = headers.findIndex(h => h.includes('수령'));

  // 전체 통계
  const allData = rows.slice(headerIdx + 1).filter(r => r.length > 3 && r[2] && r[3]);
  const totalCount = allData.length;
  const printedCount = allData.filter(r => {
    const recip = r.find(c => c.includes(':')) || '';
    const s = getStatus(recip);
    return s === 'printed' || s === 'done';
  }).length;

  document.getElementById('statsRow').style.display = 'grid';
  document.getElementById('statTotal').textContent = totalCount;
  document.getElementById('statPending').textContent = totalCount - printedCount;
  document.getElementById('statDone').textContent = printedCount;

  setLive();

  // 검색어 필터
  const q = searchQuery.toLowerCase();
  const dataRows = rows.slice(headerIdx + 1).filter(row =>
    row.some(c => c.toLowerCase().includes(q))
  );

  if (!dataRows.length) {
    document.getElementById('results').innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🔍</div>
        <div class="empty-text"><strong style="color:var(--text)">"${searchQuery}"</strong> 에 해당하는<br>출력 신청 내역이 없어요</div>
      </div>`;
    return;
  }

  const colLabels = ['A4흑백', 'A4컬러', 'A3흑백', 'A3컬러', 'OH'];

  let html = '';
  dataRows.forEach((row, i) => {
    const date = row[1] || '';
    const name = row[2] || '';
    const id   = row[3] || '';
    const recipText = recipIdx >= 0 ? (row[recipIdx] || '') : (row[row.length - 1] || '');
    const status = getStatus(recipText);
    const statusLabel = getStatusLabel(status);

    // 수량 칩
    const details = [];
    for (let c = 4; c < Math.min(9, row.length); c++) {
      if (row[c] && parseInt(row[c]) > 0) {
        details.push(`<div class="detail-chip">${colLabels[c - 4] || `col${c}`} <span>${row[c]}장</span></div>`);
      }
    }

    // 상태 변경 감지 → 알림
    const key = `${name}_${id}_${date}`;
    if (prevStatuses[key] && prevStatuses[key] !== status) {
      if (status === 'printed') triggerNotify(name, '출력이 완료됐어요! 찾으러 가세요 🖨️');
      if (status === 'done')    triggerNotify(name, '수령 완료 처리됐어요 ✅');
    }
    prevStatuses[key] = status;

    html += `
      <div class="card ${status}" style="animation: fadeUp 0.3s ease ${i * 0.05}s both">
        <div class="card-top">
          <span class="card-id">${date} · ${id}</span>
          <span class="badge ${status}">${statusLabel}</span>
        </div>
        <div class="card-name">${name}</div>
        <div class="card-details">
          ${details.join('') || '<div class="detail-chip" style="color:var(--muted)">수량 정보 없음</div>'}
        </div>
      </div>`;
  });

  document.getElementById('results').innerHTML = html;
}

// ── 알림 ─────────────────────────────────────────────────
function triggerNotify(name, msg) {
  if (notifGranted) {
    new Notification('🖨️ 출력실 알림', { body: `${name}님 — ${msg}` });
  }
  document.getElementById('toastMsg').textContent = `${name}님 — ${msg}`;
  const toast = document.getElementById('toast');
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 4000);
}

// ── UI 상태 ───────────────────────────────────────────────
function setLoading() {
  document.getElementById('statusBar').style.display = 'flex';
  document.getElementById('liveDot').className = 'live-dot loading';
  document.getElementById('statusText').textContent = '데이터 불러오는 중...';
  if (!document.querySelector('.skeleton-card')) {
    document.getElementById('results').innerHTML =
      '<div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div>';
  }
}

function setLive() {
  document.getElementById('liveDot').className = 'live-dot';
  document.getElementById('statusText').textContent = '실시간 연동 중';
}

function setError() {
  document.getElementById('liveDot').className = 'live-dot error';
  document.getElementById('statusText').textContent = '연결 오류';
  document.getElementById('results').innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">⚠️</div>
      <div class="empty-text">시트를 불러올 수 없어요<br>
        <small style="font-size:12px">시트 공유 설정을 확인하거나 잠시 후 다시 시도해주세요</small>
      </div>
    </div>`;
}

// ── 자동 새로고침 ─────────────────────────────────────────
function startAutoRefresh() {
  clearInterval(refreshTimer);
  clearInterval(progressTimer);
  countdown = 30;

  refreshTimer = setInterval(() => {
    fetchData();
    countdown = 30;
  }, 30000);

  progressTimer = setInterval(() => {
    countdown--;
    document.getElementById('refreshCounter').textContent = `다음 새로고침 ${countdown}초`;
    document.getElementById('progressFill').style.width = `${(countdown / 30) * 100}%`;
    if (countdown <= 0) countdown = 30;
  }, 1000);
}
