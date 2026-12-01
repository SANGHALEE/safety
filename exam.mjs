// 기출 풀이 화면.
// 흐름: 개념별 목록 → (개념 먼저 공부) → 그 개념이 나온 기출 풀기 → 틀리면 관련 개념으로 돌아가기
// 데이터: exam-data.js (PDF 회차: EXAM_ROUNDS, EXAM_Q, EXAM_SUBJECTS, EXAM_W) — 그림: exam/<회차>-s<과목>[b].webp, 해설: exam/<회차>-e<과목>[b].webp
//         exam-text.js (텍스트 회차: EXAM_TEXT_ROUNDS, EXAM_TQ, 법령 개정 메모 EXAM_NOTES) — 그림: exam-img/*
// app.js가 넘겨주는 도우미(ctx)만 사용합니다.

const MARKS = ['①', '②', '③', '④'];
const SESSION_MAX = 10;

export function createExamUI(ctx) {
  const { header, icon, esc, go, render, toast, dispatch, ask } = ctx;
  const db = () => ctx.db();

  // ── 데이터 준비
  const NOTES = typeof EXAM_NOTES !== 'undefined' ? EXAM_NOTES : {};
  const Q = [
    ...(typeof EXAM_Q !== 'undefined' ? EXAM_Q : []).map(r => ({
      key: `${r[0]}-${r[1]}`, exam: r[0], no: r[1], subject: r[2], file: r[3], y: r[4], h: r[5],
      answer: Array.isArray(r[6]) ? r[6] : [r[6]], concepts: r[7], efile: r[8], ey: r[9], eh: r[10],
      note: NOTES[`${r[0]}-${r[1]}`],
    })),
    ...(typeof EXAM_TQ !== 'undefined' ? EXAM_TQ : []).map(r => ({
      key: `${r[0]}-${r[1]}`, exam: r[0], no: r[1], subject: r[2], answer: [r[3]], concepts: r[4],
      text: { q: r[5], c: r[6], e: r[7] }, flag: r[8],
    })),
  ];
  const byKey = Object.fromEntries(Q.map(q => [q.key, q]));
  const byConcept = {};
  for (const q of Q) for (const c of q.concepts) (byConcept[c] ??= []).push(q);
  const rounds = [...(typeof EXAM_ROUNDS !== 'undefined' ? EXAM_ROUNDS : []), ...(typeof EXAM_TEXT_ROUNDS !== 'undefined' ? EXAM_TEXT_ROUNDS : [])]
    .sort((a, b) => (b.order || 0) - (a.order || 0));
  const years = rounds.length ? `${Math.min(...rounds.map(r => Math.floor(r.order / 10)))}~${Math.max(...rounds.map(r => Math.floor(r.order / 10)))}년` : '';
  const roundOf = id => rounds.find(r => r.id === id);
  const lessonOf = id => LESSONS.find(l => l.id === id);

  const rec = key => (db().exams || {})[key];
  const solved = qs => qs.filter(q => rec(q.key)).length;
  const right = qs => qs.filter(q => rec(q.key)?.ok).length;
  const wrongList = () => Q.filter(q => rec(q.key) && !rec(q.key).ok);

  // ── 화면 상태
  let tab = 'concept', groupFilter = '전체', openRound = null;
  let s = null;            // 진행 중인 풀이 세션
  let fromExam = null;     // 풀이 중 개념으로 잠깐 이동했을 때 돌아올 세션

  const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  function start(name, list, { order = false } = {}) {
    if (!list.length) { toast('풀 수 있는 기출이 없어요.'); return; }
    s = { name, queue: (order ? list : shuffle(list)).map(q => q.key), index: 0, results: [], done: false };
    fromExam = null;
    go('examquiz');
  }

  // 개념에 연결된 기출: 안 푼 문제 → 틀린 문제 → 맞힌 문제 순으로 최대 10개
  function conceptSet(id, all = false) {
    const list = byConcept[id] || [];
    if (all) return list;
    const fresh = shuffle(list.filter(q => !rec(q.key)));
    const wrong = shuffle(list.filter(q => rec(q.key) && !rec(q.key).ok));
    const ok = shuffle(list.filter(q => rec(q.key)?.ok));
    return [...fresh, ...wrong, ...ok].slice(0, SESSION_MAX);
  }

  // ── 텍스트 문제용 마크다운 (굵게 · 줄바꿈 · 표 · 그림, 수식 $…$는 KaTeX가 그림)
  function md(src, inline = false) {
    const math = [];
    let h = esc(String(src || '').replace(/\$[^$\n]+\$/g, m => { math.push(m); return `\u0000${math.length - 1}\u0000`; }));
    h = h.replace(/!\[[^\]]*\]\(images\/([^)\s]+)\)/g, (_, f) => `<img class="exam-fig" src="exam-img/${f}" alt="문제 그림" loading="lazy">`);
    const lines = h.split('\n'), out = []; let tbl = [];
    const cells = l => l.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    const flush = () => {
      if (!tbl.length) return;
      const [head, ...body] = tbl.filter(l => !/^\|[\s|:-]+\|$/.test(l));
      out.push(`<div class="md-table"><table><thead><tr>${cells(head).map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      tbl = [];
    };
    for (const l of lines) { if (/^\s*\|.*\|\s*$/.test(l)) tbl.push(l.trim()); else { flush(); out.push(l); } }
    flush(); h = out.join('\n');
    h = h.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
    h = inline ? h.replace(/\n+/g, '<br>') : '<p>' + h.trim().replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>') + '</p>';
    h = h.replace(/(<br>)+(<div class="md-table">)/g, '$2').replace(/(<\/table><\/div>)(<br>)+/g, '$1');
    return h.replace(/\u0000(\d+)\u0000/g, (_, i) => esc(math[+i]));
  }
  const FLAG_NOTE = { revised: '법령이 바뀐 문제예요. 정답은 출제 당시 기준이고, 해설에 현행 기준을 함께 적었어요.', excluded: '법령 개정으로 지금은 출제되지 않는 문제예요. 개정 전 기준을 참고만 하세요.' };

  // ── 문제 그림 (스프라이트에서 해당 구역만 보여 줌)
  function crop(file, y, h, alt) {
    return `<div class="exam-img" style="aspect-ratio:${EXAM_W}/${h}"><img src="exam/${file}.webp" alt="${esc(alt)}" style="margin-top:-${(y / EXAM_W * 100).toFixed(4)}%" decoding="async"></div>`;
  }
  const qLabel = q => `${(roundOf(q.exam)?.label || q.exam).replace(/ \(.*\)$/, '')} · ${q.subject}과목 ${q.no}번`;
  const conceptPills = q => q.concepts.map(c => lessonOf(c)).filter(Boolean)
    .map(l => `<button class="pill pill-btn" data-exam-lesson="${l.id}" title="개념 공부하기">${esc(l.title)}</button>`).join(' ');

  // ── 목록 화면
  function list() {
    const total = Q.length, done = solved(Q), ok = right(Q), wrong = wrongList().length;
    const head = header('기출로 연결 확인하기', '개념을 먼저 공부하고, 그 개념이 실제 시험에 어떻게 나왔는지 풀어봐요.',
      wrong ? `<button class="btn" data-exam-wrong>틀린 기출 다시 풀기 (${wrong}) ${icon('arrow')}</button>` : '');
    const stats = `<div class="stats">${[[done, `/ ${total} 문제`, '풀어본 기출'], [done ? Math.round(ok / done * 100) + '%' : '—', '', '정답률'], [wrong, '문제', '다시 볼 기출'], [rounds.length, '회차', '수록 회차']]
      .map(([v, u, l]) => `<div class="stat"><div><div class="stat-label">${l}</div><div class="stat-value">${v}<small> ${u}</small></div></div></div>`).join('')}</div>`;
    const note = `<div class="notice">${years} ${rounds.length}회차 ${total.toLocaleString()}문제. 2017~2022년은 원본 PDF 그림, 나머지 회차는 텍스트 문제예요. 문제마다 관련 개념을 키워드로 자동 연결했어요. 연결이 어색한 문제가 있으면 알려 주세요. 법령이 바뀐 문제(근로자 정기교육 주기, 굴착면 기울기, KEC 접지, 달비계 안전계수 등)는 현행 기준과 다를 수 있고, 확인된 문제에는 풀이 후 안내를 붙였어요.</div>`;
    const tabs = `<div class="filters"><button class="chip ${tab === 'concept' ? 'active' : ''}" data-exam-tab="concept">개념별</button><button class="chip ${tab === 'round' ? 'active' : ''}" data-exam-tab="round">회차별</button></div>`;
    return head + stats + note + tabs + (tab === 'concept' ? byConceptView() : byRoundView());
  }

  function byConceptView() {
    const groups = GROUPS.filter(g => LESSONS.some(l => l.group === g && byConcept[l.id]));
    const chips = `<div class="filters">${['전체', ...groups].map(g => `<button class="chip small-chip ${groupFilter === g ? 'active' : ''}" data-exam-group="${g}">${g}</button>`).join('')}</div>`;
    const rows = LESSONS.filter(l => byConcept[l.id] && (groupFilter === '전체' || l.group === groupFilter)).map(l => {
      const qs = byConcept[l.id], d = solved(qs), r = right(qs);
      return `<article class="exam-row"><div class="exam-row-copy"><span class="help">${esc(l.group)}</span><h3>${esc(l.title)}</h3><p>기출 ${qs.length}문제 · 푼 문제 ${d} · ${d ? `정답 ${r}/${d}` : '아직 안 풀었어요'}</p><div class="track" style="max-width:240px"><span style="width:${Math.round(d / qs.length * 100)}%"></span></div></div><div class="weak-actions"><button class="btn outline" data-exam-study="${l.id}">개념 먼저 공부</button><button class="btn" data-exam-concept="${l.id}">기출 풀기 ${icon('arrow')}</button></div></article>`;
    }).join('');
    return chips + rows;
  }

  function byRoundView() {
    return rounds.map(r => {
      const qs = Q.filter(q => q.exam === r.id), d = solved(qs), ok = right(qs);
      const open = openRound === r.id;
      const subj = open ? `<div class="exam-subjects">${EXAM_SUBJECTS.map((name, i) => {
        const sq = qs.filter(q => q.subject === i + 1), sd = solved(sq);
        return `<button class="btn light small" data-exam-round="${r.id}" data-exam-subject="${i + 1}" title="출제 당시 과목명: ${esc(EXAM_SUBJECTS_OLD[i])}">${i + 1}과목 ${esc(name)} · ${sd}/${sq.length}</button>`;
      }).join('')}<button class="btn small" data-exam-round="${r.id}" data-exam-subject="0">${qs.length}문제 전체 (시험 순서)</button></div>` : '';
      return `<article class="exam-row ${open ? 'open' : ''}"><div class="exam-row-copy"><h3>${esc(r.label)} ${r.text ? '<span class="pill">텍스트</span>' : ''}${r.expl ? '<span class="pill">해설 포함</span>' : ''}</h3><p>${d}/${qs.length} 풀이 · ${d ? `정답 ${ok}/${d}` : '아직 안 풀었어요'}</p><div class="track" style="max-width:240px"><span style="width:${Math.round(d / qs.length * 100)}%"></span></div></div><div class="weak-actions"><button class="btn ${open ? 'light' : 'outline'}" data-exam-open="${r.id}">${open ? '접기' : '과목 고르기'}</button></div>${subj}</article>`;
    }).join('');
  }

  // ── 풀이 화면
  function quiz() {
    if (!s) return list();
    if (s.done) return results();
    const q = byKey[s.queue[s.index]];
    // 푼 기록은 문제 순서대로 쌓이므로, s.results[s.index]가 있으면 이미 푼 문제(이전 문제 다시 보기)
    const done = s.results[s.index], answered = !!done, picked = done?.given;
    const prog = s.queue.length <= 30
      ? `<div class="quiz-progress">${s.queue.map((_, i) => `<span class="${i === s.index ? 'current' : s.results[i] ? 'done' : ''}"></span>`).join('')}</div>`
      : `<div class="track exam-bar"><span style="width:${Math.round(s.results.length / s.queue.length * 100)}%"></span></div>`;
    const opts = `<div class="options exam-options ${q.text ? 'text-options' : ''}">${MARKS.map((m, i) => {
      const v = i + 1, cls = answered ? (q.answer.includes(v) ? 'correct' : picked === v ? 'wrong' : '') : '';
      return `<button class="option ${cls}" data-exam-pick="${v}" ${answered ? 'disabled' : ''}><span class="letter">${m}</span><span class="opt-text">${q.text ? md(q.text.c[i], true) : v + '번'}</span></button>`;
    }).join('')}</div>`;
    const yr = Math.floor((roundOf(q.exam)?.order || 0) / 10);
    const oldRule = yr && yr <= 2022 ? `<p class="help">출제 당시 과목명: ${esc(EXAM_SUBJECTS_OLD[q.subject - 1])}</p>` : '';
    const body = q.text ? `<div class="exam-text">${md(q.text.q)}</div>` : crop(q.file, q.y, q.h, qLabel(q) + ' 문제');
    const prevBtn = s.index > 0 ? `<button class="link-btn" data-exam-prev>← 이전 문제</button>` : '';
    const before = `<div class="quiz-actions"><div style="display:flex;gap:14px">${prevBtn}<button class="link-btn" data-exam-pick="0">모르겠어요</button></div><span class="help">관련 개념: ${conceptPills(q)}</span></div>`;
    return `<div class="quiz-wrap exam-wrap"><div class="quiz-top"><span>${esc(s.name)}</span><button class="link-btn" data-exam-exit>기출 목록으로 ×</button></div>${prog}<article class="question-card"><div class="q-tags"><div><span class="pill">${esc(qLabel(q))}</span> <span class="pill">${esc(EXAM_SUBJECTS[q.subject - 1])}</span></div><span style="font-size:11px;color:#93a185">${String(s.index + 1).padStart(2, '0')} / ${s.queue.length}</span></div>${body}${oldRule}${opts}${answered ? feedback(q) : before}</article></div>`;
  }

  function feedback(q) {
    const res = s.results[s.index];
    const review = s.index + 1 < s.results.length;
    const flag = q.flag || q.note?.[0];
    const law = flag ? `<div class="notice law-note"><strong>법령 개정 안내</strong> ${FLAG_NOTE[flag] || ''}${q.note?.[1] ? `<div class="exam-text small">${md(q.note[1])}</div>` : ''}</div>` : '';
    const expl = q.text
      ? `<details class="exam-expl" ${res.correct ? '' : 'open'}><summary>해설 보기</summary><div class="exam-text">${md(q.text.e)}</div></details>`
      : q.ey !== undefined
        ? `<details class="exam-expl" ${res.correct ? '' : 'open'}><summary>해설 보기 <small>· comcbt 해설집, 작성자 표기 포함</small></summary>${crop(q.efile, q.ey, q.eh, qLabel(q) + ' 해설')}</details>`
        : `<p class="help">이 회차는 해설집이 없어요. 아래 관련 개념에서 원리를 확인해 보세요.</p>`;
    const concepts = q.concepts.map(lessonOf).filter(Boolean).map(l =>
      `<div class="exam-concept"><div><strong>${esc(l.title)}</strong><p class="help">${esc(l.sub || '')}</p></div><button class="btn small ${res.correct ? 'outline' : ''}" data-exam-lesson="${l.id}">개념 공부하기</button></div>`).join('');
    const last = s.index + 1 === s.queue.length;
    return `<div class="feedback ${res.correct ? '' : 'wrong'}" role="status"><strong>${res.correct ? '✓ 정답이에요.' : res.given ? '한 번 더 살펴볼 문제예요.' : '괜찮아요. 개념부터 다시 봐요.'}</strong>${res.correct ? '' : `<p class="answer">정답: ${q.answer.map(a => MARKS[a - 1]).join(', ')}${q.answer.length > 1 ? ' (복수 정답)' : ''}</p>`}</div>${law}${expl}<div class="exam-concepts"><div class="help" style="margin-bottom:6px">이 문제와 연결된 개념</div>${concepts}</div><div class="quiz-actions">${s.index > 0 ? '<button class="btn outline" data-exam-prev>← 이전 문제</button>' : '<span></span>'}<button class="btn" data-exam-next>${review ? '다음 문제' : last ? '결과 보기' : '다음 기출'} ${icon('arrow')}</button></div>`;
  }

  function results() {
    const ok = s.results.filter(r => r.correct).length, n = s.results.length;
    const wrong = s.results.filter(r => !r.correct).map(r => byKey[r.key]);
    const concepts = [...new Set(wrong.flatMap(q => q.concepts))].map(lessonOf).filter(Boolean);
    return `<div class="quiz-wrap">${header('기출로 연결을 확인했어요.', s.name)}<div class="results"><div class="eyebrow">EXAM CONNECTIONS</div><div class="result-number">${ok}<small> / ${n}</small></div><p>${n ? Math.round(ok / n * 100) : 0}% 정답</p></div>${concepts.length ? `<section class="reading-block" style="margin-top:18px"><h3>틀린 문제와 연결된 개념</h3><p class="help">개념을 다시 읽고, 같은 개념의 다른 기출로 확인해 보세요.</p>${concepts.map(l => `<div class="exam-concept"><div><strong>${esc(l.title)}</strong><p class="help">${esc(l.group)} · 기출 ${(byConcept[l.id] || []).length}문제</p></div><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small outline" data-exam-lesson="${l.id}">개념 공부</button><button class="btn small" data-exam-concept="${l.id}">이 개념 기출</button></div></div>`).join('')}</section>` : ''}<div class="reading-nav"><button class="btn outline" data-exam-exit>기출 목록으로</button>${wrong.length ? `<button class="btn" data-exam-retry>틀린 ${wrong.length}문제 다시 풀기</button>` : ''}</div></div>`;
  }

  function pick(v) {
    if (!s || s.results[s.index]) return;
    const q = byKey[s.queue[s.index]];
    const correct = v > 0 && q.answer.includes(v);
    s.results.push({ key: q.key, given: v, correct });
    dispatch({ type: 'exam', record: { key: q.key, given: v, correct } });
    render();
    setTimeout(() => document.querySelector('.feedback')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
  }

  function prev() {
    if (!s || s.done || s.index === 0) return;
    s.index--; render(); window.scrollTo(0, 0);
  }

  function next() {
    if (!s.results[s.index]) return;
    if (s.index + 1 >= s.queue.length) {
      s.done = true;
      const ok = s.results.filter(r => r.correct).length;
      if (s.results.length) dispatch({ type: 'session', record: { time: Date.now(), name: s.name.slice(0, 200), correct: ok, total: Math.min(200, s.results.length) } });
    } else { s.index++; }
    render(); window.scrollTo(0, 0);
  }

  // ── 개념 페이지에 붙는 부분
  function lessonTop(id) {
    if (!fromExam) return '';
    return `<div class="notice exam-return">기출을 풀다가 개념을 보러 왔어요. <button class="btn small" data-exam-resume>풀던 기출로 돌아가기 ${icon('arrow')}</button></div>`;
  }
  function lessonSection(id) {
    const qs = byConcept[id];
    if (!qs) return '';
    const d = solved(qs), r = right(qs);
    return `<section class="reading-block exam-link"><div class="eyebrow">FROM THE REAL EXAM</div><h3>이 개념이 나온 기출 ${qs.length}문제</h3><p class="help">${d ? `지금까지 ${d}문제를 풀었고 ${r}문제를 맞혔어요.` : '개념을 읽었다면, 실제 시험에서 어떻게 물어보는지 확인해 보세요.'} 안 푼 문제부터 최대 ${SESSION_MAX}문제씩 나와요.</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-exam-concept="${id}">기출 풀기 ${icon('arrow')}</button>${qs.length > SESSION_MAX ? `<button class="btn outline" data-exam-concept-all="${id}">${qs.length}문제 전부</button>` : ''}</div></section>`;
  }

  // ── 이벤트 연결 (render 후 매번 호출)
  function bind() {
    const on = (sel, fn) => document.querySelectorAll(sel).forEach(b => b.onclick = e => fn(b, e));
    on('[data-exam-tab]', b => { tab = b.dataset.examTab; render(); });
    on('[data-exam-group]', b => { groupFilter = b.dataset.examGroup; render(); });
    on('[data-exam-open]', b => { openRound = openRound === b.dataset.examOpen ? null : b.dataset.examOpen; render(); });
    on('[data-exam-round]', b => {
      const id = b.dataset.examRound, sub = Number(b.dataset.examSubject), r = roundOf(id);
      const qs = Q.filter(q => q.exam === id && (!sub || q.subject === sub));
      start(`${r.label} ${sub ? `${sub}과목 ${EXAM_SUBJECTS[sub - 1]}` : '전 과목'}`, qs, { order: true });
    });
    on('[data-exam-concept]', b => { const l = lessonOf(b.dataset.examConcept); start(`${l.title} · 기출`, conceptSet(l.id)); });
    on('[data-exam-concept-all]', b => { const l = lessonOf(b.dataset.examConceptAll); start(`${l.title} · 기출 전체`, conceptSet(l.id, true)); });
    on('[data-exam-study]', b => { fromExam = null; go('lesson', b.dataset.examStudy); });
    on('[data-exam-wrong]', () => start('틀린 기출 다시 풀기', wrongList().slice(0, 30)));
    on('[data-exam-pick]', b => pick(Number(b.dataset.examPick)));
    on('[data-exam-next]', () => next());
    on('[data-exam-prev]', () => prev());
    on('[data-exam-lesson]', b => { if (s && !s.done) fromExam = s; go('lesson', b.dataset.examLesson); });
    on('[data-exam-resume]', () => { s = fromExam; fromExam = null; go('examquiz'); });
    on('[data-exam-retry]', () => start('틀린 기출 다시 풀기', s.results.filter(r => !r.correct).map(r => byKey[r.key]), { order: true }));
    on('[data-exam-exit]', async () => {
      if (s && !s.done && !s.results[s.index] && s.results.length > 0 && !(await ask('기출 풀이를 그만할까요? 이미 푼 문제는 저장되어 있어요.'))) return;
      s = null; fromExam = null; go('exams');
    });
  }
  // 풀이 중 키보드: 1~4 선택, Enter 다음, ← 이전 문제
  document.addEventListener('keydown', e => {
    if (ctx.route() !== 'examquiz' || !s || s.done || e.target.closest?.('input,textarea,button,summary')) return;
    const answered = !!s.results[s.index];
    if (e.key === 'ArrowLeft') prev();
    else if (!answered && ['1', '2', '3', '4'].includes(e.key)) pick(Number(e.key));
    else if (answered && (e.key === 'Enter' || e.key === 'ArrowRight')) next();
  });

  return { list, quiz, bind, lessonTop, lessonSection, count: Q.length, countFor: id => (byConcept[id] || []).length, leaveLesson: () => { fromExam = null; } };
}
