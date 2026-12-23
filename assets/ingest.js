'use strict';
/* ingest.js — CSV 추가와 데이터 초기화
 *
 * 무엇을 하나
 *   화면에 올라와 있는 데이터에 CSV 를 더하고, 더한 것을 전부 되돌린다.
 *   더한 데이터는 이 브라우저에만 쌓인다. 서버가 없으므로 다른 PC 에는
 *   보이지 않고, 올린 사람 외에는 아무도 볼 수 없다.
 *
 * 받기 전에 두 번 본다
 *   1) 컬럼 — 화면이 쓰는 열이 하나라도 없으면 받지 않는다. 받아 놓고
 *      빈 화면을 보여주느니 이유를 말하고 거절하는 편이 낫다.
 *   2) 개인정보 — pii_mask.py 의 잔존검사와 같은 규칙으로 본문을 훑는다.
 *      이름·연락처가 남아 있는 파일은 받지 않는다. 이 콘솔은 마스킹을
 *      통과한 데이터만 다루기로 하고 만든 것이고, 한 번 브라우저에
 *      들어오면 그 PC 에 남는다.
 *
 * 어디에 쌓이나
 *   IndexedDB. 용량이 커서 수만 행도 들어간다. 더블클릭(file://)으로 열면
 *   브라우저가 막는 경우가 있는데, 그때는 이번 세션에만 들고 있다가
 *   창을 닫으면 사라진다 — 화면에 그렇게 적는다.
 *
 * 엑셀에서 내보낸 CSV
 *   xlsx 를 엑셀의 'CSV(쉼표로 분리)'로 저장하면 UTF-8 이 아니라 CP949 로
 *   저장되고, 표 위쪽 제목 줄과 셀 안 줄바꿈이 열 이름과 함께 따라온다.
 *   예전에는 이 파일의 열 이름을 하나도 읽지 못해 '필요한 열이 없습니다'로
 *   거절했다. 이제는 인코딩을 먼저 가리고(UTF-8 → CP949), 제목 행을 찾아
 *   열 이름을 정리한 뒤(common.js parseCSV), 날짜 표기를 맞춘다.
 */
const Ingest = (function (){

  const DB_NAME = 'korail-cs', STORE = 'added', DB_VER = 1;
  const MAX_BYTES = 20 * 1024 * 1024;          // 20MB — 그 이상은 서버가 받을 일이다

  /* 화면이 반드시 읽는 열. slim.csv 와 같은 구성이다. */
  const REQUIRED = ['접수번호', '민원유형', '유입경로', '등록일',
                    '처리기한', '완료일', '제목', '처리부서', '완료유형'];

  /* 잔존 개인정보 — tools/pii_mask.py 의 audit 와 같은 규칙.
     토큰(<이름_1>)은 이미 가려진 값이므로 걸리지 않아야 한다. */
  const LEAK = [
    ['휴대전화', /01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}/],
    ['유선전화', /0(?:2|3[1-3]|4[1-4]|5[1-5]|6[1-4]|70)[-.\s]?\d{3,4}[-.\s]?\d{4}/],
    ['이메일', /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/],
    ['주민등록번호', /\d{6}\s*-\s*[1-8]\d{6}/],
    ['카드번호', /\d{4}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4}/],
    ['계좌번호', /\d{2,6}-\d{2,6}-\d{2,8}/],
    ['IP주소', /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/],
    ['연속숫자7자리이상', /(?<![\d.,-])\d{7,}(?![\d.,-])/],
  ];
  const SCAN_COLS = ['제목', '질문', '답변'];

  let memOnly = false;      // IndexedDB 를 못 쓰는 환경
  let memRows = [];

  /* 기본 더미를 숨겼는지. 지우는 것이 아니라 읽지 않는 것이다 —
     data/slim.csv 는 배포물의 일부라 브라우저가 지울 수 없고, 지울
     이유도 없다. 플래그만 세워 두고 다시 켤 수 있게 둔다. */
  const BASE_KEY = 'korail-cs.base-hidden';
  let memBaseHidden = false;
  function baseHidden(){
    try { return localStorage.getItem(BASE_KEY) === '1'; }
    catch (e){ return memBaseHidden; }
  }
  function setBaseHidden(v){
    memBaseHidden = !!v;
    try { v ? localStorage.setItem(BASE_KEY, '1') : localStorage.removeItem(BASE_KEY); }
    catch (e){ /* 저장소를 막아 둔 환경에서는 이번 세션에만 적용된다 */ }
  }

  /* ── 저장소 ─────────────────────────────────────────────────────── */
  function open(){
    return new Promise((res, rej) => {
      let rq;
      try { rq = indexedDB.open(DB_NAME, DB_VER); }
      catch (e){ return rej(e); }
      rq.onupgradeneeded = () => {
        const d = rq.result;
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { autoIncrement: true });
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
      rq.onblocked = () => rej(new Error('blocked'));
    });
  }

  async function load(){
    if (memOnly) return memRows;
    try {
      const d = await open();
      return await new Promise((res, rej) => {
        const rq = d.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        rq.onsuccess = () => res(rq.result.flat());
        rq.onerror = () => rej(rq.error);
      });
    } catch (e){ memOnly = true; return memRows; }
  }

  async function append(rows){
    if (!memOnly){
      try {
        const d = await open();
        await new Promise((res, rej) => {
          const tx = d.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).add(rows);
          tx.oncomplete = res; tx.onerror = () => rej(tx.error);
        });
        return;
      } catch (e){ memOnly = true; }
    }
    memRows = memRows.concat(rows);   // 저장소를 못 쓰면 이번 세션에만 들고 있는다
  }

  async function clear(){
    memRows = [];
    if (memOnly) return;
    try {
      const d = await open();
      await new Promise((res, rej) => {
        const tx = d.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).clear();
        tx.oncomplete = res; tx.onerror = () => rej(tx.error);
      });
    } catch (e){ /* 지울 게 없으면 그걸로 된 것이다 */ }
  }

  /* ── 검사 ───────────────────────────────────────────────────────── */
  function checkColumns(rows){
    if (!rows.length) return '행이 하나도 없습니다.';
    const have = Object.keys(rows[0]);
    const miss = REQUIRED.filter(c => !have.includes(c));
    if (miss.length === REQUIRED.length)
      return '열 이름을 하나도 찾지 못했습니다. 첫 줄(또는 표 제목 아래 줄)에 접수번호·민원유형 같은 열 이름이 있는지 확인해 주세요.';
    if (miss.length) return `필요한 열이 없습니다 — ${miss.join(', ')}`;
    return null;
  }

  /* 본문에 가려지지 않은 개인정보가 남아 있는지. 걸린 행 번호까지 돌려준다. */
  /* 전화번호는 계좌번호 모양(2~6-2~6-2~8)에도 들어맞는다. 먼저 걸린
     전화번호 자리를 지우고 나머지를 본다 — 없는 항목을 알려주면
     읽는 사람이 파일에서 그걸 찾느라 헤맨다. */
  const PHONE = [LEAK[0][1], LEAK[1][1]];
  function strip(t){
    let out = t;
    for (const re of PHONE) out = out.replace(new RegExp(re.source, 'g'), ' ');
    return out;
  }

  function scan(rows, headAt){
    const hits = new Map();
    rows.forEach((r, i) => {
      for (const col of SCAN_COLS){
        const raw = r[col];
        if (!raw) continue;
        const rest = strip(raw);
        for (const [name, re] of LEAK){
          const t = (name === '휴대전화' || name === '유선전화') ? raw : rest;
          if (!re.test(t)) continue;
          if (!hits.has(name)) hits.set(name, []);
          const at = hits.get(name);
          if (at.length < 3) at.push(i + 1 + (headAt || 1));   // 제목 행 다음 줄부터
        }
      }
    });
    return [...hits].map(([k, at]) => ({ kind: k, at }));
  }

  /* ── 읽기 ───────────────────────────────────────────────────────── */
  function readFile(file){
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(fr.error);
      fr.readAsArrayBuffer(file);
    });
  }

  /* UTF-8 로 읽어 보고, 깨지면 CP949(엑셀 기본 CSV)로 읽는다.
     UTF-8 로 틀린 바이트가 하나라도 있으면 fatal 이 오류를 낸다 —
     깨진 글자(�)가 섞인 채로 열 이름 검사까지 가지 않게 한다. */
  function decode(buf){
    const b = new Uint8Array(buf);
    try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), enc: 'UTF-8' }; }
    catch (e){ /* 다음 후보 */ }
    try { return { text: new TextDecoder('euc-kr', { fatal: true }).decode(b), enc: 'CP949' }; }
    catch (e){ return null; }
  }

  /* 날짜 표기 맞추기 — 엑셀은 저장할 때 화면에 보이는 모양으로 쓴다.
     '2026-09-01 8:05', '2026/9/1', '2026. 9. 1. 오후 3:05', '2026년 9월 1일',
     '2026-09-01 12:30 AM' 을 모두 '2026-09-01 08:05:00' 꼴로 바꾼다.
     날짜만 있으면 날짜만 둔다. tools/pii_mask.py 의 norm_date 와 같은 규칙이다. */
  const DATE_COLS = ['등록일', '접수일', '처리기한', '완료일'];
  const DT = /^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*[.일]?(?:\s+(?:(오전|오후|AM|PM|am|pm)\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM|am|pm))?)?$/;
  const p2 = v => String(v).padStart(2, '0');
  function normDate(v){
    const m = DT.exec(String(v || '').trim());
    if (!m) return v;
    const d = `${m[1]}-${p2(m[2])}-${p2(m[3])}`;
    if (m[5] == null) return d;
    let h = +m[5];
    const ap = (m[4] || m[8] || '').toUpperCase();
    if ((ap === '오후' || ap === 'PM') && h < 12) h += 12;
    if ((ap === '오전' || ap === 'AM') && h === 12) h = 0;
    return `${d} ${p2(h)}:${m[6]}:${p2(m[7] || 0)}`;
  }
  function fixDates(rows){
    for (const r of rows) for (const c of DATE_COLS) if (r[c]) r[c] = normDate(r[c]);
  }

  /* 파일 하나를 받아 검사하고, 통과하면 저장한다.
     { ok, rows, added, error, leaks, memOnly } 를 돌려준다. */
  async function addFile(file){
    if (!file) return { ok: false, error: '파일을 고르지 않았습니다.' };
    if (!/\.csv$/i.test(file.name))
      return { ok: false, error: 'CSV 파일만 받습니다.' };
    if (file.size > MAX_BYTES)
      return { ok: false, error: `파일이 너무 큽니다 (${(file.size / 1048576).toFixed(1)}MB). `
        + `${MAX_BYTES / 1048576}MB 까지만 받습니다. 이보다 크면 서버 구성이 필요합니다.` };

    let rows, dec;
    try {
      dec = decode(await readFile(file));
      if (!dec) return { ok: false, error: '글자를 읽지 못했습니다. 엑셀에서 「CSV UTF-8(쉼표로 분리)」로 다시 저장해 주세요.' };
      rows = parseCSV(dec.text);
    }
    catch (e){ return { ok: false, error: 'CSV 를 읽지 못했습니다. 파일이 열려 있거나 손상되지 않았는지 확인해 주세요.' }; }

    const colErr = checkColumns(rows);
    if (colErr) return { ok: false, error: colErr, enc: dec.enc };
    fixDates(rows);

    const leaks = scan(rows, rows.headAt);
    if (leaks.length)
      return { ok: false, leaks, enc: dec.enc,
               error: '마스킹을 통과하지 않은 것으로 보입니다. 받지 않았습니다.' };

    rows = rows.slice();          // headAt 표시를 떼고 행만 저장한다
    await append(rows);
    return { ok: true, added: rows.length, rows, memOnly, enc: dec.enc };
  }

  /* 전부 비우기 — 더한 것을 지우고 기본 더미도 읽지 않게 한다. */
  async function wipeAll(){
    await clear();
    setBaseHidden(true);
  }

  return { load, addFile, clear, wipeAll,
           baseHidden, restoreBase: () => setBaseHidden(false),
           isMemOnly: () => memOnly, REQUIRED, normDate };
})();
