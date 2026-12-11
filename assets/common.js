/* 민원 조회 콘솔 — 두 페이지가 공유하는 유틸 */
'use strict';

const COLS = ["접수번호","민원유형","유입경로","등록일","접수일","처리기한","완료일","고객요구유형",
              "제목","질문","답변","상위완료유형","완료유형","처리부서","처리자"];
const DW = '월화수목금토일';

const $ = id => document.getElementById(id);
const nf = n => Number(n).toLocaleString('ko-KR');
const day = s => (s || '').slice(0, 10);

function esc(s){
  return (s == null ? '' : String(s)).replace(/[&<>"]/g, m =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m]));
}
/* 마스킹 토큰 <이름_1> 을 강조 표시한다 */
function tokens(s){
  return esc(s).replace(/&lt;([^&]{1,18}?_\d+)&gt;/g, '<span class="tok">&lt;$1&gt;</span>');
}
/* 이 건에서 무엇을 몇 개 가렸는지 — 종류별로 센다.
   <이름_1> 같은 토큰의 밑줄 앞부분이 종류다. 같은 번호는 같은 값을
   가리키므로 중복은 하나로 센다. */
function maskSummary(r){
  const seen = new Map();
  for (const col of ['제목', '질문', '답변']){
    const t = r[col] || '';
    const re = /<([^<>]{1,18}?)_(\d+)>/g;
    let m;
    while ((m = re.exec(t))){
      const kind = m[1];
      if (!seen.has(kind)) seen.set(kind, new Set());
      seen.get(kind).add(m[2]);
    }
  }
  return [...seen].map(([k, v]) => [k, v.size]).sort((a, b) => b[1] - a[1]);
}
function dowOf(iso){
  const d = new Date(iso + 'T00:00:00');
  return DW[(d.getDay() + 6) % 7];
}

/* 처리기한 경과 여부로 상태를 판정한다 */
function status(r){
  if (r['완료일']) return (day(r['완료일']) > day(r['처리기한'])) ? ['기한초과','over'] : ['완료','done'];
  return ['미완료','open'];
}

/* RFC4180 — 질문·답변 본문에 쉼표와 줄바꿈이 들어있어 따옴표 처리가 필수다 */
function parseRecords(text){
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++){
    const c = text[i];
    if (q){
      if (c === '"'){ if (text[i+1] === '"'){ f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ','){ row.push(f); f = ''; }
    else if (c === '\n'){ row.push(f); f = ''; rows.push(row); row = []; }
    else if (c !== '\r') f += c;
  }
  if (f.length || row.length){ row.push(f); rows.push(row); }
  return rows;
}

/* 열 이름 정리 — 엑셀(xlsx)에서 CSV 로 내보내면 열 이름이 그대로 오지 않는다.
   셀 안 줄바꿈('처리\n부서'), 앞뒤·중간 공백, 줄바꿈 없는 공백(NBSP),
   눈에 안 보이는 BOM·ZWSP 가 섞인다. 화면의 열 이름에는 공백이 없으므로
   공백류를 전부 지우고 비교한다. */
function normHead(h){
  return String(h == null ? '' : h).replace(/[\s\u00A0\u200B-\u200D\u2060\uFEFF]+/g, '');
}

/* 제목 행 찾기 — 엑셀 시트 위쪽의 표 제목('민원 목록 2026.11')이나 빈 줄이
   CSV 첫 줄로 따라 나온다. 그 줄을 열 이름으로 읽으면 모든 열이 '없다'가 된다.
   앞쪽 20줄 안에서 아는 열 이름이 가장 많이 나오는 줄을 제목 행으로 본다. */
function findHeader(rows){
  const known = new Set(COLS);
  let best = -1, bestHit = 0;
  for (let i = 0; i < Math.min(rows.length, 20); i++){
    const hit = rows[i].filter(c => known.has(normHead(c))).length;
    if (hit > bestHit){ best = i; bestHit = hit; }
  }
  if (bestHit >= 3) return best;
  return rows.findIndex(r => r.some(c => c.trim() !== ''));   // 모르는 열뿐이면 첫 비어있지 않은 줄
}

function parseCSV(text){
  const rows = parseRecords(text);
  const at = rows.length ? findHeader(rows) : -1;
  if (at < 0){ const out = []; out.headAt = 1; return out; }
  const head = rows[at].map(normHead);
  const out = rows.slice(at + 1)
    .filter(r => r.length > 1 && r.some(c => c.trim() !== ''))   // 엑셀이 남기는 ',,,,' 빈 줄
    .map(r => { const o = {}; head.forEach((h, i) => { if (h) o[h] = (r[i] ?? '').trim(); }); return o; });
  out.headAt = at + 1;          // 제목 행이 몇 번째 줄인지 — 오류 위치를 알려줄 때 쓴다
  return out;
}
function toCSV(rows, cols){
  const q = v => { v = v == null ? '' : String(v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const out = [cols.join(',')];
  for (const r of rows) out.push(cols.map(c => q(r[c])).join(','));
  return '﻿' + out.join('\r\n') + '\r\n';   /* BOM 이 없으면 엑셀에서 한글이 깨진다 */
}

/* 파일 저장 — 아티팩트 뷰어에서는 뷰어가 중재하고, 일반 웹에서는 브라우저가 직접 받는다 */
let SAVER = null;
(async () => { try { SAVER = await window.claude?.use?.('downloads'); } catch (e) { SAVER = null; } })();
const SAVE_MSG = {
  declined:'저장을 취소했습니다.', too_large:'파일이 너무 큽니다. 범위를 좁혀 주세요.',
  rate_limited:'저장 요청이 많습니다. 잠시 후 다시 시도해 주세요.',
  rejected_extension:'이 형식은 저장할 수 없습니다.', bad_request:'저장 요청이 잘못되었습니다.'
};
async function saveFile(name, text, mime){
  const blob = new Blob([text], {type: mime || 'text/csv'});
  if (SAVER){
    const r = await SAVER.save({ filename: name, data: blob });
    return r.status === 'delivered' ? '전달했습니다.' : '저장했습니다.';
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return '브라우저 다운로드를 확인하세요.';
}
function saveError(err){
  return SAVE_MSG[(err && err.code) || ''] || '저장할 수 없습니다. 복사를 사용해 주세요.';
}
async function copyText(text, btn, label){
  try { await navigator.clipboard.writeText(text); btn.textContent = '복사됨'; }
  catch (e) { btn.textContent = '복사 실패'; }
  setTimeout(() => { btn.textContent = label; }, 1800);
}

/* 다운로드 이력 — 운영계에서는 서버 로그여야 한다 (안전성 확보조치 기준 제8조) */
const HK = 'cs-dl-hist';
const readHist = () => { try { return JSON.parse(localStorage.getItem(HK) || '[]'); } catch (e) { return []; } };
function pushHist(entry){
  const h = readHist();
  h.unshift(Object.assign({ t:new Date().toISOString() }, entry));
  try { localStorage.setItem(HK, JSON.stringify(h.slice(0, 30))); } catch (e) {}
  return h;
}
function stamp(iso){
  const d = new Date(iso), p = v => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} `
       + `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* 데이터 로드 — 모든 페이지가 같은 경로를 본다
   서버·GitHub Pages 에서는 fetch() 로 읽는다. index.html 을 더블클릭해 file:// 로 열면
   브라우저가 fetch() 를 막으므로, 그때만 tools/embed_data.py 가 만든 같은 이름의 .js 를
   <script> 로 불러온다. 서버에서는 .js 를 받지 않아 6.5MB 를 두 번 내려받지 않는다. */
function loadEmbedded(path){
  window.__EMBED = window.__EMBED || {};
  if (path in window.__EMBED) return Promise.resolve(window.__EMBED[path]);
  return new Promise(res => {
    const s = document.createElement('script');
    s.src = path.replace(/\.(csv|json)$/, '.js'); s.charset = 'utf-8';
    s.onload = () => res(window.__EMBED[path] ?? null);
    s.onerror = () => res(null);
    document.head.appendChild(s);
  });
}
async function readText(path){
  try { const r = await fetch(path); if (r.ok) return await r.text(); } catch (e) {}
  return loadEmbedded(path);
}
async function loadCSV(path){
  const t = await readText(path);
  return t == null ? null : parseCSV(t);
}
async function loadJSON(path){
  const t = await readText(path);
  try { return t == null ? null : JSON.parse(t); } catch (e) { return null; }
}
