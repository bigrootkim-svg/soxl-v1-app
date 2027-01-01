'use strict';
// SOXL V1 휴대폰 앱 (읽기 전용). 데이터 주소·비밀키는 이 기기 localStorage에만 저장.
const ALLOWED = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const APP_VER = 'v2.01a';
function USD0(v) { return '$' + Math.round(Number(v)).toLocaleString('en-US'); }
function lbl2(t) {   // v12.18u: '항목 (설명)' → 설명은 아래 작은 줄 (좁은 폰에서 줄 넘김 방지)
  const m = /^(.*?)\s*\((.+)\)$/.exec(String(t || ''));
  return m ? `${esc(m[1])}<small class="lbl2">${esc(m[2])}</small>` : esc(t);
}
// v12.19d: COND_NAME 덮어쓰기 없앰(대시보드 B46 = '양/정 기간')   // 앱 판: v월.일 + 그날 몇 번째(a,b,c…)
// v12.16o: OHLC 한 줄 + 그 아래 출처·앞 시점과 차이 (서버 RC194: '토스 · 다름: …')
const movedLine = (m) => {
  const parts = String(m).split(' · ').map((x) => x.trim()).filter(Boolean);
  const src = parts.length && !/^(다름|같음|1분봉)/.test(parts[0]) ? parts.shift() : '';
  const rest = parts.join(' · ');
  const diff = /^다름/.test(rest);
  return `<div class="tiny ohlc-n">${src ? `<span class="src">${esc(src)}</span>` : ''}${rest ? `<span class="${diff ? 't-warn' : 'dim'}">${/^(1분봉|같음|다름)/.test(rest) ? (/^1분봉/.test(rest) ? '' : '앞 시점과 ') : ''}${esc(rest)}</span>` : ''}</div>`;
};
const sec2 = (v) => { const n = Number(v); return v === '' || v == null || !isFinite(n) ? String(v) : n.toFixed(2); };
const LS = { url: 'soxl2.url', key: 'soxl2.key', cache: 'soxl2.cache', view: 'soxl2.view' };
let data = null, view = 'home';
let FULL = null, ROLE = ls('soxl2.role') === 'user' ? 'user' : 'admin', MODE = ls('soxl2.mode') === 'manage' ? 'manage' : 'mine';   // v2 (RC344): 관리자 [내 계좌 | 관리] · 사용자 = 자기 계좌만
// 예전 대시보드가 '-'를 "'-"(작은따옴표 붙은 글자)로 써서 "'- @'-"처럼 보였음 → 받은 칸의 앞 작은따옴표를 뗌
function clean(j) {
  Object.keys(j.tabs || {}).forEach((t) => { j.tabs[t] = (j.tabs[t] || []).map((r) => (r || []).map((v) =>
    (typeof v === 'string' && v.charAt(0) === "'" ? v.slice(1) : v))); });
  return j;
}
const NONE = (v) => v === undefined || v === null || v === '' || v === '-' || v === '–';
const ORD = (q, p) => (NONE(q) || NONE(p) ? '없음' : `${Q(q)} @${P(p)}`);
const $ = (id) => document.getElementById(id);

function ls(k, v) {
  try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
  catch (e) { return null; }
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const blank = (r) => !r || !r.some((x) => x !== '' && x != null);

// ---------- 상태 분류 ----------
function kindRow(state, code) { return /^NO_|NOT_APPLICABLE|SELL_FILLED_TODAY/.test(String(code || '')) && !/실패|FAILED|UNKNOWN/.test(String(state)) ? 'skip' : kind(state); }
const KW = { '정상': 'ok', '주의': 'warn', '차단': 'bad', '잠김': 'lock', '해당 없음': 'skip', '대기': 'wait', '진행 중': 'run', '시작 전': 'wait', '기록 없음': 'wait' };
const K = (w) => KW[w] || kind(w);
function kind(v) {
  v = String(v || '');
  if (KW[v]) return KW[v];
  if (/^(성공|OK|SHADOW_MATCH|PY_MATCH|IND_MATCH|COMPUTED)$/.test(v)) return 'ok';
  if (/잠김|_LOCKED|^LOCKED/.test(v)) return 'lock';
  if (/아님|해당 없음|SKIPPED|^$/.test(v)) return 'skip';
  if (/실패|FAILED|DIFFER|UNKNOWN|ALERT|TIMEOUT|INTERRUPTED|MISSED/.test(v)) return 'bad';
  if (/BLOCKED|WARN|차단|대기/.test(v)) return 'warn';
  return 'skip';
}
const ICON = { ok: '✓', bad: '!', warn: '•', lock: '🔒', skip: '–', wait: '·' };
const LABEL = { ok: '정상', bad: '차단', warn: '주의', lock: '잠김', skip: '해당 없음', wait: '대기' };
const chip = (k, t) => `<span class="chip s-${k}">${esc(t || LABEL[k])}</span>`;
const OVERALL = { OK: ['ok', '정상'], WARN: ['warn', '주의'], ALERT: ['bad', '차단'], BLOCKED: ['warn', '주의'], NONE: ['wait', '대기'] };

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
  const s = { updated: (rows[0] || [])[7] || '', day: head[1], overall: head[3], orders: head[5], mode: head[7], stages: [], accounts: {}, phases: [] };
  rows.forEach((r) => {
    if (!r) return;
    if (r[0] === '다음 사전점검') { s.next = r[1]; s.phase = r[3]; if (r[4] === '서버') s.server = r[5]; }
    if (r[0] === '오늘') { s.hk = r[1]; s.htext = r[2]; }
    if (r[0] === '진행') for (let i = 1; i + 1 < r.length; i += 2) if (r[i]) s.phases.push({ label: r[i], kind: K(r[i + 1]), word: r[i + 1] });
    if (r[0] === '파이썬 연속 일치') { s.streak = num(r[1]); s.target = num(r[3]); }
    if (r[0] === '사후 대조 연속 일치') { s.phStreak = num(r[1]) || 0; s.ph = true; }
  });
  sections(rows.slice(2)).forEach((sec) => {
    const h = sec[0].map((x) => String(x || '')); const at = (re, d) => { const i = h.findIndex((x) => re.test(x)); return i < 0 ? d : i; };
    if (h[0] === '단계') {
      const ik = h.indexOf('상태'), ist = at(/^결과$/, 1), ic = at(/^코드$/, 2), is = at(/^시작/, 3), ie = at(/^끝/, 4), ir = h.indexOf('사유');
      sec.slice(1).forEach((r) => s.stages.push({ name: r[0], kind: ik < 0 ? kind(r[ist]) : K(r[ik]), state: r[ist], code: r[ic],
        start: num(r[is]), end: num(r[ie]), reason: ir < 0 ? '' : r[ir] }));
    }
    if (h[0] === '계좌별') {
      const ik = h.indexOf('상태'), ist = at(/^결과$/, 2), ic = at(/^코드$/, 3), ir = h.indexOf('사유');
      sec.slice(1).forEach((r) => { (s.accounts[r[1]] = s.accounts[r[1]] || []).push({ stage: r[0], kind: ik < 0 ? kindRow(r[ist], r[ic]) : K(r[ik]),
        state: r[ist], code: r[ic], reason: ir < 0 ? '' : r[ir] }); });
    }
  });
  s.stages = tidyStages(s.stages);
  return s.stages.length ? s : null;
}
// v12.30j (운용자 12-30 09:48~09:50, 서버 RC333 순서): 장마감 뒤 단계 = 공식 종가 확정 · 후처리 → 실전시트 사후 대조(공식 종가 입력 + 사후 대조 한 줄) → 확정 종가 대조 · 보정
const RANKK = { bad: 5, warn: 4, run: 3, wait: 2, lock: 1, skip: 0, ok: 0 };
function tidyStages(st) {
  const isPost = (x) => /후처리/.test(x.name), isRef = (x) => /공식 종가( · 원본 줄 정리)?$/.test(String(x.name)) && !/후처리/.test(x.name), isPh = (x) => /사후 대조/.test(x.name);
  const post = st.find(isPost), ref = st.find(isRef), ph = st.find(isPh);
  const out = st.filter((x) => !isRef(x) && !isPh(x)).map((x) => isPost(x) ? Object.assign({}, x, { name: '공식 종가 확정 · 후처리', sub: '(체결·운용일지·보유)' }) : x);
  if (ref || ph) {
    const parts = [ref, ph].filter(Boolean);
    const worst = parts.reduce((a, b) => ((RANKK[b.kind] || 0) > (RANKK[a.kind] || 0) ? b : a));
    const waiting = parts.some((x) => x.kind === 'wait');
    const took = ph && ph.kind !== 'wait' && ph.end != null && ph.start != null ? ph.end - ph.start : 0;
    const end = ref && ref.end != null && !waiting ? ref.end + took : (ph && !ref ? ph.end : null);
    const m = { name: '실전시트 사후 대조', kind: waiting && worst.kind === 'ok' ? 'wait' : worst.kind, state: ph ? ph.state : ref.state,
      code: worst.code, start: ref ? ref.start : ph.start, end, reason: worst.reason };
    const i = out.findIndex(isPost) >= 0 ? out.findIndex((x) => x.name === '공식 종가 확정 · 후처리') + 1 : out.length;
    out.splice(i, 0, m);
  }
  return out;
}
function ccStage() {   // 확정 종가 대조 · 보정 (서버 '최종모의' 탭)
  const f = data && data.tabs ? parseFinal(data.tabs['최종모의']) : null; const cc = f && f.cc;
  if (!cc) return null;
  return { name: '확정 종가 대조 · 보정', kind: K(cc.kind), state: cc.word, code: '', start: null, end: null, reason: cc.why || '' };
}
function parsePy(rows) {
  if (!rows || rows.length < 2) return null;
  const p = { updated: (rows[0] || [])[7] || '', tabs: [], diffRows: [], checks: [], live: [] };
  if ((rows[1] || [])[0] === '한눈에') {                       // RC182 형식
    p.word = rows[1][1]; p.text = rows[1][2]; p.v2 = true;
    rows.forEach((r) => {
      if (/^[①②③]/.test(r[0] || '')) p.checks.push({ name: r[0], word: r[1], text: r[2] });
      if (r[0] === '연속 일치') p.streak = num(r[1]) || 0;
      if (r[0] === '계산 기준') { p.src = r[1]; p.today = r[2]; }
    });
    sections(rows.slice(2)).forEach((sec) => {
      if (sec[0][0] === '다른 칸') sec.slice(1).forEach((r) => p.diffRows.push({ acct: r[1], side: r[2], what: r[3], sheet: r[4], py: r[5], hold: r[6] }));
      if (sec[0][0] === '계좌별 파이썬 주문') sec.slice(1).forEach((r) => p.tabs.push({ tab: r[0], kind: r[1], bp: r[2], bq: r[3], sp: r[4], sq: r[5], hold: r[6] }));
      if (sec[0][0] === '파이썬 실주문') sec.slice(1).forEach((r) => p.live.push({ acct: r[0], code: r[1], quote: r[2], sent: r[3], sheet: r[4], vs: r[5], checks: r[6], took: r[7] }));   // RC260
    });
    p.diffs = p.diffRows.length;
    const c3 = p.checks.find((c) => /^③/.test(c.name));
    p.code = c3 && c3.word === '정상' ? 'PY_MATCH' : p.diffs ? 'PY_ORDERS_DIFFER' : (c3 ? c3.word : '');
    return p;
  }
  const h = rows[1] || [];                                  // 옛 형식
  Object.assign(p, { code: h[1], streak: h[3], diffs: h[5] });
  sections(rows.slice(2)).forEach((sec) => {
    if (sec[0][0] === '탭') sec.slice(1).forEach((r) => p.tabs.push({ tab: r[0], kind: r[5] === 'BROKER_T105' ? '실계좌' : '모의', bp: r[1], bq: r[2], sp: r[3], sq: r[4] }));
    if (sec[0][0] === '시트와 다른 칸') sec.slice(1).forEach((r) => p.diffRows.push({ acct: r[1], side: r[2] === 'BUY' ? '매수' : '매도', what: /px/.test(r[3]) ? '가격' : '수량', sheet: r[4], py: r[5] }));
  });
  return p;
}
function parseHist(rows) {
  if (!rows || rows.length < 2 || rows[0][0] !== '날짜') return null;
  return rows.slice(1).filter((r) => !blank(r)).map((r) => ({ day: r[0], overall: r[1], loc: r[2], shadow: r[3], ind: r[4], py: r[5] }));
}
function parseOrders(rows) {
  if (!rows || rows.length < 2) return null;
  const o = { title: (rows[0] || [])[0] || '', updated: (rows[0] || [])[7] || '', orders: [], runway: [] };
  sections(rows.slice(1)).forEach((sec) => {
    if (sec[0][0] === '계좌' && sec[0][1] === '방향') sec.slice(1).forEach((r) => { if (r[1]) o.orders.push({ acct: r[0], side: r[1], kind: r[2], px: r[3], qty: r[4], fpx: r[5], fqty: r[6], st: r[7] }); else o.note = r[0]; });
    if (sec[0][0] === '계좌' && sec[0][1] === '다음 매수 가능 회차') sec.slice(1).forEach((r) => { if (r[2]) o.runway.push({ acct: r[0], n: r[1], st: r[2] }); });
  });
  return o;
}
// RC187: '계좌현황' 탭 = 계좌별 보유·평단·평가손익·분할 (공식 종가 기준)
// RC228: '일자별기록' 탭 = 계좌 최근 회차(엔진 장부 + 실제와 다른 날 ⚠) + 백테스트(파이썬 계산) 체결·매도 있던 날
function parseLog(rows) {
  if (!rows || !rows.length || (rows[0] || [])[0] !== '일자별기록') return null;
  const o = { head: {}, acct: {}, bt: { IBS3: [], TAIL: [] } };
  const ent = (r) => ({ d: String(r[2] || ''), side: r[3], qty: r[4], px: r[5], pct: r[6], aj: r[7], al: r[8], am: r[9], an: r[10], ap: r[11], note: r[12] || '', pnl: r[13], ao: r[14] });   // v12.19g(RC239): 손익$·매수금
  rows.slice(1).forEach((r) => {
    if (!r || !r[0]) return;
    if (r[0] === '회차') o.head[r[1]] = { from: r[2], to: r[3], seed: r[4], st: r[5], pnl: r[6], pct: r[7] };
    else if (r[0] === '계좌') (o.acct[r[1]] = o.acct[r[1]] || []).push(ent(r));
    else if (r[0] === '백테스트' && o.bt[r[1]]) o.bt[r[1]].push(ent(r));
  });
  return o;
}
let logOpen = {}, btLogOpen = false, btLogKind = 'IBS3', btLogYear = null;
const MD = (d) => { const s2 = String(d || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(s2)) return s2; return s2.slice(5) + '(' + WDK[new Date(s2 + 'T12:00:00Z').getUTCDay()] + ')'; };
const N0 = (v) => { const n = num(v); return n == null ? '-' : Math.round(n).toLocaleString('en-US'); };
function logRows(list) {
  return list.map((e) => { const buy = e.side === '매수';
    const top = `${N0(e.qty)}주 @${P(e.px)}` + (buy ? (e.aj === '' || e.aj == null ? '' : ` · 분할 ${esc(e.aj)}`) : (e.pct !== '' && e.pct != null ? ` · ${num(e.pct) > 0 ? '+' : ''}${esc(e.pct)}%` : ''));
    const flat = !(num(e.al) > 0);
    const bot = flat ? `보유 0주 · 자산 $${N0(e.ap)}` : `보유 ${N0(e.al)}주 · 평단 ${P(e.am)}`;
    const nt = e.note && e.note !== '새 시드' ? `<span class="lg-w">${esc(e.note)}</span>` : '';
    return `<div class="lg-r"><span class="lg-d">${esc(MD(e.d))}</span><span class="lg-s ${buy ? 'buy' : 'sell'}">${esc(e.side)}</span><span class="lg-t">${top}</span><span class="lg-b">${bot}${!buy && (e.note === '새 시드' || num(e.al) === 0) ? ' · <b>새 시드</b>' : ''}</span>${nt}</div>`; }).join('');
}
function acctLog(code) {
  const L2 = parseLog(data.tabs['일자별기록']);
  const list = L2 && L2.acct[code];
  if (!list || !list.length) return `<div class="lg-box"><div class="dim small">아직 기록이 없어요 <span class="tiny">(서버 RC228 뒤 다음 대조부터)</span></div></div>`;
  const h = L2.head[code] || {};
  const pn = num(h.pnl);
  if (/이전 회차/.test(String(h.st || ''))) {   // v12.19e(RC234): 새로 시작 뒤 첫 매수 전 = 마지막 실제 회차(운용일지)
    // v12.28b (운용자 12-28 02:13 "일자별 기록을 전략분만 표시"): 수동·다른 시스템 체결 줄은 빼고 전략(V1) 주문만
    const rl = list.filter((e) => !/수동/.test(String(e.note || ''))).map((e) => Object.assign({}, e, { note: '' }));
    if (!rl.length) return `<div class="lg-box"><div class="dim small">이전 회차에 전략 주문 체결이 없어요</div><div class="tiny dim">새 회차 첫 매수부터 파이썬 장부로 나와요</div></div>`;
    // 손익·매수 금액도 전략 줄만으로 (서버 기록은 그대로 — 앱에서 보여 줄 때만 뺌)
    const cost = rl.filter((e) => e.side === '매수').reduce((t, e) => t + (num(e.qty) || 0) * (num(e.px) || 0), 0);
    const spn = rl.filter((e) => e.side !== '매수' && num(e.pnl) != null).reduce((t, e) => t + num(e.pnl), 0);
    const hasPn = rl.some((e) => e.side !== '매수' && num(e.pnl) != null);
    const spct = cost > 0 ? Math.round(spn / cost * 1000) / 10 : null;
    return `<div class="lg-box"><div class="dim small">${esc(MD(rl[0].d))} ~ ${esc(MD(rl[rl.length - 1].d))} · <b>이전 회차</b> (새로 시작 전 마지막 회차) · 매수 금액 $${N0(cost)}</div>${logRows(rl)}
    ${hasPn ? `<div class="dim small mt8">회차 실현손익 <b class="${spn >= 0 ? 'pl-up' : 'pl-dn'}">${spn >= 0 ? '+' : '-'}$${N0(Math.abs(spn))}${spct != null ? ` (${spn >= 0 ? '+' : ''}${spct}%)` : ''}</b></div>` : ''}
    </div>`;   // v12.28e (운용자 12-28 02:41): 아래 안내 줄('전략 주문 체결만 · 수동 n건은 뺌 …') 없앰, 회차 실현손익은 그대로
  }
  // v12.28d (운용자 12-28 02:25 "일자별 기록은 V1 해당 부분만 표시"): 파이썬 장부 화면에서도 수동 체결 때문에 붙은 ⚠ 줄은 숨김 (서버 기록은 그대로)
  list.forEach((e) => { if (/수동/.test(String(e.note || ''))) e.note = ''; });
  return `<div class="lg-box"><div class="dim small">${esc(MD(h.from))} ~ ${esc(MD(h.to))} 회차 · 시작 시드 $${N0(h.seed)} · ${esc(h.st || '')}</div>${logRows(list)}
    ${pn != null ? `<div class="dim small mt8">회차 손익 <b class="${pn >= 0 ? 'pl-up' : 'pl-dn'}">${pn >= 0 ? '+' : '-'}$${N0(Math.abs(pn))} (${pn >= 0 ? '+' : ''}${esc(h.pct)}%)</b>${list.some((e) => e.note && e.note !== '새 시드') ? ` · 실제와 다른 날 ${list.filter((e) => e.note && e.note !== '새 시드').length}` : ''}</div>` : ''}
    <div class="tiny dim">파이썬 엔진 장부 · ⚠ = 실제 체결(운용일지)과 다른 날</div></div>`;
}
// v12.19g: 백테스트 일자별 기록 = 한 줄 표. 넓은 화면(폴드 펼침) = 모든 칸, 좁은 화면 = 날짜·구분·보유·손익·자산 + 눌러서 펼침
let btRowOpen = {};
function btRows(list, key) {
  const D = (v) => { const n = num(v); return n == null ? '-' : Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'M' : '$' + Math.round(n).toLocaleString('en-US'); };   // 100만 달러 넘으면 $1.01M
  const PL = (e) => { const a = num(e.pnl), pc = num(e.pct); if (a == null && pc == null) return '-';
    const c = (a != null ? a : pc) >= 0 ? 'g' : 'r', sg = (v) => (v > 0 ? '+' : v < 0 ? '-' : '');
    return `<b class="${c}">${a != null ? sg(a) + '$' + Math.abs(Math.round(a)).toLocaleString('en-US') : ''}</b>${pc != null ? ` <span class="pp ${c}">(${sg(pc)}${Math.abs(pc)}%)</span>` : ''}`; };
  const head = `<div class="bl1 bl1h"><span>날짜</span><span></span><span class="w">수량</span><span class="w">가격</span><span class="w">분할</span><span class="pl">손익</span><span class="hd">보유</span><span class="w">평단</span><span class="w">예수금</span><span class="w">매수금</span><span class="as">자산</span></div>`;
  return head + list.map((e, i) => { const buy = e.side === '매수', k = key + ':' + i, op = !!btRowOpen[k];
    const hold = num(e.al) > 0 ? `${N0(e.al)}주` : '-';
    const ap = buy ? D(e.ap) : `<b class="g">${D(e.ap)}</b>`;
    const row = `<div class="bl1${buy ? '' : ' s'}${op ? ' o' : ''}" data-act="bl-row" data-k="${esc(k)}"><span class="lg-d">${esc(String(e.d).slice(5))}</span><span class="lg-s ${buy ? 'buy' : 'sell'}">${esc(e.side)}</span>`
      + `<span class="w">${N0(e.qty)}주</span><span class="w">${P(e.px)}</span><span class="w">${buy && e.aj !== '' && e.aj != null ? esc(e.aj) : '-'}</span><span class="pl">${buy ? '-' : PL(e)}</span><span class="hd">${hold}</span>`
      + `<span class="w">${buy ? P(e.am) : '-'}</span><span class="w">${D(e.an)}</span><span class="w">${buy ? D(e.ao) : '-'}</span><span class="as">${ap}</span></div>`;
    const det = !op ? '' : `<div class="bl1x">${buy
      ? `<span>${N0(e.qty)}주 @<b>${P(e.px)}</b></span><span>분할 <b>${esc(e.aj == null || e.aj === '' ? '-' : e.aj)}</b></span><span>평단 <b>${P(e.am)}</b></span><span>예수금 <b>${D(e.an)}</b></span><span>매수금 <b>${D(e.ao)}</b></span>`
      : `<span>${N0(e.qty)}주 @<b>${P(e.px)}</b></span><span>매도 대금 <b>${D(num(e.qty) * num(e.px))}</b></span><span>예수금 <b>${D(e.an)}</b></span>`}</div>`;
    return row + det; }).join('');
}
function btLog() {
  const L2 = parseLog(data.tabs['일자별기록']);
  if (!L2) return `<div class="lg-box"><div class="dim small">아직 기록이 없어요 <span class="tiny">(서버 RC228 뒤 다음 게시부터)</span></div></div>`;
  const all = L2.bt[btLogKind] || [];
  const years = [...new Set(all.map((e) => e.d.slice(0, 4)))].sort().reverse();
  const yr = years.includes(btLogYear) ? btLogYear : years[0];
  const list = all.filter((e) => e.d.slice(0, 4) === yr);
  return `<div class="lg-box"><div class="lg-tg"><button class="mini${btLogKind === 'IBS3' ? '' : ' ghost'}" data-act="bl-k" data-k="IBS3">IBS3</button><button class="mini${btLogKind === 'TAIL' ? '' : ' ghost'}" data-act="bl-k" data-k="TAIL">TAIL</button><span class="dim small">체결·매도 있던 날만</span></div>
    <div class="lg-yr">${years.map((y) => y === yr ? `<b>${esc(y)}</b>` : `<a data-act="bl-y" data-y="${esc(y)}">${esc(y)}</a>`).join('')}</div>
    <div class="dim small">${esc(yr || '')}년 ${list.length}줄 · 전체 ${all.length}줄</div>${btRows(list, btLogKind + yr)}</div>`;
}
function parseAcct(rows) {
  if (!rows || rows.length < 3 || (rows[0] || [])[0] !== '계좌현황' || (rows[1] || [])[0] !== '계좌') return null;
  const o = { day: rows[0][1], closeLab: rows[0][2] || '공식 종가', close: rows[0][3], accts: [] };
  rows.slice(2).forEach((r) => { if (r && r[0] && r[1]) o.accts.push({ code: String(r[0]), real: r[1] === '실계좌', qty: r[2], avg: r[3], pct: r[4], usd: r[5], split: r[6], of: r[7], pseed: r[8], since: r[9], passet: r[10], eh: r[11], vd: r[12], why: r[13], v1q: r[14], v1a: r[15], oth: r[16] }); });   // RC244: V1 장부   // RC223: 파이썬 복리 시드·자산, RC225: 엔진 보유·대조·이유
  return o;
}
function parseClose(rows) {
  if (!rows || rows.length < 3 || rows[1][0] !== '날짜') return null;
  return rows.slice(2).filter((r) => !blank(r) && /^\d{4}-/.test(r[0])).map((r) => ({ day: r[0], conf: r[1], off: r[2], pct: num(r[3]), seen: num(r[4]) }));
}
// RC184: '주문과정' 탭 = 오늘 매수가·매도가가 정해진 과정(원본 시트 계산 그대로)
function parseHow(rows) {
  if (!rows || rows.length < 2 || !/주문가가 정해진 과정/.test(String((rows[0] || [])[0]))) return null;
  const t = String((rows[0] || [])[0]), m = /\(([^)]*)\)/.exec(t);
  const out = { note: (rows[1] || [])[0] || '', src: m ? m[1] : '', accts: [], strats: [], empty: '' };
  sections(rows.slice(2)).forEach((sec) => {
    const h = sec[0];
    if (h && h[0] === '' && h[1] && !out.empty) out.empty = String(h[1]);
    if (h && h[0] === '전략') {                  // RC190: 전략별 묶음 (T-70 첫 시세)
      const g = { kind: h[1], day: h[2], who: h[3], note: h[4] || '', chk: h[5] || '', inputs: [], cands: [], accts: [], rules: {} };
      let cur = null, last = null;
      sec.slice(1).forEach((r) => {
        if (r[0] === '입력' || (r[0] === '' && cur === 'in')) { g.inputs.push(...r.slice(1).filter((x) => x !== '')); cur = 'in'; return; }
        if (r[0] === '매수가 후보') { cur = 'c'; return; }
        if (['매수가', '매수 관문', '매수량', '매도가', '매도량'].includes(r[0])) { g.rules[r[0]] = r[0] === '매수가' ? { px: r[1], why: r[2] } : r[1]; cur = 'r'; return; }
        if (r[0] === '계좌') { cur = 'a'; return; }
        if (cur === 'c' && r[0] === '') { g.cands.push({ on: r[1] === '✓', rule: r[2], v: r[3] }); return; }
        if (cur === 'a' && r[0] !== '') { last = { code: r[0], split: r[1], bp: r[2], bq: r[3], sp: r[4], sq: r[5], chk: r[6] || '', notes: [] }; g.accts.push(last); return; }
        if (cur === 'a' && r[1] === '└' && last) last.notes.push(...r.slice(2).filter((x) => x !== ''));
      });
      out.strats.push(g); return;
    }
    if (!h || !/^(IBS3|TAIL)$/.test(String(h[1]))) return;
    const a = { code: h[0], kind: h[1], day: h[2], split: h[3], used: h[4], chk: h[5] || '', inputs: [], buy: { cands: [] }, sell: {} };
    let cur = null;
    sec.slice(1).forEach((r) => {
      if (r[0] === '입력' || (r[0] === '' && cur === 'in')) { a.inputs.push(...r.slice(1).filter((x) => x !== '')); cur = 'in'; return; }
      if (r[0] === '매수가') { a.buy.px = r[1]; a.buy.why = r[2]; cur = 'buy'; return; }
      if (r[0] === '매수량') { a.buy.qty = r[1]; a.buy.qtyRule = r[2]; a.buy.qtyNew = r[3] || ''; cur = 'bq'; return; }
      if (r[0] === '매도가') { a.sell.px = r[1]; a.sell.why = r[2]; cur = 'sell'; return; }
      if (r[0] === '매도량') { a.sell.qty = r[1]; a.sell.qtyRule = r[2]; cur = 'sq'; return; }
      if (r[0] === '' && cur === 'buy') a.buy.cands.push({ on: r[1] === '✓', rule: r[2], v: r[3] });
      if (r[0] === '' && cur === 'sell') a.sell.floor = { on: r[1] === '✓', rule: r[2] };
    });
    out.accts.push(a);
  });
  return out;
}
// RC184: '최종모의' 탭 = 파이썬 주문 가정(T-70/T-67/T-65 시세 → T-63 전송) 모의와 실제 주문 비교
function parseFinal(rows) {
  if (!rows || rows.length < 2 || !/최종 구조 모의/.test(String((rows[0] || [])[0]))) return null;
  const f = { times: [], dup: null, vs: [], total: [], empty: '', ohlc: {} };
  sections(rows.slice(2)).forEach((sec) => {
    const h = sec[0];
    if (h[0] === 'NY 세션') { f.day = h[1]; f.code = h[3]; f.close = h[5];
      sec.slice(2).forEach((r) => { if (/^T-\d+$/.test(r[0])) f.times.push({ at: r[0], st: r[1], px: r[2], q: r[3], c: r[4], ready: r[5], margin: r[6], ok: r[7] });
        else if (r[0] === 'T-72 중복 확인') f.dup = { st: r[1], what: r[2], took: r[3] }; }); }
    else if (h[0] === '사후 대조') {             // RC185: 사본 시트 + T-67 시세
      const p = { diffs: [], res: null, sett: null, tot: null, empty: '', proc: null, procTabs: [], procDiffs: [] };
      let mode = '';
      sec.slice(1).forEach((r) => {
        if (r[0] === '과정 대조') { p.proc = { st: r[1], what: r[2] }; mode = 'pt'; return; }
        if (r[0] === '다른 과정') { mode = 'pd'; return; }
        if (mode === 'pt' && r[0] === '') { p.procTabs.push({ tab: r[1], word: r[2], marks: r[3], extra: r[4] || '' }); return; }
        if (mode === 'pd' && r[0] === '') { p.procDiffs.push({ tab: r[1], step: r[2], col: r[3], row: r[4], sheet: r[5], py: r[6] }); return; }
        if (r[0] !== '') mode = '';
        if (r[0] === '결과') p.res = { st: r[1], what: r[2], n: r[3], w: r[4], drift: r[5] };
        else if (r[0] === '설정 탭 vs 원본') p.sett = { st: r[1], what: r[2] };
        else if (r[0] === '' && r[1] && r[2]) p.diffs.push({ kind: r[1], who: r[2], side: r[3], what: r[4], l: r[5], r: r[6] });
        else if (/^누적/.test(String(r[0]))) p.tot = { ok: r[1], fail: r[2] };
        else if (r[0] === '' && r[1]) p.empty = r[1];
      });
      f.post = p; }
    else if (h[0] === '확정 종가 대조') {        // v12.30e (서버 RC332): 확정 종가로 계산했다면 (기록만)
      f.cc = { kind: h[1], word: h[2], bar: '', why: '', tally: '', items: [] };
      sec.slice(1).forEach((r) => {
        if (r[1] === '공식 일봉') f.cc.bar = r[2];
        else if (r[1] === '이유') f.cc.why = r[2];
        else if (r[1] === '누적') f.cc.tally = r[2];
        else if (r[1] === '계좌') f.cc.items.push({ txt: r[2], alias: r[3], side: r[4], dec: r[5], out: r[6] });
      }); }
    else if (h[0] === '백테스트파일 Main 대조' || h[0] === '원본 Main 대조' || h[0] === '실전시트 Main 대조') f.btpost = { word: h[1], lines: sec.slice(1).map((r) => r[1]).filter(Boolean) };   // RC254/RC260
    else if (h[0] === '시세 OHLC') sec.slice(1).forEach((r) => { if (/^T-\d+$/.test(r[0])) f.ohlc[r[0]] = { o: r[1], h: r[2], l: r[3], c: r[4], moved: r[6] || '' }; });   // v12.16f
    else if (h[0] === '계좌 · 시세 시점') sec.slice(1).forEach((r) => f.vs.push({ who: r[0], side: r[1], sp: r[2], sq: r[3], rp: r[4], rq: r[5], sf: r[6], rf: r[7] }));
    else if (h[0] === '실제 주문과 비교') {     // RC193: 실계좌만 · 시점 판정 · 이유
      f.cmp = { valid: [], rows: [], excl: '' };
      sec.slice(1).forEach((r) => {
        if (r[0] === '' && /^T-\d+$/.test(String(r[1]))) f.cmp.valid.push({ at: r[1], st: r[2], why: r[3] || '' });
        else if (/ · T-\d+$/.test(String(r[0]))) { const m = / · (T-\d+)$/.exec(r[0]); f.cmp.rows.push({ who: String(r[0]).replace(/ · T-\d+$/, ''), at: m[1], side: r[1], sim: r[2], real: r[3], word: r[4], why: r[5] || '', sf: r[6], rf: r[7] }); }
        else if (r[0] === '비교 제외') f.cmp.excl = r[2] || '';
      }); }
    else if (/^누적/.test(String(h[0]))) sec.slice(1).forEach((r) => f.total.push({ at: r[0], days: r[1], fail: r[2], ready: r[3], min: r[4], med: r[5], diff: r[6], flip: r[7] }));
    else if (h[0] === '' && h[1]) f.empty = h[1];
  });
  return f;
}
const WD = ['일', '월', '화', '수', '목', '금', '토'];
// 미국 조기 마감일(NY 13:00, V1 거래일 달력과 같음). 그 밖의 날은 NY 16:00 마감.
const EARLY_CLOSE = { '2026-11-27': 13, '2026-12-24': 13, '2027-11-26': 13 };
function nyOffsetH(y, mo, d) {   // 그날 NY 정오의 UTC 차이(시간): 겨울 -5, 서머타임 -4
  try {
    const t = new Date(Date.UTC(y, mo - 1, d, 17));
    const h = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(t);
    return h - 17;
  } catch (e) { return -5; }
}
function closeUtcMs(day) {      // 'YYYY-MM-DD'(NY 세션일) → 장마감 UTC ms
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!m) return null;
  const h = EARLY_CLOSE[day] || 16;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], h - nyOffsetH(+m[1], +m[2], +m[3]));
}
function kstParts(ms) { const t = new Date(ms + 9 * 3600e3); return { mo: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: WD[t.getUTCDay()], hh: String(t.getUTCHours()).padStart(2, '0'), mi: String(t.getUTCMinutes()).padStart(2, '0'), ss: String(t.getUTCSeconds()).padStart(2, '0') }; }
function sessionText(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!m) return 'NY ' + (day || '');
  const ny = WD[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  const k = kstParts(closeUtcMs(day));
  return `NY ${+m[2]}/${+m[3]}(${ny}) 세션 · 한국 ${k.mo}/${k.d}(${k.wd}) ${k.hh}:${k.mi} 마감${EARLY_CLOSE[day] ? ' (조기 마감)' : ''}`;
}
function clockAt(day, s) {      // 장마감 기준 초 → 한국 시각 HH:MM:SS
  const c = closeUtcMs(day); if (c == null || s == null) return '';
  const k = kstParts(c + s * 1000); return `${k.hh}:${k.mi}:${k.ss}`;
}
function nextText(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(t || ''));
  if (!m) return '';
  const at = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]);
  const mins = Math.round((at - Date.now()) / 60000);
  const wd = WD[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  const left = mins <= 0 ? (mins > -15 ? '지금 진행 중' : '지남 · 다음 게시 때 새 시각이 나옵니다') : mins < 60 ? mins + '분 후' : mins < 2880 ? Math.floor(mins / 60) + '시간 ' + (mins % 60) + '분 후' : Math.round(mins / 1440) + '일 후';
  return `${+m[2]}/${+m[3]}(${wd}) ${m[4]}:${m[5]} · ${left}`;
}
function ago(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(t || ''));
  if (!m) return '';
  const mins = Math.round((Date.now() - Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5])) / 60000);
  return mins < 1 ? '방금 갱신' : mins < 60 ? mins + '분 전 갱신' : mins < 1440 ? Math.floor(mins / 60) + '시간 전 갱신' : Math.floor(mins / 1440) + '일 전 갱신';
}
// 가격 = 소수 둘째 자리, 수량 = X주 (서버가 이미 바꿔 보내도, 예전 형식이어도 같게 보임)
function P(v) { const n = parseFloat(v); return v === '' || v == null ? '' : isFinite(n) && /^-?[\d.]+$/.test(String(v).trim()) ? n.toFixed(2) : String(v); }
function Q(v) { if (v === '' || v == null) return ''; const n = parseFloat(v); return isFinite(n) ? (Number.isInteger(n) ? n : n) + '주' : String(v); }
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
const STAGE_HIDE = /^(애프터 (수식|조건|중복|지정가|주문번호)|종가 확정|장마감 직후 종가 기록)/;   // v12.30j (운용자 12-30 09:48): 장마감 직후 종가 기록은 앱에서만 뺌
// v12.24q (운용자 12-25 08:10): 장 뒤 단계도 장마감 기준 T+로 ('06:10 원본 사후 대조' → 'T+10분 원본 사후 대조') — 조기 마감날에도 맞음
const AFTER_OFF = { '06:10': 600, '10:11': 15060, '10:15': 15300 };
function tPlus(sec) { const m = Math.round(sec / 60), h = Math.floor(m / 60), r = m % 60; return 'T+' + (h ? `${h}시간${r ? r + '분' : ''}` : `${m}분`); }
function stageName(x) {
  const n = SHORT(x.name), m = /^(\d\d:\d\d) (.+)$/.exec(n);
  if (!m) return n;
  const off = x.start != null && x.start > 0 ? x.start : AFTER_OFF[m[1]];
  return off != null ? `${tPlus(off)} ${m[2]}` : n;
}

// ---------- 화면 ----------
// v12.24a: 오늘 탭 새 배치 (운용자 12-23 20:29~20:37 "내용 충실·보기 좋게·한눈에", 시안 2 확정)
// 상태 카드(거래일·하루 흐름·사전점검까지·사후 대조) → 할 일(있을 때만) → 한눈에 4칸 → 계좌(주문만) → 단계(접힘)
const REASON_KO = { EXPECTED_HOLDING_NOT_NUMERIC: "원본 보유현황 '구글보유수량' 칸이 숫자가 아님" };
// v12.24o (운용자 12-25 07:54 "앱 화면에 영문으로 표시된 것들"): 영문 코드는 화면에 그대로 내지 않음 — 서버 RC293과 같은 규칙
const CODE_LIKE = /^[A-Z][A-Z0-9_]{3,}$/;
function koWhy(reason, code) {
  const r = String(reason || '').trim(), c = String(code || '');
  if (REASON_KO[c]) return REASON_KO[c];
  if (r && !CODE_LIKE.test(r)) return r;
  const x = r || c;
  if (!x) return '';
  if (/HTTP|NETWORK|REQUEST_FAILED/.test(x)) return '통신 오류 (일시적일 수 있음)';
  if (/TIMEOUT/.test(x)) return '시간 안에 응답 없음';
  if (/BODY_QTY/.test(x)) return '주문 수량 오류(보내지 않음)';
  return '기타 사유 (대시보드 기록)';
}
function kstHM(t) { const m = /(\d\d):(\d\d)\s*$/.exec(String(t || '')); return m ? +m[1] * 60 + +m[2] : null; }
const HMm = (x) => { x = ((x % 1440) + 1440) % 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
let FLOW_S = null;
function flowInner(S) {   // v12.24b: 지금 시각까지 선이 차오름 · 지난 단계 초록 · 지금 단계 파랑 (운용자 12-23 21:53)
  const c = kstHM(S && S.close); if (c == null) return '';
  const pre = kstHM(S.pre);
  const n0 = c + (16 - (EARLY_CLOSE[S.day] || 16)) * 60;   // v12.24n: 조기 마감일도 프리장(NY 04:00)·정규장(09:30)은 평소 시각 — 평소 마감 시각에서 계산
  // v12.30j (서버 RC333): 장마감 뒤 = 공식 종가 확정(보통 T+17분, 늦어도 T+30분) → 후처리·D:G·사후 대조·보정 → 하루 마감(약 T+20분)
  const steps = [['프리장', n0 - 720], ['정규장', n0 - 390], ['사전점검', pre != null ? pre : c - 2], ['LOC 주문', c - 1], ['장마감', c], ['공식 종가', c + 17, '~'], ['하루 마감', c + 20, '~']];
  const ph = S.phase;
  let t = null;   // 지금 = 장마감 기준 분 (−720 … +255)
  if (['프리장', '정규장', '애프터장'].includes(ph)) {
    const k = new Date(Date.now() + 9 * 3600e3); const nowM = k.getUTCHours() * 60 + k.getUTCMinutes();
    t = ((nowM - c) % 1440 + 1440) % 1440; if (t > 255 + 60) t -= 1440;
  } else if (ph === '하루 마감') t = 9999;
  const rel = steps.map(([, m]) => m - c);
  let pos = 0;   // 0..5 = 단계 위치(점 사이 보간)
  if (t == null) pos = -1;
  const L = steps.length - 1;
  if (t != null && t >= rel[L]) pos = L;
  else if (t != null) { for (let i = 0; i < L; i += 1) if (t >= rel[i] && t < rel[i + 1]) { pos = i + (t - rel[i]) / (rel[i + 1] - rel[i]); break; } if (t < rel[0]) pos = 0; }
  const cur = pos < 0 ? -1 : Math.floor(pos + 1e-9);
  const fw = pos <= 0 ? 0 : Math.min(100, Math.round(pos / L * 50) * 2);
  return `<div class="fline"><i class="fw${fw}"></i></div>${steps.map(([n, m, a], i) => `<div class="fst${i < cur || pos === L ? ' done' : ''}${i === cur && pos < L ? ' now' : ''}"><i></i><b>${esc(n)}</b><small>${esc((a || '') + HMm(m))}</small></div>`).join('')}`;
}
function dayFlow(S) {   // 프리장 → 정규장 → 사전점검 → LOC 주문 → 장마감 → 하루 마감 (시각은 장마감 시각에서 계산 = 서머타임 자동)
  const inner = flowInner(S); if (!inner) return '';
  FLOW_S = S;
  return `<div class="flow" id="dayflow">${inner}</div>`;
}
setInterval(() => { const el = document.getElementById('dayflow'); if (el && FLOW_S) el.innerHTML = flowInner(FLOW_S); }, 30000);
// v12.26c (preview): 원본을 쓰지 않는 설치 — 서버가 '요약'에 ['원본 사용', '안 함']을 쓰면 원본 관련 표시를 모두 숨김
// v12.28a (서버 RC318): 원본 대조를 끈 설치 — '요약'에 ['원본 대조', '안 함'] → 사후 대조·원본 대조 문구만 숨김 (백테스트의 원본 열은 그대로)
function NOCMP() { const t = data && data.tabs && data.tabs['요약']; return !!(t && t.some((r) => r && r[0] === '원본 대조' && /안 함/.test(String(r[1] || '')))); }
function NOORIG() { const t = data && data.tabs && data.tabs['요약']; return !!(t && t.some((r) => r && r[0] === '원본 사용' && /안 함/.test(String(r[1] || '')))); }
// v12.30c (운용자 12-30 06:30~06:32): V1 외 매매(수동·다른 시스템) = V1 주문 아래 연한 묶음, 같은 수량 사고판 건 한 줄(왕복 손익)
const EXTK = (y) => !!y && (y.kind === '수동' || /^암살자/.test(String(y.kind || '')));   // RC331: V1 외 = 수동 + 암살자 · RC337: '암살자(미체결)'도
function extHtml(list) {
  const all = (list || []).filter((y) => EXTK(y));
  if (!all.length) return '';
  const asn = all.filter((y) => /^암살자/.test(String(y.kind || '')));   // RC337: 암살자(미체결) = 체결 안 된 진입 주문도 같은 묶음   // v12.30d (운용자 12-30 07:25 "모두 암살자만"): 그 밖·나누기 전 수동은 표시 안 함
  return extBlock(asn, '🗡 암살자', 'ext-a');
}
// v12.30e (서버 RC332): 확정 종가(공식 일봉)로 계산했다면 — 계좌 주문 아래 한 줄 (기록만, 같으면 ✓)
const CC_OUTK = { WRONG_BUY: '잘못 산 날', WRONG_SELL: '잘못 판 날', MISSED_BUY: '놓친 날', MISSED_SELL: '놓친 날', QTY: '체결 수량 다름' };
function ccHtml(a) {
  const f = parseFinal(data.tabs['최종모의']); const cc = f && f.cc;
  if (!cc) return '';
  const it = cc.items.filter((x) => String(x.alias).slice(0, 6) === String(a).slice(0, 6));
  if (!it.length) return '';
  const dif = it.filter((x) => x.dec !== 'SAME');
  if (!dif.length) return '';   // v12.30f (운용자 12-30 08:43): 확정 종가로 계산해도 같은 주문이면 표시 안 함
  // v12.30h (운용자 12-30 09:40 "확정 종가 구별되게, 그 밑에 매수 없음·매수"): 머리 칩 + 아래 줄
  const anyW = dif.some((x) => CC_OUTK[x.out]);
  return `<div class="cc-box ${anyW ? 'warn' : ''}">` + dif.map((x) => { const w = CC_OUTK[x.out]; const m = /실제 (.+?) → 확정 종가면 (.+?) · /.exec(String(x.txt)) || [];
    const alt = m[2] === '없음' ? `${x.side} 없음` : `${x.side} ${m[2] || '?'}`;
    return `<div class="cc-l ${w ? 'warn' : 'dim'}"><span><span class="cc-h">확정 종가</span> ${w ? '⚠ ' : ''}<b>${esc(alt)}</b></span><span class="cc-w">${esc(w || '결과 같음')}</span></div>`; }).join('') + '</div>';
}
function extBlock(f, title, cls) {
  if (!f.length) return '';
  const fill = (y) => num(y.fqty) > 0;
  const buys = f.filter((y) => y.side === '매수' && fill(y)), sells = f.filter((y) => y.side === '매도' && fill(y));
  const used = new Set(), lines = [];
  buys.forEach((b) => { const s = sells.find((x) => !used.has(x) && num(x.fqty) === num(b.fqty)); if (!s) return;
    used.add(s); used.add(b); const pnl = (num(s.fpx) - num(b.fpx)) * num(b.fqty);
    lines.push({ t: `${Q(b.fqty)} ${P(b.fpx)} → ${P(s.fpx)}`, r: `${pnl >= 0 ? '+' : '−'}$${Math.abs(pnl).toLocaleString('en-US', { maximumFractionDigits: 0 })}`, pnl }); });
  f.filter((y) => !used.has(y)).forEach((y) => lines.push({ t: `${y.side} ${Q(fill(y) ? y.fqty : y.qty)}${fill(y) ? ' @' + P(y.fpx) : ' @' + (P(y.px) || '-')}`, r: fill(y) ? (y.side === '매수' ? '보유 중' : '매도') : (y.st || '미체결') }));
  const tot = lines.filter((x) => x.pnl != null).reduce((a, x) => a + x.pnl, 0), hasPair = lines.some((x) => x.pnl != null);
  return `<div class="extb ${cls}"><div class="ext-h">${title} <span>${f.length}건${hasPair ? ` · 왕복 ${tot >= 0 ? '+' : '−'}$${Math.abs(tot).toLocaleString('en-US', { maximumFractionDigits: 0 })}` : ''}</span></div>${lines.map((x) => `<div class="ext-l"><span>${esc(x.t)}</span><span>${esc(x.r)}</span></div>`).join('')}</div>`;
}
function viewHome() {
  const s = parseSummary(data.tabs['요약']); const p = parsePy(data.tabs['파이썬대조']); const o = parseOrders(data.tabs['주문']);
  if (!s) return raw('요약');
  const [ok0, olabel] = OVERALL[s.overall] || [kind(s.overall), s.overall];
  const hk = s.hk ? K(s.hk) : ok0;
  const L = parseLive(data.tabs['현재']); const S = L && L.sess;
  const problems = s.stages.filter((x) => x.kind === 'bad' || x.kind === 'warn');
  const streak = s.streak != null ? s.streak : (p ? (+p.streak || 0) : 0), target = s.target || 28;
  const syncTxt = NOORIG() || NOCMP() ? `주문 계산 <b class="t-ok">파이썬 단독</b>` : s.ph ? `실전시트 사후 대조 <b class="t-ok">${esc(s.phStreak)}일째 일치</b>` : `파이썬 전환까지 <b>${esc(streak)} / ${esc(target)}일</b>`;
  const prog = s.phases.length ? `<div class="prog">${s.phases.map((x) => `<div class="seg s-${x.kind}"><i></i><span>${esc(x.label)}</span><small>${esc(x.word)}</small></div>`).join('')}</div>` : '';
  const sc = sessionCard(L, s.day);
  const newDay = !!sc.newDay;
  const lastD = String(s.day || '').slice(5);
  // 1. 상태 카드
  const live = S && ['프리장', '정규장'].includes(S.phase) ? L.quote : null;
  const px = live && live.c != null ? `<div class="hero-px">SOXL <b>${esc(P(live.c))}</b> <span class="dim small">시 ${esc(P(live.o))} · 고 ${esc(P(live.h))} · 저 ${esc(P(live.l))} · ${esc(live.at)} 조회</span></div>` : '';
  const foot = sc.nxtTxt ? `<span>${sc.nxtTxt}</span>` : s.next ? `<span>⏭ 다음 사전점검 <b>${esc(nextText(s.next))}</b></span>` : '<span></span>';
  const band = newDay
    ? `<div class="card hero c-run"><div class="hero-top"><div class="state"><span class="dot"></span>${sc.head}</div><span class="when">${esc((L && L.at) || '')} 갱신</span></div>${px}${dayFlow(S)}<div class="hero-foot">${foot}<span>${syncTxt}</span></div></div>`
    : `<div class="card hero c-${hk}">
    ${sc.head ? `<div class="hero-top"><b class="hero-day">${sc.head}</b><span class="when">${esc(ago(s.updated))}</span></div>` : ''}
    <div class="hero-top"><div class="state"><span class="dot"></span>${esc(s.hk || olabel)}</div>${sc.head ? '' : `<span class="when">${esc(ago(s.updated))}</span>`}</div>
    <!-- v12.24p: 상태 낱말(차단·주의…) 밑 한 줄 요약 뺌 — 자세한 건 아래 할 일 목록 (운용자 12-25 08:07) -->
    <div class="when">${esc(sessionText(s.day))}</div>${px}${S ? dayFlow(S) : ''}
    <div class="hero-foot">${foot}<span>${syncTxt}</span></div></div>`;
  // 소유자 선택(계좌 탭과 같은 선택)
  const SETH = parseSet(data.tabs['설정']);
  const all = [...new Set([...Object.keys(s.accounts), ...(o ? o.orders.map((x) => x.acct) : []), ...(SETH ? SETH.acct.map((x) => x.code) : [])])].filter(Boolean);
  const owners = OWN_ORDER.filter((k) => all.some((a) => OWN(a) === k)).concat([...new Set(all.map((a) => OWN(a)))].filter((k) => !OWN_ORDER.includes(k)).sort());
  { const A0 = parseAcct(data.tabs['계좌현황']), lv = (k) => !!(A0 && A0.accts.some((x) => OWN(x.code) === k && x.real));
    ownerSeqSort(owners); owners.sort((x, y) => (lv(y) ? 1 : 0) - (lv(x) ? 1 : 0)); }   // v12.26d: 실계좌 소유자 먼저, 그다음 계좌목록 순서
  if (!owners.includes(ownerTab)) ownerTab = owners[0] || '';
  const ko = { IBS3: 0, TAIL: 1 };
  const setIx = (c) => { const i = SETH ? SETH.acct.findIndex((z) => String(z.code).slice(0, 6) === String(c).slice(0, 6)) : -1; return i < 0 ? 99 : i; };   // v12.25n: '설정' 탭 순서(등록 순)
  const names = all.filter((a) => OWN(a) === ownerTab).sort((x, y) => (acctIx(x) - acctIx(y)) || (setIx(x) - setIx(y)) || String(x).localeCompare(String(y)));
  const otabs = owners.length > 1 ? `<div class="otabs">${owners.map((k) => `<button data-act="otab" data-o="${esc(k)}" class="${k === ownerTab ? 'on' : ''}">${esc(k)}</button>`).join('')}</div>` : '';
  const ordsOf = (a) => o ? o.orders.filter((x) => String(x.acct).slice(0, 6) === String(a).slice(0, 6)) : [];
  // 2. 할 일 (있을 때만) — 이체(지금 잔액 기준 여유 회차·예상 부족) + 단계·계좌 주의/차단 이유
  const todo = [];
  if (L) {
    const byOwner = {};
    L.runway.filter((r) => r.st === '이체 권장' || r.st === '부족').forEach((r) => { (byOwner[r.owner] = byOwner[r.owner] || []).push(r); });
    Object.keys(byOwner).sort((x, y) => OWN_ORDER.indexOf(x) - OWN_ORDER.indexOf(y)).forEach((ow) => {
      const rs = byOwner[ow], bad = rs.some((r) => r.st === '부족'), n = Math.min(...rs.map((r) => num(r.n)).filter((v) => v != null));
      const bal = L.accts.filter((a) => a.owner === ow);
      const det = bal.filter((a) => a.kind !== 'FUND').map((a) => `${a.id && bal.length > 2 ? NAME(a.id) : a.kind} 잔액 ${USD0(a.tot)}`).join(' · ');   // v12.24c: FUND(암살자 2호기)는 앱에서 뺌
      todo.push({ k: bad ? 'bad' : 'warn', tag: '이체', t: `${ow} 예수금 ${isFinite(n) ? n + '회분' : ''} — 23:50 전에 이체 ${bad ? '필요' : '권장'}`, d: det });
    });
    L.cash.filter((c) => c.short > 0).forEach((c) => todo.push({ k: 'bad', tag: '부족', t: `${c.id ? NAME(c.id) : c.owner + '_' + String(c.kind).slice(0, 1)} 오늘 예상 매수에 ${USDC(c.short)} 부족 — 23:50 전 이체`, d: `주문가능 ${USDC(c.able)}` }));
  }
  fixTodo().forEach((x) => todo.push(x));
  const pre = newDay ? `지난 거래일(${lastD}) ` : '';
  if (!newDay) problems.forEach((b) => todo.push({ k: b.kind, tag: b.kind === 'bad' ? '차단' : '확인', t: `${pre}${stageName(b)}`, d: koWhy(b.reason, b.code) }));
  if (!newDay) Object.keys(s.accounts).sort().forEach((a) => (s.accounts[a] || []).forEach((r) => { if (r.kind === 'bad' || r.kind === 'warn')
    todo.push({ k: r.kind, tag: r.kind === 'bad' ? '차단' : '확인', t: `${a} ${pre}${stageName({ name: r.stage })}`, d: koWhy(r.reason, r.code) }); }));
  const todoC = todo.length ? `<div class="card todo"><div class="todo-h">👉 할 일 <span class="dim">${todo.length}건</span></div>${todo.map((x) =>
    `<div class="ti"><span class="chip s-${x.k}">${esc(x.tag)}</span><div><b>${esc(x.t)}</b>${x.d ? `<small>${esc(x.d)}</small>` : ''}</div></div>`).join('')}</div>` : '';
  // 3. 한눈에 (선택한 소유자)
  const ow = ownerTab;
  const la = L ? L.accts.filter((a) => a.owner === ow && a.kind !== 'FUND') : [];
  const t1 = la.length ? `<div class="tile"><small>계좌 잔액 (지금)</small><b>${esc(USD0(la.reduce((x, a) => x + (a.tot || 0), 0)))}</b><em>${esc(la.map((a) => a.kind + ' ' + Math.round(a.tot || 0).toLocaleString('en-US')).join(' · '))}</em></div>`
    : `<div class="tile"><small>계좌 잔액</small><b class="dim">-</b><em>앱을 열 때 조회 · 앱키 계좌만</em></div>`;
  const R = parseV1Rz(data.tabs['V1실현손익']);
  const rzOf = (k) => R ? R.filter((r) => r.owner === ow && (!k || r.kind === k) && r.v1 != null).reduce((x, r) => x + r.v1, 0) : null;
  const money = (v) => v == null ? '-' : (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rc = rzOf();
  const t2 = `<div class="tile"><small>실현 손익 (V1 누적)</small><b class="${SGN(rc)}">${esc(money(rc))}</b><em>IBS3 ${esc(money(rzOf('IBS3')))} · TAIL ${esc(money(rzOf('TAIL')))}</em></div>`;
  const mineO = o ? o.orders.filter((x) => OWN(x.acct) === ow) : [];
  const v1 = mineO.filter((x) => !EXTK(x)), man = mineO.filter((x) => EXTK(x));
  const v1f = v1.filter((x) => num(x.fqty) > 0).length, manf = man.filter((x) => num(x.fqty) > 0).length;
  const ownW = names.map((a) => (s.accounts[a] || []).map((r) => r.kind)).flat().filter((k) => k === 'bad' || k === 'warn');
  const t3 = `<div class="tile"><small>${newDay ? '지난 거래일' : '오늘'} ${esc(lastD)}</small><b>주문 ${v1.length} · 체결 ${v1f}</b><em>${ownW.length ? `<span class="t-${ownW.includes('bad') ? 'bad' : 'warn'}">${ownW.includes('bad') ? '차단' : '주의'} ${ownW.length}건</span> · ` : ''}${man.length ? `수동 ${manf}건 체결` : '수동 주문 없음'}</em></div>`;
  const rw = L ? L.runway.filter((r) => r.owner === ow && r.n !== '' && r.n != null) : [];
  const rn = rw.length ? Math.min(...rw.map((r) => num(r.n))) : null, rst = rw.find((r) => num(r.n) === rn);
  const rk = rst ? (rst.st === '부족' ? 'bad' : rst.st === '충분' ? 'ok' : 'warn') : '';
  const t4 = `<div class="tile"><small>예수금 여유</small><b class="t-${rk}">${rn == null ? '-' : esc(rn + '회분')}</b><em>${rst ? esc(rst.st + (rst.st === '충분' ? '' : ' · 23:50 전')) : '앱을 열 때 조회'}</em></div>`;
  const tiles = '';   // v12.24h: 한눈에 칸 뺌 (운용자 12-24 06:35)
  // 4. 계좌 카드 = 주문만 (오늘 예상 주문 · 오늘/지난 거래일 주문). 보유·분할·시드·잔액은 계좌 탭에만.
  const oline = (x, tail) => { const k = ST_KIND(x.st);
    return `<div class="oline"><span class="side ${x.side === '매수' ? 'buy' : 'sell'}">${esc(x.side)}</span><span class="num">${esc(Q(x.qty) || '-')} @${esc(P(x.px) || '-')}</span><span class="t-${k}">${num(x.fqty) > 0 ? '체결 ' + esc(Q(x.fqty)) + ' @' + esc(P(x.fpx)) : esc(x.st) + (tail || '')}</span></div>`; };
  const pvOf = (a) => (L && S && ['프리장', '정규장'].includes(S.phase) ? L.prev.find((q) => ROWIS(q, a)) : null);
  const closeTxt = (() => { const A = parseAcct(data.tabs['계좌현황']); return A && A.close && String(A.day) === String(s.day) ? ` (종가 ${P(A.close)})` : ''; })();
  const acards = names.map((a) => {
    const w = (s.accounts[a] || []).map((r) => r.kind).sort((x, y) => rank(y) - rank(x))[0] || 'skip';
    const ords = ordsOf(a);
    if (!ords.length && p && p.tabs) {   // 앱키 없는 계좌 = 파이썬 계산 주문(모의, 전송 없음)
      const t = p.tabs.find((y) => String(y.tab).slice(0, 6) === String(a).slice(0, 6));
      if (t) { if (num(String(t.bq).replace(/[^0-9.]/g, '')) > 0) ords.push({ side: '매수', qty: t.bq, px: t.bp, st: '모의', kind: '' });
        if (num(String(t.sq).replace(/[^0-9.]/g, '')) > 0) ords.push({ side: '매도', qty: t.sq, px: t.sp, st: '모의', kind: '' }); }
    }
    const v1o = ords.filter((y) => !EXTK(y)), oth = ords.filter((y) => EXTK(y));
    const ws = w === 'bad' || w === 'warn' ? chip(w) : (s.accounts[a] && s.accounts[a].length ? chip('ok', '정상') : '');
    const othTxt = oth.length ? `<div class="dim small pad">수동 ${oth.length}건${oth.some((y) => num(y.fqty) > 0) ? ' · ' + oth.map((y) => `${y.side} ${Q(y.qty)} ${num(y.fqty) > 0 ? '@' + P(y.fpx) : y.st}`).map(esc).join(', ') : ''}</div>` : '';
    const past = `${v1o.length ? v1o.map((y) => oline(y, y.st === '미체결' ? closeTxt : '')).join('') : '<div class="dim small pad">V1 주문 없음</div>'}`;   // v12.24m: '수동 n건' 줄 뺌
    let today = '';
    if (newDay) {
      const q = pvOf(a);
      today = `<div class="ol-h first">오늘 예상 주문 <span class="dim">${q ? '참고 · ' + esc(L.at) : S && S.phase === '프리장' ? '정규장 시작 5분 뒤부터' : ''}</span></div>${q
        ? `<div class="dim small pad">${q.bq > 0 ? '매수 ' + esc(Q(q.bq)) + ' @' + esc(P(q.bpx)) : '매수 없음'} · ${q.sq > 0 ? '매도 ' + esc(Q(q.sq)) + ' @' + esc(P(q.spx)) : '매도 없음'}${q.note ? ` · <span class="t-bad">${esc(q.note)}</span>` : ''}</div>`
        : '<div class="dim small pad">아직 계산 전 — 정규장 시작 5분 뒤 지금 가격으로 보여 드려요</div>'}<div class="ol-h">지난 거래일 ${esc(lastD)}</div>`;
    } else today = '<div class="ol-h first">오늘 주문</div>';
    return `<div class="card acard"><div class="acct-h"><span><b>${esc(NAME(a))}</b>${NAME(a) !== String(a) ? ` <span class="dim tiny">${esc(a)}</span>` : ''}</span><span class="chips">${ws}</span></div>${today}${past}</div>`;
  }).join('');
  // 5. 단계(접힘) — 애프터 단계 빼고, 아직 안 한 단계는 '대기'
  const st = s.stages.filter((x) => !STAGE_HIDE.test(x.name)); { const c = ccStage(); if (c && !st.some((x) => x.name === c.name)) st.push(c); }
  const done = st.filter((x) => x.kind !== 'wait').length;
  const worst = st.map((x) => x.kind).filter((k) => k !== 'wait').sort((x, y) => rank(y) - rank(x))[0] || 'wait';
  const nw = st.filter((x) => x.kind === worst).length;
  const li = (x) => { const k = x.kind; return `<li class="s-${k}"><span class="ic">${ICON[k]}</span>
      <div><div class="nm">${esc(stageName(x))}</div>${x.sub ? `<div class="cd dim">${esc(x.sub)}</div>` : ''}${['ok', 'wait'].includes(k) ? '' : `<div class="cd"><span class="t-${k}">${esc(LABEL[k])}</span> · ${esc(koWhy(x.reason, x.code))}</div>`}</div>
      <div class="tm">${k === 'wait' ? '<span class="dim">대기</span>' : `<b>${esc(clockAt(s.day, x.end) || rel(x.end))}</b>${esc([clockAt(s.day, x.end) ? rel(x.end) : '', dur(x.start, x.end)].filter(Boolean).join(' · '))}`}</div></li>`; };
  const tl = st.length ? `<details class="card stg"${worst === 'warn' || worst === 'bad' ? ' open' : ''}><summary><span><b>${newDay ? `지난 거래일(${esc(lastD)}) 단계` : '단계'}</b> · ${st.length}개 중 ${done}개 끝 · <span class="t-${worst}">${esc(LABEL[worst] || '')}${worst === 'warn' || worst === 'bad' ? ' ' + nw : ''}</span></span><span class="caret">▾</span></summary>
    <div class="dim tiny mt8">끝난 시각(한국) · 장마감 기준</div><ul class="tl">${st.map(li).join('')}</ul></details>` : '';
  // v12.25o (운용자 12-25 22:09 "오늘탭 계좌가 필요하나? 계좌탭과 중복"): 계좌 카드·소유자 버튼 뺌 → 주문 요약 한 줄(누르면 계좌 탭)
  const allV1 = o ? o.orders.filter((x) => !EXTK(x)) : [];
  const nF = allV1.filter((x) => num(x.fqty) > 0).length, nSim = allV1.filter((x) => /모의/.test(String(x.st))).length, nU = allV1.length - nF - nSim;
  const acc = `<button class="card osum" data-act="go-acct"><span><b>${newDay ? `지난 거래일(${esc(lastD)}) 주문` : '오늘 주문'}</b> · ${allV1.length ? `${allV1.length}건 · 체결 ${nF}건${nU ? ` · 미체결 ${nU}건` : ''}${nSim ? ` · 모의 ${nSim}건` : ''}` : '없음'}</span><span class="dim">계좌 탭 ›</span></button>`;
  if (newDay) {   // v12.30b: 프리장부터 '오늘' = 새 거래일 — 지난 거래일은 한 줄(누르면 주문·단계 펼침), 문제가 있었던 날만 색과 함께 맨 위
    const pw = [];
    problems.forEach((b) => pw.push({ k: b.kind, t: stageName(b), d: koWhy(b.reason, b.code) }));
    Object.keys(s.accounts).sort().forEach((a) => (s.accounts[a] || []).forEach((r) => { if (r.kind === 'bad' || r.kind === 'warn') pw.push({ k: r.kind, t: `${NAME(a)} ${stageName({ name: r.stage })}`, d: koWhy(r.reason, r.code) }); }));
    const pk = pw.some((x) => x.k === 'bad') ? 'bad' : pw.length ? 'warn' : 'ok';
    const word = pk === 'bad' ? '차단 ' + pw.filter((x) => x.k === 'bad').length + '건' : pk === 'warn' ? '확인 ' + pw.length + '건' : '정상';
    const byAcct = {}; (o ? o.orders : []).forEach((x) => { (byAcct[x.acct] = byAcct[x.acct] || []).push(x); });
    const ordHtml = Object.keys(byAcct).sort((x, y) => acctIx(x) - acctIx(y)).map((a) => { const v = byAcct[a].filter((y) => !EXTK(y));
      return `<div class="pv-a"><b>${esc(NAME(a))}</b>${v.length ? v.map((y) => oline(y, y.st === '미체결' ? closeTxt : '')).join('') : '<div class="dim small pad">V1 주문 없음</div>'}${ccHtml(a)}${extHtml(byAcct[a])}</div>`; }).join('') || '<div class="dim small pad">V1 주문 없음</div>';
    const why = pw.length ? `<div class="pv-why">${pw.map((x) => `<div class="ti"><span class="chip s-${x.k}">${x.k === 'bad' ? '차단' : '확인'}</span><div><b>${esc(x.t)}</b>${x.d ? `<small>${esc(x.d)}</small>` : ''}</div></div>`).join('')}</div>` : '';
    const prevC = `<details class="card pvday c-${pk}"${pk === 'ok' ? '' : ' open'}><summary><span><b>지난 거래일 ${esc(lastD)}</b> · <span class="t-${pk}">${esc(word)}</span> · 주문 ${allV1.length}건${allV1.length ? ` 체결 ${nF}` : ''}${nSim ? ` · 모의 ${nSim}` : ''}</span><span class="caret">▾</span></summary>
      ${why}<div class="ol-h first">주문</div>${ordHtml}<div class="ol-h">단계 <span class="dim">끝난 시각(한국)</span></div><ul class="tl">${st.map(li).join('')}</ul></details>`;
    return pk === 'ok' ? `${band}${todoC}${prevC}` : `${band}${prevC}${todoC}`;
  }
  return `${band}${todoC}${tiles}${acc}${tl}`;
}

const ST_KIND = (t) => /^체결$/.test(t) ? 'ok' : /일부/.test(t) ? 'warn' : /미체결|안 보냄|모의/.test(t) ? 'skip' : /전송됨/.test(t) ? 'lock' : /불명|실패|거부|못 찾음/.test(t) ? 'bad' : 'skip';
function viewOrders() {
  const o = parseOrders(data.tabs['주문']);
  if (!o) return '<div class="empty">오늘 주문 기록이 아직 없습니다<br><span class="dim">장마감 직후 게시되면 나옵니다</span></div>';
  const by = {};
  o.orders.forEach((x) => (by[x.acct] = by[x.acct] || []).push(x));
  const cards = Object.keys(by).sort().map((a) => `<div class="card"><div class="acct-h"><b>${esc(a)}</b><span class="dim small">${by[a].length}건</span></div>
    ${by[a].map((x) => `<div class="ord"><span class="side ${x.side === '매수' ? 'buy' : 'sell'}">${esc(x.side)}</span>
      <div class="ord-m"><b>${esc(Q(x.qty) || '-')} @${esc(P(x.px) || '-')}</b>${EXTK(x) ? ` <span class="chip s-skip">${esc(x.kind)}</span>` : ''}
        <div class="dim small">${num(x.fqty) > 0 ? '체결 ' + esc(Q(x.fqty)) + ' @' + esc(P(x.fpx)) : ''}</div></div>${chip(ST_KIND(x.st), x.st)}</div>`).join('')}</div>`).join('');
  const rw = o.runway.length ? `<div class="sec">예수금 여유 <span class="dim">다음 매수 몇 번 가능한지</span></div><div class="card rows">${o.runway.map((r) =>
    `<div class="r"><span>${esc(r.acct)}</span><span><b class="big2">${r.n === '' ? '?' : esc(r.n) + '회'}</b> ${chip(r.st === '충분' ? 'ok' : r.st === '이체 권장' ? 'warn' : r.st === '부족' ? 'bad' : 'skip', r.st)}</span></div>`).join('')}</div>` : '';
  return `<div class="cols"><div><div class="sec">${esc(o.title)} <span class="dim">${esc(String(o.updated).replace(/^\d{4}-/, '').replace(/:\d\d KST$/, ''))}</span></div>
    ${cards || `<div class="card empty">${esc(o.note || '주문 없음')}</div>`}</div><div>${rw}</div></div>`;
}
function howView() {
  const h = parseHow(data.tabs['주문과정']);
  if (!h) return '';
  if (h.strats.length) return stratHow(h);
  if (h.accts.length) return ownerHow(h);
  if (!h.accts.length) return `<div class="sec">모의 파이썬이 가격을 구한 과정</div><div class="card empty">${esc(h.empty || '오늘 기록 없음')} <span class="dim">T-67 첫 시세 뒤 채워짐</span></div>`;
  const one = (a) => {
    const bp = a.buy.px && a.buy.px !== '없음' ? P(a.buy.px) : '없음', sp = a.sell.px && a.sell.px !== '없음' ? (a.sell.px === 'MOC' ? 'MOC' : P(a.sell.px)) : '없음';
    const cands = a.buy.cands.map((c) => `<div class="cand${c.on ? ' on' : ''}${c.on && P(c.v) === bp ? ' pick' : ''}"><span>${c.on ? '✓' : '·'}</span><span>${esc(c.rule)}</span><b>${c.on ? esc(P(c.v)) : ''}</b></div>`).join('');
    return `<details class="card how"><summary><b>${esc(String(a.code))}</b> <span class="chip s-skip">${esc(a.kind)}</span>
      <span class="how-s">매수 <b>${esc(bp)}</b> · 매도 <b>${esc(sp)}</b></span></summary>
      <div class="dim tiny">${esc(a.day)} · ${esc(a.split)} · ${esc(a.used)}</div>
      <div class="chips mt8">${a.inputs.map((x) => `<span class="chip s-skip">${esc(x)}</span>`).join('')}</div>
      <div class="how-h">매수가 <b>${esc(bp)}</b></div><div class="dim tiny">${esc(a.buy.why || '')}</div>${cands}
      ${a.buy.qty ? `<div class="how-q">매수량 <b>${esc(Q(String(a.buy.qty).replace('주', '')))}</b><div class="dim tiny">${esc(a.buy.qtyRule || '')}${a.buy.qtyNew ? ' · ' + esc(a.buy.qtyNew) : ''}</div></div>` : ''}
      <div class="how-h">매도가 <b>${esc(sp)}</b></div><div class="dim tiny">${esc(a.sell.why || '')}</div>
      ${a.sell.floor ? `<div class="cand${a.sell.floor.on ? ' on pick' : ''}"><span>${a.sell.floor.on ? '✓' : '·'}</span><span>${esc(a.sell.floor.rule)}</span><b></b></div>` : ''}
      <div class="how-q">매도량 <b>${esc(a.sell.qty || '-')}</b><div class="dim tiny">${esc(a.sell.qtyRule || '')}</div></div></details>`;
  };
  return `<div class="sec">모의 파이썬이 가격을 구한 과정 <span class="dim">${esc(h.src.replace(/^모의 파이썬 · /, ''))} · 눌러서 펼치기</span></div>${h.accts.map(one).join('')}
    <div class="dim tiny mt8">${esc(h.note)}</div>`;
}
// v12.16g: 소유자별 카드(K → O → S → C → G) — 전략마다 매수·매도 한 줄, 과정은 눌러서
const OWNER_ORDER = ['K', 'O', 'S', 'C', 'G'];
// v12.20d: 계좌 코드 순서 = 소유자 K → O → S → C → G, 같은 소유자는 IBS3 먼저
const codeRank = (c) => { c = String(c || ''); const o = OWNER_ORDER.indexOf(c[0]); return (o < 0 ? 99 : o) * 10 + (/IBS3/.test(c) ? 0 : /TAIL/.test(c) ? 1 : 2); };
const byCode = (f) => (x, y) => codeRank(f(x)) - codeRank(f(y)) || String(f(x)).localeCompare(String(f(y)));
function ownerHow(h) {
  const by = {};
  h.accts.forEach((a) => { const o = String(a.code).slice(0, 1); (by[o] = by[o] || []).push(a); });
  const owners = Object.keys(by).sort((x, y) => (OWNER_ORDER.indexOf(x) + 1 || 99) - (OWNER_ORDER.indexOf(y) + 1 || 99) || x.localeCompare(y));
  const px = (v) => (v && v !== '없음' ? (v === 'MOC' ? 'MOC' : P(v)) : '없음');
  const top = (a) => Math.max(0, ...a.buy.cands.filter((c) => c.on).map((c) => num(c.v) || 0));
  const proc = (a) => `<div class="chips mt8">${a.inputs.map((x) => `<span class="chip s-skip">${esc(x)}</span>`).join('')}</div>
        <div class="how-h">매수가 후보 <span class="dim tiny">가장 큰 값 = 매수가</span></div>${a.buy.cands.map((c) => `<div class="cand${c.on ? ' on' : ''}${c.on && num(c.v) === top(a) && top(a) > 0 ? ' pick' : ''}"><span>${c.on ? '✓' : '·'}</span><span>${esc(c.rule)}</span><b>${c.on ? esc(P(c.v)) : ''}</b></div>`).join('')}
        ${a.buy.qtyRule ? `<div class="how-rule"><span>매수량</span><span>${esc(a.buy.qtyRule)}${a.buy.qtyNew ? ' · ' + esc(a.buy.qtyNew) : ''}</span></div>` : ''}
        <div class="how-rule"><span>매도가</span><span>${esc(a.sell.why || '')}${a.sell.floor && a.sell.floor.on ? ' · ' + esc(a.sell.floor.rule) + ' (적용)' : ''}</span></div>
        <div class="how-rule"><span>매도량</span><span>${esc(a.sell.qtyRule || a.sell.qty || '-')}</span></div>`;
  // 같은 전략이면 입력·매수가 후보·규칙이 같음 → 전략마다 대표 계좌(소유자 순서, 시드 있는 계좌 먼저) 과정을 한 번만
  const idleA = (a) => /시드 0/.test(String(a.buy.why)) && !((num(String(a.sell.qty || '').replace('주', '')) || 0) > 0);
  const sig = (a) => JSON.stringify([a.inputs, a.buy.cands]);
  const ordered = owners.flatMap((o) => by[o]);
  const rep = {}, repSig = {};
  ['IBS3', 'TAIL'].forEach((k) => {
    const list = ordered.filter((a) => a.kind === k);
    const r = list.find((a) => !/시드 0/.test(String(a.buy.why))) || list[0];
    if (r) { rep[k] = r; repSig[k] = sig(r); }
  });
  const stratCards = Object.keys(rep).map((k) => {
    const r = rep[k], act = ordered.filter((a) => a.kind === k && !idleA(a)), same = act.filter((a) => sig(a) === repSig[k]).length, all = act.length;
    const rest = ordered.filter((a) => a.kind === k && idleA(a)).length;
    return `<details class="card how"><summary><b>${esc(k)}</b> <span class="dim small">${esc(r.day || '')} · 대표 ${esc(String(r.code).slice(0, 6))}</span>
      <span class="how-s">${same === all ? `${all}개 계좌 같은 과정` : `${same}/${all}개 계좌 같은 과정`}${rest ? ` · 쉬는 중 ${rest}` : ''}</span></summary>${proc(r)}<div class="dim tiny mt8">매수량·매도가 규칙의 회차·평단은 대표 계좌 값 — 계좌별 값은 아래 줄</div></details>`;
  }).join('');
  const line = (a) => {
    const bp = px(a.buy.px), sp = (num(String(a.sell.qty || '').replace('주', '')) || 0) > 0 ? px(a.sell.px) : '없음', top = Math.max(0, ...a.buy.cands.filter((c) => c.on).map((c) => num(c.v) || 0));
    const buyTxt = bp === '없음' ? '없음' : ORD(String(a.buy.qty || '').replace('주', ''), a.buy.px);
    const sellTxt = sp === '없음' ? '없음' : (sp === 'MOC' ? 'MOC ' + (a.sell.qty || '') : ORD(String(a.sell.qty || '').replace('주', ''), a.sell.px));
    const why = String(a.buy.why || '').replace(/^선택: /, '');
    const own = !idleA(a) && sig(a) !== repSig[a.kind];   // 시드 0(쉬는 중)은 과정 비교에서 뺌             // 대표와 과정이 다르면 그 계좌만 따로 펼침
    return `<div class="own-l"><div class="own-r"><span class="own-code">${esc(String(a.code).slice(0, 6))}</span>
        <span>매수 <b class="${bp === '없음' ? 'dim' : ''}">${esc(buyTxt)}</b></span><span>매도 <b class="${sp === '없음' ? 'dim' : ''}">${esc(sellTxt)}</b></span>${a.chk ? chip(/같음/.test(a.chk) ? 'ok' : 'warn', a.chk) : ''}</div>
      <div class="dim tiny">${esc(why)}${a.split ? ' · ' + esc(a.split) : ''}</div>
      ${sp !== '없음' && a.sell.why ? `<div class="dim tiny">매도: ${esc(a.sell.why)}</div>` : ''}
      ${own ? `<details class="more2"><summary>과정 (위 ${esc(a.kind)}와 다름)</summary>${proc(a)}</details>` : ''}</div>`;
  };
  const card = (o) => {
    const list = by[o].sort((x, y) => (x.kind === 'IBS3' ? 0 : 1) - (y.kind === 'IBS3' ? 0 : 1));
    const idle = list.every((a) => /시드 0/.test(String(a.buy.why)) && !((num(String(a.sell.qty || '').replace('주', '')) || 0) > 0));
    return `<div class="card how own">      ${list.map(line).join('')}</div>`;
  };
  return `<div class="sec">가격을 구한 과정 <span class="dim">${esc(h.src.replace(/^모의 파이썬 · /, '').replace(/ · 전송 없음/, ''))} · 전략별</span></div>${stratCards}
    <div class="sub-h">소유자별 주문</div>${owners.map(card).join('')}
    <div class="dim tiny mt8">${esc(h.note)}</div>`;
}
// v12.16f(RC190): 전략별 한 카드 — 입력·매수가 후보는 한 번, 계좌는 한 줄씩, 사본 대조 결과
function stratHow(h) {
  const chkKind = (c) => /^같음/.test(c) ? 'ok' : /^다름|못 찾음|없음/.test(c) ? 'warn' : 'skip';
  const card = (g) => {
    const top = Math.max(0, ...g.cands.filter((c) => c.on).map((c) => num(c.v) || 0));
    const cands = g.cands.map((c) => `<div class="cand${c.on ? ' on' : ''}${c.on && num(c.v) === top && top > 0 ? ' pick' : ''}"><span>${c.on ? '✓' : '·'}</span><span>${esc(c.rule)}</span><b>${c.on ? esc(P(c.v)) : ''}</b></div>`).join('');
    const accts = g.accts.map((a) => `<div class="how-a"><div class="how-ar"><b>${esc(a.code)}</b>
        <span>매수 <b>${a.bp === '없음' ? '없음' : esc(ORD(String(a.bq).replace('주', ''), a.bp))}</b></span>
        <span>매도 <b>${a.sp === '없음' ? '없음' : esc(a.sp === 'MOC' ? 'MOC ' + a.sq : ORD(String(a.sq).replace('주', ''), a.sp))}</b></span>
        ${a.chk ? chip(chkKind(a.chk), '사본 ' + a.chk) : ''}</div>
      <details class="more2"><summary>${esc(a.split)} · 근거</summary>${a.notes.map((n) => `<div class="dim tiny mt8">${esc(n)}</div>`).join('')}</details></div>`).join('');
    return `<div class="card how"><div class="acct-h"><b>${esc(g.kind)}</b><span class="dim small">${esc(g.who)}</span></div>${g.chk ? `<div class="mt8">${chip(/같음 (\d+)\/\1$/.test(g.chk) ? 'ok' : 'warn', g.chk)}</div>` : ''}
      <div class="dim tiny">${esc(g.day)}${g.note ? ' · ' + esc(g.note) : ''}</div>
      <div class="chips mt8">${g.inputs.map((x) => `<span class="chip s-skip">${esc(x)}</span>`).join('')}</div>
      <div class="how-h">매수가 후보 <span class="dim tiny">가장 큰 값 = 매수가</span></div>${cands}
      ${g.rules['매수가'] ? `<div class="how-buy"><span>매수가</span><b>${esc(g.rules['매수가'].px === '없음' ? '없음' : P(g.rules['매수가'].px))}</b></div><div class="dim tiny">${esc(g.rules['매수가'].why || '')}</div>` : ''}
      ${['매수 관문', '매수량', '매도가', '매도량'].filter((k) => g.rules[k]).map((k) => `<div class="how-rule"><span>${esc(k)}</span><span>${esc(g.rules[k])}</span></div>`).join('')}
      ${accts ? `<div class="how-h">계좌</div>${accts}` : ''}</div>`;
  };
  return `<div class="sec">가격을 구한 과정 <span class="dim">T-67 첫 시세 · 전략별</span></div>
    ${h.strats.map(card).join('')}<div class="dim tiny mt8">${esc(h.note)}</div>`;
}
function closeChart(c) {
  const pts = c.filter((x) => x.pct != null).slice(0, 20).reverse();
  if (!pts.length) return '';
  const W = 320, H = 120, pad = 18, max = Math.max(0.3, ...pts.map((p) => Math.abs(p.pct)));
  const bw = (W - pad * 2) / pts.length, mid = H / 2;
  const bars = pts.map((p, i) => { const h = Math.abs(p.pct) / max * (mid - 12); const y = p.pct >= 0 ? mid - h : mid;
    return `<rect x="${(pad + i * bw + bw * 0.15).toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="2" class="${p.pct >= 0 ? 'bar-up' : 'bar-dn'}"><title>${esc(p.day)} ${(p.pct > 0 ? '+' : '') + p.pct.toFixed(2)}%</title></rect>`; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="확정값과 공식 종가 차이">
    <line x1="${pad}" x2="${W - pad}" y1="${mid}" y2="${mid}" class="axis"/>${bars}
    <text x="${pad}" y="11" class="lbl">+${max.toFixed(2)}%</text><text x="${pad}" y="${H - 3}" class="lbl">−${max.toFixed(2)}%</text></svg>`;
}
function plCls(v) { const n = num(String(v || '').replace(/[%,+]/g, '')); return n == null ? '' : n > 0 ? 'pl-up' : n < 0 ? 'pl-dn' : ''; }
// v12.16c: 단계별 결과 삭제 → 문제가 있을 때만 카드에 한 줄. 실계좌 카드는 한 줄 요약, 눌러서 오늘 주문.
function problems(s, code) {
  if (!s) return [];
  const out = [];
  Object.keys(s.accounts).forEach((a) => {
    if (a.slice(0, 6) !== code.slice(0, 6)) return;
    s.accounts[a].forEach((r) => { if (r.kind === 'bad' || r.kind === 'warn') out.push({ kind: r.kind, text: `${stageName({ name: r.stage })} · ${koWhy(r.reason, r.code)}` }); });
  });
  return out;
}
const PROB = (list) => list.map((p) => `<div class="prob t-${p.kind}">${p.kind === 'bad' ? '⛔' : '⚠'} ${esc(p.text)}</div>`).join('');
// RC215: 원본 총현황(대시보드 '총현황' 탭) — 운용자 18:22 "열자마자 금액이 보여야"
function parseTotal(rows) {
  if (!rows || !rows.length || String((rows[0] || [])[0]) !== '총현황') return null;
  const o = { day: rows[0][1] || '', err: '', whole: null, owners: [], accts: [], hist: [], names: [], byDay: {}, cash: [], cashAt: '' };
  let histHead = false;
  rows.forEach((r) => {
    if (r[0] === '' && r[1] === '읽지 못함') o.err = r[2] || '읽지 못함';
    if (r[0] === '' && /꺼져/.test(String(r[1] || ''))) o.err = r[1];
    if (r[0] === '전체' && r[1] !== '날짜') o.whole = { day: r[1], tot: num(r[2]), seed: num(r[3]), diff: num(r[4]), pct: num(r[5]), chg: num(r[6]), chgPct: num(r[7]) };
    if (r[0] === '소유자' && r[1] !== '이름') o.owners.push({ name: FIXOWN(r[1]), tot: num(r[2]), seed: num(r[3]), diff: num(r[4]), pct: num(r[5]), chg: num(r[6]), n: num(r[7]) || 0 });
    if (r[0] === '계좌' && r[1] !== '이름') o.accts.push({ owner: FIXOWN(r[1]), kind: r[2], v: num(r[3]) });
    if (r[0] === '날짜' && r[1] === '합계') { histHead = true; o.names = r.slice(3).map((x) => String(x || '').replace(/ 계$/, '')).filter(Boolean).map((x) => FIXOWN(x)); return; }
    if (r[0] === '현금') { histHead = false; if (r[1] && r[1] !== '이름') { o.cash.push({ id: RID(r), owner: FIXOWN(r[1], RID(r)), kind: r[2], frcr: num(r[3]), estm: num(r[4]), entm: num(r[5]), at: r[6] || '' }); o.cashAt = r[6] || o.cashAt; } return; }
    if (r[0] === '계좌별') { histHead = false; if (r[1] !== '날짜') (o.perAcct = o.perAcct || []).push({ day: r[1], owner: FIXOWN(r[2], RID(r)), kind: r[3], v: num(r[4]), id: RID(r) }); return; }
    if (r[0] === '날짜별 계좌') { histHead = false; if (r[1] !== '날짜') (o.byDay[r[1]] = o.byDay[r[1]] || []).push({ owner: FIXOWN(r[2]), ib: num(r[3]), ta: num(r[4]), fu: num(r[5]), tot: num(r[6]), diff: num(r[7]) }); return; }
    if (histHead && /^\d{4}-\d{2}-\d{2}$/.test(String(r[0] || ''))) o.hist.push({ day: r[0], tot: num(r[1]), diff: num(r[2]), per: r.slice(3, 3 + o.names.length).map(num) });
    else if (histHead && blank(r)) histHead = false;
  });
  return o;
}
const USD = (v, sign) => v == null ? '–' : (sign && v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const USDF = (v) => v == null ? '–' : USD(Math.floor(v));   // v12.19f: 이체가능은 달러 단위(센트 버림)
const USDC = (v) => v == null ? '–' : '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PCT = (v) => v == null ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%';
const SGN = (v) => v == null ? '' : v > 0 ? 't-ok' : v < 0 ? 't-bad' : '';
function parseLive(rows) {     // RC218: '현재' 탭 = 앱을 열 때 서버가 메리츠에서 조회한 값
  if (!rows || !rows.length || String((rows[0] || [])[0]) !== '현재') return null;
  const h = rows[0];
  const o = { done: h[1] || '', at: h[2] || '', handled: String(h[3] || ''), code: h[4] || '', accts: [], sess: null, quote: null, prev: [], cash: [], runway: [] };
  rows.slice(2).forEach((r) => {
    const id = RID(r), ow = ['계좌', '예상', '여유', '출처', '예수금'].includes(r[0]) ? FIXOWN(r[1], id) : r[1];
    if (r[0] === '계좌') o.accts.push({ id, owner: ow, kind: r[2], tot: num(r[3]), frcr: num(r[4]), estm: num(r[5]), qty: num(r[6]), avg: num(r[7]) });
    if (r[0] === '세션') o.sess = { day: r[1], phase: r[2], close: r[3], pre: r[4], next: r[5], npre: r[6], at: r[7] };    // RC220
    // v1.01b (운용자 01-01 09:57): '현재' 탭이 장중에 쓴 뒤 안 바뀌면(휴장·조용한 시간) 단계가 '정규장'에 멈춤 → 장마감이 지났으면 앱이 단계를 바꿔 봄
    if (r[0] === '세션' && ['프리장', '정규장'].includes(o.sess.phase)) { const c = kstMs(o.sess.close);
      if (c != null && Date.now() >= c) { o.sess.phase = Date.now() >= c + 4 * 3600e3 ? '하루 마감' : '애프터장'; o.sess.stale = true; } }
    if (r[0] === '시세') o.quote = { o: num(r[1]), h: num(r[2]), l: num(r[3]), c: num(r[4]), at: r[5] };
    if (r[0] === '예상') o.prev.push({ id, owner: ow, kind: r[2], bpx: num(r[3]), bq: num(r[4]), spx: num(r[5]), sq: num(r[6]), note: r[7] || '' });
    if (r[0] === '여유') o.runway.push({ id, owner: ow, kind: r[2], n: r[3] === '' ? '' : num(r[3]), st: r[4] || '', target: r[5] || '', at: r[6] || '', basis: String(r[7] || '') });   // RC329: basis 'PRE <시각>' = 프리장 시작 잔액 · 'NOW' = 지금 값으로 다시 셈   // RC221
    if (r[0] === '출처') (o.src = o.src || []).push({ id, owner: ow, kind: r[2], src: r[3], ok: r[4] === '승인', when: r[5] || '' });   // RC253
    if (r[0] === '예수금') o.cash.push({ id, owner: ow, kind: r[2], need: num(r[3]), able: num(r[4]), short: num(r[5]) });
  });
  return o;
}
let liveReq = '', liveTries = 0, liveTimer = null;
function kstMs(t) {        // v1.01b: 'MM-DD(목) HH:MM' (KST) -> epoch ms, 연도는 지금과 가까운 쪽 (12-31 ↔ 01-01 넘어갈 때)
  const m = /^(\d\d)-(\d\d)\(.\) (\d\d):(\d\d)$/.exec(String(t || '')); if (!m) return null;
  const now = Date.now(), y = new Date(now).getUTCFullYear();
  let ms = Date.UTC(y, +m[1] - 1, +m[2], +m[3] - 9, +m[4]);
  if (ms - now < -200 * 864e5) ms = Date.UTC(y + 1, +m[1] - 1, +m[2], +m[3] - 9, +m[4]);
  else if (ms - now > 200 * 864e5) ms = Date.UTC(y - 1, +m[1] - 1, +m[2], +m[3] - 9, +m[4]);
  return ms;
}
function untilKst(t) {     // 'MM-DD(목) HH:MM' (KST) -> '1시간 40분' (from now)
  const ms = kstMs(t); if (ms == null) return '';
  const d = Math.round((ms - Date.now()) / 60000); if (d <= 0) return '';
  return d >= 60 ? `${Math.floor(d / 60)}시간 ${d % 60}분` : `${d}분`;
}
function sessionCard(L, sumDay) {   // RC220: the app's day = the NY session from its pre-market
  const S = L && L.sess; if (!S || !S.day) return { card: '', newDay: false };
  const newDay = S.day !== sumDay && ['프리장', '정규장', '애프터장'].includes(S.phase);
  const wait = S.phase === '다음 거래일 대기';
  const left = untilKst(wait || S.phase === '하루 마감' ? S.npre : S.pre);
  const live = ['프리장', '정규장'].includes(S.phase);   // 장마감 뒤엔 정규장 중 조회한 시세·예상 주문을 감춤(실제 결과가 아래에 나옴)
  const q = live ? L.quote : null;
  const px = q && q.c != null ? `<div class="sq"><span>SOXL <b>${esc(P(q.c))}</b></span><span class="dim small">시가 ${esc(P(q.o))} · 고가 ${esc(P(q.h))} · 저가 ${esc(P(q.l))}</span><span class="dim tiny">${esc(q.at)} 조회</span></div>` : '';
  const head = wait ? `휴장 · 다음 거래일 ${esc(S.next.slice(5))}` : `${esc(S.day.slice(5))} 거래일 · ${esc(S.phase)}${S.phase === '하루 마감' ? '' : ' 진행 중'}`;
  const nxt = left ? `<div class="next">⏭ ${wait || S.phase === '하루 마감' ? '다음 사전점검 ' + esc(S.npre) : '사전점검 ' + esc(S.pre)} · <b>${esc(left)} 남음</b></div>` : '';
  const order = { K: 0, O: 1, S: 2, C: 3, G: 4 }, ko = { IBS3: 0, TAIL: 1, FUND: 2 };
  const pv = (live ? L.prev : []).slice().sort((a, b) => ((order[a.owner] ?? 9) - (order[b.owner] ?? 9)) || ((ko[a.kind] ?? 9) - (ko[b.kind] ?? 9)));
  const shorts = live ? L.cash.filter((c) => c.short > 0) : [];
  const prevCard = pv.length ? `<div class="card"><div class="acct-h"><b>오늘 예상 주문</b><span class="chip s-skip">참고</span></div>
      ${pv.map((x) => `<div class="pvl"><span class="dim">${esc(x.owner)}_${esc(x.kind.slice(0, 1))}</span><span class="num">${x.bq > 0 ? '매수 ' + esc(Q(x.bq)) + ' @' + esc(P(x.bpx)) : '<span class="dim">매수 없음</span>'}</span><span class="num">${x.sq > 0 ? '매도 ' + esc(Q(x.sq)) + ' @' + esc(P(x.spx)) : '<span class="dim">매도 없음</span>'}</span>${x.note ? `<span class="t-bad tiny pvn">${esc(x.note)}</span>` : ''}</div>`).join('')}
      ${shorts.length ? `<div class="pv-short">${shorts.map((c) => `💵 ${esc(c.owner)}_${esc(c.kind.slice(0, 1))} 주문가능 ${esc(USDC(c.able))} · ${esc(USDC(c.short))} 부족 → 23:50 전 이체`).join('<br>')}</div>` : ''}
      <div class="dim tiny">지금 가격으로 파이썬이 계산한 값 · 실제 주문은 05:58 시세로 다시 계산 · ${esc(L.at)} 조회</div></div>`
    : (S.phase === '프리장' ? '<div class="card dim small">예상 주문은 정규장 시작 5분 뒤(23:35 · 서머 22:35)부터 보여요</div>' : '');
  const card = `<div class="card hero c-run"><div class="state"><span class="dot"></span>${head}</div>${px}${nxt}</div>${prevCard}`;
  const nxtTxt = left ? `⏭ ${wait || S.phase === '하루 마감' ? '다음 사전점검 ' + esc(S.npre) : '사전점검 ' + esc(S.pre)} · <b>${esc(left)} 남음</b>` : '';
  return { card, newDay, head, nxtTxt, prevCard };
}
function livePending() { const l = data && parseLive(data.tabs['현재']); return !!liveReq && (!l || l.handled !== liveReq) && liveTries < LIVE_POLLS; }
function parseRealized(rows) {
  if (!rows || !rows.length) return null;
  return { from: rows[0][1], rows: rows.slice(2).filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r[0])) && (!r[4] || r[4] === '매매')).map((r) => ({ day: String(r[0]), owner: r[1], kind: r[2], amt: num(r[3]) || 0 })) };   // RC233: 앱 = 해외주식 매매 실현손익 전체(배당·이자 제외)
}
function totalSection(owner) {
  const t = parseTotal(data.tabs['총현황']);
  if (!t) return '';
  if (t.err && !t.whole) return `<div class="card empty">총현황을 읽지 못했습니다<br><span class="dim small">${esc(t.err)}</span></div>`;
  const me = t.owners.find((x) => x.name === owner);
  if (!me || me.tot == null) return `<div class="card empty">${esc(owner)} 총현황 · 아직 기록 없음${me ? `<br><span class="dim small">시드 ${esc(USD(me.seed))}</span>` : ''}</div>`;
  const days = t.hist.slice(0, 20);
  // v12.19d: 실현손익 — 맨 윗줄 = 누적(+그날 실현), 날짜 줄 = 그날 실현
  const RZ = parseRealized(data.tabs['실현손익']), KINDS = ['IBS3', 'TAIL', 'FUND'];
  const rzDay = (day, k) => RZ ? RZ.rows.filter((r) => r.owner === owner && r.day === day && (!k || r.kind === k)).reduce((a, r) => a + r.amt, 0) : null;
  const rzHas = (day) => RZ && RZ.rows.some((r) => r.owner === owner && r.day === day);
  const rzCum = (k) => RZ ? RZ.rows.filter((r) => r.owner === owner && (!k || r.kind === k)).reduce((a, r) => a + r.amt, 0) : null;
  const sub = (v, lab, par) => { if (v == null) return ''; const t = Math.abs(v) < 10 ? (v < 0 ? '-' : '+') + '$' + Math.abs(v).toFixed(2) : USD(v, 1);
    const amt = esc(par ? '(' + t + ')' : t);
    return lab ? `<span class="rzl tiny ${SGN(v)}"><span>${esc(lab)}</span><span>${amt}</span></span>` : `<br><span class="tiny ${SGN(v)}">${amt}</span>`; };
  const amt = (v, par) => { if (v == null) return ''; const t = Math.abs(v) < 10 ? (v < 0 ? '-' : '+') + '$' + Math.abs(v).toFixed(2) : USD(v, 1); return `<span class="${SGN(v)}">${esc(par ? '(' + t + ')' : t)}</span>`; };
  const rzRow = (lab, vals, par, top) => `<div class="th rzrow${top === 1 ? ' rtop' : top === 2 ? ' rtop rend' : top === 3 ? ' rtop rend rday' : ''}"><span>${esc(lab)}</span>${vals.map((v) => v ? amt(v, par) : '<span></span>').join('')}</div>`;
  const plain = (tot, ib, ta, fu) => `<span><b>${esc(USD(tot))}</b></span><span>${esc(USD(ib))}</span><span>${esc(USD(ta))}</span><span>${esc(USD(fu))}</span>`;
  const topRz = (day) => RZ ? rzRow('누적 실현', [rzCum(), ...KINDS.map((k) => rzCum(k))], 0, rzHas(day) ? 1 : 2) + (rzHas(day) ? rzRow('(당일 실현)', [rzDay(day), ...KINDS.map((k) => rzDay(day, k))], 1, 3) : '') : '';
  const dayRz = (day) => rzHas(day) ? rzRow('', [rzDay(day), ...KINDS.map((k) => rzDay(day, k))], 1) : '';
  const cells = (tot, diff, ib, ta, fu) => `<span><b>${esc(USD(tot))}</b><br><span class="tiny ${SGN(diff)}">${esc(USD(diff, 1))}</span></span><span>${esc(USD(ib))}</span><span>${esc(USD(ta))}</span><span>${esc(USD(fu))}</span>`;
  // 현재 줄: '현재' 탭(앱을 열 때 조회) → 없으면 총현황의 마지막 날짜 + 현금 기록
  const L = parseLive(data.tabs['현재']);
  const la = L ? L.accts.filter((a) => a.owner === owner) : [];
  const pick = (k, f) => { const a = la.find((z) => z.kind === k); return a ? a[f] : null; };
  let now = '';
  const pend = livePending() ? ' <span class="tiny live-wait">조회 중…</span>' : '';
  if (la.length) {
    const tot = la.reduce((s, a) => s + (a.tot || 0), 0);
    now = `<div class="th latest"><span class="now-c"><b class="now-l">현재</b>${pend}<br class="now-br"><span class="tiny dim now-at">${esc(L.at)}</span></span>${plain(tot, pick('IBS3', 'tot'), pick('TAIL', 'tot'), pick('FUND', 'tot'))}</div>
      <div class="th xrow${RZ ? ' xmid' : ''}"><span>이체가능</span><span></span>${['IBS3', 'TAIL', 'FUND'].map((k) => `<span>${pick(k, 'frcr') == null ? '–' : esc(USDF(pick(k, 'frcr')))}</span>`).join('')}</div>${topRz((L.sess && L.sess.day) || '')}`;
  } else if (days.length) {
    const d = (t.byDay[days[0].day] || []).find((z) => z.owner === owner);
    const c = (k) => { const x = t.cash.find((z) => z.owner === owner && z.kind === k); return x ? esc(USDF(x.frcr)) : '–'; };
    if (d) now = `<div class="th latest"><span><b class="now-l">현재</b>${pend}<br><span class="tiny dim">${esc(t.cashAt || days[0].day.slice(5))}</span></span>${cells(d.tot, d.diff, d.ib, d.ta, d.fu)}</div>
      <div class="th xrow"><span>이체가능</span><span></span><span>${c('IBS3')}</span><span>${c('TAIL')}</span><span>${c('FUND')}</span></div>`;
  }
  // 당월은 날짜별, 지난 달은 월별(월말 잔액 + 그달 실현 합계)
  const curM = ((L && L.sess && L.sess.day) || (t.hist[0] && t.hist[0].day) || '').slice(0, 7);
  const monthRows = [], seenM = new Set();
  // 같은 해의 지난 달 = 월별, 지난 해 = 연별(연말 잔액 + 그해 실현 합계)
  t.hist.forEach((h) => { const m = h.day.slice(0, 7), y = h.day.slice(0, 4);
    const key = y === curM.slice(0, 4) ? m : y;
    if (m === curM || seenM.has(key)) return; seenM.add(key); monthRows.push({ m: key, last: h.day }); });
  // 이번 주는 날짜별, 이번 달 지난 주는 주별(그 주 마지막 날 잔액 + 그 주 실현 합계)
  const curDay = (L && L.sess && L.sess.day) || (t.hist[0] && t.hist[0].day) || '';
  const wkOf = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  const curW = curDay ? wkOf(curDay) : '';
  const inM = t.hist.filter((h) => h.day.slice(0, 7) === curM);
  const weekRows = [], seenW = new Map();
  inM.forEach((h) => { const w = wkOf(h.day); if (w === curW) return;
    if (!seenW.has(w)) { const x = { w, last: h.day, first: h.day }; seenW.set(w, x); weekRows.push(x); } else seenW.get(w).first = h.day; });
  const rzWeek = (x, k) => RZ ? RZ.rows.filter((r) => r.owner === owner && r.day >= x.first && r.day <= x.last && (!k || r.kind === k)).reduce((a, r) => a + r.amt, 0) : 0;
  const wrow = (x) => { const d = (t.byDay[x.last] || []).find((z) => z.owner === owner); if (!d) return '';
    const has = RZ && RZ.rows.some((r) => r.owner === owner && r.day >= x.first && r.day <= x.last);
    const lab = x.first === x.last ? x.first.slice(5) : x.first.slice(5) + '~' + x.last.slice(8);
    return `<div class="th mrow wrow${has ? ' has-rz' : ''}"><span>${esc(lab)}<span class="tiny dim"> 주</span></span>${plain(d.tot, d.ib, d.ta, d.fu)}</div>${has ? rzRow('', [rzWeek(x), ...KINDS.map((k) => rzWeek(x, k))], 1) : ''}`; };
  const rzMonth = (m, k) => RZ ? RZ.rows.filter((r) => r.owner === owner && r.day.slice(0, m.length) === m && (!k || r.kind === k)).reduce((a, r) => a + r.amt, 0) : 0;
  const mrow = (x) => { const d = (t.byDay[x.last] || []).find((z) => z.owner === owner); if (!d) return '';
    const has = RZ && RZ.rows.some((r) => r.owner === owner && r.day.slice(0, x.m.length) === x.m);
    const lab = x.m.length === 4 ? x.m + '년' : Number(x.m.slice(5)) + '월';
    return `<div class="th mrow${has ? ' has-rz' : ''}"><span>${esc(lab)}<span class="tiny dim"> 말</span></span>${plain(d.tot, d.ib, d.ta, d.fu)}</div>${has ? rzRow('', [rzMonth(x.m), ...KINDS.map((k) => rzMonth(x.m, k))], 1) : ''}`; };
  const row = (h) => { const d = (t.byDay[h.day] || []).find((z) => z.owner === owner); if (!d) return '';
    const rz = dayRz(h.day);
    return `<div class="th${rz ? ' has-rz' : ''}"><span>${esc(h.day.slice(5))}</span>${plain(d.tot, d.ib, d.ta, d.fu)}</div>${rz}`; };
  return `<div class="card tot-hist t4"><div class="th"><span>날짜</span><span>계</span><span>IBS3</span><span>TAIL</span><span>FUND</span></div>${now}${inM.filter((h) => wkOf(h.day) === curW).map(row).join('')}${weekRows.map(wrow).join('')}${monthRows.length ? `<details class="pastp"><summary class="pastp-s"><span>지난 기간 보기</span><span class="caret">▾</span></summary>${monthRows.map(mrow).join('')}</details>` : ''}</div>`;
}
// v12.23c (RC275): '실현 손익' — V1 전략 매도분만(메리츠 방식), 맨 위 누적 → 이번 주 날짜별 → 이번 달 지난 주 → 올해 지난 달 → 지난 해.
// 그 밖(암살자·수동) 몫은 V1 칸 옆 괄호 '약'. 합계 칸은 V1만. 판 게 없는 날·주·달·해는 줄 없음. 잔액·이체가능·FUND 없음.
function parseV1Rz(rows) {
  if (!rows || !rows.length || String((rows[0] || [])[0]) !== 'V1실현손익') return null;
  return rows.slice(2).filter((r) => r && /^\d{4}-\d{2}-\d{2}$/.test(String(r[0]))).map((r) => ({
    day: String(r[0]), id: RID(r), owner: FIXOWN(String(r[1] || ''), RID(r)), kind: String(r[2] || ''),
    v1: r[3] === '' || r[3] == null ? null : num(r[3]), oth: r[4] === '' || r[4] == null ? null : num(r[4]),
    asn: r[9] === '' || r[9] == null || num(r[9]) === 0 ? null : num(r[9]) }));   // 0 = 그날 암살자 거래 없음(서버 RC331 표기) → 칸 비움   // RC331: 그 밖 중 암살자 몫 (12-28부터)
}
function realizedSection(owner) {
  const R = parseV1Rz(data.tabs['V1실현손익']);
  if (!R) return `<div class="card empty">실현 손익<br><span class="dim small">서버 RC275 설치 뒤 나옵니다</span></div>`;
  // v12.25r: 칸 = 이 소유자의 계좌(최대 4개, '설정' 탭 등록 순). 서버 줄의 kind 칸이 계좌 ID면 그 계좌, 전략 이름이면 그 전략의 첫 계좌(옛 형식).
  const STz = parseSet(data.tabs['설정']);
  let cols = STz ? STz.acct.filter((a) => OWN(a.code) === owner).map((a) => String(a.code)).slice(0, 4) : [];
  if (!cols.length) cols = ['IBS3', 'TAIL'];
  const firstOf = {}; cols.forEach((c) => { const k = KIND(c); if (!(k in firstOf)) firstOf[k] = c; });
  const colOf = (r) => r.id ? (cols.includes(r.id) ? r.id : null) : cols.includes(r.kind) ? r.kind : (firstOf[r.kind] || null);
  const kinds = cols.map((c) => KIND(c)), uniq = new Set(kinds).size === kinds.length;   // v12.25t: 전략이 안 겹치면 머리글 = 전략 이름
  // v12.25s: 지금 목록에 없는 계좌(해지 등)의 실현 손익 = '그 외' 칸 (있을 때만)
  const ETC = '그 외';
  const mine = R.filter((r) => r.owner === owner && (colOf(r) || r.v1 != null)).map((r) => ({ ...r, kind: colOf(r) || ETC }));
  if (mine.some((r) => r.kind === ETC && r.v1 != null)) cols = cols.concat([ETC]);
  const many = cols.length > 2;
  const L = parseLive(data.tabs['현재']);
  const today = (L && L.sess && L.sess.day) || (mine[0] && mine[0].day) || isoD(new Date());
  const wkOf = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  const curW = wkOf(today), curM = today.slice(0, 7), curY = today.slice(0, 4);
  const sum = (list, k, f) => { const xs = list.filter((r) => r.kind === k && r[f] != null); return xs.length ? xs.reduce((a, r) => a + r[f], 0) : null; };
  const money = (v) => v == null ? '' : (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', many ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cell = (list, k) => { const v = sum(list, k, 'v1');   // v12.24l: '그 밖 약' 표시 뺌
    return `<span>${v == null ? '<span class="dim">-</span>' : `<b class="${SGN(v)}">${esc(money(v))}</b>`}</span>`; };
  const tot = (list) => { const vs = cols.map((c) => sum(list, c, 'v1')); const v = vs.every((x) => x == null) ? null : vs.reduce((a, x) => a + (x || 0), 0);
    return `<span>${v == null ? '<span class="dim">-</span>' : `<b class="${SGN(v)}">${esc(money(v))}</b>`}</span>`; };
  // v12.30d (운용자 12-30 06:38): 합계 오른쪽 'V1 외' = 그 기간 메리츠 실현손익 중 V1이 아닌 몫(암살자·수동, 근사), 연한 색
  const D0 = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const ext = (list) => { const xs = list.filter((r) => r.oth != null); const v = xs.length ? xs.reduce((a, r) => a + r.oth, 0) : null;
    const as = list.filter((r) => r.asn != null); const av = as.length ? as.reduce((a, r) => a + r.asn, 0) : null;
    return `<span class="rz-ext">${av == null ? '<span class="dim">-</span>' : esc(D0(av))}</span>`; };   // v12.30d: 암살자 몫만   // 달러 단위
  const line = (lab, list, cls) => `<div class="rz-r rz-n${cols.length} rz-x${cls ? ' ' + cls : ''}"><span>${lab}</span>${cols.map((c) => cell(list, c)).join('')}${tot(list)}${ext(list)}</div>`;
  const sec = (t) => `<div class="rz-sec tiny dim">${esc(t)}</div>`;
  const hasV1 = (list) => list.some((r) => r.v1 != null || r.asn != null);   // v12.30d: 암살자만 있는 날도 줄
  let h = line('누적', mine, 'rz-cum');
  const days = [...new Set(mine.filter((r) => wkOf(r.day) === curW).map((r) => r.day))].sort().reverse()
    .filter((d) => hasV1(mine.filter((r) => r.day === d)));
  if (days.length) h += sec('이번 주') + days.map((d) => line(esc(dLab(d)), mine.filter((r) => r.day === d))).join('');
  const weeks = [...new Set(mine.filter((r) => r.day.slice(0, 7) === curM && wkOf(r.day) !== curW).map((r) => wkOf(r.day)))].sort().reverse()
    .filter((w) => hasV1(mine.filter((r) => wkOf(r.day) === w)));
  if (weeks.length) h += sec('이번 달 지난 주') + weeks.map((w) => { const xs = mine.filter((r) => wkOf(r.day) === w);
    const ds = xs.map((r) => r.day).sort(); const lab = ds[0] === ds[ds.length - 1] ? ds[0].slice(5) : ds[0].slice(5) + '~' + (ds[0].slice(5, 7) === ds[ds.length - 1].slice(5, 7) ? ds[ds.length - 1].slice(8) : ds[ds.length - 1].slice(5));
    return line(esc(lab), xs); }).join('');
  const months = [...new Set(mine.filter((r) => r.day.slice(0, 4) === curY && r.day.slice(0, 7) !== curM).map((r) => r.day.slice(0, 7)))].sort().reverse()
    .filter((m) => hasV1(mine.filter((r) => r.day.slice(0, 7) === m)));
  if (months.length) h += sec('올해 지난 달') + months.map((m) => line(Number(m.slice(5)) + '월', mine.filter((r) => r.day.slice(0, 7) === m))).join('');
  const years = [...new Set(mine.filter((r) => r.day.slice(0, 4) !== curY).map((r) => r.day.slice(0, 4)))].sort().reverse()
    .filter((y) => hasV1(mine.filter((r) => r.day.slice(0, 4) === y)));
  if (years.length) h += sec('지난 해') + years.map((y) => line(y + '년', mine.filter((r) => r.day.slice(0, 4) === y))).join('');
  return `<div class="card rz-card"><div class="acct-h"><b>실현 손익</b></div>
    <div class="rz-r rz-h rz-n${cols.length} rz-x"><span>기간</span>${cols.map((c) => `<span>${esc(c === ETC ? ETC : setAcct(c) ? NAME(c) : c)}</span>`).join('')}<span><span class="rz-sub">V1 매도분</span>합계</span><span class="rz-ext">🗡 암살자</span></div>${h}
    <div class="tiny dim mt8">메리츠 방식(매도금액 − 원가 · 수수료 무료 계좌) · 판 게 없는 날·주·달은 줄 없음 · 합계는 V1만 · 🗡 암살자 = 같은 계좌 암살자 거래 손익${ROLE === 'user' ? '' : '(K 12-28부터 · S·O·C·G 12-01부터)'}${many ? ' · 3칸부터 달러 단위' : ''}${cols.includes(ETC) ? ' · 그 외 = 해지 등 지금 목록에 없는 계좌' : ''}</div></div>`;
}
let ownerTab = '';   // v12.18n: '전체' 탭 없음 — 앱을 열면 첫 소유자(K)부터
const OWN_ORDER = ['K', 'O', 'S', 'C', 'G'];
// v12.24a: 계좌 탭 맨 위 = 소유자 전체 잔액(지금) + 계좌별 이체가능 + 최근 마감 잔액 막대 (운용자 12-23 20:37 시안 확정)
function ownerTop(ow) {
  const L = parseLive(data.tabs['현재']); const la = L ? L.accts.filter((a) => a.owner === ow && a.kind !== 'FUND') : [];   // v12.24c: FUND 뺌
  if (!la.length) return '';
  const ko = { IBS3: 0, TAIL: 1, FUND: 2 }; la.sort((x, y) => (ko[x.kind] ?? 9) - (ko[y.kind] ?? 9));
  const tot = la.reduce((x, a) => x + (a.tot || 0), 0);
  const strat = la.filter((a) => a.kind !== 'FUND').reduce((x, a) => x + (a.tot || 0), 0);
  const T = parseTotal(data.tabs['총현황']); const idx = T ? T.names.indexOf(ow) : -1;
  const hist = T && idx >= 0 ? T.hist.filter((h) => h.per[idx] != null).slice(0, 4).reverse() : [];
  const last = hist.length ? hist[hist.length - 1] : null;
  const chg = last ? strat - last.per[idx] : null;
  const money = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const vals = hist.map((h) => h.per[idx]).concat([strat]); const mx = Math.max(...vals, 1);
  const bars = vals.length > 1 ? `<div class="ot-spark"><span class="dim small">IBS3+TAIL 마감 잔액 (최근 거래일)</span><div class="ot-bars">${vals.map((v, i) => `<i class="h${Math.max(10, Math.round(v / mx * 10) * 10)}${i === vals.length - 1 ? ' now' : ''}"></i>`).join('')}</div>
    <div class="ot-lab">${hist.map((h) => `<span>${esc(h.day.slice(5))}</span>`).join('')}<span>지금</span></div></div>` : '';
  return `<div class="card hero otop"><div class="ot-row"><div><div class="dim small">${esc(ow)} 잔액 (IBS3+TAIL) · 지금 (${esc(L.at)})</div><div class="ot-big">${esc(USDC(tot))}</div></div>
    ${last ? `<div class="ot-r"><div class="dim small">${esc(last.day.slice(5))} 마감 대비</div><div class="ot-chg ${SGN(chg)}">${esc(money(chg))}</div><div class="dim tiny">${esc(USDC(last.per[idx]))} → ${esc(USDC(strat))}</div></div>` : ''}</div>${bars}</div>`;   // v12.24d: IBS3·TAIL 잔액 칸 뺌(아래 계좌 카드에 있음)
}
function viewAccounts() {
  const s = parseSummary(data.tabs['요약']);
  const a = parseAcct(data.tabs['계좌현황']);
  const o = parseOrders(data.tabs['주문']) || { orders: [], runway: [] };
  const mine = (code, list) => list.filter((x) => String(x.acct || '').slice(0, 6) === code.slice(0, 6));
  if (!a) return '<div class="card empty">계좌 현황이 아직 없습니다<br><span class="dim">서버 RC187 설치 뒤 대시보드 게시 때 나옵니다</span></div>';
  const tt = parseTotal(data.tabs['총현황']);
  { const RS = (parseAcctRes(data.tabs['계좌결과']) || {}).status || {};   // v12.26f: 실전·모의는 '계좌결과' 상태(바로 갱신)가 우선 — 계좌현황은 거래일 게시 때만 바뀜
    a.accts.forEach((x) => { const st = RS[String(x.code)]; if (st === '실전') x.real = true; else if (st === '모의' || st === '조회 전용') { x.real = false; x.ro = st === '조회 전용'; } }); }   // v1.01c (RC338): 조회 전용 = 읽기만, 주문은 모의
  if (parseSet(data.tabs['설정'])) a.accts = a.accts.filter((x) => x.real || setAcct(x.code));   // v12.26e: 설정에서 지운 모의 계좌(예 G_TAIL)는 탭·카드에서 뺌
  const seen = new Set(a.accts.map((x) => OWN(x.code)));   // v12.25t: 계좌가 있는 소유자만 (총현황의 옛 소유자 이름은 탭으로 안 만듦)
  const owners = OWN_ORDER.filter((k) => seen.has(k)).concat([...seen].filter((k) => !OWN_ORDER.includes(k)).sort());
  const live = (k) => a.accts.some((x) => OWN(x.code) === k && x.real);
  ownerSeqSort(owners); owners.sort((x, y) => (live(y) ? 1 : 0) - (live(x) ? 1 : 0));   // v12.26d: 실계좌 소유자 먼저, 그다음 계좌목록 순서
  if (!owners.includes(ownerTab)) ownerTab = owners[0] || '';
  const otabs = `<div class="otabs">${owners.map((k) => `<button data-act="otab" data-o="${esc(k)}" class="${k === ownerTab ? 'on' : ''}">${esc(k)}${live(k) ? '<i class="odot"></i>' : ''}</button>`).join('')}</div>`;
  const pick = (x) => ownerTab === '전체' || OWN(x.code) === ownerTab;
  const ixs = (L0) => L0.sort((x, y) => acctIx(x.code) - acctIx(y.code));   // v12.26d: 카드도 계좌목록 순서
  const real = ixs(a.accts.filter((x) => x.real && pick(x))), sim = ixs(a.accts.filter((x) => !x.real && pick(x)));
  const L = parseLive(data.tabs['현재']), S = L && L.sess;
  const liveNow = !!(S && ['프리장', '정규장'].includes(S.phase));
  const newDay = !!(S && S.day && S.day !== a.day && ['프리장', '정규장', '애프터장'].includes(S.phase));   // RC220: 프리장부터 새 거래일
  const ordLabel = newDay ? `지난 거래일(${String(a.day).slice(5)}) 주문` : '오늘 주문';
  const pvOf = (code) => (liveNow && L ? L.prev.find((p) => ROWIS(p, code)) : null);
  const SET = parseSet(data.tabs['설정']);
  const PYO = parsePy(data.tabs['파이썬대조']);
  const seedOf = (code) => {
    const r = SET && SET.acct.find((y) => String(y.code).slice(0, 6) === String(code).slice(0, 6));
    if (!r) return null;
    const bal = num(String(r.bal || '').replace(/[$,\s]/g, '')); if (bal == null) return null;
    return Math.ceil(Math.round(bal * 1e6) / 1e6);   // v12.25f (RC299): 시드 = 입력 금액 그대로 (가상증률 없음)
  };
  const card = (x, isSim) => {
    // v12.28b: 분할수 = '설정' 탭 값(계좌별 분할수, 없으면 전략 기본) 우선 — '계좌현황'은 장 뒤에만 게시돼 새로 시작 뒤엔 옛 값
    { const sr0 = SET && SET.acct.find((y) => String(y.code).slice(0, 6) === String(x.code).slice(0, 6));
      const so = sr0 ? splitOfAcct(String(sr0.code), String(sr0.kind || '').trim()) : null; if (so) x.of = String(so); }
    const sp = num(x.split), of = num(x.of), w = sp != null && of ? Math.min(100, Math.round(sp / of * 20) * 5) : 0;
    let ords = mine(x.code, o.orders); const pr = (S && S.day && a.day && S.day !== a.day) ? [] : problems(s, x.code);   // v12.19b: 프리장부터 새 거래일 → 지난 거래일 경고 숨김
    if (isSim && !ords.length && PYO) {   // v12.19a: 모의 계좌 = 파이썬 단독 계산 주문(전송 없음)
      const t = PYO.tabs.find((y) => String(y.tab).slice(0, 6) === String(x.code).slice(0, 6));
      if (t) {
        if (num(String(t.bq).replace(/[^0-9.]/g, '')) > 0) ords.push({ side: '매수', qty: t.bq, px: t.bp, st: '모의', kind: '' });
        if (num(String(t.sq).replace(/[^0-9.]/g, '')) > 0) ords.push({ side: '매도', qty: t.sq, px: t.sp, st: '모의', kind: '' });
      }
    }
    const v1o = ords.filter((y) => !EXTK(y)), oth = ords.filter((y) => EXTK(y));   // v12.23c: V1 주문 / 그 밖(암살자·수동)
    const lr = L && L.runway.find((r) => ROWIS(r, x.code));
    const usd = x.usd ? String(x.usd).replace(/^([+-])/, '$1$') : '';
    const lv = L && L.accts.find((r) => ROWIS(r, x.code));
    const ps = num(String(x.pseed || '').replace(/[$,\s]/g, ''));
    // v12.26g: '계좌현황'은 장 뒤에만 게시 → 아직 매도 없는 시작 시드이거나 '설정' 시작일이 그 기록보다 뒤면 '설정' 탭 시드를 씀
    const sr = SET && SET.acct.find((y) => String(y.code).slice(0, 6) === String(x.code).slice(0, 6));
    const sSeed = seedOf(x.code), sStart = sr ? String(sr.start || '').slice(0, 10) : '';
    const stale = sSeed != null && (String(x.since || '') === '시작 시드' || (sStart && a.day && sStart > String(a.day)));
    if (stale && sStart && a.day && sStart > String(a.day)) x.since = '시작 시드';
    const seed = stale ? sSeed : (ps != null ? ps : sSeed);   // v12.18x: 파이썬 엔진 복리 시드(매도 뒤 예수금) 우선, 없으면 v12.18w: 시드 = 계좌잔액 × (1+가상증률) ('설정' 탭, 파이썬 계산과 같은 식), 잔액 = 앱 열 때 메리츠 조회값
    // v12.18z (RC225): 잔액이 몇 회분인지 = 서버가 회차별 배수를 차례로 빼서 센 값(지금 잔액 기준)
    const hasN = !!lr && lr.n != null && lr.n !== '';
    const rcls = hasN ? (lr.st === '부족' ? 't-bad' : lr.st === '충분' ? 't-ok' : 't-warn') : '';
    const mini = `<span class="acct-mini">${seed != null ? '시드 ' + esc(USD0(seed)) : ''}${isSim ? '' : ''}${!isSim && lv && lv.tot != null ? (seed != null ? ' · ' : '') + '잔액 ' + esc(USD0(lv.tot)) + (hasN ? ` <span class="${rcls}">(${esc(lr.n)}회분)</span>` : '') : ''}</span>`;
    const realQ = v1HeldOf(x);   // v1.01e: 새로 시작 막기 = V1 보유분만 (암살자·수동 몫은 빼고)
    const since = seed != null ? sinceLine(x.since, String(x.code).slice(0, 6), anyUndo) : '';   // v12.18ze: 시드 밑에 언제 생긴 시드인지
    // v12.20b: 실계좌 보유·평단·평가손익 = 그 전략(V1 장부) 몫만, 수동·암살자 몫은 보유 칸 아래 작게 '그 밖 n주'
    const own = !isSim && x.real && x.v1q !== undefined && String(x.v1q) !== '';
    const oQ = own ? num(String(x.v1q).replace(/[^0-9.]/g, '')) || 0 : null, oA = own ? num(String(x.v1a || '').replace(/[^0-9.]/g, '')) : null;
    const cl = num(String(a.close || '').replace(/[^0-9.]/g, ''));
    const oPct = own && oQ > 0 && oA && cl ? (cl / oA - 1) * 100 : null, oUsd = oPct != null ? (cl - oA) * oQ : null;
    const othN = own ? num(String(x.oth || '').replace(/[^0-9.-]/g, '')) : null;
    const othTxt = othN ? `<span class="dim tiny blk">그 밖 ${esc(Q(othN) || othN + '주')}</span>` : '';
    const kQ = own ? (Q(oQ) || oQ + '주') : (x.qty || '-'), kA = own ? (oQ > 0 && oA ? P(oA) : '-') : (x.avg || '-');
    const kPct = own ? (oPct == null ? '-' : (oPct >= 0 ? '+' : '') + oPct.toFixed(2) + '%') : (x.pct || '-');
    const kUsd = own ? (oUsd == null ? '' : (oUsd >= 0 ? '+$' : '-$') + Math.abs(oUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) : usd;
    return `<div class="card${isSim ? ' simc' : ''}"><div class="acct-h"><span class="acct-hl"><span class="acct-nm"><span><b>${esc(NAME(x.code))}</b>${isSim ? (x.ro ? ' <span class="chip s-run">조회 전용</span>' : ' <span class="chip s-skip">모의</span>') : ''}</span>${NAME(x.code) !== String(x.code) ? `<span class="dim tiny acct-id">${esc(x.code)}</span>` : ""}</span><span class="acct-hc">${mini}${isSim ? (x.ro ? '<span class="tiny dim blk">앱키 있음 · 조회만 · 주문은 모의</span>' : '<span class="tiny dim blk">앱키 없음 · 파이썬 장부 · 실제 주문 없음</span>') : since}</span></span></div>
      <div class="kpis acct-k"><div class="kpi"><small>${isSim ? '엔진 보유' : '보유'}</small><b>${esc(kQ)}</b>${othTxt}</div>
        <div class="kpi"><small>${isSim ? '엔진 평단' : '평단'}</small><b>${esc(kA)}</b></div>
        <div class="kpi"><small>평가손익</small><b class="${plCls(kPct)}">${esc(kPct)}</b><span class="dim tiny ${plCls(kUsd)}">${esc(kUsd)}</span></div>
        <div class="kpi"><small>분할</small><b>${esc(x.split || '0')}<span class="dim small"> / ${esc(x.of || '?')}회</span></b></div></div>
      <div class="gauge"><i class="w${w}"></i></div>${PROB(pr)}
      ${(() => { const p = pvOf(x.code); return p ? `<div class="pv-acct"><div class="r"><b class="small">${esc(S.day.slice(5))} 예상 주문</b><span class="chip s-skip">참고</span></div>
        <div class="dim small">${p.bq > 0 ? '매수 ' + esc(Q(p.bq)) + ' @' + esc(P(p.bpx)) : '매수 없음'} · ${p.sq > 0 ? '매도 ' + esc(Q(p.sq)) + ' @' + esc(P(p.spx)) : '매도 없음'}${p.note ? ` · <span class="t-bad">${esc(p.note)}</span>` : ''}</div></div>` : ''; })()}
      ${x.real && x.v1q ? v1Line(x) : ''}
      ${x.vd && !(S && S.day && a.day && S.day !== a.day) && /확인 못/.test(x.vd) ? `<div class="eng-line small dim">· 보유 대조 못 함 (${esc(String(a.day).slice(5))} 후처리 실제 보유 기록 없음)</div>` : ''}
      ${x.vd && !(S && S.day && a.day && S.day !== a.day) && !/확인 못/.test(x.vd) ? `<div class="eng-line small ${/이유 없음/.test(x.vd) ? 't-bad' : /다름/.test(x.vd) ? 't-warn' : 'dim'}">${/같음/.test(x.vd) ? '✓' : /이유 없음/.test(x.vd) ? '⛔' : /다름/.test(x.vd) ? '⚠' : '·'} 보유 엔진 ${esc(x.eh || '-')} · 실제 ${esc(x.qty || '-')}${x.why ? ' (' + esc(x.why) + ')' : /같음/.test(x.vd) ? ' 같음' : ''}</div>` : ''}
      <div class="ordbox"><div class="r"><b class="small">${esc(isSim ? ordLabel.replace('주문', '모의 주문') : ordLabel)} ${v1o.length}건</b></div>
        ${v1o.length ? v1o.map((y) => `<div class="ord"><span class="side ${y.side === '매수' ? 'buy' : 'sell'}">${esc(y.side)}</span>
          <div class="ord-m"><b>${esc(ORD(y.qty, y.px))}</b>
          <div class="dim small">${num(y.fqty) > 0 ? '체결 ' + esc(Q(y.fqty)) + ' @' + esc(P(y.fpx)) : ''}</div></div>${chip(ST_KIND(y.st), y.st)}</div>`).join('') : (isSim ? '<div class="dim small mt8">모의 주문 없음</div>' : '<div class="dim small mt8">오늘 주문 없음</div>')}
        ${ccHtml(x.code)}
        ${fixHtml(x.code)}
        ${extHtml(oth)}
        ${lr ? `<div class="r mt8"><span class="dim small">다음 매수 예수금<span class="tiny blk">${esc(rwBasis(lr, L))}</span></span><span> ${hasN ? esc(lr.n) + '회분' : '?'} ${chip(lr.st === '충분' ? 'ok' : lr.st === '이체 권장' ? 'warn' : lr.st === '부족' ? 'bad' : 'skip', lr.st)}</span></div>` : ''}
      </div>${isSim ? '' : nsBox(x, realQ, SET, S)}</div>`;
  };
  // v12.19a: 앱키 없는 계좌도 실계좌와 같은 카드(파이썬 장부 시드·보유·분할·모의 주문·예상 주문), '모의' 표시, 잔액·새로 시작 없음
  const simRows = '';   // v12.26a: 모의 계좌도 같은 칸 묶음 안에 (좌우 2칸에서 빈 자리 없이)
  return `${otabs}<div class="sec">${ownerTab === '전체' ? '' : esc(ownerTab) + ' '}계좌 현황</div><div class="sec-sub dim small">${esc(a.day)}${newDay ? ' (지난 거래일)' : ''} · ${esc(a.closeLab || '공식 종가')} ${esc(a.close)}</div>
    <div class="acct-grid">${(anyUndo = real.some((r) => !!undoInfo(String(r.code).slice(0, 6))), real.map((r) => card(r, false)).join('') + sim.map((x) => card(x, true)).join('')) || ''}</div>${simRows}${realizedSection(ownerTab)}`;
}
// v12.18z (RC225): '새로 시작' — 첫 매매일 + 금액 → '설정' 탭 그 계좌 줄의 시작일(= 첫 매매일의 전 거래일)·계좌잔액.
// 시드 = ROUNDUP(금액 + 금액×가상증률, 0). 보유 0주일 때만. 서버가 저장을 보고 텔레그램 한 줄, 다음 장마감 전 파이썬 계산부터 적용.
// v12.24g: 2016~2027 NYSE 휴장일(2016~2026은 시세 자료에서 빠진 평일 = 실제 휴장, 특별 휴장 포함)
const NYSE_HOL = new Set([
  '2016-01-01', '2016-01-18', '2016-02-15', '2016-03-25', '2016-05-30', '2016-07-04', '2016-09-05', '2016-11-24', '2016-12-26', '2017-01-02',
  '2017-01-16', '2017-02-20', '2017-04-14', '2017-05-29', '2017-07-04', '2017-09-04', '2017-11-23', '2017-12-25', '2018-01-01', '2018-01-15',
  '2018-02-19', '2018-03-30', '2018-05-28', '2018-07-04', '2018-09-03', '2018-11-22', '2018-12-05', '2018-12-25', '2019-01-01', '2019-01-21',
  '2019-02-18', '2019-04-19', '2019-05-27', '2019-07-04', '2019-09-02', '2019-11-28', '2019-12-25', '2020-01-01', '2020-01-20', '2020-02-17',
  '2020-04-10', '2020-05-25', '2020-07-03', '2020-09-07', '2020-11-26', '2020-12-25', '2021-01-01', '2021-01-18', '2021-02-15', '2021-04-02',
  '2021-05-31', '2021-07-05', '2021-09-06', '2021-11-25', '2021-12-24', '2022-01-17', '2022-02-21', '2022-04-15', '2022-05-30', '2022-06-20',
  '2022-07-04', '2022-09-05', '2022-11-24', '2022-12-26', '2023-01-02', '2023-01-16', '2023-02-20', '2023-04-07', '2023-05-29', '2023-06-19',
  '2023-07-04', '2023-09-04', '2023-11-23', '2023-12-25', '2024-01-01', '2024-01-15', '2024-02-19', '2024-03-29', '2024-05-27', '2024-06-19',
  '2024-07-04', '2024-09-02', '2024-11-28', '2024-12-25', '2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26',
  '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25', '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31',
  '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']);
const isoD = (d) => d.toISOString().slice(0, 10);
const isTD = (s) => { const d = new Date(s + 'T12:00:00Z'); const w = d.getUTCDay(); return w > 0 && w < 6 && !NYSE_HOL.has(s); };
let btHoliday = '';
const prevTD = (s) => { const d = new Date(s + 'T12:00:00Z'); do { d.setUTCDate(d.getUTCDate() - 1); } while (!isTD(isoD(d))); return isoD(d); };
const nextTD = (s) => { const d = new Date(s + 'T12:00:00Z'); do { d.setUTCDate(d.getUTCDate() + 1); } while (!isTD(isoD(d))); return isoD(d); };
const WDK = '일월화수목금토';
const dLab = (s) => s ? s.slice(5) + '(' + WDK[new Date(s + 'T12:00:00Z').getUTCDay()] + ')' : '';
let nsOpen = null, nsMsg = {};
function nsMinFirst(S) {   // 가장 이른 첫 매매일: 프리장·정규장이면 그 거래일, 아니면 다음 거래일
  if (S && S.day && ['프리장', '정규장'].includes(S.phase)) return S.day;
  if (S && S.day) return nextTD(S.day);
  return nextTD(isoD(new Date()));
}
function nsCalc(code, first, amt, SET) {
  const r = SET && SET.acct.find((y) => String(y.code).slice(0, 6) === code);
  if (!r) return { err: "'설정' 탭에서 이 계좌 줄을 찾지 못했어요" };
  const rt = '0%', rate = 0;   // RC299: 가상증률 없음 — 새로 시작 시드 = 입력 금액
  const seed = Math.ceil(Math.round(amt * (1 + rate) * 1e6) / 1e6);
  const kind = String(r.kind || '').trim(), it = SET.items.find((x) => x.label === '분할수');
  const of = splitOfAcct(String(r.code), kind) || (it ? num(kind === 'IBS3' ? it.ib : it.ta) : null);   // v12.28b: 계좌별 분할수
  const m1r = SET.mult.find((m) => String(m.n) === '1'), m1 = m1r ? (num(kind === 'IBS3' ? m1r.ib : m1r.ta) || 1) : 1;
  const q = of ? Math.floor(seed / of / 10) * 10 : null;
  return { seed, rate: rt || '0%', of, m1, q, buy1: q != null ? q * m1 : null, base: first, warm: [prevTD(prevTD(prevTD(first))), prevTD(prevTD(first)), prevTD(first)], kind, before: [r.start, r.bal] };
}
// v12.18zf: 저장 시각 뒤 첫 본장(NY 09:30) 시작 시각(ms) — 그 전까지만 되돌리기
function nyOffMin(iso) {
  try { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).formatToParts(new Date(iso + 'T12:00:00Z'));
    const z = (p.find((x) => x.type === 'timeZoneName') || {}).value || 'GMT-5', m = z.match(/GMT([+-]\d+)(?::(\d+))?/);
    return m ? (+m[1]) * 60 + (m[1][0] === '-' ? -1 : 1) * (+(m[2] || 0)) : -300; } catch (e) { return -300; }
}
function openMs(iso) { return Date.parse(iso + 'T09:30:00Z') - nyOffMin(iso) * 60000; }
function undoUntil(t) {
  let d = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t));
  if (!isTD(d) || openMs(d) <= t) d = nextTD(d);
  return openMs(d);
}
function undoInfo(code) {
  let u = null; try { u = JSON.parse(ls('soxl2_ns_undo_' + code) || 'null'); } catch (e) {}
  if (!u || !u.before || !u.t) return null;
  const until = undoUntil(u.t);
  return Date.now() < until ? { u, until } : null;
}
const HM = (ms) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
let anyUndo = false;   // v12.18zk: 한 계좌에 되돌리기 줄이 있으면 옆 카드도 같은 높이로
function sinceLine(v, code, tall) {
  const t = String(v || '').trim(); if (!t) return '';
  const m = t.match(/^새로 시작\s+(\d{2}-\d{2})$/);
  const yr = String(new Date().getFullYear());
  const ui = code ? undoInfo(code) : null;
  const ul = ui ? `<span class="undo-r"><button class="undo-b" data-act="ns-undo" data-code="${esc(code)}">↩ 되돌리기</button><span class="dim">${esc(String(ui.u.before[0] || "?").slice(5))} · ${esc(USD0(num(ui.u.before[1])))} · ~${esc(HM(ui.until))}</span></span>` : '';   // v12.18zj: 버튼 옆에 되돌릴 값 한 줄
  const tc = tall ? ' tall' : '';
  if (m) return `<div class="acct-since new${tc}">${esc(dLab(yr + '-' + m[1]))}부터 새로 시작${ul}</div>`;
  if (ui) return `<div class="acct-since new${tc}">새로 시작 저장됨${ul}</div>`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return `<div class="acct-since${tc}">${esc(dLab(t))} 매도 뒤 새 시드</div>`;
  if (t === '시작 시드') return `<div class="acct-since${tc}">시작 시드 (아직 매도 없음)</div>`;
  return '';
}
function nsBox(x, realQ, SET, S) {
  const code = String(x.code).slice(0, 6), done = nsMsg[code];
  const undo = (() => { try { return JSON.parse(ls('soxl2_ns_undo_' + code) || 'null'); } catch (e) { return null; } })();
  const undoBtn = '';   // v12.18zf: 되돌리기는 시드 밑 줄 끝의 작은 글자로 (본장 시작 전까지)
  const lgL = (parseLog(data.tabs['일자별기록']) || { acct: {} }).acct[code] || [];
  const lgBtn = `<button class="mini${logOpen[code] ? '' : ' ghost'}" data-act="lg-open" data-code="${esc(code)}">일자별 기록</button>`;   // v12.18zg: '· n줄' 뺌
  if (nsOpen !== code) return `<div class="ns-row"><span class="ns-l">${lgBtn}${done && !done.ok ? `<span class="small t-bad">${esc(done.text)}</span>` : ''}</span><span>${undoBtn}</span></div>${logOpen[code] ? acctLog(code) : ''}`;
  if (realQ > 0) return `<div class="ns-box"><b class="small">새로 시작</b><div class="small t-warn mt8">⚠ V1 장부에 ${esc(realQ)}주 보유 중이라 새로 시작할 수 없어요. 매도로 0주가 된 뒤에 하세요.</div><div class="btedit"><button class="mini ghost" data-act="ns-x">닫기</button></div></div>`;
  const minF = nsMinFirst(S);
  return `<div class="ns-box"><b class="small">새로 시작 · ${esc(code)}</b>
    <div class="ns-f"><label class="small dim">첫 매매일</label><input id="nsFirst" type="date" min="${esc(minF)}" value="${esc(minF)}"></div>
    <div class="ns-f"><label class="small dim">금액 (USD)</label><input id="nsAmt" inputmode="decimal" placeholder="20000"></div>
    <div id="nsPrev" class="small dim mt8"></div>
    <div class="tiny dim mt8">시드 = ROUNDUP(금액 + 금액×가상증률, 0) · 다음 장마감 전 파이썬 계산부터 적용 · 원본 시트 Main 시작일·계좌잔액도 같은 값으로 바꿔 주세요 (전환 전까지)</div>
    <div class="btedit"><button class="mini" data-act="ns-save" data-code="${esc(code)}">저장</button><button class="mini ghost" data-act="ns-x">취소</button></div><div id="nsMsg" class="tiny"></div></div>`;
}
// v12.19j (RC245): V1 장부 줄 = V1 몫 · V1 평단 vs 계좌 평단(수동·암살자 섞인 값) · '외부 매도' 입력
let v1Open = null; const v1Msg = {};
function v1Line(x) {
  const code = String(x.code).slice(0, 6), q = num(String(x.v1q).replace(/[^0-9.]/g, ''));
  const oth = x.oth && !/^0/.test(String(x.oth)) ? ' · 그 밖 ' + esc(x.oth) : '';
  const avg = x.v1a ? ' · V1 평단 ' + esc(x.v1a) + (x.avg && x.avg !== x.v1a ? ' <span class="dim">(계좌 ' + esc(x.avg) + ')</span>' : '') : '';
  const btn = q > 0 ? `<button class="mini ghost" data-act="v1-open" data-code="${esc(code)}">외부 매도</button>` : '';
  const m = v1Msg[code] ? `<div class="tiny ${v1Msg[code].ok ? 'dim' : 't-bad'}">${esc(v1Msg[code].text)}</div>` : '';
  const tot = x.qty ? `계좌 전체 ${esc(x.qty)}${x.avg ? ' · 평단 ' + esc(x.avg) : ''}` : '';   // v12.20b: 위 보유 = V1 몫, 여기 = 계좌 전체(참고)
  if (!tot && !btn && !m && v1Open !== code && !v1List(code)) return '';
  return `<div class="eng-line tiny dim v1-l"><span>${tot}${oth ? ' <span class="dim">(그 밖 = 수동·다른 전략)</span>' : ''}</span>${btn}</div>${m}${v1Open === code ? v1Box(code, q) : ''}${v1List(code)}`;
}
function v1Rows() {
  const t = data.tabs['V1매도'] || [];
  return t.slice(1).filter((r) => r && r[0] && r[1]).map((r) => ({ id: String(r[0]), code: String(r[1]), day: String(r[2]), qty: r[3], px: r[4], memo: r[5] || '', kind: String(r[6] || '') }));
}
function v1List(code) {
  const rows = v1Rows().filter((r) => r.code === code && r.kind === '매도').slice(-3);
  const cancelled = new Set(v1Rows().filter((r) => r.kind === '취소').map((r) => r.id));
  if (!rows.length) return '';
  return '<div class="tiny dim v1-list">' + rows.map((r) => `${esc(r.day.slice(5))} 외부 매도 ${esc(r.qty)}주 @${esc(r.px)}${r.memo ? ' · ' + esc(r.memo) : ''}` +
    (cancelled.has(r.id) ? ' <span class="t-warn">취소됨</span>' : ` <button class="undo-b" data-act="v1-undo" data-code="${esc(code)}" data-id="${esc(r.id)}">취소</button>`)).join('<br>') + '</div>';
}
function v1Box(code, q) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  return `<div class="ns-box"><b class="small">외부 매도 · ${esc(code)}</b>
    <div class="tiny dim">V1이 산 주식을 수동·다른 전략으로 판 경우만 적어요. V1 장부에서 그만큼 뺍니다 (V1 지금 ${esc(q)}주).</div>
    <div class="ns-f"><label class="small dim">매도일</label><input id="v1Day" type="date" max="${esc(today)}" value="${esc(today)}"></div>
    <div class="ns-f"><label class="small dim">수량</label><input id="v1Qty" inputmode="numeric" placeholder="10"></div>
    <div class="ns-f"><label class="small dim">체결가</label><input id="v1Px" inputmode="decimal" placeholder="31.20"></div>
    <div class="ns-f"><label class="small dim">메모</label><input id="v1Memo" maxlength="20" placeholder="애프터 수동"></div>
    <div class="btedit"><button class="mini" data-act="v1-save" data-code="${esc(code)}" data-q="${esc(q)}">저장</button><button class="mini ghost" data-act="v1-x">취소</button></div><div id="v1M" class="tiny"></div></div>`;
}
async function v1Post(body) {
  const url = ls(LS.url), key = ls(LS.key);
  if (!url || !key) { openSetup(); return null; }
  const r = await fetch(url, { method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ k: key, op: 'v1_sale' }, body)) });   // body.op overrides (RC253 order_source)
  return r.json();
}
async function v1Save(code, have) {
  const d = $('v1Day').value, q = String($('v1Qty').value || '').trim(), p = String($('v1Px').value || '').trim().replace(/[$,]/g, ''), memo = String($('v1Memo').value || '').trim(), m = $('v1M');
  let err = '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) err = '매도일을 고르세요';
  else if (!/^\d{1,5}$/.test(q) || +q <= 0) err = '수량은 1 이상 정수';
  else if (+q > +have) err = 'V1 장부(' + have + '주)보다 많아요';
  else if (!/^\d{1,5}(\.\d{1,4})?$/.test(p) || +p <= 0) err = '체결가 형식이 맞지 않아요';
  if (err) { m.innerHTML = '<span class="t-warn">⚠ ' + esc(err) + '</span>'; return; }
  m.textContent = '저장 중…';
  try {
    const j = await v1Post({ code, day: d, qty: q, price: p, memo });
    if (!j || !j.ok) { m.innerHTML = '<span class="t-bad">저장 못 함 (' + esc((j && j.error) || '?') + ') — Apps Script 새 버전 배포가 필요할 수 있어요</span>'; return; }
    v1Msg[code] = { ok: true, text: '접수됨 · 2분 안에 서버가 V1 장부에서 빼고 텔레그램으로 알려요' };
    v1Open = null; render(); setTimeout(() => { try { load(); } catch (x) {} }, 1500);
  } catch (x) { m.textContent = '연결이 안 됩니다 — 잠시 뒤 다시'; }
}
// v12.30e (서버 RC332b): 확정 종가 대조 '주의' 날 — 애프터장·데이장 수동 매매 요청 + 'V1분으로 넣을까요?'
function parseFix() {
  const t = data.tabs['확정보정'];
  if (!t || !t.length || t[0][0] !== '확정보정') return null;
  const f = { at: t[0][1], day: String(t[0][2] || ''), close: t[0][3], need: [], trades: [], fixes: [] };
  t.slice(2).forEach((r) => {
    if (r[0] === '필요') f.need.push({ code: String(r[1]), nick: r[2], side: r[3], q: r[4], why: r[5], desc: r[8] || '' });
    else if (r[0] === '매매') f.trades.push({ code: String(r[1]), nick: r[2], side: r[3], q: r[4], px: r[5], no: String(r[6]), at: r[7] });
    else if (r[0] === '보정') f.fixes.push({ code: String(r[1]), nick: r[2], side: r[3], q: r[4], px: r[5], no: String(r[6]), leg: r[7], st: r[8] });   // RC333
  });
  return f;
}
function fixEnd(day) {          // 장마감 + 12시간 = 다음 프리장 시작 (겨울 18:00·서머 17:00 KST)
  const c = closeUtcMs(day); return c == null ? null : c + 12 * 3600e3;
}
function fixOpen(f) { const e = f && fixEnd(f.day); return !!e && Date.now() < e + 20 * 60e3; }
function fixAnswered(no) {
  const rows = v1Rows(), cancelled = new Set(rows.filter((r) => r.kind === '취소').map((r) => r.id));
  const yes = rows.find((r) => r.memo === 'CC ' + no && r.kind !== '취소' && !cancelled.has(r.id));
  if (yes) return { yes: true, id: yes.id };
  return ls('soxl2.ccno.' + no) === '1' ? { no: true } : null;
}
function fixHtml(code) {
  const f = parseFix(); if (!f) return '';
  const c6 = String(code).slice(0, 6);
  const need = f.need.filter((x) => x.code.slice(0, 6) === c6), tr = f.trades.filter((x) => x.code.slice(0, 6) === c6);
  const fx = f.fixes.filter((x) => x.code.slice(0, 6) === c6);
  if (!need.length && !tr.length && !fx.length) return '';
  const open = fixOpen(f), e = fixEnd(f.day), k = e ? kstParts(e) : null, until = k ? `${k.mo}/${k.d} ${k.hh}:${k.mi}` : '다음 프리장';
  const needH = need.map((x) => `<div class="fx-need"><b>🚨 ${fx.length ? '남은 ' : ''}수동 ${esc(x.side)} ${esc(Q(x.q) || x.q + '주')}</b> <span class="dim">· 기준가 ${esc(P(f.close))}</span>
      <div class="tiny">${esc(x.why)} — ${esc(x.desc)}</div>${open ? `<div class="tiny dim">애프터장·데이장에서 ${esc(until)} 전까지</div>` : ''}</div>`).join('');
  const trH = tr.map((x) => { const a = fixAnswered(x.no);
    const btn = a && a.yes ? `<span class="t-ok">V1분으로 넣음 ✓</span> <button class="undo-b" data-act="v1-undo" data-code="${esc(c6)}" data-id="${esc(a.id)}">취소</button>`
      : a && a.no ? `<span class="dim">V1 아님</span> <button class="undo-b" data-act="cc-ask" data-no="${esc(x.no)}">다시 묻기</button>`
      : `<span class="fx-q">V1분으로 넣을까요?</span><button class="mini" data-act="cc-yes" data-code="${esc(c6)}" data-no="${esc(x.no)}" data-side="${esc(x.side)}" data-q="${esc(x.q)}" data-px="${esc(x.px)}" data-day="${esc(f.day)}">V1분으로</button><button class="mini ghost" data-act="cc-no" data-no="${esc(x.no)}">V1 아님</button>`;
    return `<div class="fx-tr"><div><span class="side ${x.side === '매수' ? 'buy' : 'sell'}">${esc(x.side)}</span> <b>${esc(Q(x.q) || x.q + '주')} @${esc(P(x.px))}</b> <span class="dim tiny">${esc(x.at)} 수동</span></div><div class="fx-b">${btn}</div></div>`; }).join('');
  const fxH = fx.map((x) => { const done = /^체결/.test(String(x.st)); return `<div class="fx-tr"><div><span class="side ${x.side === '매수' ? 'buy' : 'sell'}">${esc(x.side)}</span> <b>${esc(Q(x.q) || x.q + '주')} @${esc(P(x.px))}</b> <span class="dim tiny">V1 보정 · ${esc(x.leg)}</span></div><div class="fx-b"><span class="${done ? 't-ok' : 'dim'}">${esc(x.st)}${done ? ' · V1 장부 반영' : ''}</span></div></div>`; }).join('');
  const empty = need.length && !tr.length ? `<div class="tiny dim">${open ? '아직 수동 매매 기록 없음 · 10분마다 확인' : '그 시간 안에 수동 매매 없음'}</div>` : '';
  const allDone = !need.length && fx.length;
  return `<div class="fixbox${allDone ? ' done' : ''}"><div class="fx-h">확정 종가 ${allDone ? '보정 완료' : '주의'} · ${esc(f.day.slice(5))}</div>${fxH}${needH}${trH}${empty}${v1Msg['cc' + c6] ? `<div class="tiny ${v1Msg['cc' + c6].ok ? 'dim' : 't-bad'}">${esc(v1Msg['cc' + c6].text)}</div>` : ''}</div>`;
}
function fixTodo() {           // 오늘 탭 할 일
  const f = parseFix(); if (!f || !fixOpen(f)) return [];
  const out = [], e = fixEnd(f.day), k = e ? kstParts(e) : null, until = k ? `${k.hh}:${k.mi}` : '';
  f.need.forEach((x) => { if (!f.trades.some((t) => t.code.slice(0, 6) === x.code.slice(0, 6) && t.side === x.side))
    out.push({ k: 'bad', tag: '수동 매매', t: `${NAME(x.code)} 수동 ${x.side} ${Q(x.q) || x.q + '주'} · 기준가 ${P(f.close)}`, d: `확정 종가 대조 ${x.why} — 애프터장·데이장 ${until} 전까지` }); });
  f.trades.forEach((x) => { if (!fixAnswered(x.no)) out.push({ k: 'warn', tag: '답 필요', t: `${NAME(x.code)} 수동 ${x.side} ${Q(x.q) || x.q + '주'} @${P(x.px)} — V1분으로 넣을까요?`, d: '계좌 탭 카드에서 고르세요' }); });
  return out;
}
async function ccYes(b) {
  const c6 = b.dataset.code;
  try {
    const j = await v1Post({ code: c6, day: b.dataset.day, qty: String(b.dataset.q).replace(/[^0-9]/g, ''), price: String(b.dataset.px).replace(/[$,]/g, ''),
      memo: 'CC ' + b.dataset.no, side: b.dataset.side });
    v1Msg['cc' + c6] = j && j.ok ? { ok: true, text: '접수됨 · 2분 안에 서버가 V1 장부에 반영하고 텔레그램으로 알려요' } : { ok: false, text: '저장 못 함 (' + ((j && j.error) || '?') + ') — Apps Script 새 버전 배포가 필요할 수 있어요' };
    render(); setTimeout(() => { try { load(); } catch (x) {} }, 1500);
  } catch (x) { v1Msg['cc' + c6] = { ok: false, text: '연결이 안 됩니다' }; render(); }
}
async function v1Undo(code, id) {
  try {
    const j = await v1Post({ code, undo: id });
    v1Msg[code] = j && j.ok ? { ok: true, text: '취소 접수됨 · 2분 안에 V1 장부에 되돌려요' } : { ok: false, text: '취소 못 함 (' + ((j && j.error) || '?') + ')' };
    render(); setTimeout(() => { try { load(); } catch (x) {} }, 1500);
  } catch (x) { v1Msg[code] = { ok: false, text: '연결이 안 됩니다' }; render(); }
}
function nsPreview() {
  const f = $('nsFirst'), a = $('nsAmt'), out = $('nsPrev'), sv = document.querySelector('[data-act=ns-save]');
  if (!f || !out || !nsOpen) return null;
  const SET = parseSet(data.tabs['설정']), L = parseLive(data.tabs['현재']), S = L && L.sess;
  const first = f.value, amt = num(String(a.value || '').replace(/[$,\s]/g, ''));
  let err = '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(first)) err = '첫 매매일을 고르세요';
  else if (!isTD(first)) err = dLab(first) + '은 미국 휴장일이에요';
  else if (first < nsMinFirst(S)) err = '첫 매매일은 ' + dLab(nsMinFirst(S)) + ' 이후로 고르세요';
  else if (!(amt > 0)) err = '금액을 넣으세요';
  if (err) { out.innerHTML = '<span class="t-warn">⚠ ' + esc(err) + '</span>'; if (sv) sv.disabled = true; return null; }
  const c = nsCalc(nsOpen, first, amt, SET);
  if (c.err) { out.innerHTML = '<span class="t-bad">' + esc(c.err) + '</span>'; if (sv) sv.disabled = true; return null; }
  out.innerHTML = `첫 매매일 <b>${esc(dLab(first))}</b> · 앞 3거래일(${esc(c.warm.map(dLab).join('·'))})은 준비 줄<br>시드 <b>${esc(USD0(c.seed))}</b>` +
    (c.buy1 != null ? ` · 1회차 매수 예정 약 <b>${esc(USD0(c.buy1))}</b> (${esc(c.of)}분할 × ${esc(c.m1)}배)` : '');
  if (sv) sv.disabled = false;
  return { start: c.base, amount: String(+amt.toFixed(2)) };
}
async function nsPost(code, start, amount, undo) {
  const url = ls(LS.url), key = ls(LS.key);
  if (!url || !key) { openSetup(); return null; }
  const r = await fetch(url, { method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: key, op: 'new_start', code, start, amount, undo }) });
  return r.json();
}
const NS_ERR = { HOLDING: '보유 중이라 저장하지 않았어요', NO_ROW: "'설정' 탭에서 이 계좌 줄을 찾지 못했어요", AMOUNT: '금액 형식이 맞지 않아요',
  DATE: '날짜 형식이 맞지 않아요', RANGE: '날짜 범위를 벗어났어요', KEY: '비밀키가 맞지 않아요' };
async function nsSave(code) {
  const v = nsPreview(), m = $('nsMsg'); if (!v) return;
  if (m) m.textContent = '저장 중…';
  try {
    const j = await nsPost(code, v.start, v.amount, false);
    if (!j || !j.ok) { if (m) m.innerHTML = '<span class="t-bad">' + esc(NS_ERR[j && j.error] || ('저장 못 함 (' + ((j && j.error) || '?') + ') — Apps Script 새 버전 배포가 필요할 수 있어요')) + '</span>'; return; }
    ls('soxl2_ns_undo_' + code, JSON.stringify({ before: j.before, t: Date.now() }));
    nsMsg[code] = { ok: true, text: '저장됨 · 첫 매매일 ' + dLab(v.start) + ' · 시드 텔레그램으로 확인' };
    nsOpen = null; render(); setTimeout(() => { try { load(); } catch (x) {} }, 1500);
  } catch (x) { if (m) m.textContent = '연결이 안 됩니다 — 잠시 뒤 다시'; }
}
async function nsUndo(code) {
  let u = null; try { u = JSON.parse(ls('soxl2_ns_undo_' + code) || 'null'); } catch (e) {}
  if (!u || !u.before) return;
  try {
    const j = await nsPost(code, String(u.before[0]), String(u.before[1]).replace(/[$,\s]/g, ''), true);
    nsMsg[code] = j && j.ok ? { ok: true, text: '되돌렸어요 · ' + u.before[0] } : { ok: false, text: NS_ERR[j && j.error] || '되돌리지 못했어요' };
    if (j && j.ok) ls('soxl2_ns_undo_' + code, null);
    render(); setTimeout(() => { try { load(); } catch (x) {} }, 1500);
  } catch (x) { nsMsg[code] = { ok: false, text: '연결이 안 됩니다' }; render(); }
}
document.addEventListener('input', (ev) => { if (ev.target.id === 'nsFirst' || ev.target.id === 'nsAmt') nsPreview(); });
document.addEventListener('change', (ev) => { if (ev.target.id === 'nsFirst') nsPreview(); });
function rank(k) { return { bad: 5, warn: 4, run: 3.5, ok: 3, lock: 2, skip: 1, wait: 0 }[k] || 0; }

function pyWord(c) {
  c = String(c || '');
  if (!c || /NOT_RUN|NO_|NONE|PENDING|WAIT|SKIP/.test(c)) return '아직 비교 전';
  if (/FAIL|ERROR|TIMEOUT|UNAVAIL/.test(c)) return '비교 실패 — 다음 장마감 전에 다시 비교합니다';
  if (/DRIFT/.test(c)) return '설정이 시트와 다름';
  return '확인 중';
}
// v12.16g: ① 계좌별 파이썬 주문도 소유자별(K → O → S → C → G), 소유자마다 IBS3·TAIL 한 줄씩
function ownerOrders(tabs) {
  const by = {};
  tabs.forEach((t) => { const c = String(t.tab).replace(/SOXL$/, ''); const o = c.slice(0, 1); (by[o] = by[o] || []).push({ ...t, code: c }); });
  const owners = Object.keys(by).sort((x, y) => (OWNER_ORDER.indexOf(x) + 1 || 99) - (OWNER_ORDER.indexOf(y) + 1 || 99) || x.localeCompare(y));
  return owners.map((o) => {
    const list = by[o].sort((x, y) => (/IBS/.test(x.code) ? 0 : 1) - (/IBS/.test(y.code) ? 0 : 1));
    const real = list.some((t) => t.kind === '실계좌');
    return `<div class="card grpc own"><div class="grp-h dim tiny"><span>계좌</span><span>매수</span><span>매도</span></div>
      ${list.map((t) => `<div class="grp-r"><span>${esc(t.code)}${t.kind === '실계좌' ? '<div class="tiny t-ok">실계좌</div>' : ''}</span><b class="${NONE(t.bp) ? 'dim' : ''}">${esc(ORD(t.bq, t.bp))}</b><b class="${NONE(t.sp) ? 'dim' : ''}">${esc(ORD(t.sq, t.sp))}</b></div>`).join('')}</div>`;
  }).join('');
}
// v12.20a (RC260): 주문값 출처 — '현재' 탭 '출처' 줄(RC253). code6 → 'PYTHON'|'SHEET'
function srcMap() {
  const L = data && parseLive(data.tabs['현재']);
  const m = {};
  ((L && L.src) || []).forEach((r) => { m[r.id || (r.owner + '_' + r.kind)] = r.ok && r.src === 'PYTHON' ? 'PYTHON' : 'SHEET'; });
  // v12.26h: 출처가 파이썬이어도 '계좌결과' 상태가 모의인 계좌는 실주문 표시(🐍) 안 함 — 주문 계산 출처일 뿐, 실제 전송은 실전 계좌만
  const RS = (data && parseAcctRes(data.tabs['계좌결과']) || {}).status || {};
  Object.keys(m).forEach((c) => { if (RS[c] === '모의' || RS[c] === '조회 전용') m[c] = 'SIM'; });
  return m;
}
function liveKinds() {           // {IBS3: ['K_IBS3'], TAIL: []} — 파이썬 실주문 계좌가 있는 전략
  const m = srcMap(), out = {};
  Object.keys(m).forEach((c) => { if (m[c] === 'PYTHON') { const kk = KIND(c), k = kk === 'IBS3' || kk === 'TAIL' ? kk : /IBS3/.test(c) ? 'IBS3' : /TAIL/.test(c) ? 'TAIL' : ''; if (k) (out[k] = out[k] || []).push(c); } });
  return out;
}
const SRC_CHIP = (src) => src === 'PYTHON' ? chip('ok', '🐍 파이썬 실전') : chip('run', '📄 시트 실전');
// v12.20a (RC260): 파이썬 화면 = 계좌별 카드. K_IBS3(파이썬 실전) / K_TAIL(시트 실전 + 파이썬 모의) / 모의 계좌 / 공통 점검
function viewPy() {
  const p = parsePy(data.tabs['파이썬대조']);
  if (!p) return raw('파이썬대조');
  const W = { '정상': 'ok', '주의': 'warn', '차단': 'bad', '대기': 'wait' };
  const src = srcMap();
  const O = parseOrders(data.tabs['주문']) || { orders: [] };
  const F = parseFinal(data.tabs['최종모의']);
  const S = parseSummary(data.tabs['요약']) || {};
  const A = parseAcct(data.tabs['계좌현황']);
  const sw = 28, st = Math.min(+p.streak || 0, sw);
  const realTabs = p.tabs.filter((t) => t.kind === '실계좌').sort(byCode((t) => t.tab)), simTabs = p.tabs.filter((t) => t.kind !== '실계좌').sort(byCode((t) => t.tab));
  const code6 = (t) => String(t.tab || t).replace(/SOXL$/, '');
  const sentOf = (c) => O.orders.filter((x) => String(x.acct) === c && !EXTK(x));
  const manualOf = (c) => O.orders.filter((x) => String(x.acct) === c && EXTK(x));
  const ordLine = (list) => list.length ? list.map((x) => `${esc(x.side)} ${esc(Q(x.qty))} @${esc(P(x.px))}`).join(' · ') : '';
  const fillLine = (list) => list.filter((x) => num(x.fqty) > 0).map((x) => `${esc(x.side)} 체결 ${esc(Q(x.fqty))} @${esc(P(x.fpx))}`).join(' · ');
  const bt = F && F.btpost;
  const btChip = (c) => { if (!bt) return ''; const hit = bt.lines.some((l) => String(l).includes(c.slice(0, 6)));
    const ok = /같음/.test(bt.word), bad = /다름/.test(bt.word); return chip(ok ? 'ok' : bad ? (hit ? 'warn' : 'ok') : 'skip', '원본 ' + (ok ? '✓' : bad ? (hit ? '✗' : '✓') : String(bt.word).replace(/\s*\(.*\)\s*$/, ''))); };   // v12.20c: '해당 없음 (주문 없음)' → '해당 없음'
  // v12.30e: 확정 종가 대조 — 계좌 칩 (같음 / 판단 달랐지만 결과 같음 / 결과 달라짐)
  const CC = F && F.cc;
  const CC_OUT = { WRONG_BUY: '잘못 산 날', WRONG_SELL: '잘못 판 날', MISSED_BUY: '놓친 날', MISSED_SELL: '놓친 날', QTY: '체결 수량 다름' };
  const ccOf = (c) => (CC ? CC.items.filter((x) => String(x.alias) === c) : []);
  const ccChip = (c) => { const it = ccOf(c); if (!it.length) return '';
    const warn = it.find((x) => CC_OUT[x.out]); if (warn) return chip('warn', '확정 종가면 ' + CC_OUT[warn.out]);
    if (it.some((x) => x.dec === 'ERROR')) return chip('skip', '확정 종가 계산 못 함');
    return it.every((x) => x.dec === 'SAME') ? chip('ok', '확정 종가 ✓') : chip('skip', '확정 종가면 판단 다름 · 결과 같음'); };
  const ccRows = (c) => ccOf(c).map((x) => `<div class="r"><span>확정 종가면</span><span class="wrap">${esc(String(x.txt).replace(/^\S+ /, ''))}</span></div>`).join('');
  const stLine = (c) => { const a = A && A.accts.find((x) => String(x.code) === c); return a ? `보유 ${esc(Q(a.qty) || '0')}` : ''; };
  // 파이썬 실전 카드
  const pyCard = (c) => {
    const lv = p.live.find((x) => x.acct === c), sent = sentOf(c), fills = fillLine(sent), man = manualOf(c);
    const ok = lv ? lv.code === '정상' : sent.length > 0;
    const first = lv ? (ok ? `✅ ${esc(lv.sent)} → 접수 ${sent.length}건${lv.took ? ` (${esc(lv.took)}초)` : ''}` : `⛔ 파이썬 주문 없음 — ${esc(lv.code)}`)
      : (sent.length ? `✅ ${ordLine(sent)} → 접수 ${sent.length}건` : '아직 기록 없음 (다음 05:58 전송부터)');
    const second = lv ? `시세 ${esc(lv.quote)} · ${esc(lv.checks)}` : stLine(c);
    const chips = [lv && lv.vs !== '-' ? chip(lv.vs === '같음' ? 'ok' : 'warn', '시트가 냈을 값과 ' + lv.vs) : '', btChip(c), ccChip(c), fills ? chip('ok', fills) : (sent.length ? chip('skip', '체결 장마감 20분 뒤') : '')].filter(Boolean).join('');
    const det = lv ? `<details class="more"><summary>상세 보기 ▾</summary><div class="rows">
      <div class="r"><span>입력 · 시세 (시/고/저/현)</span><span>${esc(lv.quote)}</span></div>
      <div class="r"><span>검사</span><span>${esc(lv.checks)}</span></div>
      <div class="r"><span>보낸 주문</span><span>${esc(lv.sent)}</span></div>
      <div class="r"><span>시트가 냈을 값</span><span>${esc(lv.sheet)}${lv.vs !== '-' ? ' (' + esc(lv.vs) + ')' : ''}</span></div>
      ${bt ? `<div class="r"><span>원본 Main 06:10</span><span>${esc(bt.word)}</span></div>` : ''}
      ${ccRows(c)}
      ${man.length ? `<div class="r"><span>수동 주문</span><span>${ordLine(man)}</span></div>` : ''}</div></details>` : '';
    return `<div class="card pc pc-py"><div class="pc-h"><b>${esc(c)}</b>${SRC_CHIP('PYTHON')}<span class="tag">${esc(c.split('_')[1] || '')}</span></div>
      <div class="pc-1">${first}</div>${second ? `<div class="pc-2">${second}</div>` : ''}<div class="chips mt8">${chips}</div>${det}</div>`;
  };
  // 시트 실전 카드 (파이썬은 모의)
  const shCard = (c) => {
    const t = realTabs.find((x) => code6(x) === c) || {}, sent = sentOf(c), fills = fillLine(sent), man = manualOf(c);
    const d = p.diffRows.filter((x) => String(x.acct).startsWith(c.slice(0, 6)));
    const same = p.v2 && !d.length && p.code === 'PY_MATCH';
    const first = sent.length ? `✅ 시트: ${ordLine(sent)} → 접수 ${sent.length}건` : (t.tab ? '시트 주문 없음 (오늘)' : '아직 기록 없음');
    const second = t.tab ? `파이썬 모의: 매수 ${esc(ORD(t.bq, t.bp))} · 매도 ${esc(ORD(t.sq, t.sp))} — ${same ? '같음' : d.length ? d.length + '칸 다름' : (p.v2 ? p.word : '비교 전')}` : '';
    const chips = [t.tab ? chip(same ? 'ok' : d.length ? 'warn' : 'skip', same ? `파이썬 = 시트 · 연속 ${p.streak || 0}일` : d.length ? `파이썬 ≠ 시트 ${d.length}칸` : '비교 전') : '', btChip(c), ccChip(c), fills ? chip('ok', fills) : ''].filter(Boolean).join('');
    const det = `<details class="more"><summary>상세 보기 ▾</summary><div class="rows">
      ${d.length ? d.map((x) => `<div class="r"><span>${esc(x.side)} ${esc(x.what)}</span><span>시트 ${esc((x.what === '가격' ? P : Q)(x.sheet) || '빈칸')} / 파이썬 <b class="t-warn">${esc((x.what === '가격' ? P : Q)(x.py) || '빈칸')}</b></span></div>`).join('') : '<div class="r"><span class="dim">다른 칸 없음</span><span></span></div>'}
      ${ccRows(c)}
      ${p.src ? `<div class="r"><span>계산 기준</span><span>${esc(p.src)} · ${esc(p.today || '')}</span></div>` : ''}
      ${man.length ? `<div class="r"><span>수동 주문</span><span>${ordLine(man)}</span></div>` : ''}</div></details>`;
    return `<div class="card pc pc-sh"><div class="pc-h"><b>${esc(c)}</b>${SRC_CHIP('SHEET')}<span class="tag">${esc(c.split('_')[1] || '')}</span><span class="tag">파이썬 모의</span></div>
      <div class="pc-1">${first}</div>${second ? `<div class="pc-2">${second}</div>` : ''}<div class="chips mt8">${chips}</div>
      <div class="gauge thin"><i class="w${Math.min(100, Math.round(st / sw * 20) * 5) || 0}"></i></div><div class="dim tiny">전환 기준 ${sw}일 중 ${esc(p.streak || 0)}일 · ⚙ 설정에서 파이썬으로 전환</div>${det}</div>`;
  };
  const simCard = (t) => { const c = code6(t); const rest = String(t.hold || '');
    const none = NONE(t.bp) && NONE(t.sp);
    return `<div class="card pc pc-sim"><div class="pc-h"><b>${esc(c)}</b>${chip('skip', none && /시드 0|0주/.test(rest) ? '쉬는 중' : '모의')}</div>
      <div class="pc-1 small">${none ? '<span class="dim">주문 없음</span>' : `매수 ${esc(ORD(t.bq, t.bp))} · 매도 ${esc(ORD(t.sq, t.sp))}`}</div></div>`; };
  const nSent = O.orders.filter((x) => !EXTK(x)).length;
  const worst = p.v2 ? (W[p.word] || 'wait') : kind(p.code);
  const hero = `<div class="card hero c-${worst}"><div class="state"><span class="dot"></span>${esc(S.day ? MD(S.day) + ' · ' : '')}실주문 ${nSent}건${p.v2 ? ' · 대조 ' + esc(p.word) : ''}</div>
    <div class="when">${esc(p.text || '')}</div>
    <div class="chips mt8">${Object.keys(src).filter((c) => src[c] !== 'SIM').sort(byCode((c) => c)).map((c) => src[c] === 'PYTHON' ? chip('ok', '🐍 ' + c + ' 파이썬 실전') : chip('run', '📄 ' + c + ' 시트 실전')).join('')}${simTabs.length ? chip('skip', simTabs.length + '개 모의') : ''}</div></div>`;
  const pyAccts = realTabs.map(code6).filter((c) => src[c] === 'PYTHON');
  const shAccts = realTabs.map(code6).filter((c) => src[c] !== 'PYTHON' && src[c] !== 'SIM');
  Object.keys(src).forEach((c) => { if (src[c] !== 'SIM' && !realTabs.some((t) => code6(t) === c)) (src[c] === 'PYTHON' ? pyAccts : shAccts).push(c); });
  pyAccts.sort(byCode((c) => c)); shAccts.sort(byCode((c) => c));
  const CK = { '①': '시트 계산', '②': '시세', '③': '파이썬 단독' };
  const ccCard = () => { if (!CC) return '';
    const k = CC.kind === '정상' ? 'ok' : CC.kind === '해당 없음' || CC.kind === '대기' ? 'skip' : 'warn';
    return `<div class="card pc"><div class="r ck ck2"><span>확정 종가로 계산했다면 <div class="dim tiny wrap">실제 주문은 T-65 시세로 계산 · 장마감 뒤 공식 일봉으로 한 번 더 계산해 비교 (기록만)</div></span><span>${chip(k, CC.word)}</span></div>
      ${CC.bar ? `<div class="dim tiny mt8">공식 일봉 ${esc(CC.bar)}</div>` : ''}${CC.why ? `<div class="tiny t-warn">${esc(CC.why)}</div>` : ''}
      ${CC.items.filter((x) => x.dec !== 'SAME').map((x) => `<div class="tiny wrap ${CC_OUT[x.out] ? 't-warn' : 'dim'}">${esc(x.txt)}</div>`).join('')}
      ${CC.tally ? `<div class="dim tiny mt8 wrap">누적 ${esc(CC.tally)}</div>` : ''}</div>`; };
  const common = `<div class="sec">공통 점검</div><div class="card pc"><div class="chips">${p.checks.map((c) => chip(W[c.word] || 'wait', (CK[String(c.name).slice(0, 1)] || c.name) + ' ' + (c.word === '정상' ? '✓' : c.word))).join('')}${bt ? chip(/같음/.test(bt.word) ? 'ok' : /다름|실패/.test(bt.word) ? 'warn' : 'skip', '원본 ' + bt.word) : ''}</div>
    <details class="more"><summary>상세 보기 ▾</summary><div class="rows">${p.checks.map((c) => `<div class="r"><span>${esc(c.name)}</span><span>${esc(c.text)}</span></div>`).join('')}
    ${bt ? bt.lines.map((l) => `<div class="r"><span class="dim tiny">${esc(l)}</span><span></span></div>`).join('') : ''}</div></details></div>${ccCard()}`;
  const secPy = pyAccts.length ? `<div class="sec">파이썬 실전<span class="dim small">눌러서 상세</span></div>${pyAccts.map(pyCard).join('')}` : '';
  const secSh = shAccts.length ? `<div class="sec">${pyAccts.length ? '시트 실전' : '실전 계좌'}<span class="dim small">파이썬은 모의</span></div>${shAccts.map(shCard).join('')}` : '';
  const secSim = simTabs.length ? `<div class="sec">모의 계좌<span class="dim small">앱키 없음 · 파이썬 계산만</span></div>${simTabs.map(simCard).join('')}` : '';
  // 폰(세로): 파이썬 실전 → 시트 실전 → 모의 → 공통 / 폴드(두 열): 왼쪽 파이썬 실전·모의, 오른쪽 시트 실전·공통
  return hero + `<div class="cols eq"><div>${secPy || secSh}</div><div>${secPy ? secSh : ''}</div></div><div class="cols eq"><div>${secSim}</div><div>${common}</div></div>`;
}
function finalView() {
  const f = parseFinal(data.tabs['최종모의']);
  if (!f) return { main: '', post: '', tot: '' };
  const head = `<div class="sec">최종 구조 모의 <span class="dim">T-67·T-65 시세 → T-63 전송 가정</span></div>`;
  if (!f.times.length && !f.total.length) return { main: head + `<div class="card empty">${esc(f.empty || '기록 없음')}</div>`, post: postView(f.post), tot: '' };
  const dupRow = f.dup ? `<div class="sub-h">사전점검</div><div class="card rows pre-c"><div class="r ck ck2"><span>T-72 전송 전 중복 확인
      <div class="dim tiny wrap">계좌마다 메리츠 당일 주문을 조회해 이미 걸린 SOXL 주문·예약이 있으면 그 계좌는 보내지 않음</div>
      <div class="dim tiny wrap">${esc(f.dup.what)}${f.dup.took ? ' · ' + esc(f.dup.took) + '초' : ''} · 지금은 시트 주문이 먼저 나간 뒤라 걸린 시간만 잼</div></span>
      <span>${chip(f.dup.st === '정상' ? 'ok' : 'warn', f.dup.st)}</span></div></div>` : '';
  const t = f.times.length ? `${dupRow}<div class="sub-h">시세 ${f.times.length}번 → 계산 → T-63 전송 가정</div><div class="card rows">${f.times.map((x) => { const fail = x.st !== '정상';
      const k = f.ohlc[x.at], ohlc = k && k.o !== '-' ? `<div class="ohlc"><span>시 <b>${esc(P(k.o))}</b></span><span>고 <b>${esc(P(k.h))}</b></span><span>저 <b>${esc(P(k.l))}</b></span><span>종 <b>${esc(P(k.c))}</b></span></div>${k.moved ? movedLine(k.moved) : ''}` : '';
      return `<div class="r ck ck2"><span>${esc(x.at)} ${fail ? '시세 못 받음' : '시세 ' + esc(P(x.px))}${ohlc}<div class="dim tiny wrap">${fail ? esc(({ MISSED_TIME: '시각을 놓침 (앞 시점 계산이 늦음)', QUOTE_FAILED: '시세 받기 실패', COMPUTE_FAILED: '계산 실패', NOT_FINISHED: '끝나지 않음' })[x.px] || x.px) : (x.q === '' ? `계산 ${esc(x.c)}초 · 실시간 시각 기록 없음` : `받기 ${esc(x.q)}초 · 계산 ${esc(x.c)}초`)}</div></span>
      <span>${fail ? chip('warn', '실패') : x.margin === '' ? chip('skip', '나중 채움') : x.ok === '예' ? chip('ok', '여유 ' + sec2(x.margin) + '초') : chip('bad', '늦음 ' + sec2(x.margin) + '초')}</span></div>`; }).join('')}

      <div class="r"><span class="dim tiny">공식 종가 ${esc(f.close || '-')}</span></div></div>` : '';
  const nDiff = f.vs.filter((v) => !(v.sp === v.rp && v.sq === v.rq)).length;
  const vs = f.vs.length ? `<details class="card more2 vsd"><summary>모의 vs 실제 주문 ${f.vs.length}줄 · 다름 ${nDiff} <span class="caret">▾</span></summary><div class="diff fin mt8"><div class="dim">계좌 · 시점</div><div class="dim">모의</div><div class="dim">실제</div>${
    f.vs.map((v) => { const same = v.sp === v.rp && v.sq === v.rq;
      return `<div>${esc(v.who)} ${esc(v.side)}</div><div class="${same ? '' : 't-warn'}">${esc(ORD(v.sq, v.sp))}${!NONE(v.sf) ? `<div class="dim tiny">체결 ${esc(v.sf)}</div>` : ''}</div><div>${esc(ORD(v.rq, v.rp))}${!NONE(v.rf) ? `<div class="dim tiny">체결 ${esc(v.rf)}</div>` : ''}</div>`; }).join('')}</div></details>` : '';
  const tot = f.total.length ? `<div class="card rows">${f.total.map((x) => `<div class="r"><span>${esc(x.at)} <span class="dim tiny">${esc(x.days)}일</span>
      <div class="dim tiny">여유 최소 ${esc(x.min === '' ? '-' : x.min)}초 · 중간 ${esc(x.med === '' ? '-' : x.med)}초 · 실패 ${esc(x.fail)}</div></span>
      <span class="tot-r"><b>${esc(x.ready)}/${esc(x.days)}</b> 제때<div class="dim tiny">다른 주문 ${esc(x.diff)}</div><div class="dim tiny">판단 다름 ${esc(x.flip)}</div></span></div>`).join('')}</div>` : '';
  const cmp = f.cmp ? cmpView(f.cmp) : vs;
  return { main: head + t + cmp, post: postView(f.post), tot: tot ? '<div class="sec">최종 모의 누적</div>' + tot : '' };
}
// v12.16n(RC193): 실제 주문과 비교 — 실계좌만, 시점(T-67/T-65)별로 나눠서, 다르면 이유 한 줄
function cmpView(c) {
  const nRows = c.rows.length, nDiff = c.rows.filter((r) => r.word !== '같음').length, bad = c.valid.filter((v) => v.st !== '정상').length;
  const block = (v) => {
    const rows = c.rows.filter((r) => r.at === v.at);
    const head = `<div class="cmp-h"><b>${esc(v.at)} 시세로 계산</b>${chip(v.st === '정상' ? 'ok' : 'bad', v.st)}</div>`;
    if (v.st !== '정상') return `<div class="cmp-b">${head}<div class="tiny t-bad wrap">${esc(v.why)}</div><div class="dim tiny">이 시점은 비교에서 뺌</div></div>`;
    if (!rows.length) return `<div class="cmp-b">${head}<div class="dim tiny">비교할 실계좌 주문 없음</div></div>`;
    return `<div class="cmp-b">${head}${rows.map((r) => `<div class="cmp-r"><div class="cmp-t"><span class="own-code">${esc(r.who)}</span><span class="dim">${esc(r.side)}</span>${chip(r.word === '같음' ? 'ok' : 'warn', r.word)}</div>
      <div class="cmp-v"><span>모의 <b>${esc(r.sim)}</b></span><span>실제 <b>${esc(r.real)}</b></span></div>
      ${r.why ? `<div class="tiny t-warn wrap">${esc(r.why)}</div>` : ''}</div>`).join('')}</div>`;
  };
  return `<details class="card more2 vsd"><summary>실제 주문과 비교 <span class="dim">실계좌 ${nRows}줄 · 다름 ${nDiff}${bad ? ` · 믿을 수 없는 시점 ${bad}` : ''}</span> <span class="caret">▾</span></summary>
    ${c.valid.map(block).join('')}
    ${c.excl ? `<div class="dim tiny mt8">비교 제외 (실제 주문 없는 계좌): ${esc(c.excl)}</div>` : ''}</details>`;
}
function postView(p) {
  if (!p) return '';
  const head = `<div class="sec">사후 대조</div><div class="sec-sub dim small">D:G 갱신 뒤 · 사본 시트(같은 T-67 시세) vs 파이썬</div>`;
  if (!p.res) return head + `<div class="card empty">${esc(p.empty || '기록 없음')}</div>`;
  const kk = (st) => (st === '정상' ? 'ok' : st === '차단' ? 'bad' : 'warn');
  const short = (w, st) => (w && String(w).length <= 7 ? w : st);       // 칩은 짧게, 긴 설명은 아래 줄로
  const longW = (w) => (w && String(w).length > 7 ? `<div class="tiny wrap t-${kk(p.res.st) === 'ok' ? 'ok' : 'warn'}">${esc(w)}</div>` : '');
  const rows = `<div class="r ck ck2"><span>시트 계산 vs 파이썬${longW(p.res.what)}<div class="dim tiny wrap">${esc([p.res.n, p.res.w, p.res.drift].filter(Boolean).join(' · '))}</div></span><span>${chip(kk(p.res.st), short(p.res.what, p.res.st))}</span></div>`
    + (p.sett ? `<div class="r ck ck2"><span>설정 탭 vs 원본 설정</span><span>${chip(kk(p.sett.st), p.sett.what)}</span></div>` : '')
    + (p.tot ? `<div class="r"><span class="dim tiny">최근 30회 · ${esc(p.tot.ok)} · ${esc(p.tot.fail)}</span></div>` : '');
  const d = p.diffs.length ? `<div class="card"><div class="diff fin"><div class="dim">계좌 · 항목</div><div class="dim">왼쪽</div><div class="dim">오른쪽</div>${
    p.diffs.map((x) => `<div>${esc(x.who)} ${esc(x.side)} ${esc(x.what)}<div class="dim tiny">${esc(x.kind)}</div></div><div class="t-warn">${esc(x.l)}</div><div>${esc(x.r)}</div>`).join('')}</div></div>` : '';
  const pk = (w) => (/^같음/.test(w) ? 'ok' : 'warn');
  // v12.16j: 모두 같으면 한 줄, 다른 계좌만 펼침
  const bad = p.procTabs.filter((t) => !/^같음/.test(t.word)), good = p.procTabs.length - bad.length;
  const procSum = !p.procTabs.length ? '' : !bad.length
    ? `<div class="r"><span class="dim tiny">${p.procTabs.length}개 계좌 모두 7단계 같음 (시세·지표·전날·예정금·매수가·매도가·결과)</span></div>`
    : bad.map((t) => `<div class="r ck"><span>${esc(t.tab)}<div class="dim tiny wrap">${esc(t.marks)}${t.extra ? ' · ' + esc(t.extra) : ''}</div></span><span>${chip(pk(t.word), t.word)}</span></div>`).join('')
      + (good ? `<div class="r"><span class="dim tiny">나머지 ${good}개 계좌는 7단계 모두 같음</span></div>` : '');
  const proc = p.proc ? `<div class="card rows"><div class="r ck ck2"><span>가격 과정 단계별 <div class="dim tiny">사본 전략 탭 그날·전날 행 vs 파이썬 T-67</div></span><span>${chip(kk(p.proc.st), p.proc.what)}</span></div>
    ${procSum}</div>` : '';
  const pd = p.procDiffs.length ? `<div class="card"><div class="diff fin"><div class="dim">계좌 · 단계 · 칸</div><div class="dim">사본</div><div class="dim">파이썬</div>${
    p.procDiffs.map((x) => `<div>${esc(x.tab)} ${esc(x.step)}<div class="dim tiny">${esc(x.col)} · ${esc(x.row)}</div></div><div class="t-warn">${esc(x.sheet)}</div><div>${esc(x.py)}</div>`).join('')}</div></div>` : '';
  return head + `<div class="card rows">${rows}</div>` + d + proc + pd;
}

function calendar(h) {
  const by = {}; h.forEach((r) => { by[r.day] = r; });
  const months = [...new Set(h.map((r) => r.day.slice(0, 7)))].sort().reverse().slice(0, 2);
  return months.map((ym) => {
    const [y, m] = ym.split('-').map(Number); const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let cells = '', first = true;
    for (let d = 1; d <= last; d++) {
      const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); if (wd === 0 || wd === 6) continue;
      if (first) { cells += '<span class="cal-e"></span>'.repeat(wd - 1); first = false; }
      const key = `${ym}-${String(d).padStart(2, '0')}`, r = by[key];
      const k = r ? (OVERALL[r.overall] || [K(r.overall)])[0] : 'none';
      cells += `<span class="cal-d s-${k}" title="${esc(key)} ${esc(r ? r.overall : '기록 없음')}">${d}</span>`;
    }
    return `<div class="cal-m">${y}년 ${m}월</div><div class="cal"><b>월</b><b>화</b><b>수</b><b>목</b><b>금</b>${cells}</div>`;
  }).join('');
}
// v12.25i (RC300): 계좌 → 소유자·전략·이름은 '설정' 탭에서 (ID 모양으로 추측하지 않음, 없을 때만 옛 방식)
var _setMemo = { src: null, st: null };   // var: render() can run before this line
function setAcct(code) {
  const rows = data && data.tabs ? data.tabs['설정'] : null;
  if (_setMemo.src !== rows) _setMemo = { src: rows, st: parseSet(rows) };
  const st = _setMemo.st, c = String(code || '').trim().toUpperCase();
  if (!st || !c) return null;
  return st.acct.find((a) => String(a.code).toUpperCase() === c) || st.acct.find((a) => c.startsWith(String(a.code).toUpperCase() + '_'))
    || st.acct.find((a) => String(a.code).toUpperCase().slice(0, 6) === c.slice(0, 6)) || null;
}
function OWN(code) { const a = setAcct(code); return (a && a.owner) || String(code || '').trim().slice(0, 1).toUpperCase() || '?'; }
function KIND(code) { const a = setAcct(code); const k = a && String(a.kind || '').trim().toUpperCase(); return k === 'IBS3' || k === 'TAIL' ? k : String(code || '').slice(2, 6); }
// v12.25t: 서버 줄의 소유자 맞추기 — 줄 끝 'id:<계좌 ID>'(RC305)가 있으면 그 계좌의 지금 소유자,
// 없으면 옛 소유자(ID 첫 글자)를 그 글자로 시작하는 계좌들의 지금 소유자로 (앱에서 소유자를 바꾼 직후에도 계좌가 보이게)
function RID(r) { const x = (r || []).find((c) => typeof c === 'string' && c.startsWith('id:')); return x ? x.slice(3) : ''; }
function FIXOWN(owner, id) {
  const o = String(owner || ''), rows = data && data.tabs ? data.tabs['설정'] : null;
  if (_setMemo.src !== rows) _setMemo = { src: rows, st: parseSet(rows) };
  const st = _setMemo.st; if (!st) return o;
  if (id) { const a = st.acct.find((x) => String(x.code) === id); if (a) return OWN(a.code); }
  if (st.acct.some((x) => OWN(x.code) === o)) return o;
  const set = [...new Set(st.acct.filter((x) => String(x.code).slice(0, 1).toUpperCase() === o).map((x) => OWN(x.code)))];
  return set.length === 1 ? set[0] : o;
}
function ROWIS(r, code) {   // 서버 줄 r({owner, kind, id})이 이 계좌 것인가
  const c = String(code || ''), a = setAcct(c), id = a ? String(a.code) : c;
  return r.id ? r.id === id : (r.owner === OWN(c) && KIND(c).startsWith(String(r.kind).slice(0, 4)));
}
function NAME(code) { const a = setAcct(code); return (a && String(a.name || '').trim()) || String(code || ''); }
// RC181: ⚙ 화면 = 대시보드 '설정' 탭(입력, 금액 칸은 Apps Script가 비워서 보냄) + '전략설정' 탭의 원본 대조 결과
function parseSet(rows) {
  if (!rows || !rows.length || !/^SOXL V1 설정/.test(String((rows[0] || [])[0] || ''))) return null;
  const o = { acct: [], items: [], mult: [], exc: [] };
  const T = { '① 계좌': 'acct', '② 전략 조건': 'cond', '③ 분할 배수': 'mult', '④ 계좌별 예외': 'exc' };
  let cur = null, head = false;
  rows.forEach((r) => {
    const a = String(r[0] || '').trim();
    if (T[a]) { cur = T[a]; head = false; return; }
    if (!cur) return;
    if (!head) { head = true; return; }
    if (blank(r)) { if (cur !== 'exc') cur = null; return; }
    if (cur === 'acct' && a) o.acct.push({ code: a, kind: r[1], use: r[2], start: r[3], bal: r[4], rate: r[5], init: r[6], name: r[7] || '', owner: String(r[8] || '').trim() });   // RC300: I = 소유자
    if (cur === 'cond') o.items.push({ g: r[0], label: r[1], cell: r[2], ib: r[3], ta: r[4] });
    if (cur === 'mult') o.mult.push({ n: r[0], ib: r[1], ta: r[2] });
    if (cur === 'exc' && (a || r[1])) o.exc.push({ code: a, cell: r[1], v: r[2], memo: r[3] });
  });
  return o;
}
function parseCheck(rows) {
  const o = { state: '', day: '', n: 0, diffs: [], probs: [], tabs: [], drift: [], driftN: 0, hidden: '', used: '', updated: '' };
  if (!rows || !rows.length) return o;
  o.updated = (rows[0] || [])[7] || '';
  rows.forEach((r) => {
    if (r[0] === '설정 탭 대조') { o.state = r[1]; o.day = r[3]; o.n = num(r[5]) || 0; }
    if (r[0] === '대조 기준' && /백테스트/.test(String(r[1] || ''))) o.ref = true;   // v12.28b (RC319): 원본 대신 백테스트파일과 대조
    if (r[0] === '대조') o.diffs.push({ where: r[1], what: r[2], label: r[3], tab: r[4], sheet: r[5] });
    if (r[0] === '입력 오류') o.probs.push({ where: r[1], what: r[2], label: r[3], code: r[4] });
    if (r[0] === '오늘 쓴 설정') { o.used = r[3]; o.driftN = num(r[5]) || 0; }
  });
  sections(rows.slice(2)).forEach((sec) => {
    const h = sec[0];
    if (h[0] === '계좌별 탭' && h[1] === '종류') sec.slice(1).forEach((r) => o.tabs.push({ name: r[1], start: r[2], diff: r[3] }));
    if (h[0] === '전날과 바뀐 곳') sec.slice(1).forEach((r) => { if (r[2]) o.drift.push({ tab: r[1], cell: r[2], before: r[3], after: r[4] }); else if (r[1]) o.hidden = r[1]; });
  });
  return o;
}
// RC214: ② 전략 조건·③ 분할 배수를 앱에서 바꾸기 → Apps Script(set_cond / set_mult)가 '설정' 탭 한 칸만 씀
const COND_FMT = { X3: 'pct', X4: 'pct', X5: 'pct', AB3: 'pct', AB4: 'pct', AB5: 'pct', Y3: 'num', Y4: 'num', AC3: 'split',
  I5: 'onoff', S5: 'pct', T5: 'pct', V5: 'pct', M3: 'pct', N3: 'pct', M4: 'pct', N4: 'pct', N5: 'pct',
  AD3: 'pct', AD4: 'pct', AD5: 'pct', AE3: 'pct', AE4: 'pct', AF3: 'days', J5: 'days', M5: 'days' };   // v12.23e: 수수료(V1)는 입력 칸 아님(메리츠가 정함)
const FMT_HINT = { pct: '퍼센트 (예: 6.5 → 6.5%)', num: '숫자 0~100', split: '분할수 1~30', days: '일수 1~250 (정수)', mult: '배수 0~10 (소수 둘째까지)' };
const setPending = {};
let setEdit = null;
function editValue(fmt, raw) {
  const v = String(raw || '').trim();
  if (fmt === 'onoff') return v === '켜짐' || v === '꺼짐' ? v : null;
  if (fmt === 'pct') { const x = v.replace(/%$/, ''); return /^-?\d{1,4}(\.\d{1,4})?$/.test(x) && Math.abs(+x) <= 1000 ? x + '%' : null; }
  if (fmt === 'mult') return /^\d{1,2}(\.\d{1,2})?$/.test(v) && +v <= 10 ? v : null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) return null;
  if (fmt === 'num') return +v <= 100 ? v : null;
  if (fmt === 'split') return +v >= 1 && +v <= 30 ? v : null;
  if (fmt === 'days') return /^\d+$/.test(v) && +v >= 1 && +v <= 250 ? v : null;
  return null;
}
function setEditor() {
  const e = setEdit; if (!e) return '';
  const cur = String(e.v || '');
  const input = e.fmt === 'onoff'
    ? `<div class="edon"><button class="mini${cur === '켜짐' ? '' : ' ghost'}" data-act="ed-on" data-val="켜짐">켜짐</button><button class="mini${cur === '꺼짐' ? '' : ' ghost'}" data-act="ed-on" data-val="꺼짐">꺼짐</button></div>`
    : `<div class="btedit"><input id="edVal" inputmode="decimal" value="${esc(e.fmt === 'pct' ? cur.replace(/%$/, '') : cur)}">${e.fmt === 'pct' ? '<span>%</span>' : e.fmt === 'mult' ? '<span>배</span>' : ''}
       <button class="mini" data-act="ed-save">저장</button><button class="mini ghost" data-act="ed-x">취소</button></div>`;
  // v12.18za (RC226): 보유 중에 조건을 바꾸면 장부가 시작일부터 다시 계산돼 실제와 어긋남(12-17 J5·S5 변경 → K_I 388주 vs 장부 280주)
  const A = parseAcct(data.tabs['계좌현황']);
  const holders = A ? A.accts.filter((x) => String(x.code).toUpperCase().includes(e.kind) && (num(String(x.qty || '').replace(/[^0-9.]/g, '')) || 0) > 0) : [];
  const hw = holders.length ? `<div class="small t-warn mt8">⚠ 지금 ${esc(e.kind)} 보유 중: ${holders.map((x) => esc(x.code) + ' ' + esc(x.qty)).join(', ')}<br>보유 중에 바꾸면 장부가 시작일부터 다시 계산돼 실제와 어긋나요. 매도로 0주가 된 날 바꾸고 같은 날 '새로 시작'을 권장해요.</div>` : '';
  // v12.20a (RC260): 파이썬 실주문 계좌가 쓰는 전략이면 실주문 경고 + 확인 체크를 해야 저장
  const lk = liveKinds()[e.kind] || [];
  const nextPre = (() => { const S = parseSummary(data.tabs['요약']); return S && S.next ? S.next : '05:58'; })();
  const lw = lk.length ? `<div class="edwarn"><b>⚠️ 실주문에 적용됩니다</b> — ${lk.map(esc).join(', ')} (파이썬 실주문)<br>적용: 다음 사전점검 <b>${esc(nextPre)}</b>부터 · 장부가 시작일부터 다시 계산됨 → 보유 중이면 실제와 어긋남${holders.length ? '' : ' (지금 보유 0주 ✓)'}</div>
    <label class="edack"><input type="checkbox" id="edAck"> 실주문에 적용되는 것을 확인했습니다</label>` : `<div class="dim tiny mt8">📄 ${esc(e.kind)}은 지금 시트가 주문 — 이 값은 파이썬 참고 계산·백테스트에만 쓰임 (원본과 달라지면 대조 '다름', 경보 아님)</div>`;
  return `<div class="card edcard${lk.length ? ' live' : ''}"><div class="edh"><b>${esc(e.kind)}</b> · ${esc(e.label)} <span class="c">${esc(e.cell || e.n + '회')}</span>${lk.length ? chip('ok', '실주문 적용') : chip('run', '참고')}</div>
    <div class="dim tiny">지금 ${esc(cur || '빈칸')} · ${esc(FMT_HINT[e.fmt] || '')}</div>${hw}${lw}${input}
    ${e.fmt === 'onoff' ? '<div class="btedit"><button class="mini ghost" data-act="ed-x">취소</button></div>' : ''}<div id="edMsg" class="dim tiny"></div>
    ${lk.length ? '<div class="dim tiny">저장하면 설정 탭에 한 칸 쓰이고, 다음 장마감 전 파이썬 계산부터 적용돼요 · 텔레그램 ⚙ 한 줄 · 원본도 같은 값으로 맞춰 주세요</div>' : ''}</div>`;
}
async function setSave(value) {
  const e = setEdit, msg = $('edMsg'); if (!e) return;
  const v = editValue(e.fmt, value);
  if (v === null) { if (msg) msg.innerHTML = '<span class="t-warn">⚠ 형식이 맞지 않아요 — ' + esc(FMT_HINT[e.fmt] || '') + '</span>'; return; }
  if ((liveKinds()[e.kind] || []).length && !($('edAck') && $('edAck').checked)) { if (msg) msg.innerHTML = '<span class="t-warn">⚠ 실주문에 적용되는 값입니다 — 확인 체크 뒤 저장하세요</span>'; return; }
  if (v === String(e.v || '').trim()) { setEdit = null; render(); return; }
  const url = ls(LS.url), key = ls(LS.key);
  if (!url || !key) { openSetup(); return; }
  if (msg) msg.textContent = '저장 중…';
  const body = e.cell ? { k: key, op: 'set_cond', kind: e.kind, cell: e.cell, value: v } : { k: key, op: 'set_mult', kind: e.kind, n: +e.n, value: v };
  try {
    const r = await fetch(url, { method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!j.ok) { if (msg) msg.textContent = { VALUE: '값 형식이 맞지 않습니다', NO_ROW: "'설정' 탭에서 그 줄을 찾지 못했습니다", NO_BLOCK: "'설정' 탭 블록을 찾지 못했습니다",
      IBS3_ONLY: 'IBS3에만 있는 칸입니다', KEY: '비밀키가 맞지 않습니다' }[j.error] || ('저장 못 함 (' + (j.error || '?') + ') — Apps Script 새 버전 배포가 필요할 수 있습니다'); return; }
    setPending[(e.cell ? 'c:' : 'm:') + e.kind + ':' + (e.cell || e.n)] = j.saved || v;
    setEdit = null; render();
    setTimeout(() => { try { load(); } catch (x) {} }, 1500);
  } catch (x) { if (msg) msg.textContent = '연결이 안 됩니다 — 잠시 뒤 다시'; }
}
// v12.19k (RC253): 계좌별 주문값 출처(시트/파이썬) 보기 + 바꾸기. 요청은 Apps Script → '주문출처' 탭 → 서버가 2분 안에 적용(다음 사전점검부터).
const srcMsg = {};
function orderSourceCard() {
  return '';   // v12.25w (RC306, 운용자 12-25 22:55): 주문값은 항상 파이썬 — '시트로' 바꾸는 카드 없앰
  const L = data && parseLive(data.tabs['현재']);
  const rows = (L && L.src) || [];
  if (!rows.length) return '';
  const code6 = (r) => r.owner + '_' + r.kind;
  const body = rows.map((r) => {
    const c = code6(r), py = r.src === 'PYTHON';
    const m = srcMsg[c] ? `<div class="tiny ${srcMsg[c].ok ? 'dim' : 't-bad'}">${esc(srcMsg[c].text)}</div>` : '';
    const btn = r.ok ? `<button class="mini ${py ? 'ghost' : ''}" data-act="src-set" data-code="${esc(c)}" data-src="${py ? 'SHEET' : 'PYTHON'}">${py ? '시트로' : '파이썬으로'}</button>` : '<span class="tiny dim">서버 승인 필요</span>';
    return `<div class="r"><span>${esc(c)} <b class="${py ? 't-ok' : ''}">${py ? '파이썬' : '시트'}</b><div class="dim tiny">${esc(r.when || '')}${r.ok ? '' : ' · 서버 설정에 승인 문구가 없어 전부 시트'}</div>${m}</span>${btn}</div>`;
  }).join('');
  return `<div class="sec">주문값 출처 <span class="dim">(바꾸면 다음 사전점검부터)</span></div><div class="card rows">${body}
    <div class="tiny dim" style="padding:6px 0 2px">시트 = 원본 ORDER_LOC 값으로 주문 · 파이썬 = 엔진 계산값으로 주문(관문은 시트 그대로). 파이썬이 실패하면 그 계좌 주문 없음 + 경보.</div></div>`;
}
async function srcSet(code, src) {
  if (src === 'PYTHON' && !confirm(code + ' 주문값을 파이썬 계산으로 바꿉니다.\n다음 사전점검(05:58)부터 실제 주문에 쓰입니다. 계속할까요?')) return;
  srcMsg[code] = { ok: true, text: '요청 중…' }; render();
  try {
    const j = await v1Post({ op: 'order_source', code, source: src });
    srcMsg[code] = j && j.ok ? { ok: true, text: '접수됨 · 2분 안에 서버가 적용하고 텔레그램으로 알려요' } : { ok: false, text: '요청 못 함 (' + ((j && j.error) || '?') + ') — Apps Script 새 버전 배포가 필요할 수 있어요' };
  } catch (x) { srcMsg[code] = { ok: false, text: '연결이 안 됩니다' }; }
  render(); setTimeout(() => { try { load(); } catch (x) {} }, 90000);
}
function viewSet(part) {
  const st = parseSet(data.tabs['설정']);
  const ck = parseCheck(data.tabs['전략설정']);
  if (!st) return `<div class="empty">'설정' 탭을 아직 받지 못했습니다<br><br><span class="dim">대시보드 Apps Script를 새 판으로 다시 배포하면 나옵니다</span></div>`;
  const kindOf = {}; st.acct.forEach((a) => { kindOf[a.code] = a.kind; });
  const diffAt = (where, what) => ck.diffs.find((d) => d.where === where && d.what === what);
  const kindDiff = (kind, cell) => ck.diffs.filter((d) => d.what === cell && (kindOf[d.where] === kind || d.where === kind));
  const mark = (d) => d ? `<span class="t-bad"> ✗</span>` : (ck.state ? `<span class="t-ok"> ✓</span>` : '');
  const sk = /같음/.test(ck.state) ? 'ok' : /다름/.test(ck.state) ? 'warn' : 'none';
  // v12.20a (RC260): 전략별 상태 — 파이썬 실주문 전략은 백테스트파일(기준 자료)과, 시트 주문 전략은 원본과 대조
  const LK = liveKinds(), SRCM = srcMap(), anyLive = Object.keys(LK).length > 0;
  const B = parseBt(data.tabs['백테스트']);
  const btDiff = (k) => B ? B.changes.filter((c) => c.kind === k && !(/^배수 /.test(c.key) && /^\(?빈칸\)?$/.test(c.a.trim()) && /^1(\.0+)?$/.test(c.b.trim()))).length : null;
  const origDiff = (k) => ck.diffs.filter((d) => (kindOf[d.where] === k || d.where === k) && COND_FMT[d.what]).length;
  const kindChip = (k) => { const live = !!LK[k];
    if (live && NOORIG()) return chip('ok', `🐍 ${k} · 실주문 적용`);
    if (live) { const n = btDiff(k); return chip(n ? 'warn' : n === 0 ? 'ok' : 'skip', `🐍 ${k} · 실주문 적용 · 백테스트${n ? ' ' + n + '곳 다름' : n === 0 ? '과 같음 ✓' : ' ?'}`); }
    const n = ck.state ? origDiff(k) : null; return chip(n ? 'warn' : n === 0 ? 'run' : 'skip', `📄 ${k} · 참고(시트 주문) · ${ck.ref ? '백테스트' : '원본'}${n ? ' ' + n + '곳 다름' : n === 0 ? '과 같음 ✓' : ' ?'}`); };
  const S0 = parseSummary(data.tabs['요약']);
  const hero = anyLive ? `<div class="card hero c-ok"><div class="state"><span class="dot"></span>설정 = 파이썬 주문값</div>
    <div class="when"><b>보유 0주</b>일 때 바꾸고, 바꾼 뒤 <b>반드시 새로 시작</b> · 바꾸면 <b>다음 사전점검(${esc(S0 && S0.next ? S0.next : '05:58')})</b>부터 적용</div>
    <div class="chips mt8">${['IBS3', 'TAIL'].map(kindChip).join('')}</div></div>`
  : `<div class="card hero c-${sk === 'none' ? 'lock' : sk}">
    <div class="state"><span class="dot"></span>${sk === 'ok' ? (ck.ref ? '백테스트파일과 같음' : '원본 시트와 같음') : sk === 'warn' ? (ck.ref ? '백테스트파일과 ' : '원본 시트와 ') + esc(ck.n) + '곳 다름' : '대조 기록 없음'}</div>
    <div class="note2 mt8"><span>파이썬 계산</span><b>이 설정 값</b><span>실제 주문</span><b>${ck.ref ? '이 설정 값' : '원본 시트 값'}</b></div>
    <div class="when">${ck.day ? '대조 ' + esc(ck.day) + ' 세션 · ' : ''}${esc(ago(ck.updated))}</div></div>`;
  const probs = ck.probs.length ? `<div class="sec t-bad">입력 오류 — 그날 파이썬 계산을 하지 않음</div><div class="card rows">${ck.probs.map((p) =>
    `<div class="r"><span>${esc(p.where)} <span class="dim">${esc(p.label || p.what)}</span></span><span class="t-bad">${esc(p.code)}</span></div>`).join('')}</div>` : '';
  // v12.23e: 한 줄로 위→아래, 카드마다 가로 표 (맨 위 줄 = 항목, 아래 IBS3 줄 · TAIL 줄)
  const OWNS = OWN_ORDER.filter((k) => st.acct.some((a) => OWN(a.code) === k)).concat([...new Set(st.acct.map((a) => OWN(a.code)))].filter((k) => !OWN_ORDER.includes(k)).sort());
  const acctCell = (k, kind) => { const a = st.acct.find((x) => OWN(x.code) === k && String(x.kind) === kind) || st.acct.find((x) => OWN(x.code) === k && KIND(x.code) === kind.slice(0, 4));
    if (!a) return '<td class="dim">–</td>';
    const seed = diffAt(a.code, '시드'), start = diffAt(a.code, '시작일'), kd = diffAt(a.code, '전략'), live = SRCM[a.code] === 'PYTHON';
    return `<td><span class="udot ${a.use === '켜짐' ? 'on' : 'off'}"></span>${esc(String(a.start || '-').slice(5) || '-')}${mark(kd || start || seed)}${live ? '<span class="tiny"> 🐍</span>' : ''}</td>`; };
  const acct = `<div class="sec">① 계좌 설정 <span class="dim">시작일 · ● 켜짐 · 🐍 파이썬 실주문</span></div><div class="card"><div class="tw"><table class="mt"><tr><th></th>${OWNS.map((k) => `<th>${esc(k)}</th>`).join('')}</tr>
    ${['IBS3', 'TAIL'].map((kind) => `<tr><td class="rl">${kind}</td>${OWNS.map((k) => acctCell(k, kind)).join('')}</tr>`).join('')}</table></div></div>`;
  const SHORTL = { X3: '시가①', X4: '시가②', X5: '시가③', AB3: '율①', AB4: '율②', AB5: '율③', Y3: 'RSI 하한', Y4: 'RSI 상한', AC3: '분할수', I5: '볼밴', S5: '위꼬리', T5: '체결', V5: '변동폭',
    AD3: '매도①', AD4: '매도②', AD5: '매도③', AE3: '익절①', AE4: '익절②', AF3: '올인 손절', J5: '양/정 기간', M5: '정배열 이평' };
  const tcell = (x, kind, v) => { const d = kindDiff(kind, x.cell)[0];
    const can = COND_FMT[x.cell] && !(kind === 'TAIL' && x.g === 'IBS3 정배열'), pk = 'c:' + kind + ':' + x.cell, pend = setPending[pk];
    const shown = pend != null ? pend : v;
    return `<td class="${d ? 't-bad' : LK[kind] ? 'live' : ''}${can ? ' ed' : ''}"${can ? ` data-act="ce" data-kind="${kind}" data-cell="${esc(x.cell)}" data-label="${esc(x.label)}" data-v="${esc(shown)}"` : ''}${d ? ` title="${esc(kind)} 원본 ${esc(d.sheet || '빈칸')}"` : ''}><b>${esc(shown || '–')}</b>${pend != null ? '<i class="pend">저장됨</i>' : ''}</td>`; };
  const table = (items, title, ibOnly) => items.length ? `${title ? `<div class="grp">${esc(title)}</div>` : ''}<div class="tw"><table class="mt"><tr><th></th>${items.map((x) => `<th>${esc(SHORTL[x.cell] || x.cell)}${SHORTL[x.cell] ? `<small>${esc(x.cell)}</small>` : ''}</th>`).join('')}</tr>
    <tr><td class="rl">IBS3</td>${items.map((x) => tcell(x, 'IBS3', x.ib)).join('')}</tr>${ibOnly ? '' : `<tr><td class="rl">TAIL</td>${items.map((x) => tcell(x, 'TAIL', x.ta)).join('')}</tr>`}</table></div>` : '';
  const G = (g) => st.items.filter((x) => x.g === g);
  const buy = G('매수'), b1 = buy.filter((x) => /^(X[345]|AB[345])$/.test(x.cell)), b2 = buy.filter((x) => !/^(X[345]|AB[345])$/.test(x.cell));
  const ma = G('IBS3 정배열').map((x) => Object.assign({}, x, { label: x.label }));
  const etc = G('기타').filter((x) => x.cell !== 'V1');
  const fee = st.items.find((x) => x.cell === 'V1');
  const grp = `<div class="sec">③ 매수</div><div class="card">${table(b1, '시가 매수 · IBS/TAIL율')}${table(b2, 'RSI · 분할수 · 기타 매수 조건')}${ma.length ? table(ma.map((x) => Object.assign({}, x)), 'IBS3 정배열 (IBS3만)', true) : ''}</div>
    <div class="sec">④ 매도</div><div class="card">${table(G('매도'))}</div>`;
  const splitOf = (k) => { const it = st.items.find((x) => x.label === '분할수'); const v = it ? Number(k === 'IBS3' ? it.ib : it.ta) : NaN;
    return Number.isFinite(v) && v > 0 ? Math.ceil(v) : null; };
  const sIb = splitOf('IBS3'), sTa = splitOf('TAIL'), sMax = Math.max(sIb || 0, sTa || 0);
  const multRows = st.mult.filter((m) => +m.n <= 15);   // v12.27e: 배수 표는 15회 고정 (분할수는 계좌별)
  const multCell = (k, m, v, lim) => { if (lim && +m.n > lim) return `<td class="dim">–</td>`;
    const pend = setPending['m:' + k + ':' + m.n], shown = pend != null ? pend : v;
    return `<td class="ed${diffAt(k, '배수 ' + m.n + '회') ? ' t-bad' : ''}" data-act="me" data-kind="${k}" data-n="${esc(m.n)}" data-v="${esc(shown)}"><b>${esc(shown || '–')}</b>${pend != null ? '<i class="pend">저장됨</i>' : ''}</td>`; };
  const mult = st.mult.length ? `<div class="sec">② 분할 배수 <span class="dim">15회까지 · 분할수는 계좌별 (기본 IBS3 ${esc(sIb || '?')}회 · TAIL ${esc(sTa || '?')}회)</span></div><div class="card"><div class="tw"><table class="mt"><tr><th></th>${multRows.map((m) => `<th>${esc(m.n)}회</th>`).join('')}</tr>
    <tr><td class="rl">IBS3</td>${multRows.map((m) => multCell('IBS3', m, m.ib, 0)).join('')}</tr><tr><td class="rl">TAIL</td>${multRows.map((m) => multCell('TAIL', m, m.ta, 0)).join('')}</tr></table></div></div>` : '';
  const etcC = etc.length ? `<div class="sec">⑤ 기타</div><div class="card">${table(etc)}</div>` : '';
  const roles = `<div class="sec">운용 구조</div><div class="card roles4">
    <div><span class="dim tiny">주문 계산</span><b>파이썬</b><span class="dim tiny">T-70 시세로 계산·전송</span>${NOORIG() || NOCMP() ? '' : '<span class="dim tiny">공식 종가 뒤 실전시트와 사후 대조</span>'}</div>
    <div><span class="dim tiny">알림·조작</span><b>텔레그램</b><span class="dim tiny">경보 + 하루 두 줄 요약 (소리 없이)</span></div>
    <div><span class="dim tiny">상세 보기</span><b>앱 · 대시보드</b><span class="dim tiny">하루 마감(공식 종가 뒤) 갱신</span></div>
    <div><span class="dim tiny">수수료</span><b>${esc(feeText(fee))}</b></div></div>`;
  const exc = st.exc.length ? `<div class="sec">④ 계좌별 예외</div><div class="card rows">${st.exc.map((e) =>
    `<div class="r"><span>${esc(e.code)} <span class="c">${esc(e.cell)}</span></span><span>${esc(e.v)}${mark(diffAt(e.code, e.cell))}</span></div>`).join('')}</div>` : '';
  const tabs = ck.tabs.length && !NOORIG() ? `<div class="sec">계좌별 탭 <span class="dim">원본</span></div><div class="card rows">${ck.tabs.map((t) =>
    `<div class="r"><span>${esc(t.name)}<div class="dim tiny">시작 ${esc(t.start || '-')}</div></span><span>${chip(t.diff === '같음' ? 'ok' : 'warn', t.diff === '같음' ? '전날과 같음' : t.diff + ' 바뀜')}</span></div>`).join('')}</div>` : '';
  const drift = (ck.drift.length || ck.hidden) && !NOORIG() ? `<div class="sec">전날과 바뀐 곳</div><div class="card"><div class="sg"><div class="h">탭·칸</div><div class="h v">전날</div><div class="h v">오늘</div>${ck.drift.map((d) =>
    `<div>${esc(d.tab)} <span class="c">${esc(d.cell)}</span></div><div class="v">${esc(d.before)}</div><div class="v t-warn">${esc(d.after)}</div>`).join('')}${ck.hidden ? `<div class="n">${esc(ck.hidden)}</div>` : ''}</div></div>` : '';
  // 받은 값이 저장한 값과 같아지면 '저장됨' 표시 지움
  st.items.forEach((x) => ['IBS3', 'TAIL'].forEach((k) => { const pk = 'c:' + k + ':' + x.cell; if (setPending[pk] != null && String(k === 'IBS3' ? x.ib : x.ta) === setPending[pk]) delete setPending[pk]; }));
  st.mult.forEach((m) => ['IBS3', 'TAIL'].forEach((k) => { const pk = 'm:' + k + ':' + m.n; if (setPending[pk] != null && String(k === 'IBS3' ? m.ib : m.ta) === setPending[pk]) delete setPending[pk]; }));
  const tip = anyLive ? `<div class="card edtip">값을 누르면 바꿀 수 있어요 · 바꾸면 <b class="t-ok">다음 사전점검부터 실주문에 적용</b>${NOORIG() ? '' : ' · 원본도 같은 값으로 맞춰 주세요'}</div>`
    : `<div class="card edtip">값을 누르면 바꿀 수 있어요 · <b>파이썬 계산·백테스트</b>에만 쓰임 (실제 주문은 원본 시트 그대로) · 원본과 다르게 바꾸면 파이썬 대조가 '다름'으로 나와요</div>`;
  if (part === 'acct') return acctList(st, (a) => { const d = diffAt(a.code, '시드') || diffAt(a.code, '시작일') || diffAt(a.code, '전략');   // v12.25c: ① 계좌 설정을 계좌목록 한 줄에 합침
    return mark(d) + (SRCM[a.code] === 'PYTHON' ? '<span class="tiny"> 🐍</span>' : ''); });
  return `${setEditor()}${roles}${hero}${tip}${probs}${mult}${grp}${etcC}${exc}${tabs}${drift}`;   // v12.23f: ① 계좌 ② 분할 배수 ③ 매수 ④ 매도 ⑤ 기타
}
// ───────── v12.25a (RC297): 계좌 ID·이름·전략 + 새 계좌 시작 + 계좌 바꾸기 + 앱키 잠금(서버 공개키) ─────────
// 앱키·시크릿은 이 화면에서 서버 공개키로 잠가서 보냄(RSA-OAEP-SHA256 + AES-256-GCM). 대시보드에는 잠긴 글자만 지나감.
const ACCT_ERR = { SPLITS: '분할수는 정해 둔 값에서 골라 주세요 (IBS3 9·10·12, TAIL 8·9·10)', OWNER_FULL: '소유자 한 명에 계좌는 최대 4개예요', RC305_OWNER_ACCOUNT_LIMIT: '소유자 한 명에 계좌는 최대 4개예요', ID: '계좌 ID 형식이 맞지 않아요 (영문 대문자·숫자·밑줄 3~12자, 숫자 4개 연속 불가)', ID_TAKEN: '이미 있는 계좌 ID예요', NAME_TAKEN: '다른 계좌가 쓰는 이름이에요',
  KIND: '전략을 고르세요', DATE: '시작일(첫 매매일)이 맞지 않아요', BAL: '계좌잔액은 숫자로', RATE: '가상증률은 0~100%', CIPHER: '앱키 잠금이 맞지 않아요', HOLDING: '보유 중이라 전략을 못 바꿔요',
  NO_BLOCK: "'설정' 탭 ① 계좌 블록을 찾지 못했어요", NO_ROW: "'설정' 탭에 이 계좌 줄이 없어요", CONFIRM: "확인 칸에 '실전'을 입력하세요", KEY: '비밀키가 맞지 않아요' };
const ACCT_RES_KO = { RC338_REGISTERED_READ_ONLY: '등록 완료 · 조회 전용으로 시작 (주문은 모의) · 실전은 ④에서', RC297_REGISTERED_SIM: '등록 완료 · 모의로 시작', RC297_NO_KEY_SIM_ONLY: '앱키 없이 등록 · 모의 (파이썬 계산만)', RC297_KEY_ADDED_SIM: '앱키 등록 · 조회 전용으로 시작 (주문은 모의)',
  RC297_KEY_REPLACED: '앱키 교체 완료', RC297_LIVE_SET: '실전으로 올림 · 다음 사전점검부터', RC297_SIM_SET: '조회 전용으로 내림 (주문은 모의)', RC297_ID_TAKEN: '이미 있는 계좌 ID', RC297_APP_KEY_ALREADY_USED: '다른 계좌가 쓰는 앱키',
  RC297_TOKEN_FAILED: '앱키로 토큰을 못 받음 — 앱키·시크릿 확인', RC297_LIVE_NEEDS_SHEET_INDEPENDENCE: '앱에서 만든 계좌는 아직 모의만 (원본 시트 없이 주문하는 단계 뒤 실전)',
  RC297_TOO_MANY_ACCOUNTS: '계좌는 최대 10개', RC297_CIPHER_OLD_KEY: '서버 공개키가 바뀜 — 앱을 새로 고친 뒤 다시', RC297_CRYPTO_LIBRARY_MISSING: '서버 암호 모듈 없음 — 서버 설치 다시' };
function parseAcctRes(rows) {     // '계좌결과' 탭: 1행 [계좌결과, 공개키, 키ID, 시각], '상태' 줄, 결과 줄
  // v12.27d: 탭이 비었거나 상태 줄이 없으면(12-27 실제로 빈 채 발견 → 전부 모의로 보임) 마지막으로 알던 상태를 씀
  const ok = rows && rows.length && rows[0][0] === '계좌결과';
  const o = { pub: ok ? rows[0][1] : '', kid: ok ? rows[0][2] : '', at: ok ? rows[0][3] : '', status: {}, made: {}, res: [] };
  if (ok) rows.slice(2).forEach((r) => {
    if (r[0] === '상태') { o.status[r[1]] = r[2]; if (r[3]) o.made[r[1]] = true; }
    else if (r[0]) o.res.push({ ref: r[0], act: r[1], id: r[2], code: r[3], note: r[4], when: r[5] });
  });
  if (Object.keys(o.status).length) {
    try { localStorage.setItem('soxl2.acctst', JSON.stringify({ status: o.status, made: o.made })); } catch (e) {}
    return o;
  }
  try {
    const k = JSON.parse(localStorage.getItem('soxl2.acctst') || 'null');
    if (k && k.status && Object.keys(k.status).length) { o.status = k.status; o.made = k.made || {}; o.kept = true; return o; }
  } catch (e) {}
  return ok ? o : null;
}
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function lockKeys(pubB64, kid, appKey, secret) {
  const der = Uint8Array.from(atob(pubB64), (c) => c.charCodeAt(0));
  const pub = await crypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, new TextEncoder().encode(JSON.stringify({ app_key: appKey, app_secret: secret })));
  const wk = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pub, await crypto.subtle.exportKey('raw', aes));
  return ['v1', kid, b64(wk), b64(iv), b64(ct)].join('.');
}
let acctReqs = JSON.parse(ls('soxl2_acct_reqs') || '{}');
// v12.26d (운용자 12-26 14:15): 계좌 탭·오늘 탭의 소유자 순서와 카드 순서 = 설정 > 계좌목록 순서
function acctListOrder() { const st = parseSet(data.tabs['설정']); return st ? st.acct.slice().sort(byCode((a) => a.code)).map((a) => String(a.code)) : []; }
function acctIx(code) { const ord = acctListOrder(); const i = ord.findIndex((id) => id === String(code) || ROWIS({ id }, code)); return i < 0 ? 1e9 : i; }
function ownerSeqSort(owners) {   // 계좌목록에서 먼저 나오는 소유자부터
  const ord = acctListOrder(); if (!ord.length) return false;
  const seq = []; ord.forEach((c) => { const o = OWN(c); if (!seq.includes(o)) seq.push(o); });
  owners.sort((x, y) => (seq.indexOf(x) + 1 || 99) - (seq.indexOf(y) + 1 || 99) || x.localeCompare(y));
  return true;
}   // {ref: {id, act, at}} — 서버 결과가 보이면 지움
function acctPend(ref, id, act) { acctReqs[ref] = { id, act, at: Date.now() }; ls('soxl2_acct_reqs', JSON.stringify(acctReqs)); }
function acctList(st, markOf) {   // v12.25c: '계좌목록' — 계좌마다 한 줄 (● 켜짐 · 이름 · 실전/모의 · 전략 · 시작일 · 시작 시드 · ›)
  const R = parseAcctRes(data.tabs['계좌결과']) || { status: {}, made: {}, res: [] };
  Object.keys(acctReqs).forEach((ref) => { if (R.res.some((x) => x.ref === ref) || Date.now() - acctReqs[ref].at > 6 * 3600e3) delete acctReqs[ref]; });
  ls('soxl2_acct_reqs', JSON.stringify(acctReqs));
  const seed = (a) => { const bal = num(String(a.bal || '').replace(/[$,\s]/g, ''));   // RC299: 증률 없음
    return bal == null ? null : Math.ceil(bal - 1e-9); };
  const rows = st.acct.slice().sort(byCode((a) => a.code)).map((a) => {
    const id = String(a.code), stt = R.status[id] || '', name = String(a.name || '').trim() || id, on = String(a.use).trim() !== '꺼짐';
    const tag = stt === '실전' ? '<span class="tag live">실전</span>' : stt === '조회 전용' ? '<span class="tag ro">조회</span>' : '<span class="tag">모의</span>';   // v1.01d (RC338)
    const pend = Object.values(acctReqs).some((q) => q.id === id) ? '<span class="tag ref">처리 중</span>' : '';
    const sd = seed(a);
    return `<div class="acc1${stt === '실전' ? '' : ' sim'}" data-act="ac-edit" data-id="${esc(id)}" title="ID ${esc(id)}"><span class="udot ${on ? 'on' : 'off'}"></span>
      <span class="nm2"><span class="nm">${esc(name)}</span><span class="aid">${esc(id)}</span></span><span class="aid2">${esc(id)}</span><span class="ow">${esc(OWN(id))}</span><span class="tg">${tag}${pend}</span>
      <span class="kd">${esc(a.kind || '?')}<i class="spn">${esc(String(splitOfAcct(id, a.kind) || ''))}</i></span><span class="dt">${esc(String(a.start || '-').slice(5) || '-')}${markOf ? markOf(a) : ''}</span>
      <span class="sd">${sd == null ? '–' : sd ? USD0(sd) : '$0'}</span></div>`;
  }).join('');
  const recent = R.res.slice(0, 3).map((x) => `<div class="tiny ${/^(RC297_(REGISTERED|NO_KEY|KEY_ADDED|KEY_REPLACED|LIVE_SET|SIM_SET)|RC338_REGISTERED)/.test(x.code) ? 'dim' : 't-warn'}">${esc(x.when)} ${esc(x.id)} · ${esc(ACCT_RES_KO[x.code] || x.note || x.code)}</div>`).join('');
  const waiting = Object.keys(acctReqs).length ? '<div class="tiny dim mt8">요청은 서버가 1~2분 안에 처리해요 (장 시간 앞뒤에는 그 뒤에)</div>' : '';
  const nopub = R.pub ? '' : '<div class="tiny t-warn mt8">서버 공개키가 아직 없어요 — 서버 RC297 설치 뒤 새 계좌·앱키 등록을 쓸 수 있어요</div>';
  return `<div class="sec">계좌목록 <span class="dim">● 운용 켜짐 · 시작일 · 시작 시드 · 🐍 파이썬 실주문</span></div><div class="card">
    <div class="acc1 hd"><span></span><span><span class="nmh1">이름 · ID</span><span class="nmh2">이름</span></span><span class="aid2">ID</span><span>소유자</span><span></span><span>전략·분할</span><span>시작일</span><span class="r">시작 시드</span></div>${rows}
    <button class="newbtn" data-act="ac-new">＋ 계좌 등록</button>${recent ? '<div class="mt8">' + recent + '</div>' : ''}${waiting}${nopub}</div>`;
}
function acctDlg() {
  let d = $('acctDlg');
  if (!d) { d = document.createElement('dialog'); d.id = 'acctDlg'; d.className = 'acctdlg'; document.body.appendChild(d); }
  return d;
}
function muOwnerSelect(cur) {   // 사용자: 내가 등록한 소유자만
  const os = muMe().owners;
  return `<label>소유자<select id="acOwner"><option value="">골라 주세요</option>${os.map((o) => `<option value="${esc(o.id)}"${o.id === cur ? ' selected' : ''}>${esc(o.name)} (${esc(o.id)})</option>`).join('')}</select></label>`;
}
function acctField(id, label, val, attr) { return `<label>${label}<input id="${id}" value="${esc(val || '')}" ${attr || ''}></label>`; }
function acctNextId() {   // v12.25g
  const st = parseSet(data.tabs['설정']) || { acct: [] };
  const R = parseAcctRes(data.tabs['계좌결과']) || { status: {}, made: {} };
  const have = new Set(st.acct.map((a) => String(a.code).trim().toUpperCase()).concat(Object.keys(R.status || {}), Object.keys(R.made || {})));
  let n = 1; while (have.has('A' + String(n).padStart(2, '0'))) n += 1;
  return 'A' + String(n).padStart(2, '0');
}
function acctOpenNew() {
  const S = parseSummary(data.tabs['요약']);
  const first = nsMinFirst(S);
  const d = acctDlg();
  d.innerHTML = `<form method="dialog" id="acForm"><h2>계좌 등록</h2><p class="muted tiny">계좌 ID는 자동(<b>${esc(acctNextId())}</b>, 등록 뒤 고정) · 운용은 켜짐으로 등록(바꾸기는 계좌목록에서)</p>
    <div class="acgrid"><div>
    ${acctField('acName', '이름 <span class="dim">(언제든 바꿀 수 있음)</span>', '', 'maxlength="24"')}
    </div><div>
    ${ROLE === 'user' ? muOwnerSelect('') : acctField('acOwner', '소유자 <span class="dim">(같은 소유자끼리 묶어 봄 · 비우면 이름)</span>', '', 'maxlength="12" placeholder="비우면 이름으로"')}
    </div></div>
    <div class="acgrid"><div>
    <div class="two">${acctField('acBal', '시드 (USD)', '', 'inputmode="decimal"')}${acctField('acStart', '첫 매매일', first, `type="date" min="${first}"`)}</div>
    </div><div>
    <label>전략</label><div class="seg2" id="acKind">${muKinds().map((k, i) => `<span data-v="${k}" class="${i ? '' : 'on'}">${k}</span>`).join('')}</div>
    <label>분할수 <span class="dim">(등록 뒤엔 새로 시작할 때만 바꿈)</span></label><div class="seg2" id="acSplit" data-follow="1">${splitSeg(muKinds()[0], splitDefault(muKinds()[0]))}</div>
    </div></div>
    <div class="ackey"><div class="acsec">메리츠 앱키</div>
    <div class="acgrid"><div>
    ${acctField('acKey', '앱키', '', 'type="password" autocomplete="off"')}
    ${acctField('acSec', '시크릿', '', 'type="password" autocomplete="off"')}
    </div><div>
    ${acctField('acExp', '앱키 만료일', '', 'type="date"')}
    <div class="safe" id="acMode">🧪 앱키·시크릿·만료일이 없으면 <b>모의</b>로 등록 — 주문 계산·기록만 하고 보내지 않아요.<br>💸 세 칸을 모두 넣으면 <b>실전</b>으로 운용합니다.</div>
    </div></div></div>
    <p id="acMsg" class="tiny t-warn"></p>
    <div class="row"><button type="button" class="ghost" data-ac="x">닫기</button><button type="button" class="primary" data-ac="new" id="acGo">모의로 등록</button></div></form>`;
  acctWire(d);
  if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
}
// v1.01e (관리자 2027-01-01 13:00 "V1보유분 0이면 새로 시작 가능하게"): 실계좌 = '계좌현황' V1 보유(그 전략 장부), 없으면 보유 / 모의 = 엔진 보유
function v1HeldOf(x) {
  if (!x) return 0;
  const n = (v) => num(String(v == null ? '' : v).replace(/[^0-9.]/g, ''));
  const v1 = x.real && x.v1q != null && String(x.v1q).trim() !== '' ? n(x.v1q) : null;
  return (v1 != null ? v1 : n(x.qty)) || 0;
}
function acctOpenEdit(id) {   // v12.25e: 계좌에 관한 모든 것을 한 창에서 (ID만 고정)
  const st = parseSet(data.tabs['설정']); const a = st && st.acct.find((x) => String(x.code) === id); if (!a) return;
  const R = parseAcctRes(data.tabs['계좌결과']) || { status: {}, made: {} };
  const stt = R.status[id] || '', A = parseAcct(data.tabs['계좌현황']);
  const hx = A ? A.accts.find((x) => String(x.code).slice(0, 6) === id.slice(0, 6)) : null;
  const heldN = v1HeldOf(hx), held = heldN + '주 (V1)';   // v1.01e: V1 보유분만
  const live = stt === '실전', on = String(a.use).trim() !== '꺼짐';
  const S = parseSummary(data.tabs['요약']), first = nsMinFirst(S);
  const curSeed = (() => { const bal = num(String(a.bal || '').replace(/[$,\s]/g, ''));   // RC299: 시드 = 입력 금액 그대로
    return bal == null ? null : Math.ceil(bal - 1e-9); })();
  const LV = parseLive(data.tabs['현재']);   // v12.25l (RC303): 실전 전환 시드 기본값 = 메리츠 추정예수금(있으면)
  const lvRow = LV && LV.accts.find((r) => ROWIS(r, id));
  const lvCash = lvRow && lvRow.estm != null ? Math.floor(lvRow.estm) : null, lvSeed = lvCash != null ? lvCash : curSeed;
  const lock = heldN > 0 ? `<div class="tiny t-warn">보유 ${esc(held)} · 보유 중엔 바꿀 수 없어요 (0주가 된 날 바꾸고 같은 날 새로 시작)</div>` : '';
  const d = acctDlg();
  d.innerHTML = `<form method="dialog" id="acForm"><h2>${esc(String(a.name || '').trim() || id)} ${live ? '<span class="tag live">실전</span>' : stt === '조회 전용' ? '<span class="tag ro">조회 전용</span>' : '<span class="tag">모의</span>'}</h2>
    <p class="muted tiny">ID ${esc(id)} (고정 · 기록은 ID로 이어짐)${heldN > 0 ? ' · 보유 ' + esc(held) : ' · 보유 0주'}</p>
    <div class="acgrid"><div>
    <div class="acsec">① 기본</div>
    <div class="two">${acctField('acName', '이름', String(a.name || '').trim(), `maxlength="24" placeholder="${esc(id)}"`)}${ROLE === 'user' ? muOwnerSelect(String(a.owner || '').trim()) : acctField('acOwner', '소유자', String(a.owner || '').trim(), `maxlength="12" placeholder="${esc(OWN(id))}"`)}</div>
    <label>운용 <span class="dim">(꺼짐 = 매수·매도 모두 안 함)</span></label><div class="seg2" id="acUse"><span data-v="켜짐" class="${on ? 'on' : ''}">켜짐</span><span data-v="꺼짐" class="${on ? '' : 'on'}">꺼짐</span></div>${!on && heldN === 0 ? `<div class="acon"><div class="tiny dim">다시 켜면 <b>장부를 새로 시작</b>해요 (보유 0주)</div>
    <div class="two">${acctField('acOnSeed', '시드 (USD)', lvSeed == null ? '' : String(lvSeed), 'inputmode="decimal"')}${acctField('acOnStart', '첫 매매일', first, `type="date" min="${first}"`)}</div></div>` : ''}
    <label>전략</label><div class="seg2${heldN > 0 ? ' dis' : ''}" id="acKind">${[...new Set(muKinds().concat([a.kind]).filter(Boolean))].map((k) => `<span data-v="${k}" class="${a.kind === k ? 'on' : ''}">${k}</span>`).join('')}</div>${lock}
    <div class="row"><button type="button" class="primary" data-ac="edit">기본 저장</button></div>
    <div class="acsec">② 시드 · 새로 시작</div>
    <div class="two">${acctField('acSeedIn', '시드 (USD)', curSeed == null ? '' : String(curSeed), 'inputmode="decimal"' + (heldN > 0 ? ' disabled' : ''))}${acctField('acStart', '첫 매매일', String(a.start || ''), `type="date" min="${first}"` + (heldN > 0 ? ' disabled' : ''))}</div>
    <label>분할수 <span class="dim">(지금 ${esc(String(splitOfAcct(id, a.kind)))}회)</span></label><div class="seg2${heldN > 0 ? ' dis' : ''}" id="acSplit">${splitSeg(a.kind, splitOfAcct(id, a.kind))}</div>
    <div class="tiny dim">지금 시드 ${curSeed == null ? '-' : USD0(curSeed)} · 시작일 ${esc(a.start || '-')} · 분할수 ${esc(String(splitOfAcct(id, a.kind)))}회 · 바꾸면 그날부터 이 시드로 장부를 새로 계산(새로 시작) · 6시간 안 되돌리기</div>${lock}
    <div class="row"><button type="button" data-ac="restart"${heldN > 0 ? ' disabled' : ''}>새로 시작으로 저장</button></div>
    </div><div>
    <div class="acsec">③ 메리츠 앱키</div>
    ${acctField('acKey', '앱키 <span class="dim">(등록·교체)</span>', '', 'type="password" autocomplete="off"')}
    ${acctField('acSec', '시크릿', '', 'type="password" autocomplete="off"')}
    ${acctField('acExp', '만료일', '', 'type="date"')}
    <div class="row"><button type="button" data-ac="key">🔒 잠가서 보내기</button></div>
    <div class="acsec">④ 모의 → 조회 전용 → 실전</div><div class="steps3"><span class="${!live && stt !== '조회 전용' ? 'on' : ''}">모의<small>앱키 없음</small></span><span class="${stt === '조회 전용' ? 'on' : ''}">조회 전용<small>읽기만 · 주문 모의</small></span><span class="${live ? 'on live' : ''}">실전<small>실제 주문</small></span></div>
    ${live ? `<div class="tiny dim">지금 실전 · 조회 전용으로 내리면 바로 실제 주문이 멈춰요 (조회는 계속)</div><div class="row"><button type="button" class="ghost2" data-ac="sim">조회 전용으로 내리기</button></div>`
      : stt === '해지' ? '<div class="tiny dim">해지된 계좌 · 주문 안 함 (기록은 남음)</div>'
      : !R.status[id] || stt === '앱키 없음' ? '<div class="tiny dim">지금 모의 · ③에서 앱키를 등록하면 조회 전용이 돼요 (실전은 그다음)</div>'
      : heldN > 0 ? `<div class="tiny t-warn">보유 ${esc(held)} · 실전 전환은 새로 시작과 함께라 0주일 때만 할 수 있어요</div>`
      : `<div class="tiny dim">지금 조회 전용 · 실전으로 올리면 <b>장부를 새로 시작</b>해요 (모의 기록은 남고, 장부는 실전 첫 매매일부터)</div>
    <div class="two">${acctField('acLvSeed', '실전 시드 (USD)', lvSeed == null ? '' : String(lvSeed), 'inputmode="decimal"')}${acctField('acLvStart', '실전 첫 매매일', first, `type="date" min="${first}"`)}</div>
    <div class="tiny dim">시드 기본값 = ${lvCash != null ? '메리츠 추정예수금' : '지금 시드'} · 다음 사전점검부터 실제 주문</div>
    <label>확인 칸에 '실전' 입력<input id="acLive" autocomplete="off" placeholder="실전"></label><div class="row"><button type="button" data-ac="live">새로 시작 + 실전으로 올리기</button></div>`}
    <div class="acsec">⑤ 계좌 해지</div>
    ${stt === '해지' ? '<div class="tiny dim">이미 해지됨</div>' : heldN > 0 ? `<div class="tiny t-warn">보유 ${esc(held)} · 0주가 된 뒤 해지할 수 있어요</div>`
      : `<div class="tiny dim">주문을 멈추고 목록에서 뺍니다 · 지난 기록은 남아요 · 되돌릴 수 없어요</div><label>확인 칸에 '해지' 입력<input id="acClose" autocomplete="off" placeholder="해지"></label><div class="row"><button type="button" class="ghost2" data-ac="close">계좌 해지</button></div>`}
    </div></div><p id="acMsg" class="tiny t-warn"></p>
    <div class="row"><button type="button" class="ghost" data-ac="x">닫기</button></div></form>`;
  d.dataset.id = id; d.dataset.kind = a.kind || ''; d.dataset.held = String(heldN); d.dataset.use = on ? '켜짐' : '꺼짐';
  acctWire(d);
  if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
}
function acctSeedShow() {
  const b = num(($('acBal') || {}).value), r = num(($('acRate') || {}).value) || 0, el = $('acSeed'); if (!el) return;
  el.innerHTML = b == null ? '시드 –' : `시드 <b>${USD0(Math.ceil(b * (1 + r / 100) - 1e-9))}</b> <span class="muted">= ROUNDUP(${b.toLocaleString('en-US')} × ${(1 + r / 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}, 0)</span>`;
}
function acctWire(d) {
  d.querySelectorAll('.seg2').forEach((g) => g.addEventListener('click', (ev) => { const s = ev.target.closest('span[data-v]'); if (!s || g.classList.contains('dis')) return; g.querySelectorAll('span').forEach((x) => x.classList.toggle('on', x === s));
    const sp = $('acSplit'); if (g.id === 'acKind' && sp && sp.dataset.follow) sp.innerHTML = splitSeg(s.dataset.v, splitDefault(s.dataset.v)); }));
  ['acBal', 'acRate'].forEach((i) => { const e = $(i); if (e) e.addEventListener('input', acctSeedShow); });
  ['acKey', 'acSec', 'acExp'].forEach((i) => { const e = $(i); if (e) { e.addEventListener('input', acctModeShow); e.addEventListener('change', acctModeShow); } });   // v12.25h
  d.querySelectorAll('[data-ac]').forEach((b) => b.addEventListener('click', () => acctAct(b.dataset.ac, d)));
}
function acctModeShow() {   // v12.25h: 세 칸 모두 = 실전, 모두 비움 = 모의
  const g = $('acGo'); if (!g || !$('acExp')) return;
  const n = ['acKey', 'acSec', 'acExp'].filter((i) => (($(i) || {}).value || '').trim()).length;
  g.textContent = n === 3 ? '등록 (조회 전용으로 시작)' : '모의로 등록 (앱키 없이)';   // v1.01c (RC338): 새 키는 항상 조회 전용부터
}
// v12.27e: 계좌별 분할수 — 정해 둔 값에서 고름 (IBS3 9·10·12, TAIL 8·9·10). '설정' 탭 ④ 계좌별 예외(AC3)에 저장, 없으면 전략 기본값
const SPLIT_CH = { IBS3: [9, 10, 12], TAIL: [8, 9, 10] };
function splitDefault(kind) {
  const st = parseSet(data.tabs['설정']); const it = st && st.items.find((x) => String(x.cell).trim() === 'AC3');
  const v = it ? Number(kind === 'IBS3' ? it.ib : it.ta) : NaN;
  const ch = muSplitChoices(kind); return ch.includes(v) ? v : ch[0];
}
function splitOfAcct(id, kind) {
  const st = parseSet(data.tabs['설정']);
  const e = st && st.exc.find((x) => String(x.code).trim() === String(id) && String(x.cell).trim() === 'AC3');
  const v = e ? Number(e.v) : NaN;
  return Number.isFinite(v) && v > 0 ? v : splitDefault(kind);
}
function splitSeg(kind, cur, dis) {
  return muSplitChoices(kind).map((n) => `<span data-v="${n}" class="${n === cur ? 'on' : ''}">${n}회</span>`).join('') + (dis ? '' : '');
}
const segVal = (id) => { const s = document.querySelector('#' + id + ' span.on'); return s ? s.dataset.v : ''; };
function acctMsg(t) { const m = $('acMsg'); if (m) m.textContent = t; }
async function acctAct(what, d) {
  if (what === 'x') { d.close(); return; }
  const R = parseAcctRes(data.tabs['계좌결과']);
  const keyIn = (($('acKey') || {}).value || '').trim(), secIn = (($('acSec') || {}).value || '').trim();
  let cipher = '';
  const expIn = what === 'new' ? (($('acExp') || {}).value || '').trim() : '';
  if (what === 'new' && (keyIn || secIn || expIn) && !(keyIn && secIn && expIn)) return acctMsg('앱키·시크릿·만료일을 모두 넣거나 모두 비우세요 (모두 = 실전, 비움 = 모의)');
  if ((what === 'new' && (keyIn || secIn)) || what === 'key') {
    if (keyIn.length < 8 || secIn.length < 8) return acctMsg('앱키와 시크릿을 모두 넣으세요');
    if (!R || !R.pub) return acctMsg('서버 공개키가 아직 없어요 — 서버 RC297 설치 뒤');
    if (!window.crypto || !crypto.subtle) return acctMsg('이 브라우저는 잠금을 못 해요');
    try { cipher = await lockKeys(R.pub, R.kid, keyIn, secIn); } catch (e) { return acctMsg('잠그기 실패 — 다시'); }
  }
  let body;
  if (what === 'new') {
    const id = acctNextId();   // v12.25g: 계좌 ID 입력 없음 — 자동(A01, A02 …, 설정 탭·요청 중인 ID와 안 겹침)
    if (!/^[A-Z][A-Z0-9_]{2,11}$/.test(id) || /\d{4}/.test(id)) return acctMsg(ACCT_ERR.ID);
    const start = ($('acStart') || {}).value || '';
    if (!isTD(start)) return acctMsg('첫 매매일은 미국 거래일로 (휴장·주말 안 됨)');
    const minNew = ($('acStart') || {}).min || '';
    if (keyIn && secIn && expIn && minNew && start < minNew) return acctMsg('실전 등록은 첫 매매일이 ' + minNew + ' 이후여야 해요 (지난 날부터면 장부가 실제와 어긋남)');   // v12.25l (RC303)
    const bal = (($('acBal') || {}).value || '').trim(), rate = (($('acRate') || {}).value || '0').trim();
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(bal)) return acctMsg(ACCT_ERR.BAL);
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(rate) || +rate > 100) return acctMsg(ACCT_ERR.RATE);
    if (ROLE === 'user' && !(($('acOwner') || {}).value || '')) return acctMsg('소유자를 고르세요 (없으면 먼저 소유자 등록)');
    body = { op: 'acct_new', id, name: (($('acName') || {}).value || '').trim(), kind: segVal('acKind'), use: '켜짐', start, bal, rate: rate + '%', splits: +segVal('acSplit') || undefined, expiry: expIn, cipher, live: !!(cipher && expIn), owner: ((($('acOwner') || {}).value || '').trim() || (($('acName') || {}).value || '').trim()).replace(/\s+/g, '').slice(0, 12) };   // v12.25j: 소유자 비우면 이름
  } else if (what === 'edit') {
    const kind = segVal('acKind');
    if (kind !== d.dataset.kind && +d.dataset.held > 0) return acctMsg(ACCT_ERR.HOLDING);
    if (kind !== d.dataset.kind && !confirm(d.dataset.id + ' 전략을 ' + kind + '(으)로 바꿉니다.\n다음 사전점검부터 새 전략으로 계산해요. 계속할까요?')) return;
    const runTo = segVal('acUse');   // v12.25k (RC302): 운용 켜짐·꺼짐
    if (runTo === '꺼짐' && d.dataset.use !== '꺼짐' && !confirm(d.dataset.id + ' 운용을 끕니다.\n다음 사전점검부터 매수·매도 모두 안 해요.' + (+d.dataset.held > 0 ? '\n보유 ' + d.dataset.held + '주는 팔지 않고 그대로 둡니다.' : '') + '\n계속할까요?')) return;
    let onRestart = null;   // v12.25m (RC304): 다시 켤 때 보유 0주 = 항상 새로 시작
    if (runTo === '켜짐' && d.dataset.use === '꺼짐') {
      if (+d.dataset.held === 0) {
        const sd = (($('acOnSeed') || {}).value || '').replace(/[$,\s]/g, ''), st = ($('acOnStart') || {}).value || '', mn = ($('acOnStart') || {}).min || '';
        if (!/^\d{1,8}(\.\d{1,2})?$/.test(sd) || +sd <= 0) return acctMsg('다시 켤 때 시드는 숫자로');
        if (!isTD(st) || (mn && st < mn)) return acctMsg('첫 매매일은 ' + (mn || '오늘') + ' 이후 미국 거래일로');
        if (!confirm(d.dataset.id + ' 운용을 다시 켭니다.\n장부를 새로 시작: 첫 매매일 ' + st + ' · 시드 $' + Number(sd).toLocaleString('en-US') + '\n계속할까요?')) return;
        onRestart = { op: 'acct_restart', id: d.dataset.id, start: st, seed: sd };
      } else if (!confirm(d.dataset.id + ' 운용을 다시 켭니다 (보유 ' + d.dataset.held + '주).\n장부 보유와 실제 보유가 같으면 그대로 이어가고, 다르면 주문을 막아요. 계속할까요?')) return;
    }
    if (onRestart) {
      acctMsg('새로 시작 저장 중…');
      try {
        const r1 = await v1Post(onRestart);
        if (!r1 || !r1.ok) return acctMsg(ACCT_ERR[(r1 && r1.error) || ''] || ('새로 시작 저장 못 함 (' + ((r1 && r1.error) || '?') + ') — 운용은 꺼짐 그대로'));
      } catch (e) { return acctMsg('연결이 안 됩니다 — 운용은 꺼짐 그대로'); }
    }
    body = { op: 'acct_edit', id: d.dataset.id, name: (($('acName') || {}).value || '').trim(), kind, use: runTo, owner: (($('acOwner') || {}).value || '').trim() };
  } else if (what === 'restart') {
    if (+d.dataset.held > 0) return acctMsg('보유 중이라 새로 시작할 수 없어요');
    const sd = (($('acSeedIn') || {}).value || '').replace(/[$,\s]/g, ''), start = ($('acStart') || {}).value || '';
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(sd) || +sd <= 0) return acctMsg('시드는 숫자로');
    if (!isTD(start)) return acctMsg('첫 매매일은 미국 거래일로 (휴장·주말 안 됨)');
    const spl = +segVal('acSplit') || 0;
    if (!confirm(d.dataset.id + ' 새로 시작: 첫 매매일 ' + start + ' · 시드 $' + Number(sd).toLocaleString('en-US') + (spl ? ' · 분할수 ' + spl + '회' : '') + '\n그날부터 장부를 새로 계산해요. 계속할까요?')) return;
    body = { op: 'acct_restart', id: d.dataset.id, start, seed: sd };
    if (spl) body.splits = spl;
  } else if (what === 'key') body = { op: 'acct_req', action: 'KEY', id: d.dataset.id, cipher, expiry: ($('acExp') || {}).value || '' };
  else if (what === 'live') {   // v12.25l (RC303): 모의 → 실전 = 항상 새로 시작과 함께
    if (+d.dataset.held > 0) return acctMsg('보유 중이라 실전으로 올릴 수 없어요 (0주일 때 새로 시작과 함께)');
    const sd = (($('acLvSeed') || {}).value || '').replace(/[$,\s]/g, ''), start = ($('acLvStart') || {}).value || '';
    const minS = ($('acLvStart') || {}).min || '';
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(sd) || +sd <= 0) return acctMsg('실전 시드는 숫자로');
    if (!isTD(start) || (minS && start < minS)) return acctMsg('실전 첫 매매일은 ' + (minS || '오늘') + ' 이후 미국 거래일로');
    if ((($('acLive') || {}).value || '').trim() !== '실전') return acctMsg(ACCT_ERR.CONFIRM);
    if (!confirm(d.dataset.id + '를 실전으로 올립니다.\n장부를 새로 시작: 첫 매매일 ' + start + ' · 시드 $' + Number(sd).toLocaleString('en-US') + '\n다음 사전점검부터 실제 주문이 나가요. 계속할까요?')) return;
    const me = ROLE === 'user' ? muMe() : null;   // v2 (RC344): 사용자 실전 = '투자 결과는 본인 책임' 동의 (기록됨)
    if (me && !confirm('[동의 ' + me.consentVer + ']\n' + me.consent + '\n\n위 내용에 동의합니다.')) return acctMsg('동의하지 않아 실전으로 올리지 않았어요');
    acctMsg('새로 시작 저장 중…');
    try {
      const r1 = await v1Post({ op: 'acct_restart', id: d.dataset.id, start, seed: sd });
      if (!r1 || !r1.ok) return acctMsg(ACCT_ERR[(r1 && r1.error) || ''] || ('새로 시작 저장 못 함 (' + ((r1 && r1.error) || '?') + ') — 실전 요청은 보내지 않았어요'));
    } catch (e) { return acctMsg('연결이 안 됩니다 — 실전 요청은 보내지 않았어요'); }
    body = { op: 'acct_req', action: 'LIVE', id: d.dataset.id, confirm: '실전' };
    if (ROLE === 'user') body.agree = muMe().consentVer;
  } else if (what === 'close') {   // v12.25i (RC300): 해지 = 보유 0주일 때만, 확인 낱말
    if (+d.dataset.held > 0) return acctMsg('보유 중이라 해지할 수 없어요');
    if ((($('acClose') || {}).value || '').trim() !== '해지') return acctMsg("확인 칸에 '해지'를 입력하세요");
    if (!confirm(d.dataset.id + ' 계좌를 해지합니다.\n주문을 멈추고 목록에서 빼요(기록은 남음). 계속할까요?')) return;
    body = { op: 'acct_req', action: 'CLOSE', id: d.dataset.id, confirm: '해지' };
  } else if (what === 'sim') {
    if (!confirm(d.dataset.id + '를 조회 전용으로 내립니다.\n바로 실제 주문이 멈추고 조회·계산·기록만 해요. 계속할까요?')) return;
    body = { op: 'acct_req', action: 'SIM', id: d.dataset.id };
  }
  acctMsg('보내는 중…');
  try {
    const j = await v1Post(body);
    if (!j || !j.ok) return acctMsg(ACCT_ERR[(j && j.error) || ''] || ('저장 못 함 (' + ((j && j.error) || '?') + ') — Apps Script 새 버전 배포가 필요할 수 있어요'));
    if (j.ref) acctPend(j.ref, j.id || body.id, body.action || 'NEW');
    if (body.op === 'acct_restart' && j.before) ls('soxl2_ns_undo_' + body.id, JSON.stringify({ before: j.before, t: Date.now() }));
    d.close(); render(); setTimeout(() => { try { load(false); } catch (x) {} }, 1500);
    if (j.ref) [60, 120, 180].forEach((s) => setTimeout(() => { try { load(false); } catch (x) {} }, s * 1000));
    if (j.ref) waitAcct(j.ref);   // v12.26j (RC313): 서버가 10초마다 계좌 요청을 보고, 결과가 생기면 바로 보여 줌
  } catch (e) { acctMsg('연결이 안 됩니다 — 잠시 뒤 다시'); }
}
async function waitAcct(ref) {   // 'wait_acct' 최대 3번(약 75초). 옛 Apps Script면 결과 없이 끝(예전 60·120·180초 다시 읽기가 대신)
  const url = ls(LS.url), key = ls(LS.key); if (!url || !key) return;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: key, op: 'wait_acct', ref, u: url }) });
      const j = await r.json();
      if (!j || !j.ok || !j.tabs || !Array.isArray(j.tabs['계좌결과'])) return;
      if (FULL && FULL.tabs) { FULL.tabs['계좌결과'] = clean({ tabs: { '계좌결과': j.tabs['계좌결과'] } }).tabs['계좌결과']; ls(LS.cache, JSON.stringify(FULL)); render(); }
      if (j.done) { setTimeout(() => { try { load(false); } catch (x) {} }, 500); return; }
    } catch (e) { return; }
  }
}
// 앱 연결 링크(#pair=<데이터 주소>&t=<1회용>) → 비밀키 받아 저장
async function pairFromHash() {
  const h = location.hash || ''; if (!/^#pair=/.test(h)) return false;
  const p = new URLSearchParams(h.slice(1)); const url = p.get('pair') || '', t = p.get('t') || '';
  history.replaceState(null, '', location.pathname);
  if (!ALLOWED.test(url) || !/^[0-9a-f]{40,80}$/.test(t)) { banner('연결 링크가 맞지 않아요', true); return true; }
  try {
    const r = await fetch(url, { method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ op: 'pair', t }) });
    const j = await r.json();
    if (!j.ok || !j.k) { banner('연결 링크가 지났거나 이미 쓰였어요 — 새 링크를 만드세요', true); return true; }
    ls(LS.url, url); ls(LS.key, j.k); ls(LS.cache, null); FULL = null; ROLE = j.role === 'user' ? 'user' : 'admin'; ls('soxl2.role', ROLE); banner('연결됐어요 ✓'); setTimeout(() => banner(''), 3000);
  } catch (e) { banner('연결이 안 됩니다', true); }
  return true;
}
// RC196: ⚙ 전략 = [설정 | 백테스트] — 백테스트 = 대시보드 '백테스트' 탭 (백테스트파일 조건 vs '설정' 탭 조건, 같은 엔진·같은 기간)
let stratSub = ls('soxl2_strat_sub') || 'set';
function viewStrat() {
  const B = (v, t) => `<button data-sv="${v}" class="${stratSub === v ? 'on' : ''}">${t}</button>`;   // v12.25b: 계좌설정 · 전략설정 · 백테스트
  const seg = `<div class="subseg">${B('acct', '계좌설정')}${B('set', '전략설정')}${B('bt', '백테스트')}</div>`;
  return seg + (stratSub === 'bt' ? viewBt() : stratSub === 'acct' ? viewSet('acct') : viewSet());
}
function parseBt(rows) {
  if (!rows || !rows.length || !/^백테스트/.test(String(rows[0][0] || ''))) return null;
  const o = { period: '', years: '', seedNote: '', tabErr: '', nChanged: '', changes: [], kpi: {}, sells: {}, yr: [], pnl: [], end: [], mo: [], tax: [], taxSum: null, taxNote: '', updated: rows[0][7] };
  rows.slice(1).forEach((r) => {
    if (r[0] === '기간') { o.period = r[1]; o.years = r[2]; o.seedNote = String(r[4] || '').replace(/\s*\(실제 계좌 금액 아님\)/, ''); }
    if (r[0] === '설정 탭' || r[0] === '파이썬 설정') o.tabErr = r[1];
    if (r[0] === '분할수') o.split = { IBS3: String(r[1] || ''), TAIL: String(r[2] || ''), lIBS3: String(r[3] || ''), lTAIL: String(r[4] || ''), note: r[5] || '' };   // RC328
    if (r[0] === '시작일') o.start = { used: r[1], dflt: r[2], note: r[3] || '', min: r[4] || '', max: r[5] || '' };
    if (r[0] === '설정 탭과 파일이 다른 조건' || /^파이썬과 (구글시트(\(백테스트\))?가|원본이|백테스트가) 다른 조건$/.test(r[0])) o.nChanged = r[1];
    if (r[0] === '' && (r[1] === 'IBS3' || r[1] === 'TAIL') && r[2]) o.changes.push({ kind: r[1], key: r[2], a: String(r[3] || '').replace(/^(파일|원본|백테스트|구글시트(\(백테스트\))?) /, ''), b: String(r[4] || '').replace(/^(설정|파이썬) /, '') });
  });
  sections(rows.slice(1)).forEach((sec) => {
    const h = String(sec[0][0] || '');
    const body = sec.slice(1);
    if (h === '성과 요약') body.forEach((r) => { o.kpi[r[0]] = r.slice(1, 6); });
    if (/^세후/.test(h)) { o.kpiTax = {}; body.forEach((r) => { o.kpiTax[r[0]] = r.slice(1, 5); }); }
    if (h === '매도 분석') body.forEach((r) => { o.sells[r[0]] = r.slice(1, 5); });
    if (h === '연도별 수익률') body.forEach((r) => o.yr.push({ y: r[0], v: r.slice(1, 6) }));
    if (/^연도별 손익/.test(h)) body.forEach((r) => o.pnl.push({ y: r[0], v: r.slice(1, 6) }));
    if (/^연말 자산/.test(h)) body.forEach((r) => o.end.push({ y: r[0], v: r.slice(1, 6) }));
    if (/^양도세/.test(h)) { const m = /^양도세 \(([^,]+),/.exec(h); o.taxSrc = m && !/소유자/.test(m[1]) ? m[1] : ''; }
    if (/^양도세/.test(h)) body.forEach((r) => { if (/^\d{4}$/.test(String(r[0]))) o.tax.push({ y: r[0], gF: r[1], tF: r[2], gS: r[3], tS: r[4], fx: r[5], pay: r[6], sum: r[7] || '' });
      else if (r[0] === '합계') o.taxSum = { gF: r[1], tF: r[2], gS: r[3], tS: r[4], sum: r[7] || '' }; else if (r[0] === '' && r[1]) o.taxNote = r[1]; });
    if (/^월말 자산/.test(h)) body.forEach((r) => o.mo.push({ m: r[0], v: r.slice(1, 6).map((x) => num(x)) }));
  });
  return o;
}
let eqScale = ls('soxl2_eq_scale') === 'lin' ? 'lin' : 'log';
function eqChart(mo, iF, iS, pyOnly) {
  const pts = mo.filter((m) => m.v[iF] != null && m.v[iF] > 0);
  if (pts.length < 2) return '';
  const lin = eqScale === 'lin';
  const W = 320, H = 160, L = 32, R = 44, T = 10, B = 16;
  const vals = []; pts.forEach((m) => [iF, iS, ...(lin ? [] : [4])].forEach((i) => { if (m.v[i] > 0) vals.push(m.v[i]); }));
  const money = (v) => v >= 1e6 ? '$' + (v / 1e6 >= 10 ? Math.round(v / 1e6) : (v / 1e6).toFixed(1).replace(/\.0$/, '')) + 'M' : v >= 1e3 ? '$' + Math.round(v / 1e3) + 'k' : '$' + Math.round(v);
  let y, grid = [];
  if (lin) {
    const mx = Math.max(...vals), raw = mx / 4, p10 = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * p10).find((k) => k >= raw);
    const top = Math.ceil(mx / step) * step;
    y = (v) => T + (top - v) / top * (H - T - B);
    for (let v = 0; v <= top + 1e-9; v += step) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="axis"/><text x="2" y="${(y(v) + 3).toFixed(1)}" class="lbl">${v ? money(v) : '0'}</text>`);
  } else {
    const lo = Math.log10(Math.min(...vals)), hi = Math.log10(Math.max(...vals));
    y = (v) => T + (hi - Math.log10(v)) / Math.max(hi - lo, 1e-9) * (H - T - B);
    for (let e = Math.ceil(lo); e <= Math.floor(hi); e++) { const v = 10 ** e; grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="axis"/><text x="2" y="${(y(v) + 3).toFixed(1)}" class="lbl">${money(v)}</text>`); }
  }
  const x = (i) => L + i * (W - L - R) / (pts.length - 1);
  const hmax = Math.max(...pts.map((m) => m.v[4] || 0));
  const yh = lin && hmax > 0 ? (v) => T + (hmax - v) / hmax * (H - T - B) * 0.85 + (H - T - B) * 0.15 : y;
  const path = (i, f = y) => pts.map((m, k) => m.v[i] > 0 ? `${k && pts[k - 1].v[i] > 0 ? 'L' : 'M'}${x(k).toFixed(1)},${f(m.v[i]).toFixed(1)}` : '').join('');
  const last = pts[pts.length - 1], ends = [];
  [[iF, pyOnly ? 'end-set' : 'end-file'], [iS, 'end-set'], [4, 'end-hold']].forEach(([i, c]) => { if (i != null && last.v[i] > 0) ends.push({ yy: (i === 4 ? yh : y)(last.v[i]), t: money(last.v[i]), c }); });
  ends.sort((a, b) => a.yy - b.yy); for (let k = 1; k < ends.length; k++) if (ends[k].yy - ends[k - 1].yy < 10) ends[k].yy = ends[k - 1].yy + 10;
  const endLbl = ends.map((e) => `<text x="${W - R + 3}" y="${(e.yy + 3).toFixed(1)}" class="lbl ${e.c}">${e.t}</text>`).join('');
  const yrs = []; pts.forEach((m, k) => { if (m.m.endsWith('-01') && +m.m.slice(0, 4) % 2 === 0) yrs.push(`<text x="${x(k).toFixed(1)}" y="${H - 3}" class="lbl" text-anchor="middle">${m.m.slice(2, 4)}</text>`); });
  const top = last.v[iS != null && last.v[iS] > 0 ? iS : iF], hold = last.v[4];
  const vs = top > 0 && hold > 0 ? `<div class="eqvs"><span>${pyOnly || (iS != null && last.v[iS] > 0) ? '파이썬' : '백테스트'} <b>${money(top)}</b></span><span>SOXL 존버 <b>${money(hold)}</b></span><span class="x">존버의 <b>${top / hold >= 10 ? Math.round(top / hold).toLocaleString() : (top / hold).toFixed(1)}배</b></span></div>` : '';
  const tog = `<div class="eqtog"><button class="${lin ? '' : 'on'}" data-act="eq-log">로그</button><button class="${lin ? 'on' : ''}" data-act="eq-lin">보통</button></div>`;
  return `${tog}<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="월말 자산 (${lin ? '보통' : '로그'} 눈금)">${grid.join('')}${yrs.join('')}
    <path d="${path(4, yh)}" class="ln-hold"/><path d="${path(iF)}" class="${pyOnly ? 'ln-set' : 'ln-file'}"/>${iS != null ? `<path d="${path(iS)}" class="ln-set"/>` : ''}${endLbl}</svg>
    <div class="lg">${pyOnly ? '' : '<span class="k-file"><i></i>백테스트</span>'}<span class="k-set"><i></i>파이썬</span><span class="k-hold"><i></i>SOXL 존버${lin ? ' (따로 눈금)' : ''}</span><span class="dim">${lin ? '보통 눈금' : '로그 눈금'} · 시드 $10,000</span></div>${vs}`;
}
// RC202: 백테스트 시작일 — 앱에서 입력 (대시보드 직접 수정 없음). 저장 = Apps Script가 '설정' 탭 한 칸에 씀, 서버가 2분 안에 다시 계산.
// v12.29c: 백테스트 전략 이름 옆 분할수 = '설정' 탭 ② 전략 조건 '분할수'(AC3, 전략 기본값 — 백테스트가 쓰는 값)
function btSplit(kind) { const st = parseSet(data.tabs['설정']); const it = st && st.items.find((x) => x.label === '분할수'); const v = it ? Number(kind === 'IBS3' ? it.ib : it.ta) : NaN; return isFinite(v) && v > 0 ? String(v) : ''; }
// v12.29d (RC328): 백테스트 전용 분할수 — 전략 이름 옆 버튼. '설정' 탭 '백테스트 분할수' 줄에만 저장, 실전 주문·대조와 무관.
const BTS_CHOICES = { IBS3: [9, 10, 12], TAIL: [8, 9, 10] };
const btsErr = {};
let btsPend = {}; try { btsPend = JSON.parse(ls('soxl2_bts_pend') || '{}') || {}; } catch (e) { btsPend = {}; }
// v12.30a (RC329): 몇 회분의 기준 — 프리장 시작~다음 날 사전점검은 프리장 시작 때 읽은 잔액(암살자 매수 전)
function rwBasis(lr, L) {
  const b = String(lr.basis || '');
  if (/^PRE/.test(b)) return `프리장 시작 ${b.replace(/^PRE\s*/, '')} 잔액 기준`;
  if (b === 'NOW_NOPRE') return `프리장 시작 값 없음 · 지금 값 ${lr.at || ''} (암살자 보유 중일 수 있음)`;
  return `잔액 ${/\(/.test(String(lr.at)) ? lr.at : (L.at || lr.at)} 조회 (한국시간)`;
}
function btSplitHead(b, kind) {
  const sp = b.split, live = sp ? (sp['l' + kind] || btSplit(kind)) : btSplit(kind), used = sp ? (sp[kind] || live) : live;
  const name = `<span>${esc(kind)}</span>`;
  if (!live) return name;   // v12.29e: 백테스트 탭에 '분할수' 줄이 아직 없어도(서버가 다시 게시하기 전) 버튼은 보임
  const pend = btsPend[kind];
  if (pend && (Date.now() - pend.at > 30 * 60e3 || pend.v === used)) { delete btsPend[kind]; ls('soxl2_bts_pend', JSON.stringify(btsPend)); }
  const p = btsPend[kind], sel = p ? p.v : used;
  const btns = BTS_CHOICES[kind].map((n) => `<button class="btsb${String(n) === String(sel) ? ' on' : ''}${String(n) === String(live) ? ' live' : ''}" data-act="bts" data-k="${kind}" data-n="${n}">${n}</button>`).join('');
  const tag = btsErr[kind] ? `<span class="tag warn">${esc(btsErr[kind])}</span>` : p ? `<span class="tag ref">저장됨 · 다시 계산 중 (2분 안팎)</span>` : used !== live ? `<span class="tag warn">시험 · 실전 ${esc(live)}회</span>` : '';
  return `<span class="bts-h">${name}<span class="spn2">분할</span><span class="btsg">${btns}</span><span class="spn2">회</span>${tag}</span>`;
}
async function btsSave(kind, n) {
  const url = ls(LS.url), key = ls(LS.key);
  if (!url || !key) { openSetup(); return; }
  const live = String(btSplit(kind) || ''), b = parseBt(data.tabs['백테스트']) || {}, lv = b.split ? (b.split['l' + kind] || live) : live;
  const value = String(n) === String(lv) ? '' : String(n);   // 실전 값 고르면 칸 비움 = 실전 값
  delete btsErr[kind]; btsPend[kind] = { v: String(n), at: Date.now() }; ls('soxl2_bts_pend', JSON.stringify(btsPend)); render();
  try {
    const r = await fetch(url, { method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: key, op: 'set_bt_split', kind, value }) });
    const j = await r.json();
    if (!j.ok) { delete btsPend[kind]; ls('soxl2_bts_pend', JSON.stringify(btsPend)); render();
      btsErr[kind] = ({ OP: 'Apps Script 새 버전 배포가 필요해요', KIND: '전략 이름 오류', VALUE: '고를 수 없는 분할수', NO_ROW: "대시보드에 '백테스트 시작일' 줄이 없어요", KEY: '비밀키가 맞지 않습니다' }[j.error] || ('저장 못 함 (' + (j.error || '?') + ')')); render(); }
  } catch (e) { delete btsPend[kind]; ls('soxl2_bts_pend', JSON.stringify(btsPend)); btsErr[kind] = '연결이 안 됩니다 — 잠시 뒤 다시'; render(); }
}
document.addEventListener('click', (ev) => { const b = ev.target.closest && ev.target.closest('[data-act="bts"]'); if (b) btsSave(b.dataset.k, b.dataset.n); });
let btPending = ls('soxl2_bt_pending');
// v12.24k: 수수료는 계좌 비율이 아니라 하나 — '0.00%' (IBS3·TAIL 값이 다를 때만 둘 다)
function feeText(fee) {
  if (!fee) return '–';
  const f = (v) => { const n = parseFloat(String(v == null ? '' : v).replace('%', '')); return isFinite(n) ? n.toFixed(2) + '%' : null; };
  const a = f(fee.ib), b = f(fee.ta);
  if (a && b && a !== b) return `IBS3 ${a} · TAIL ${b}`;
  return a || b || '–';
}
function btStartBox(st) {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  if (btPending && (btPending === st.used || (btPending === '-' && st.used === st.dflt))) { btPending = null; ls('soxl2_bt_pending', null); }
  const wait = btPending ? `<div class="tiny t-warn">${btHoliday ? esc(btHoliday) + ' · ' : ''}저장됨 → ${esc(btPending === '-' ? '기본값(백테스트파일 첫 매매일)' : btPending)} · 서버가 다시 계산하는 중 (2분 안팎, ↻로 확인)</div>` : '';
  // v12.17y: 허용 범위 = 서버가 적은 값(RC206) ∩ Apps Script 범위(2016-07-01 ~ 오늘)
  const lo = st.min && st.min > '2016-07-01' ? st.min : '2016-07-01', hi = st.max && st.max < today ? st.max : today;
  btRange = { lo, hi };
  return `${esc(st.used)}${st.used === st.dflt ? ' <span class="dim tiny">(기본)</span>' : ''}
    <div class="btedit"><input type="date" id="btDate" min="${lo}" max="${hi}" value="${esc(btPending && btPending !== '-' ? btPending : btPending === '-' ? st.dflt : st.used)}">
    <button class="mini" data-act="bt-save">저장</button><button class="mini ghost" data-act="bt-reset">기본값</button></div>
    <div class="dim tiny">${NOORIG() ? '기본값 = 2020-01-02' : '기본값 = 백테스트파일 첫 매매일'} · 휴장일을 고르면 그 뒤 첫 거래일로 저장</div>
    <div id="btWarn" class="btwarn" hidden></div>${wait}<div id="btMsg" class="dim tiny">${esc(/^앱에서 바꿀 수 있음/.test(st.note) ? '' : st.note)}</div>`;
}
async function btSave(date) {
  const url = ls(LS.url), key = ls(LS.key), msg = $('btMsg');
  if (!url || !key) { openSetup(); return; }
  if (msg) msg.textContent = '저장 중…';
  try {
    const r = await fetch(url, { method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: key, op: 'set_bt_start', date }) });
    const j = await r.json();
    if (!j.ok) { if (msg) msg.textContent = { DATE: '날짜 형식이 아닙니다', RANGE: '2016-07-01부터 오늘까지만 됩니다', NO_ROW: "대시보드에 '백테스트 시작일' 줄이 없습니다", KEY: '비밀키가 맞지 않습니다' }[j.error] || ('저장 못 함 (' + (j.error || '?') + ') — Apps Script 새 버전 배포가 필요할 수 있습니다'); return; }
    btPending = date || '-'; ls('soxl2_bt_pending', btPending); render();
  } catch (e) { if (msg) msg.textContent = '연결이 안 됩니다 — 잠시 뒤 다시'; }
}
// v12.17y: 고르는 즉시 범위 확인 — 벗어나면 노란 테두리 + 저장 막음 + 이유
let btRange = { lo: '2016-07-01', hi: '9999-12-31' };
function btCheck() {
  const i = $('btDate'), s = document.querySelector('[data-act=bt-save]'), w = $('btWarn');
  if (!i || !s || !w) return true;
  const v = i.value; let msg = '';
  if (v && v < btRange.lo) msg = `⚠ ${btRange.lo} 이후 날짜만 됩니다<span>이평·RSI 계산에 시작일 앞 약 1년(250거래일) 시세가 필요해요</span>`;
  else if (v && v > btRange.hi) msg = `⚠ ${btRange.hi} 이전 날짜만 됩니다<span>결과 기간이 너무 짧아져요 (최소 20거래일)</span>`;
  const info = !msg && v && !isTD(v) ? `${v.slice(5)} 휴장 → ${nextTD(v).slice(5)}(첫 거래일)로 저장돼요` : '';   // v12.24g
  i.classList.toggle('bad', !!msg); s.disabled = !!msg; w.innerHTML = msg || esc(info); w.hidden = !(msg || info); w.classList.toggle('info', !!info);
  return !msg;
}
document.addEventListener('input', (ev) => { if (ev.target.id === 'btDate') btCheck(); });
document.addEventListener('change', (ev) => { if (ev.target.id === 'btDate') btCheck(); });
document.addEventListener('click', (ev) => {
  const ob = ev.target.closest && ev.target.closest('[data-act="otab"]');
  if (ob) { ownerTab = ob.dataset.o; render(); window.scrollTo({ top: 0 }); return; }
  const b = ev.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.act === 'bt-save') { let v = ($('btDate') || {}).value || ''; if (v && btCheck()) {   // v12.24g: 휴장일 → 그 뒤 첫 거래일로 저장
    const n = isTD(v) ? v : nextTD(v); if (n !== v) { const i = $('btDate'); if (i) i.value = n; btHoliday = `${v.slice(5)} 휴장 → ${n.slice(5)}로 저장`; } else btHoliday = ''; v = n; btSave(v); } }
  if (b.dataset.act === 'bt-reset') btSave('');
  if (b.dataset.act === 'lg-open') { logOpen[b.dataset.code] = !logOpen[b.dataset.code]; render(); return; }
  if (b.dataset.act === 'bl-open') { btLogOpen = !btLogOpen; render(); return; }
  if (b.dataset.act === 'bl-k') { btLogKind = b.dataset.k; btLogYear = null; render(); return; }
  if (b.dataset.act === 'bl-y') { btLogYear = b.dataset.y; render(); return; }
  if (b.dataset.act === 'bl-row') { if (window.matchMedia && window.matchMedia('(min-width:680px)').matches) return; btRowOpen[b.dataset.k] = !btRowOpen[b.dataset.k]; render(); return; }
  if (b.dataset.act === 'ac-new') { acctOpenNew(); return; }
  if (b.dataset.act === 'ac-edit') { acctOpenEdit(b.dataset.id); return; }
  if (b.dataset.act === 'ns-open') { nsOpen = b.dataset.code; render(); setTimeout(nsPreview, 50); }
  if (b.dataset.act === 'v1-open') { v1Open = b.dataset.code; render(); }
  if (b.dataset.act === 'v1-x') { v1Open = null; render(); }
  if (b.dataset.act === 'v1-save') v1Save(b.dataset.code, b.dataset.q);
  if (b.dataset.act === 'src-set') srcSet(b.dataset.code, b.dataset.src);
  if (b.dataset.act === 'v1-undo') v1Undo(b.dataset.code, b.dataset.id);
  if (b.dataset.act === 'cc-yes') ccYes(b);
  if (b.dataset.act === 'cc-no') { try { localStorage.setItem('soxl2.ccno.' + b.dataset.no, '1'); } catch (x) {} render(); }
  if (b.dataset.act === 'cc-ask') { try { localStorage.removeItem('soxl2.ccno.' + b.dataset.no); } catch (x) {} render(); }
  if (b.dataset.act === 'ns-x') { nsOpen = null; render(); }
  if (b.dataset.act === 'ns-save') nsSave(b.dataset.code);
  if (b.dataset.act === 'ns-undo') nsUndo(b.dataset.code);
  if (b.dataset.act === 'ce') { setEdit = { kind: b.dataset.kind, cell: b.dataset.cell, label: b.dataset.label, v: b.dataset.v, fmt: COND_FMT[b.dataset.cell] }; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); setTimeout(() => { const i = $('edVal'); if (i) i.focus(); }, 200); }
  if (b.dataset.act === 'me') { setEdit = { kind: b.dataset.kind, n: b.dataset.n, label: '분할 배수', v: b.dataset.v, fmt: 'mult' }; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); setTimeout(() => { const i = $('edVal'); if (i) i.focus(); }, 200); }
  if (b.dataset.act === 'ed-x') { setEdit = null; render(); }
  if (b.dataset.act === 'ed-save') setSave(($('edVal') || {}).value || '');
  if (b.dataset.act === 'ed-on') setSave(b.dataset.val);
  if (b.dataset.act === 'eq-log' || b.dataset.act === 'eq-lin') { eqScale = b.dataset.act === 'eq-lin' ? 'lin' : 'log'; ls('soxl2_eq_scale', eqScale === 'lin' ? 'lin' : null); render(); }
});
function viewBt() {
  const b = parseBt(data.tabs['백테스트']);
  if (!b) return `<div class="empty">'백테스트' 탭을 아직 받지 못했습니다<br><br><span class="dim">서버 RC196 설치 뒤 다음 대시보드 게시(하루 마감 = 장마감 23분 뒤, 또는 수동)부터 나옵니다</span></div>`;
  // v12.17i: 분할 배수 11회~ '파일 (빈칸)' vs '설정 1' = 둘 다 1배 → 차이 아님 (서버 RC203에서 바로잡음)
  const fake = (c) => /^배수 /.test(c.key) && /^\(?빈칸\)?$/.test(c.a.trim()) && /^1(\.0+)?$/.test(c.b.trim());
  b.changes = b.changes.filter((c) => !fake(c));
  const no = NOORIG(); if (no) { b.tabErr = false; b.changes = []; }
  const n = b.changes.length;
  const hero = `<div class="card hero c-${b.tabErr ? 'warn' : 'ok'}">
    <div class="state bt-st"><span class="dot"></span><span>${no ? '파이썬 백테스트 <small class="dim">(원본 비교 없음)</small>' : b.tabErr ? '설정 탭을 읽지 못해 백테스트파일 결과만' : n ? '파이썬 ' + n + '곳이 <span class="nw">백테스트<small>(파일)</small></span>와 다름' : '파이썬 = <span class="nw">백테스트<small>(파일)</small></span>'}</span></div>
    <div class="note2 mt8"><span>기간</span><b>${esc(b.period)} (${esc(b.years)})</b>${b.start ? `<span>시작일</span><b>${btStartBox(b.start)}</b>` : ''}<span>시드</span><b>${esc(String(b.seedNote || '$10,000').replace(/^가상\s*시드\s*/, ''))}</b><span>엔진</span><b>파이썬</b></div>
    ${b.changes.length ? `<div class="chips mt8">${b.changes.map((c) => chip('warn', `${c.kind} ${c.key} ${c.a}→${c.b}`)).join('')}</div>` : ''}
    <div class="when lg-when"><span>${esc(ago(b.updated))} · 설정 탭을 고치면 다음 게시 때 다시 계산</span><button class="mini${btLogOpen ? '' : ' ghost'}" data-act="bl-open">일자별 기록</button></div>${btLogOpen ? btLog() : ''}</div>`;
  const KP = ['최종 자산', '총수익률', '연평균 수익률', '최대 낙폭(MDD)', '매수 횟수', '올인 횟수', '올인 일수', '매도 횟수', '승률(매도 기준)', '매도당 평균 손익', '평균 보유일', '최장 보유일'];
  const SUB = { '올인 횟수': '(올인 횟수)', '올인 일수': '(올인 일수)' };   // v12.19l (RC257): 작은 글씨 괄호 두 줄 (서버가 안 주면 생략)
  const one = (kind, iF, iS) => {
    if (no) iF = iS;   // v12.26c: 원본 열 없음 — 파이썬 값만 (표는 CSS로 한 칸)
    const v = (lab, i) => (b.kpi[lab] || [])[i] || '-';
    // v12.17s: 괄호 = 세후(양도세를 다음 해 5월 그 전략 계좌에서 냈다면). 값이 같으면 괄호 없음
    const tx = (lab, i) => { const t = b.kpiTax && (b.kpiTax[lab] || [])[i]; return t && t !== '-' ? t : ''; };
    const TAXL = ['최종 자산', '총수익률', '연평균 수익률'];   // v12.19h: 세후 괄호는 이 셋만 (최대 낙폭 제외)
    const withTax = (val, t) => `${esc(val)}${t && t !== val ? `<div class="n tx">(${esc(t)})</div>` : ''}`;
    const subv = (t) => { const m = /^(\S+일) \(평균 ([^)]*)\)$/.exec(t || ''); return m ? `${esc(m[1])}<div class="n tx">평균 ${esc(m[2])}</div>` : esc(t || '-'); };
    const rows = KP.filter((lab) => !SUB[lab] || b.kpi[lab]).map((lab) => { const f = v(lab, iF), s2 = b.tabErr ? '-' : v(lab, iS);
      if (SUB[lab]) return `<div class="sub subl">${esc(SUB[lab])}</div><div class="v sub">${subv(f)}</div><div class="v sub${s2 !== f && s2 !== '-' ? ' t-warn' : ''}">${subv(s2)}</div>`;
      return `<div>${esc(({ '연평균 수익률': '연평균', '최대 낙폭(MDD)': '최대 낙폭', '승률(매도 기준)': '승률', '매도당 평균 손익': '매도당 손익' })[lab] || lab)}</div><div class="v">${withTax(f, TAXL.includes(lab) ? tx(lab, iF) : '')}</div><div class="v${s2 !== f && s2 !== '-' ? ' t-warn' : ''}">${withTax(s2, b.tabErr || !TAXL.includes(lab) ? '' : tx(lab, iS))}</div>`; }).join('')
      + (b.kpiTax && b.kpiTax['낸 양도세 합계'] ? `<div>낸 양도세</div><div class="v">${esc(tx('낸 양도세 합계', iF))}</div><div class="v">${esc(b.tabErr ? '-' : tx('낸 양도세 합계', iS))}</div>` : '');
    const endOf = (yy, i) => { const e = b.end.find((x) => x.y === yy); const r = b.yr.find((x) => x.y === yy);
      const a = e ? (e.v[i] || '') : '', p = r ? String(r.v[i] || '').replace(/^'/, '') : '';
      return a + (p ? ' (' + p + ')' : ''); };
    const pnlRow = (y) => { const f = y.v[iF] || '-', s2 = b.tabErr ? '-' : (y.v[iS] || '-');
      return `<div>${esc(y.y)}</div><div class="v ${plCls(f)}">${esc(f)}<div class="n dim">${esc(endOf(y.y, iF))}</div></div><div class="v ${plCls(s2)}${s2 !== f && s2 !== '-' ? ' t-warn' : ''}">${esc(s2)}<div class="n dim">${esc(b.tabErr ? '' : endOf(y.y, iS))}</div></div>`; };
    // v12.31b (운용자 12-31 09:58): 최근 2개 연도만 보이고, 그 앞 연도는 접기
    const pnlNew = b.pnl.slice(-2).map(pnlRow).join(''), pnlOld = b.pnl.slice(0, -2).reverse().map(pnlRow).join('');
    const pnl = pnlNew, pnlAll = b.pnl.map(pnlRow).join('');   // v12.31c (운용자 10:03): 연도별 손익 전부 접기
    const yr = b.yr.map((y) => { const f = y.v[iF] || '-', s2 = b.tabErr ? '-' : (y.v[iS] || '-');
      return `<div>${esc(y.y)}</div><div class="v ${plCls(f)}">${esc(f)}</div><div class="v ${plCls(s2)}">${esc(s2)}</div>`; }).join('');
    // RC198 cell: '125회 (59%) · +4.1% (52%)' -> top '125회 · +4.1%', below '(59%)  (52%)'
    const sc = (t) => { const m = /^(\S+) \(([^)]*)\) · (\S+) \(([^)]*)\)$/.exec(t || '');
      if (!m) return esc(t || '-');
      return `<span class="sc"><span>${esc(m[1])}<i>(${esc(m[2])})</i></span><span class="${plCls(m[3])}">${esc(m[3])}<i>(${esc(m[4])})</i></span></span>`; };
    const kIdx = kind === 'TAIL' ? 1 : 0;
    const sl = Object.keys(b.sells).map((lab) => { const f = (b.sells[lab] || [])[iF] || '-', s2 = b.tabErr ? '-' : ((b.sells[lab] || [])[iS] || '-');
      let nameH = esc(lab);
      const mocM = /^└?\s*MOC \(IBS3 (\S+) · TAIL (\S+)\)$/.exec(lab);   // v12.31b: MOC 줄 = 그 전략 일수만, 둘째 줄 작게
      if (mocM) nameH = `<span class="rl">└ MOC<i>(${esc(kIdx ? mocM[2] : mocM[1])} 보유 초과)</i></span>`;
      const lossOf = (t) => { const m = / · 손실 (\d+)$/.exec(t || ''); return m ? m[1] : null; };
      const scL = (t) => { const n = lossOf(t); return n == null ? sc(t) : sc(String(t).replace(/ · 손실 \d+$/, '')) + `<i class="dim tiny">손실 ${esc(n)}</i>`; };
      if (lab.includes('|')) { const part = lab.replace(/^(매수회차|분할) /, '').split('|')[kIdx].trim(); const m = /^(.*?) \((.*)\)$/.exec(part);
        nameH = m ? `<span class="rl">매수회차 ${esc(m[1].replace(/회차$/, ''))}<i>(${esc(m[2])})</i></span>` : '분할 ' + esc(part); }   // v12.19m: '1~3회차' -> '1~3' (운용자 12:52, 겹침)
      return `<div>${nameH}</div><div class="v">${scL(f)}</div><div class="v${s2 !== f && s2 !== '-' ? ' t-warn' : ''}">${scL(s2)}</div>`; }).join('');
    // v12.17q: 핵심 4개는 타일(설정 탭 값, 파일과 다르면 아래 작은 글씨), 나머지는 상세 표
    const tile = (lab, short, cls) => { const sv = b.tabErr ? v(lab, iF) : v(lab, iS), fv = v(lab, iF);
      return `<div class="kpi ${cls || plCls(sv)}"><small>${esc(short)}</small><b>${esc(sv)}</b><i>${!b.tabErr && fv !== sv ? '백테스트 ' + esc(fv) : '&nbsp;'}</i></div>`; };
    const tiles = `<div class="kpis btk">${tile('최종 자산', '최종 자산', 'k-n')}${tile('연평균 수익률', '연평균')}${tile('최대 낙폭(MDD)', '최대 낙폭')}${tile('승률(매도 기준)', '승률', 'k-n')}</div>`;
    return `<div class="sec bts-sec">${btSplitHead(b, kind)}</div><div class="card">${tiles}<div class="chartbox">${no ? eqChart(b.mo, iS, null, true) : eqChart(b.mo, iF, b.tabErr ? null : iS)}</div>
      <div class="subh">상세 지표${b.kpiTax ? '<span class="dim">괄호 = 세후 · 양도세를 다음 해 5월 그 전략 계좌에서 냈다면 (전략별 공제)</span>' : ''}</div><div class="sg${no ? ' one' : ''}"><div class="h">항목</div><div class="h v">백테스트</div><div class="h v">파이썬</div>${rows}</div>
      <div class="subh">매도 분석 <span class="dim">횟수 · 평균 수익률, 괄호 = 비중(횟수 / 실현 손익)</span></div><div class="sg${no ? ' one' : ''}"><div class="h">구분</div><div class="h v">백테스트</div><div class="h v">파이썬</div>${sl}</div>
      ${b.pnl.length ? `<details class="btfold"><summary class="subh">연도별 손익 <span class="dim">펼치기 · 아래 작은 글씨 = 연말 자산 (그해 수익률)</span><span class="caret">▾</span></summary><div class="sg${no ? ' one' : ''}"><div class="h">연도</div><div class="h v">백테스트</div><div class="h v">파이썬</div>${pnlAll}</div></details>` : ''}</div>`;
  };
  const hold = b.kpi['총수익률'] ? `<div class="dim small mt8">SOXL 존버(사서 들고만 있기): ${esc((b.kpi['최종 자산'] || [])[4] || '')} · 총 ${esc(b.kpi['총수익률'][4] || '-')} · 연 ${esc((b.kpi['연평균 수익률'] || [])[4] || '-')} · MDD ${esc((b.kpi['최대 낙폭(MDD)'] || [])[4] || '-')}</div>` : '';
  const foot = `<div class="dim tiny mt8">백테스트는 과거 일봉으로 시트 규칙을 그대로 돌린 결과입니다(번 돈을 다시 넣는 복리, LOC 체결 = 종가 기준, 수수료 포함). 자산이 커질수록 실제로는 체결가가 밀릴 수 있고, 예수금 부족·수동 매매는 반영되지 않습니다.</div>`;
  // RC204a 양도세: 설정 탭 조건만, 전략별 기본공제. 칸 = IBS3 | TAIL, 큰 글씨 = 세금(원), 아래 작은 글씨 = 그해 실현손익($)
  // v12.17z: 합계 열(IBS3+TAIL) 크게, IBS3·TAIL은 작게. 서버가 합계를 안 주면(옛 RC) 예전 두 칸 그대로
  const hasSum = b.tax.some((t) => t.sum);
  // 좁은 화면: '₩473,455,380' → '4억 7,346만' (넓은 화면은 원 단위 그대로)
  const won = (v) => {
    const n = Number(String(v || '').replace(/[₩,\s]/g, ''));
    if (!v || v === '-' || !isFinite(n)) return esc(v || '-');
    const man = Math.round(n / 1e4), eok = Math.floor(man / 1e4), rest = man % 1e4;
    const short = eok ? `${eok}억${rest ? ' ' + rest.toLocaleString('en-US') + '만' : ''}` : `${man.toLocaleString('en-US')}만`;
    return `<span class="wl">${esc(v)}</span><span class="ws">${esc(short)}</span>`;
  };
  const cell = (t, g) => `<div class="v">${b.tax.some((x) => x.sum) ? won(t) : esc(t || '-')}<div class="n dim">${esc(g || '')}</div></div>`;
  const sumCell = (v) => hasSum ? `<div class="v tsum">${won(v)}</div>` : '';
  const taxRows = b.tax.map((t) => `<div>${esc(t.y)}<span class="fx">${esc(String(t.fx || '').replace(/\s*\(추정\)$/, ''))}${/\(추정\)$/.test(String(t.fx || '')) ? '<i class="est">추정</i>' : ''}</span></div>${cell(t.tF, t.gF)}${cell(t.tS, t.gS)}${sumCell(t.sum)}`).join('');
  const taxSum = b.taxSum ? `<div><b>합계</b></div>${cell(b.taxSum.tF, b.taxSum.gF)}${cell(b.taxSum.tS, b.taxSum.gS)}${sumCell(b.taxSum.sum)}` : '';
  // v12.31e (운용자 12-31 10:04): 양도세 표도 접기
  const tax = b.tax.length ? `<div class="card"><details class="btfold"><summary class="subh">양도세 <span class="dim">펼치기 · 전략별 공제 · 다음 해 5월 납부</span><span class="caret">▾</span></summary>
      <div class="sg tax${hasSum ? ' tax4' : ''}"><div class="h">연도 <span class="dim">· 환율</span></div><div class="h v th2">IBS3</div><div class="h v th2">TAIL</div>${hasSum ? '<div class="h v th2 ths">합계</div>' : ''}${taxRows}${taxSum}</div>
      <div class="dim tiny mt8">큰 글씨 = 세금(원), 작은 글씨 = 그해 실현손익(달러). ${esc(b.taxNote)}</div></details></div>` : '';
  return `<div class="bt">${hero}<div class="cols eq"><div>${one('IBS3', 0, 1)}</div><div>${one('TAIL', 2, 3)}</div></div>${tax}${hold}${foot}</div>`;
}
function viewHist() {
  const h = parseHist(data.tabs['기록']);
  if (!h) return raw('기록');
  const c = (v, t) => v ? chip(kind(v), t) : '';
  const cl = parseClose(data.tabs['종가']);
  const cnt = { ok: 0, warn: 0, bad: 0, lock: 0 }; h.forEach((r) => { const k = (OVERALL[r.overall] || [K(r.overall)])[0]; if (k in cnt) cnt[k]++; });
  const legend = `<div class="legend"><span class="s-ok"><i></i>정상 ${cnt.ok}</span><span class="s-warn"><i></i>주의 ${cnt.warn}</span><span class="s-bad"><i></i>차단 ${cnt.bad}</span><span class="s-lock"><i></i>잠김 ${cnt.lock}</span><span class="s-none"><i></i>기록 없음</span></div><div class="dim tiny">잠김 = 일부러 꺼 둔 기능(애프터 매수 등)이라 문제가 아닙니다.</div>`;
  const pts = cl ? cl.filter((x) => x.pct != null) : [];
  const mx = pts.length ? pts.reduce((a, x) => Math.abs(x.pct) > Math.abs(a.pct) ? x : a) : null;
  const avgSeen = pts.filter((x) => x.seen != null); const seen = avgSeen.length ? Math.round(avgSeen.reduce((a, x) => a + x.seen, 0) / avgSeen.length / 60) : null;
  const closeSec = pts.length ? `<div class="sec">종가 차이 <span class="dim">장마감 직후 확정값 − 공식 종가</span></div><div class="card">${closeChart(cl)}
    <div class="dim small">최대 ${mx.pct > 0 ? '+' : ''}${esc(mx.pct.toFixed(2))}% (${esc(mx.day.slice(5))})${seen != null ? ` · 공식값 반영 평균 약 ${seen}분` : ''}</div>
    <details class="more"><summary>날짜별 보기</summary><div class="diff cl"><div class="dim">날짜</div><div class="dim">확정 → 공식</div><div class="dim">차이</div>${pts.slice(0, 20).map((x) =>
      `<div>${esc(x.day.slice(5))}</div><div>${esc(P(x.conf) || '-')} → ${esc(P(x.off) || '-')}</div><div class="${Math.abs(x.pct) >= 0.5 ? 't-bad' : Math.abs(x.pct) >= 0.2 ? 't-warn' : 't-ok'}">${(x.pct > 0 ? '+' : '') + x.pct.toFixed(2) + '%'}</div>`).join('')}</div></details></div>` : '';
  const list = `<details class="more"><summary>날짜별 자세히 (${h.length}일)</summary><div class="hrows">${h.map((r) => {
    const [k, l] = OVERALL[r.overall] || [K(r.overall), r.overall];
    return `<div class="hrow"><span class="d">${esc(r.day.slice(5))}</span><div class="chips">${chip(k, l)}${c(r.loc, 'LOC ' + (r.loc === 'OK' ? '전송' : r.loc === 'BLOCKED' ? '차단' : r.loc))}${c(r.shadow, '시트대조')}${c(r.py, '파이썬')}</div></div>`;
  }).join('')}</div></details>`;
  return `<div class="cols"><div><div class="sec">세션 달력 <span class="dim">평일만</span></div><div class="card">${calendar(h)}${legend}${list}</div></div><div>${closeSec}</div></div>`;
}

function raw(tab) {
  const rows = (data.tabs[tab] || []).filter((r) => !blank(r));
  if (!rows.length) return '<div class="empty">아직 내용이 없습니다</div>';
  return `<div class="card scroll"><table class="raw">${rows.map((r) => '<tr>' + r.map((x) => `<td>${esc(/^-?\d+\.\d{3,}$/.test(String(x)) ? P(x) : x)}</td>`).join('') + '</tr>').join('')}</table></div>`;
}

const VIEWS = { home: () => (ROLE === 'user' ? viewUserHome() : viewHome()), ord: viewAccounts, acct: viewAccounts, py: viewHome, strat: () => (ROLE === 'user' ? viewUserStrat() : viewStrat()), hist: viewHome,
  m_sum: () => viewMSum(), m_users: () => viewMUsers(), m_all: viewAccounts, m_ops: viewHome, m_set: viewStrat };   // v12.23d: 기록 탭 없앰 (옛 기억값 hist → 오늘)   // v12.23a: 파이썬 탭 없앰 (옛 기억값 py → 오늘)
function showVer() {
  let srv = ''; try { srv = String((parseSummary(data.tabs['요약']) || {}).server || ''); } catch (e) { srv = ''; }
  try { const h = (data.tabs['현재'] || [])[0] || []; if (h[0] === '현재' && /^RC\d+$/.test(String(h[6] || ''))) srv = String(h[6]); } catch (e) { /* 옛 서버 */ }   // RC222: 서버가 바뀌면 1분 안에 '현재' 탭에 적음
  if (ROLE === 'user') srv = '';   // v2: 서버 버전은 관리자만
  const el = $('ver'); el.textContent = APP_VER + (srv ? ' · ' + srv.replace(/\?$/, '') : '');
  el.classList.toggle('warn', srv.endsWith('?'));
  el.title = srv.endsWith('?') ? '서버 실행기 신호가 없거나 오래됨' : '앱 판 · 서버 버전';
}
function render() {
  data = muView(FULL);
  const tabs = muTabs();
  if (!tabs.some((t) => t[0] === view)) view = tabs[0][0];
  $('tabbar').innerHTML = tabs.map((t) => `<button data-v="${t[0]}" class="${t[0] === view ? 'on' : ''}"><span>${t[1]}</span>${t[2]}</button>`).join('');
  $('tabbar').classList.toggle('five', tabs.length > 3);
  try { showVer(); } catch (e) { /* 표시만 */ }
  if (!data || !data.tabs) { $('main').innerHTML = '<div class="empty">아직 받은 데이터가 없습니다<br><br>⚙에서 연결을 설정하세요</div>'; return; }
  const seg = ROLE === 'admin' ? `<div class="modeseg"><button data-mode="mine" class="${MODE === 'mine' ? 'on' : ''}">내 계좌</button><button data-mode="manage" class="${MODE === 'manage' ? 'on' : ''}">관리</button></div>` : '';
  try { $('main').innerHTML = seg + VIEWS[view](); } catch (e) { $('main').innerHTML = seg + (ROLE === 'user' ? '<div class="empty">화면을 그리지 못했어요 — ↻</div>' : raw('요약')); }
}

function banner(t, bad) { const b = $('banner'); if (!t) { b.hidden = true; return; } b.hidden = false; b.textContent = t; b.className = 'banner' + (bad ? ' bad' : ''); }
function sub(t) { $('sub').textContent = t; }

// RC218: 앱을 열거나(다시 보이거나) ↻를 누르면 '조회 요청'을 함께 보냄 → 서버가 1분 안에 메리츠 조회 → '현재' 탭
// 그동안 20초마다 다시 읽어, 서버가 이 요청에 답하면(현재 탭 D1 = 요청 시각) 멈춤.
const LIVE_POLLS = 8, LIVE_EVERY_MS = 20000;
// v12.26i (RC311): 요청 직후 'wait_live' — Apps Script가 서버 답('현재' D1 = 이 요청)을 0.7초마다 보다가 바로 돌려줌(최대 25초).
// 서버는 2초마다 요청을 확인. 답이 오면 '현재' 탭만 바꿔 다시 그림. 안 오면 예전처럼 20초마다 다시 읽음.
async function waitLive(url, key, req) {
  try {
    const r = await fetch(url, {
      method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: key, op: 'wait_live', req, u: url }),
    });
    const j = await r.json();
    if (!j || !j.ok || !j.tabs || !Array.isArray(j.tabs['현재']) || !FULL || !FULL.tabs || req !== liveReq) return false;
    FULL.tabs['현재'] = clean({ tabs: { '현재': j.tabs['현재'] } }).tabs['현재'];
    ls(LS.cache, JSON.stringify(FULL)); render();
    return !!j.done;
  } catch (e) { return false; }
}
async function load(ask = true) {
  const url = ls(LS.url), key = ls(LS.key);
  if (!url || !key) { openSetup(); return; }
  $('reload').classList.add('spin');
  try {
    const r = await fetch(url, {
      method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(ask ? { k: key, op: 'req_live', u: url } : { k: key, u: url }),
    });
    const j = await r.json();
    if (!j.ok) { banner(j.error === 'KEY' ? '비밀키가 맞지 않습니다 — ⚙에서 다시 입력하세요' : '대시보드를 읽지 못했습니다 — 잠시 뒤 ↻를 눌러 보세요', true); return; }
    if (ask) { liveReq = typeof j.req === 'string' ? j.req : ''; liveTries = 0; }
    FULL = clean(j); ROLE = j.role === 'user' ? 'user' : 'admin'; ls('soxl2.role', ROLE); ls(LS.cache, JSON.stringify(FULL)); banner('');
    sub('대시보드');
    render();
    clearTimeout(liveTimer);
    if (ask && livePending()) { const myReq = liveReq; const done = await waitLive(url, key, myReq); if (done || liveReq !== myReq) return; }   // v12.26i (RC311): 서버 답 즉시 받기
    if (livePending()) liveTimer = setTimeout(() => { liveTries += 1; load(false); }, LIVE_EVERY_MS);
    else if (liveReq && liveTries >= LIVE_POLLS) { liveReq = ''; render(); }
  } catch (e) {
    banner(data ? '연결이 안 됩니다 — 마지막으로 받은 화면입니다. 잠시 뒤 ↻' : '연결이 안 됩니다 — 인터넷 연결을 확인한 뒤 ↻를 눌러 보세요', !data);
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
  ls(LS.url, url); ls(LS.key, key); $('setup').close(); load(true);
});
$('cancel').addEventListener('click', () => $('setup').close());
$('forget').addEventListener('click', () => { [LS.url, LS.key, LS.cache, 'soxl2.role'].forEach((k) => ls(k, null)); data = null; FULL = null; ROLE = 'admin'; $('setup').close(); render(); openSetup(); });
$('gear').addEventListener('click', openSetup);
$('reload').addEventListener('click', () => load(true));
document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-sv]'); if (b) { stratSub = b.dataset.sv; ls('soxl2_strat_sub', stratSub); render(); } });
document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-mode]'); if (b) { MODE = b.dataset.mode; ls('soxl2.mode', MODE); view = MODE === 'manage' ? 'm_sum' : 'home'; render(); window.scrollTo({ top: 0 }); } });
document.addEventListener('click', (ev) => { const g = ev.target.closest && ev.target.closest('[data-act="go-acct"]'); if (g) { view = 'acct'; ls(LS.view, view); render(); window.scrollTo({ top: 0 }); } });
$('tabbar').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { view = b.dataset.v; ls(LS.view, view); render(); window.scrollTo({ top: 0 }); } });
// ───────── v2.01 (RC344) 멀티유저: 관리자 [내 계좌 | 관리] · 사용자 = 자기 계좌만 ─────────
// 사용자 키로 받은 자료는 Apps Script가 이미 걸러서 보냄(다른 사람 줄 없음). 관리자 '내 계좌'는 앱에서 관리자 소유자 계좌만 남겨 보여 줌.
function muTabs() {
  if (ROLE === 'user') return [['home', '◉', '오늘'], ['acct', '▤', '계좌'], ['strat', '⚙', '설정']];
  if (MODE === 'manage') return [['m_sum', '◎', '한눈에'], ['m_users', '👥', '사용자'], ['m_all', '▤', '계좌 전체'], ['m_ops', '⏱', '운용'], ['m_set', '⚙', '설정']];
  return [['home', '◉', '오늘'], ['acct', '▤', '계좌'], ['strat', '⚙', '설정']];
}
function muRows(name) { return (FULL && FULL.tabs && FULL.tabs[name]) || []; }
function muOwnerMap() { const m = {}; muRows('소유자보기').slice(1).forEach((r) => { if (r[0]) m[String(r[0])] = String(r[2] || 'ADMIN'); }); return m; }
function muAcctOwner(r) { return String(r[8] || '').trim() || String(r[0] || '').trim().slice(0, 1); }
function muAcctRows(tabs) {   // '설정' ① 계좌 줄들
  const rows = (tabs && tabs['설정']) || [], out = []; let on = false, head = false;
  rows.forEach((r) => { const a = String(r[0] || '').trim();
    if (/^①/.test(a)) { on = true; head = false; return; }
    if (on && /^[②③④]/.test(a)) { on = false; return; }
    if (!on) return; if (!head) { head = true; return; }
    if (a) out.push(r); });
  return out;
}
// 관리자 '내 계좌' = 소유자가 관리자 밑인 계좌만 (사용자가 아직 없으면 그대로)
function muView(F) {
  if (!F || !F.tabs || ROLE === 'user' || MODE === 'manage') return F;
  const om = muOwnerMap(); if (!Object.values(om).some((u) => u !== 'ADMIN')) return F;
  const ok = new Set(muAcctRows(F.tabs).filter((r) => (om[muAcctOwner(r)] || 'ADMIN') === 'ADMIN').map((r) => String(r[0]).trim().toUpperCase()));
  return { ...F, tabs: muFilterRows(F.tabs, ok) };
}
function muFilterRows(tabs, ok) {   // Apps Script muFilter_ 와 같은 규칙 (관리자 탭은 그대로 둠)
  const has = (v) => ok.has(String(v || '').trim().toUpperCase());
  const idOf = (r) => { for (const c of r) { const m = /^id:([A-Z0-9_]+)$/.exec(String(c || '').trim()); if (m) return m[1]; } return null; };
  const out = {};
  Object.keys(tabs).forEach((n) => { const rows = tabs[n] || [];
    if (n === '계좌현황' || n === '주문') out[n] = rows.filter((r, i) => i < 2 || has(r[0]));
    else if (n === '운용일지') out[n] = rows.filter((r, i) => i < 2 || has(r[1]));
    else if (n === '일자별기록') out[n] = rows.filter((r, i) => i < 1 || (r[0] === '회차' || r[0] === '계좌' ? has(r[1]) : true));
    else if (n === '현재' || n === '실현손익' || n === 'V1실현손익') out[n] = rows.filter((r, i) => { const id = idOf(r); return i < 2 || (id ? has(id) : true); });
    else if (n === '계좌결과') out[n] = rows.filter((r, i) => i < 2 || (r[0] === '상태' ? has(r[1]) : has(r[2])));
    else if (n === '확정보정') out[n] = rows.filter((r, i) => ['필요', '매매', '보정'].includes(String(r[0])) ? has(r[1]) : true);
    else if (n === '설정') { let b = '', h = 0; out[n] = rows.filter((r) => { const a = String(r[0] || '').trim();
      if (/^[①②③④]/.test(a)) { b = a[0]; h = 0; return true; } if (!b || r.every((x) => String(x).trim() === '')) return true;
      if (!h) { h = 1; return true; } return b === '①' || b === '④' ? has(a) : true; }); }
    else out[n] = rows; });
  return out;
}
// 사용자: '내정보' 탭 = [내정보, uid, 이름, 등급] / [한도, 총투자, 계좌수, 전략, 분할수] / [동의문구, 판, 글] / [소유자, id, 이름]…
function muMe() {
  const rows = muRows('내정보'); const o = { uid: '', name: '', grade: '', cap: 0, accts: 0, kinds: ['IBS3', 'TAIL'], splits: null, consentVer: '', consent: '', owners: [] };
  rows.forEach((r) => {
    if (r[0] === '내정보') Object.assign(o, { uid: r[1], name: r[2], grade: r[3] });
    if (r[0] === '한도') { o.cap = num(r[1]) || 0; o.accts = num(r[2]) || 0; o.kinds = String(r[3] || '').split(',').filter(Boolean); o.splits = {};
      String(r[4] || '').split(';').forEach((p) => { const m = /^(IBS3|TAIL):([\d,]+)$/.exec(p.trim()); if (m) o.splits[m[1]] = m[2].split(',').map(Number); }); }
    if (r[0] === '동의문구') { o.consentVer = r[1]; o.consent = r[2]; }
    if (r[0] === '소유자') o.owners.push({ id: r[1], name: r[2] });
  });
  return o;
}
function muSplitChoices(kind) { if (ROLE === 'user') { const L = muMe().splits; if (L && L[kind]) return L[kind]; } return SPLIT_CH[kind] || []; }
function muKinds() { return ROLE === 'user' ? muMe().kinds : ['IBS3', 'TAIL']; }
const MU_ERR = { ADMIN_ONLY: '관리자만 할 수 있어요', NOT_YOURS: '내 계좌가 아니에요', OWNER_NOT_YOURS: '내가 등록한 소유자를 골라 주세요', LIMIT_ACCOUNTS: '계좌 수 한도에 닿았어요',
  LIMIT_KIND: '쓸 수 없는 전략이에요', LIMIT_SPLITS: '고를 수 없는 분할수예요', LIMIT_CAP: '총투자금액 한도를 넘어요', CONSENT: '실전 전환 동의가 필요해요', OID: '소유자 ID는 영문 대문자·숫자 1~12자',
  OID_TAKEN: '이미 있는 소유자 ID예요', UID: '사용자 ID는 영문 대문자로 시작 2~12자', UID_TAKEN: '이미 있는 사용자 ID예요', GRADE: '등급을 고르세요', NAME: '이름을 넣으세요', VALUE: '값 형식이 맞지 않아요',
  NO_USER: '사용자를 찾지 못했어요', NO_OWNER: '소유자를 찾지 못했어요', FIELD: '바꿀 칸이 맞지 않아요', OP: '지원하지 않는 요청', NO_DATA_URL: '데이터 주소가 아직 기록 전 — 관리자 앱을 한 번 열면 기록돼요' };
Object.assign(ACCT_ERR, MU_ERR);

// ── 사용자 오늘 ──
function muSumInfo() { const o = { day: '', next: '', acct: {} }; let inA = false;
  (data.tabs['요약'] || []).forEach((r) => { if (r[0] === 'NY 세션') o.day = r[1]; if (r[0] === '다음 사전점검') o.next = r[1]; if (r[0] === '계좌별') { inA = true; return; }
    if (inA && r[0] && r[1]) (o.acct[r[1]] = o.acct[r[1]] || []).push({ stage: r[0], kind: K(r[2]), code: r[4], reason: r[5] }); });
  return o; }
function viewUserHome() {
  const s = muSumInfo(), L = parseLive(data.tabs['현재']), S = L && L.sess, me = muMe();
  const sc = sessionCard(L, s.day), newDay = !!sc.newDay, lastD = String(s.day || '').slice(5);
  const foot = sc.nxtTxt ? `<span>${sc.nxtTxt}</span>` : s.next ? `<span>⏭ 다음 사전점검 <b>${esc(nextText(s.next))}</b></span>` : '<span></span>';
  const live = S && ['프리장', '정규장'].includes(S.phase) ? L.quote : null;
  const px = live && live.c != null ? `<div class="hero-px">SOXL <b>${esc(P(live.c))}</b> <span class="dim small">시 ${esc(P(live.o))} · 고 ${esc(P(live.h))} · 저 ${esc(P(live.l))} · ${esc(live.at)} 조회</span></div>` : '';
  const issues = []; Object.keys(s.acct).forEach((a) => s.acct[a].forEach((r) => { if (r.kind === 'bad' || r.kind === 'warn') issues.push({ k: r.kind, t: `${NAME(a)} ${stageName({ name: r.stage })}`, d: koWhy(r.reason, r.code) }); }));
  const hk = issues.some((x) => x.k === 'bad') ? 'bad' : issues.length ? 'warn' : 'ok';
  const band = `<div class="card hero c-${newDay ? 'run' : hk}"><div class="hero-top"><div class="state"><span class="dot"></span>${sc.head || esc(LABEL[hk])}</div><span class="when">${esc((L && L.at) || '')} 갱신</span></div>
    ${px}${S ? dayFlow(S) : ''}<div class="hero-foot">${foot}<span class="dim">${esc(me.name || '')}</span></div></div>`;
  const todo = [];
  if (L) { L.runway.filter((r) => r.st === '이체 권장' || r.st === '부족').forEach((r) => todo.push({ k: r.st === '부족' ? 'bad' : 'warn', tag: '이체', t: `${r.id ? NAME(r.id) : r.owner} 예수금 ${r.n}회분 — 23:50 전에 이체 ${r.st === '부족' ? '필요' : '권장'}`, d: '' }));
    L.cash.filter((c) => c.short > 0).forEach((c) => todo.push({ k: 'bad', tag: '부족', t: `${c.id ? NAME(c.id) : c.owner} 오늘 예상 매수에 ${USDC(c.short)} 부족 — 23:50 전 이체`, d: `주문가능 ${USDC(c.able)}` })); }
  try { fixTodo().forEach((x) => todo.push(x)); } catch (e) { /* 확정보정 없음 */ }
  if (!newDay) issues.forEach((x) => todo.push({ k: x.k, tag: x.k === 'bad' ? '차단' : '확인', t: x.t, d: x.d }));
  const todoC = todo.length ? `<div class="card todo"><div class="todo-h">👉 할 일 <span class="dim">${todo.length}건</span></div>${todo.map((x) =>
    `<div class="ti"><span class="chip s-${x.k}">${esc(x.tag)}</span><div><b>${esc(x.t)}</b>${x.d ? `<small>${esc(x.d)}</small>` : ''}</div></div>`).join('')}</div>` : '';
  const o = parseOrders(data.tabs['주문']); const v1 = o ? o.orders.filter((x) => !EXTK(x)) : [];
  const nF = v1.filter((x) => num(x.fqty) > 0).length;
  const acc = `<button class="card osum" data-act="go-acct"><span><b>${newDay ? `지난 거래일(${esc(lastD)}) 주문` : '오늘 주문'}</b> · ${v1.length ? `${v1.length}건 · 체결 ${nF}건` : '없음'}</span><span class="dim">계좌 탭 ›</span></button>`;
  const none = muAcctRows(data.tabs).length ? '' : `<div class="card empty">아직 계좌가 없어요<br><span class="dim">설정 › 계좌설정에서 소유자와 계좌를 등록하세요</span></div>`;
  return `${band}${todoC}${none}${acc}`;
}
// ── 사용자 설정 = [계좌설정 | 백테스트] ──
function viewUserStrat() {
  if (stratSub !== 'bt') stratSub = 'acct';
  const B = (v, t) => `<button data-sv="${v}" class="${stratSub === v ? 'on' : ''}">${t}</button>`;
  const seg = `<div class="subseg">${B('acct', '계좌설정')}${B('bt', '백테스트')}</div>`;
  if (stratSub === 'bt') return seg + viewBt();
  const st = parseSet(data.tabs['설정']);
  return seg + muOwnerCard() + (st ? acctList(st, null) : '<div class="card empty">설정을 아직 받지 못했어요</div>');
}
function muOwnerCard() {
  const me = muMe();
  const rows = me.owners.map((x) => `<div class="r"><span><b>${esc(x.name)}</b> <span class="dim tiny">${esc(x.id)}</span></span><button class="mini" data-act="ow-edit" data-o="${esc(x.id)}" data-n="${esc(x.name)}">이름 바꾸기</button></div>`).join('');
  return `<div class="sec">소유자 <span class="dim">계좌 명의 · 본인·가족</span></div><div class="card rows">${rows || '<div class="dim small pad">아직 없어요 — 먼저 소유자를 등록하세요</div>'}
    <button class="newbtn" data-act="ow-new">＋ 소유자 등록</button></div>`;
}
async function muOwnerNew(uid) {
  const oid = (prompt('소유자 ID (영문 대문자·숫자 1~12자, 등록 뒤 고정)\n예: MOM, YUN2') || '').trim().toUpperCase(); if (!oid) return;
  const name = (prompt('표시 이름 (언제든 바꿀 수 있음)', oid) || '').trim();
  const b = { op: 'owner_new', oid, name }; if (uid) b.uid = uid;
  const j = await v1Post(b).catch(() => null);
  if (!j || !j.ok) { alert(MU_ERR[(j && j.error) || ''] || '등록 못 함 (' + ((j && j.error) || '연결') + ')'); return; }
  load(false);
}
async function muOwnerRename(oid, cur) {
  const name = (prompt(oid + ' 새 표시 이름', cur || '') || '').trim(); if (!name) return;
  const j = await v1Post({ op: 'owner_edit', oid, name }).catch(() => null);
  if (!j || !j.ok) { alert(MU_ERR[(j && j.error) || ''] || '저장 못 함'); return; }
  load(false);
}

// ── 관리: 한눈에 · 사용자 ──
function muUsers() {   // 사용자보기: [사용자ID, 이름, 상태, 등급, 총투자상한, 계좌수상한, 전략, 분할수, 텔레그램, 만든, 바꾼 칸, 연결]
  return muRows('사용자보기').slice(1).filter((r) => r[0]).map((r) => ({ uid: r[0], name: r[1], state: r[2], grade: r[3], cap: r[4], accts: r[5], kinds: r[6], splits: r[7], tg: r[8], made: r[9], changed: String(r[10] || '').split(',').filter(Boolean), link: r[11] }));
}
function muGrades() { const g = {}; muRows('등급').slice(1).forEach((r) => { if (r[0]) g[r[0]] = { cap: r[1], accts: r[2], kinds: r[3], splits: r[4] }; }); return g; }
function muStat() {   // 사용자별 계좌·실전·시드·잔액
  const om = muOwnerMap(), res = (parseAcctRes(muRows('계좌결과')) || { status: {} }).status, L = parseLive(muRows('현재'));
  const by = {};
  muAcctRows(FULL.tabs).forEach((r) => { const id = String(r[0]).trim().toUpperCase(), u = om[muAcctOwner(r)] || 'ADMIN';
    const b = by[u] = by[u] || { n: 0, live: 0, seed: 0, bal: 0 }; b.n += 1;
    if (res[id] === '실전') { b.live += 1; b.seed += num(String(r[4]).replace(/[,$]/g, '')) || 0; }
    const lv = L && L.accts.find((a) => ROWIS(a, id)); if (lv && lv.tot) b.bal += lv.tot; });
  return by;
}
function viewMSum() {
  const us = muUsers(), st = muStat(), all = Object.values(st).reduce((a, b) => ({ n: a.n + b.n, live: a.live + b.live, bal: a.bal + b.bal }), { n: 0, live: 0, bal: 0 });
  const row = (uid, name, grade, state) => { const b = st[uid] || { n: 0, live: 0, seed: 0, bal: 0 };
    return `<div class="r"><span><b>${esc(name)}</b> <span class="dim tiny">${esc(uid === 'ADMIN' ? '관리자' : uid + ' · ' + grade)}${state === '중지' ? ' · <span class="t-bad">중지</span>' : ''}</span></span><span class="num">계좌 ${b.n} · 실전 ${b.live} · ${USD0(b.bal)}</span></div>`; };
  return `<div class="card hero c-ok"><div class="state"><span class="dot"></span>사용자 ${us.length}명 · 계좌 ${all.n}개</div><div class="when">실전 ${all.live}개 · 잔액 합계 ${esc(USD0(all.bal))} (앱을 열 때 조회)</div></div>
    <div class="sec">사용자별</div><div class="card rows">${row('ADMIN', '관리자 (나)', '', '')}${us.map((u) => row(u.uid, u.name, u.grade, u.state)).join('')}</div>
    <div class="card edtip">단계·파이썬 대조는 <b>운용</b>, 전략 조건·백테스트는 <b>설정</b>, 모든 계좌는 <b>계좌 전체</b>에서 봐요</div>`;
}
let muLinkShow = null;   // { uid, link }
function viewMUsers() {
  const us = muUsers(), st = muStat(), om = muOwnerMap(), G = muGrades();
  const owners = (uid) => Object.keys(om).filter((o) => om[o] === uid);
  const F = { cap: '총투자상한', accts: '계좌수', kinds: '전략', splits: '분할수' };
  const card = (u) => { const b = st[u.uid] || { n: 0, live: 0, seed: 0, bal: 0 }, g = G[u.grade] || {};
    const lim = Object.keys(F).map((f) => { const v = u[f] !== '' && u[f] != null ? u[f] : g[f]; const ch = u.changed.includes(f);
      return `<span class="lim${ch ? ' ch' : ''}" data-act="mu-set" data-u="${esc(u.uid)}" data-f="${f}" data-v="${esc(u[f] || '')}">${F[f]} <b>${esc(f === 'cap' ? USD0(num(v) || 0) : v || '-')}</b>${ch ? '<i>바꿈</i>' : ''}</span>`; }).join('');
    const link = muLinkShow && muLinkShow.uid === u.uid ? `<div class="linkbox"><div class="tiny dim">연결 링크 (10분 · 1회) — 사용자에게 보내 주세요</div><input readonly value="${esc(muLinkShow.link)}"><div class="row"><button class="mini" data-act="mu-copy">복사</button>${navigator.share ? '<button class="mini" data-act="mu-share">보내기</button>' : ''}</div></div>` : '';
    return `<div class="card ucard${u.state === '중지' ? ' sim' : ''}"><div class="acct-h"><span><b>${esc(u.name)}</b> <span class="dim tiny">${esc(u.uid)}</span></span><span class="chips">${chip(u.state === '사용' ? 'ok' : 'bad', u.state)}${chip('skip', u.grade)}${u.link === '연결됨' ? '' : chip('warn', '연결 전')}</span></div>
      <div class="dim small">계좌 ${b.n} · 실전 ${b.live} (시드 ${USD0(b.seed)}) · 잔액 ${USD0(b.bal)}</div>
      <div class="lims">${lim}</div>
      <div class="dim small mt8">소유자 ${owners(u.uid).map(esc).join(', ') || '없음'} <button class="mini" data-act="ow-new" data-u="${esc(u.uid)}">＋ 소유자</button> <button class="mini" data-act="ow-move" data-u="${esc(u.uid)}">소유자 옮겨 오기</button></div>
      <div class="row mt8"><button class="mini" data-act="mu-grade" data-u="${esc(u.uid)}" data-g="${esc(u.grade)}">등급 바꾸기</button><button class="mini" data-act="mu-pair" data-u="${esc(u.uid)}">연결 링크 ${u.link === '연결됨' ? '다시' : ''} 만들기</button>
      <button class="mini ${u.state === '사용' ? 'warnb' : ''}" data-act="mu-state" data-u="${esc(u.uid)}" data-s="${u.state === '사용' ? '중지' : '사용'}">${u.state === '사용' ? '중지' : '다시 사용'}</button></div>${link}</div>`; };
  const gcard = `<div class="sec">등급 기본값 <span class="dim">사용자를 만들거나 등급을 바꿀 때 채워 주는 값 · 누르면 바꿈</span></div><div class="card rows">${Object.keys(G).map((k) =>
    `<div class="r"><span><b>${esc(k)}</b></span><span class="lims">${Object.keys(F).map((f) => `<span class="lim" data-act="gr-set" data-g="${esc(k)}" data-f="${f}" data-v="${esc(G[k][f] || '')}">${F[f]} <b>${esc(f === 'cap' ? USD0(num(G[k][f]) || 0) : G[k][f] || '-')}</b></span>`).join('')}</span></div>`).join('')}</div>`;
  return `<div class="sec">사용자 <span class="dim">관리자가 만들면 승인 · 사람마다 키 1개</span></div>${us.map(card).join('') || '<div class="card empty">아직 사용자가 없어요</div>'}
    <button class="card newbtn" data-act="mu-new">＋ 사용자 만들기</button>${gcard}
    <div class="card edtip">관리자 밑 소유자: ${owners('ADMIN').map(esc).join(', ') || '(소유자 탭에 없는 소유자는 모두 관리자 것)'}</div>`;
}
async function muAdmin(body, okMsg) {
  const j = await v1Post(body).catch(() => null);
  if (!j || !j.ok) { alert(MU_ERR[(j && j.error) || ''] || '저장 못 함 (' + ((j && j.error) || '연결') + ') — Apps Script 새 버전 배포가 필요할 수 있어요'); return null; }
  if (j.link) muLinkShow = { uid: j.uid, link: j.link }; else if (j.linkError) alert(MU_ERR[j.linkError] || j.linkError);
  if (okMsg) banner(okMsg); setTimeout(() => banner(''), 2500);
  await load(false); return j;
}
const MU_HINT = { cap: '총투자금액 상한 (달러, 빈칸 = 등급 기본값)', accts: '계좌 수 상한 (빈칸 = 등급 기본값)', kinds: '전략 (IBS3 또는 IBS3,TAIL · 빈칸 = 기본값)', splits: '분할수 (예 IBS3:9,10,12;TAIL:8,9,10 · 빈칸 = 기본값)' };
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest && ev.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'ow-new') return muOwnerNew(b.dataset.u || '');
  if (a === 'ow-edit') return muOwnerRename(b.dataset.o, b.dataset.n);
  if (ROLE !== 'admin') return;
  if (a === 'mu-new') { const uid = (prompt('사용자 ID (영문 대문자로 시작 2~12자, 고정)\n예: YOON') || '').trim().toUpperCase(); if (!uid) return;
    const name = (prompt('이름') || '').trim(); if (!name) return;
    const grade = (prompt('등급: 비기너 또는 프로', '비기너') || '').trim();
    return muAdmin({ op: 'user_new', uid, name, grade }, '사용자를 만들었어요 — 연결 링크를 보내 주세요'); }
  if (a === 'mu-pair') return muAdmin({ op: 'user_pair', uid: b.dataset.u });
  if (a === 'mu-state') { if (!confirm(b.dataset.u + (b.dataset.s === '중지' ? ' 사용자를 중지합니다.\n그 키로는 앱이 안 열려요 (계좌 주문은 따로 — 필요하면 계좌를 조회 전용으로 내리세요). 계속할까요?' : ' 사용자를 다시 씁니다.'))) return;
    return muAdmin({ op: 'user_set', uid: b.dataset.u, field: 'state', value: b.dataset.s }); }
  if (a === 'mu-grade') { const g = (prompt('등급: 비기너 또는 프로\n(바꾸면 이 사용자의 한도 칸은 새 등급 기본값으로)', b.dataset.g === '프로' ? '비기너' : '프로') || '').trim(); if (!g) return;
    return muAdmin({ op: 'user_set', uid: b.dataset.u, field: 'grade', value: g }); }
  if (a === 'mu-set') { const v = prompt(MU_HINT[b.dataset.f], b.dataset.v); if (v == null) return;
    return muAdmin({ op: 'user_set', uid: b.dataset.u, field: b.dataset.f, value: v.trim() }); }
  if (a === 'gr-set') { const v = prompt(b.dataset.g + ' · ' + MU_HINT[b.dataset.f].replace(/ \(.*빈칸.*\)/, ''), b.dataset.v); if (v == null || !v.trim()) return;
    return muAdmin({ op: 'grade_set', grade: b.dataset.g, field: b.dataset.f, value: v.trim() }); }
  if (a === 'ow-move') { const oid = (prompt('이 사용자에게 옮길 소유자 ID\n(그 소유자의 계좌가 모두 이 사용자에게 보여요)') || '').trim().toUpperCase(); if (!oid) return;
    const has = muRows('소유자보기').slice(1).some((r) => r[0] === oid);
    return has ? muAdmin({ op: 'owner_edit', oid, uid: b.dataset.u }) : muAdmin({ op: 'owner_new', oid, name: oid, uid: b.dataset.u }); }
  if (a === 'mu-copy') { try { await navigator.clipboard.writeText(muLinkShow.link); banner('복사했어요'); setTimeout(() => banner(''), 2000); } catch (e) { alert(muLinkShow.link); } return; }
  if (a === 'mu-share') { try { await navigator.share({ title: 'SOXL V1 연결', url: muLinkShow.link }); } catch (e) { /* 취소 */ } }
});

// v12.24j: 폰은 앱을 '다시 띄울' 때 새로 시작하지 않고 백그라운드에서 이어서 보여 줌 → 3분 넘게 안 보다가 다시 열면 오늘 탭부터(운용자 12-24 06:48)
let hiddenAt = 0;
const BACK_HOME_MS = 3 * 60e3;
const backHome = () => { if (hiddenAt && Date.now() - hiddenAt >= BACK_HOME_MS && view !== muTabs()[0][0]) { view = muTabs()[0][0]; render(); window.scrollTo({ top: 0 }); } hiddenAt = 0; };
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  backHome();
  if (ls(LS.key)) load(true);
});
window.addEventListener('pageshow', (ev) => { if (ev.persisted) { view = muTabs()[0][0]; render(); window.scrollTo({ top: 0 }); } });

view = MODE === 'manage' && ROLE === 'admin' ? 'm_sum' : 'home';   // v12.23m: 앱을 처음 띄우면 늘 오늘 탭부터(운용자 12-23 15:51), 띄운 뒤 바꾸는 건 그대로
try { const c = JSON.parse(ls(LS.cache) || 'null'); if (c && c.tabs) { FULL = clean(c); sub('마지막 받은 화면'); } } catch (e) {}
render();
pairFromHash().then(() => load(true));
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
}
