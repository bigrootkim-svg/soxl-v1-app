'use strict';
// SOXL V1 휴대폰 앱 (읽기 전용). 데이터 주소·비밀키는 이 기기 localStorage에만 저장.
const TABS = ['요약', '파이썬대조', '기록'];
const ALLOWED = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const LS = { url: 'soxl.url', key: 'soxl.key', cache: 'soxl.cache' };
let data = null, cur = '요약';
const $ = (id) => document.getElementById(id);

function ls(k, v) {
  try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
  catch (e) { return null; }
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function cls(v) {
  v = String(v);
  if (/^(성공|OK|SHADOW_MATCH|PY_MATCH|IND_MATCH)$/.test(v)) return 'ok';
  if (/실패|FAILED|DIFFER|UNKNOWN|ALERT|TIMEOUT/.test(v)) return 'bad';
  if (/BLOCKED|WARN|잠김|SKIPPED|아님/.test(v)) return 'warn';
  return '';
}
function isHead(r) { return r.filter((x) => x !== '').length >= 3 && /^(단계|계좌별|탭|날짜|시트와 다른 칸)$/.test(r[0]); }

function render() {
  $('tabs').innerHTML = TABS.map((t) => `<button class="${t === cur ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('');
  const rows = (data && data.tabs && data.tabs[cur]) || [];
  if (!rows.length) { $('main').innerHTML = '<div class="card muted">내용 없음</div>'; return; }
  let html = `<div class="card"><div class="muted">${esc(rows[0][7] || '')}</div><div class="big">${esc(rows[0][0])}</div></div>`;
  let block = [];
  const flush = () => { if (block.length) html += `<div class="card"><table>${block.join('')}</table></div>`; block = []; };
  rows.slice(1).forEach((r) => {
    if (!r.some((x) => x !== '')) { flush(); return; }
    let last = r.length; while (last > 0 && r[last - 1] === '') last--;
    block.push(`<tr class="${isHead(r) ? 'h' : ''}">` + r.slice(0, last).map((x) => `<td class="${cls(x)}">${esc(x)}</td>`).join('') + '</tr>');
  });
  flush();
  $('main').innerHTML = html;
}

function setStatus(t, bad) { $('status').textContent = t; $('status').className = bad ? 'bad' : 'muted'; }

async function load() {
  const url = ls(LS.url), key = ls(LS.key);
  if (!url || !key) { openSetup(); return; }
  setStatus('불러오는 중…');
  try {
    const r = await fetch(url, {
      method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: key }),
    });
    const j = await r.json();
    if (!j.ok) { setStatus(j.error === 'KEY' ? '비밀키가 맞지 않습니다 — ⚙에서 다시 입력' : '데이터 오류', true); return; }
    data = j; ls(LS.cache, JSON.stringify(j));
    setStatus('받은 시각 ' + new Date(j.at).toLocaleString('ko-KR'));
    render();
  } catch (e) {
    setStatus('연결 실패 — 마지막으로 받은 화면 표시 중', true);
  }
}

function openSetup() {
  $('url').value = ls(LS.url) || ''; $('key').value = ''; $('setupMsg').textContent = '';
  if (typeof $('setup').showModal === 'function') $('setup').showModal(); else $('setup').setAttribute('open', '');
}

$('setupForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const url = $('url').value.trim(), key = $('key').value.trim();
  if (!ALLOWED.test(url)) { $('setupMsg').textContent = '주소는 https://script.google.com/macros/s/…/exec 형식이어야 합니다'; return; }
  if (key.length < 16) { $('setupMsg').textContent = '비밀키가 너무 짧습니다'; return; }
  ls(LS.url, url); ls(LS.key, key); $('setup').close(); load();
});
$('forget').addEventListener('click', () => { [LS.url, LS.key, LS.cache].forEach((k) => ls(k, null)); data = null; $('setup').close(); render(); openSetup(); });
$('gear').addEventListener('click', openSetup);
$('reload').addEventListener('click', load);
$('tabs').addEventListener('click', (ev) => { const t = ev.target.closest('button'); if (t && t.dataset.t) { cur = t.dataset.t; render(); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ls(LS.key)) load(); });

try { const c = JSON.parse(ls(LS.cache) || 'null'); if (c && c.tabs) { data = c; render(); setStatus('마지막으로 받은 화면 ' + new Date(c.at).toLocaleString('ko-KR')); } } catch (e) {}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
