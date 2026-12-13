'use strict';
// SOXL V1 휴대폰 앱 (읽기 전용). 데이터 주소·비밀키는 이 기기 localStorage에만 저장.
const ALLOWED = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const LS = { url: 'soxl.url', key: 'soxl.key', cache: 'soxl.cache', view: 'soxl.view' };
let data = null, view = 'home';
const $ = (id) => document.getElementById(id);

function ls(k, v) {
  try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
  catch (e) { return null; }
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const blank = (r) => !r || !r.some((x) => x !== '' && x != null);

// ---------- 상태 분류 ----------
function kindRow(state, code) { return /^NO_|NOT_APPLICABLE|SELL_FILLED_TODAY/.test(String(code || '')) && !/실패|FAILED|UNKNOWN/.test(String(state)) ? 'skip' : kind(state); }
function kind(v) {
  v = String(v || '');
  if (/^(성공|OK|SHADOW_MATCH|PY_MATCH|IND_MATCH|COMPUTED)$/.test(v)) return 'ok';
  if (/잠김|_LOCKED|^LOCKED/.test(v)) return 'lock';
  if (/아님|해당 없음|SKIPPED|^$/.test(v)) return 'skip';
  if (/실패|FAILED|DIFFER|UNKNOWN|ALERT|TIMEOUT|INTERRUPTED|MISSED/.test(v)) return 'bad';
  if (/BLOCKED|WARN|차단|대기/.test(v)) return 'warn';
  return 'skip';
}
const ICON = { ok: '✓', bad: '!', warn: '•', lock: '🔒', skip: '–' };
const LABEL = { ok: '정상', bad: '확인 필요', warn: '주의', lock: '잠김', skip: '해당 없음' };
const chip = (k, t) => `<span class="chip s-${k}">${esc(t || LABEL[k])}</span>`;
const OVERALL = { OK: ['ok', '정상 운용'], WARN: ['warn', '주의'], ALERT: ['bad', '확인 필요'], BLOCKED: ['warn', '차단 있음'] };

// ---------- 대시보드 시트 해석 (서버 RC165 형식, 실패하면 원본 표로) ----------
function sections(rows) {
  const out = []; let cur = [];
  rows.forEach((r) => { if (blank(r)) { if (cur.length) out.push(cur); cur = []; } else cur.push(r); });
  if (cur.length) out.push(cur);
  return out;
}
function parseSummary(rows) {
  if (!rows || rows.length < 2) return null;
  const head = rows[1] || [];
  const s = { updated: (rows[0] || [])[7] || '', day: head[1], overall: head[3], orders: head[5], mode: head[7], stages: [], accounts: {} };
  sections(rows.slice(2)).forEach((sec) => {
    const h = sec[0][0];
    if (h === '단계') sec.slice(1).forEach((r) => s.stages.push({ name: r[0], state: r[1], code: r[2], start: num(r[3]), end: num(r[4]) }));
    if (h === '계좌별') sec.slice(1).forEach((r) => { (s.accounts[r[1]] = s.accounts[r[1]] || []).push({ stage: r[0], state: r[2], code: r[3] }); });
  });
  return s.stages.length ? s : null;
}
function parsePy(rows) {
  if (!rows || rows.length < 2) return null;
  const h = rows[1] || [];
  const p = { updated: (rows[0] || [])[7] || '', code: h[1], streak: h[3], diffs: h[5], drift: h[7], tabs: [], diffRows: [] };
  sections(rows.slice(2)).forEach((sec) => {
    if (sec[0][0] === '탭') sec.slice(1).forEach((r) => p.tabs.push({ tab: r[0], bp: r[1], bq: r[2], sp: r[3], sq: r[4], src: r[5], st: r[6] }));
    if (sec[0][0] === '시트와 다른 칸') sec.slice(1).forEach((r) => p.diffRows.push({ acct: r[1], side: r[2], field: r[3], sheet: r[4], py: r[5] }));
  });
  return p;
}
function parseHist(rows) {
  if (!rows || rows.length < 2 || rows[0][0] !== '날짜') return null;
  return rows.slice(1).filter((r) => !blank(r)).map((r) => ({ day: r[0], overall: r[1], loc: r[2], shadow: r[3], ind: r[4], py: r[5] }));
}
function num(x) { const n = parseFloat(x); return isFinite(n) ? n : null; }

// 장마감 기준 초 → 읽기 쉬운 시각
function rel(s) {
  if (s == null) return '';
  if (Math.abs(s) < 600) return (s < 0 ? 'T−' : 'T+') + Math.abs(s).toFixed(Math.abs(s) < 100 ? 1 : 0) + '초';
  const m = Math.round(s / 60), h = Math.floor(Math.abs(m) / 60), mm = Math.abs(m) % 60;
  return (s < 0 ? 'T−' : 'T+') + (h ? h + '시간 ' : '') + mm + '분';
}
function dur(a, b) { if (a == null || b == null) return ''; const d = b - a; return d < 0.05 ? '' : d < 100 ? d.toFixed(1) + '초' : Math.round(d / 60) + '분'; }
const SHORT = (n) => String(n || '').replace(/\(애프터 종가×[\d.]+%\)/, '').replace('장마감 후 종가 확정·당일 행 입력', '장마감 후 종가 확정');
const STAGE_HIDE = /^애프터 (수식|조건|중복|지정가|주문번호)/;

// ---------- 화면 ----------
function viewHome() {
  const s = parseSummary(data.tabs['요약']); const p = parsePy(data.tabs['파이썬대조']);
  if (!s) return raw('요약');
  const [ok, olabel] = OVERALL[s.overall] || [kind(s.overall), s.overall];
  const bad = s.stages.filter((x) => kind(x.state) === 'bad');
  const pyk = p ? kind(p.code) : 'skip';
  const hero = `<div class="card hero c-${ok}">
    <div class="state"><span class="dot"></span>${esc(olabel)}</div>
    <div class="when">NY 세션 ${esc(s.day)} · 갱신 ${esc(s.updated)}</div>
    <div class="kpis">
      <div class="kpi"><small>실주문</small><b>${esc(s.orders || 0)}건</b></div>
      <div class="kpi"><small>매수 방식</small><b>${esc(s.mode || '-')}</b></div>
      <div class="kpi"><small>파이썬</small><b class="t-${pyk}">${pyk === 'ok' ? '일치' : pyk === 'bad' ? '다름' : '-'}</b></div>
      <div class="kpi"><small>확인 필요</small><b class="${bad.length ? 't-bad' : 't-ok'}">${bad.length}개</b></div>
    </div></div>`;
  const alerts = bad.length ? `<div class="card"><div class="sec sec0">확인 필요한 단계</div>${bad.map((b) =>
    `<div class="rows"><div class="r"><span>${esc(SHORT(b.name))}</span><span class="t-bad">${esc(b.state)}</span></div></div><div class="dim small">${esc(b.code)}</div>`).join('')}</div>` : '';
  const main = s.stages.filter((x) => !STAGE_HIDE.test(x.name)), hidden = s.stages.filter((x) => STAGE_HIDE.test(x.name));
  const li = (x) => { const k = kind(x.state); return `<li class="s-${k}"><span class="ic">${ICON[k]}</span>
      <div><div class="nm">${esc(SHORT(x.name))}</div>${k === 'ok' ? '' : `<div class="cd"><span class="t-${k}">${esc(x.state)}</span> · ${esc(x.code)}</div>`}</div>
      <div class="tm"><b>${esc(rel(x.end))}</b>${esc(dur(x.start, x.end))}</div></li>`; };
  const tl = `<div class="sec">단계 <span class="dim">장마감 기준 끝난 시각</span></div><div class="card"><ul class="tl">${main.map(li).join('')}</ul>
    ${hidden.length ? `<details class="more"><summary>애프터 단계 ${hidden.length}개 보기</summary><ul class="tl">${hidden.map(li).join('')}</ul></details>` : ''}</div>`;
  const accts = Object.keys(s.accounts).map((a) => {
    const w = s.accounts[a].map((r) => kindRow(r.state, r.code)).sort((x, y) => rank(y) - rank(x))[0] || 'skip';
    return `<div class="r"><span>${esc(a)}</span><span>${chip(w)}</span></div>`; }).join('');
  const streak = p ? (+p.streak || 0) : 0;
  const roles = `<div class="sec">운용 구조 <span class="dim">지금 → 최종</span></div><div class="card rows">
    <div class="r"><span>주문 계산</span><span><b>구글 시트</b><div class="dim tiny">파이썬 검증 중 · 연속 일치 ${streak}일</div></span></div>
    <div class="r"><span>알림·조작</span><span><b>텔레그램</b><div class="dim tiny">/order · /mode · /refresh</div></span></div>
    <div class="r"><span>상세 보기</span><span><b>이 앱</b><div class="dim tiny">하루 1번 10:07쯤 갱신</div></span></div></div>`;
  const acc = accts ? `<div class="sec">계좌 <span class="dim">자세히는 계좌 탭</span></div><div class="card rows">${accts}</div>` : '';
  return `<div class="cols"><div>${hero}${alerts}${acc}${roles}</div><div>${tl}</div></div>`;
}

function viewAccounts() {
  const s = parseSummary(data.tabs['요약']);
  if (!s) return raw('요약');
  const names = Object.keys(s.accounts);
  if (!names.length) return '<div class="empty">계좌별 기록이 없습니다</div>';
  const cards = names.map((a) => {
    const rows = s.accounts[a]; const worst = rows.map((r) => kindRow(r.state, r.code)).sort((x, y) => rank(y) - rank(x))[0] || 'skip';
    return `<div class="card"><div class="acct-h"><b>${esc(a)}</b>${chip(worst)}</div>
      <div class="rows mt8">${rows.map((r) => `<div class="r"><span>${esc(SHORT(r.stage))}</span><span>${chip(kindRow(r.state, r.code), kindRow(r.state, r.code) === 'skip' ? '해당 없음' : r.state)}<div class="dim tiny">${esc(r.code)}</div></span></div>`).join('')}</div></div>`;
  }).join('');
  return `<div class="sec">계좌별 결과 <span class="dim">NY ${esc(s.day)}</span></div><div class="acct-grid">${cards}</div>`;
}
function rank(k) { return { bad: 4, warn: 3, lock: 2, ok: 1, skip: 0 }[k] || 0; }

function viewPy() {
  const p = parsePy(data.tabs['파이썬대조']);
  if (!p) return raw('파이썬대조');
  const k = kind(p.code);
  const keyed = p.tabs.filter((t) => t.src === 'BROKER_T105'), rest = p.tabs.filter((t) => t.src !== 'BROKER_T105');
  const card = (t) => `<div class="card tabc"><div class="h"><span>${esc(t.tab.replace(/SOXL$/, ''))}</span>${t.src === 'BROKER_T105' ? '<span class="chip s-ok">실계좌</span>' : '<span class="chip s-skip">시트 보유</span>'}</div>
    <div class="ln"><span>매수</span><b>${t.bp ? esc(t.bp) + ' × ' + esc(t.bq) : '–'}</b></div>
    <div class="ln"><span>매도</span><b>${t.sp ? esc(t.sp) + ' × ' + esc(t.sq) : '–'}</b></div></div>`;
  const hero = `<div class="card hero c-${k}">
    <div class="state"><span class="dot"></span>${k === 'ok' ? '시트와 일치' : k === 'bad' ? '시트와 다름' : esc(p.code)}</div>
    <div class="when">파이썬이 따로 계산한 주문 vs 시트 주문 · 주문은 시트 값으로 나감</div>
    <div class="kpis"><div class="kpi"><small>연속 일치</small><b>${esc(p.streak || 0)}일</b></div>
      <div class="kpi"><small>다른 칸</small><b class="${+p.diffs ? 't-bad' : 't-ok'}">${esc(p.diffs || 0)}</b></div>
      <div class="kpi"><small>설정 차이</small><b class="${+p.drift ? 't-warn' : 't-ok'}">${esc(p.drift || 0)}</b></div></div></div>`;
  const diffs = p.diffRows.length ? `<div class="sec">다른 칸</div><div class="card"><div class="diff"><div class="dim">계좌·항목</div><div class="dim">시트</div><div class="dim">파이썬</div>${
    p.diffRows.slice(0, 40).map((d) => `<div>${esc(d.acct)} ${esc(d.side === 'BUY' ? '매수' : '매도')} ${esc(/px/.test(d.field) ? '가격' : '수량')}</div><div>${esc(d.sheet || '빈칸')}</div><div class="t-warn">${esc(d.py)}</div>`).join('')}</div></div>` : '';
  return `<div class="cols"><div>${hero}${diffs}</div><div><div class="sec">실계좌</div><div class="grid2">${keyed.map(card).join('')}</div>
    <div class="sec">나머지 계좌 (모의)</div><div class="grid2">${rest.map(card).join('')}</div></div></div>`;
}

function viewHist() {
  const h = parseHist(data.tabs['기록']);
  if (!h) return raw('기록');
  const c = (v, t) => v ? chip(kind(v), t) : '';
  return `<div class="sec">최근 세션</div><div class="card"><div class="hrows">${h.map((r) => {
    const [k, l] = OVERALL[r.overall] || [kind(r.overall), r.overall];
    return `<div class="hrow"><span class="d">${esc(r.day.slice(5))}</span><div class="chips">${chip(k, l)}${c(r.loc, 'LOC ' + (r.loc === 'OK' ? '전송' : r.loc === 'BLOCKED' ? '차단' : r.loc))}${c(r.shadow, '시트대조')}${c(r.py, '파이썬')}</div></div>`;
  }).join('')}</div></div>`;
}

function raw(tab) {
  const rows = (data.tabs[tab] || []).filter((r) => !blank(r));
  return `<div class="card scroll"><table class="raw">${rows.map((r) => '<tr>' + r.map((x) => `<td>${esc(x)}</td>`).join('') + '</tr>').join('')}</table></div>`;
}

const VIEWS = { home: viewHome, acct: viewAccounts, py: viewPy, hist: viewHist };
function render() {
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.v === view));
  if (!data || !data.tabs) { $('main').innerHTML = '<div class="empty">아직 받은 데이터가 없습니다<br><br>⚙에서 연결을 설정하세요</div>'; return; }
  try { $('main').innerHTML = VIEWS[view](); } catch (e) { $('main').innerHTML = raw('요약'); }
}

function banner(t, bad) { const b = $('banner'); if (!t) { b.hidden = true; return; } b.hidden = false; b.textContent = t; b.className = 'banner' + (bad ? ' bad' : ''); }
function sub(t) { $('sub').textContent = t; }

async function load() {
  const url = ls(LS.url), key = ls(LS.key);
  if (!url || !key) { openSetup(); return; }
  $('reload').classList.add('spin');
  try {
    const r = await fetch(url, {
      method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: key }),
    });
    const j = await r.json();
    if (!j.ok) { banner(j.error === 'KEY' ? '비밀키가 맞지 않습니다 — ⚙에서 다시 입력하세요' : '데이터 오류', true); return; }
    data = j; ls(LS.cache, JSON.stringify(j)); banner('');
    sub('받은 시각 ' + new Date(j.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }));
    render();
  } catch (e) {
    banner(data ? '연결 실패 — 마지막으로 받은 화면입니다' : '연결 실패 — 인터넷 연결을 확인하세요', !data);
  } finally { $('reload').classList.remove('spin'); }
}

function openSetup() {
  $('url').value = ls(LS.url) || ''; $('key').value = ''; $('setupMsg').textContent = '';
  if (typeof $('setup').showModal === 'function') $('setup').showModal(); else $('setup').setAttribute('open', '');
}
$('setupForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const url = $('url').value.trim(), key = $('key').value.trim() || ls(LS.key) || '';
  if (!ALLOWED.test(url)) { $('setupMsg').textContent = '주소는 https://script.google.com/macros/s/…/exec 형식이어야 합니다'; return; }
  if (key.length < 16) { $('setupMsg').textContent = '비밀키가 너무 짧습니다'; return; }
  ls(LS.url, url); ls(LS.key, key); $('setup').close(); load();
});
$('cancel').addEventListener('click', () => $('setup').close());
$('forget').addEventListener('click', () => { [LS.url, LS.key, LS.cache].forEach((k) => ls(k, null)); data = null; $('setup').close(); render(); openSetup(); });
$('gear').addEventListener('click', openSetup);
$('reload').addEventListener('click', load);
$('tabbar').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { view = b.dataset.v; ls(LS.view, view); render(); window.scrollTo({ top: 0 }); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ls(LS.key)) load(); });

view = VIEWS[ls(LS.view)] ? ls(LS.view) : 'home';
try { const c = JSON.parse(ls(LS.cache) || 'null'); if (c && c.tabs) { data = c; sub('마지막 받은 화면'); } } catch (e) {}
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
