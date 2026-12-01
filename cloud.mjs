// 학습 기록 저장소.
// - 기본: 이 기기 브라우저(localStorage)에 즉시 저장
// - Claude 아티팩트로 열면: 아티팩트 db의 내 전용 공간(data/users/<id>/study)에 저장
// - 그 밖(GitHub Pages 등)에서 열면: Supabase study 테이블(이메일 로그인, RLS로 본인 행만)에 저장
// app.js가 쓰는 인터페이스(ready, queue, start, flush, mutate, onState, onStatus)는 원본과 같습니다.
import { emptyState, applyOperation, validOperation, validState } from './state.mjs';
import { SUPABASE_URL, SUPABASE_KEY } from './supabase-config.mjs';

const LOCAL_KEY = 'safety-study-v1';
const KEEP_FULL_HISTORY = 200;          // 최근 200문제는 문제 내용까지 보관
const MAX_DOC_CHARS = 230000;           // db 문서 한도(256KiB) 아래로 유지

// 오래된 풀이 기록은 통계용 필드만 남기고 문제 텍스트를 비워 용량을 줄입니다.
export function compact(state) {
  let s = state;
  const json = () => JSON.stringify(s);
  if (s.history.length > KEEP_FULL_HISTORY && json().length > MAX_DOC_CHARS) {
    s = structuredClone(s);
    const cut = s.history.length - KEEP_FULL_HISTORY;
    for (let i = 0; i < cut; i++) Object.assign(s.history[i], { q: '', answer: '', given: '' });
  }
  while (json().length > MAX_DOC_CHARS && s.history.length > KEEP_FULL_HISTORY) {
    s = s === state ? structuredClone(s) : s;
    s.history.splice(0, 100);
  }
  return s;
}

const inClaude = () => !!(window.claude && window.claude.use);
let sbPromise = null;
// Supabase 라이브러리(vendor/supabase.js)는 Claude 밖에서만, 필요할 때 한 번 불러와요.
export function supabaseClient() {
  if (inClaude() || !SUPABASE_URL || !SUPABASE_KEY) return Promise.resolve(null);
  if (!sbPromise) sbPromise = new Promise(resolve => {
    const make = () => {
      try { resolve(window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' } })); }
      catch { resolve(null); }
    };
    if (window.supabase?.createClient) return make();
    const el = document.createElement('script');
    el.src = 'vendor/supabase.js';
    el.onload = make;
    el.onerror = () => resolve(null);
    document.head.appendChild(el);
  });
  return sbPromise;
}

// Supabase 행 하나를 Claude db 문서처럼(get/set) 다루는 얇은 어댑터
function supabaseDoc(sb, uid) {
  const fail = error => { const e = Error(error.message || 'supabase_error'); e.code = error.status === 401 || /jwt/i.test(error.message || '') ? 'auth' : error.code; throw e; };
  return {
    async get() {
      const { data, error } = await sb.from('study').select('state,updated_at').eq('user_id', uid).maybeSingle();
      if (error) fail(error);
      return { exists: !!data, data: () => ({ state: data.state, updatedAt: Number(data.updated_at) }) };
    },
    async set(v) {
      const { error } = await sb.from('study').upsert({ user_id: uid, state: v.state, updated_at: v.updatedAt, version: v.version || 1 });
      if (error) fail(error);
    },
  };
}

export class StudySync {
  constructor({ onState = () => {}, onStatus = () => {} } = {}) {
    Object.assign(this, { onState, onStatus });
    this.state = emptyState();
    this.queue = [];          // 아직 저장되지 않은 변경(원본과 같은 의미)
    this.ready = false;
    this.busy = false;
    this.timer = null;
    this.doc = null;          // 클라우드 문서 참조 (없으면 기기 저장만)
    this.mode = 'local';
    this.updatedAt = 0;
    this.lastSaved = null;
    this.localOK = true;
    this.status = 'loading';
    this.connecting = null;
    this.lastPull = 0;
    // 계정 상태: provider 'claude' | 'supabase' | null, email(Supabase 로그인 시)
    this.account = { provider: inClaude() ? 'claude' : null, email: null };
  }

  statusAs(status) {
    this.status = status;
    this.onStatus({ status, pending: this.queue.length, lastSaved: this.lastSaved, localOK: this.localOK, mode: this.mode, account: this.account });
  }

  readLocal() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw);
      return p && validState(p.state) ? p : null;
    } catch { this.localOK = false; return null; }
  }

  writeLocal() {
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify({ state: this.state, updatedAt: this.updatedAt })); this.localOK = true; }
    catch { this.localOK = false; }
  }

  async connect() {
    if (!inClaude()) return this.connectSupabase();
    try {
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      if (!db || !user) return null;
      const id = await user.id();
      if (!id) return null;
      return db.collection('data/users/' + id).doc('study');
    } catch { return null; }
  }

  async connectSupabase() {
    const sb = await supabaseClient();
    if (!sb) return null;
    this.sb = sb;
    this.account = { provider: 'supabase', email: null };
    if (!this.authHooked) {
      this.authHooked = true;
      sb.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') { this.doc = null; this.mode = 'local'; this.queue = []; this.account = { provider: 'supabase', email: null }; this.statusAs('saved'); }
        else if (event === 'SIGNED_IN' && session?.user && !this.doc && !this.linking) { this.linking = true; setTimeout(() => { this.connecting = this.connectCloud().finally(() => { this.linking = false; }); }, 0); }
      });
    }
    const { data } = await sb.auth.getSession();
    const user = data?.session?.user;
    if (!user) return null;
    this.account = { provider: 'supabase', email: user.email || '' };
    return supabaseDoc(sb, user.id);
  }

  // 로그인: 메일로 링크 + 코드 발송 → 링크를 누르거나 코드를 입력
  async sendLogin(email) {
    const sb = this.sb || await supabaseClient();
    if (!sb) throw Error('동기화 서버를 불러오지 못했어요.');
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error;
  }
  async verifyLogin(email, token) {
    const sb = this.sb || await supabaseClient();
    const { error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
    if (error) throw error;
  }
  async signOut() {
    await this.flush();
    await this.sb?.auth.signOut();
    this.doc = null; this.mode = 'local'; this.queue = [];
    this.account = { provider: 'supabase', email: null };
    this.statusAs('saved');
  }

  // 다른 기기에서 저장한 더 최신 기록이 있으면 가져와요(저장 대기 중인 변경이 없을 때만).
  async pull(force = false) {
    if (!this.doc || this.busy || this.queue.length) return;
    if (!force && Date.now() - this.lastPull < 20000) return;
    this.lastPull = Date.now();
    try {
      const snap = await this.doc.get();
      const remote = snap.exists ? snap.data() : null;
      if (!remote || (remote.updatedAt || 0) <= this.updatedAt || this.queue.length) return;
      const s = JSON.parse(remote.state);
      if (!validState(s)) return;
      this.state = s; this.updatedAt = remote.updatedAt; this.lastSaved = remote.updatedAt;
      this.writeLocal(); this.onState(this.state); this.statusAs('saved');
    } catch (e) { if (e?.code === 'auth') this.statusAs('auth'); }
  }

  async start() {
    if (this.ready) return this.flush();
    // 1) 기기 저장본으로 바로 시작
    const local = this.readLocal();
    if (local) { this.state = local.state; this.updatedAt = local.updatedAt || 0; this.lastSaved = this.updatedAt || null; }
    this.ready = true;
    this.onState(this.state);
    this.statusAs('saved');
    // 2) 클라우드가 있으면 더 최신 쪽으로 맞춤
    this.connecting = this.connectCloud();
  }

  async connectCloud() {
    const timeout = new Promise(r => setTimeout(() => r(null), 10000));
    const doc = await Promise.race([this.connect(), timeout]);
    if (!doc) { this.doc = null; this.mode = 'local'; this.statusAs(this.status); return; }
    try {
      const snap = await Promise.race([doc.get(), new Promise((_, j) => setTimeout(() => j(Error('timeout')), 10000))]);
      this.doc = doc; this.mode = 'cloud'; this.lastPull = Date.now();
      const remote = snap.exists ? snap.data() : null;
      let remoteState = null;
      if (remote && typeof remote.state === 'string') { try { const s = JSON.parse(remote.state); if (validState(s)) remoteState = s; } catch {} }
      if (remoteState && (remote.updatedAt || 0) > this.updatedAt) {
        this.state = remoteState; this.updatedAt = remote.updatedAt; this.lastSaved = remote.updatedAt;
        this.writeLocal(); this.onState(this.state); this.statusAs('saved');
      } else if (this.updatedAt > (remote?.updatedAt || 0)) {
        this.queue.push({ type: 'sync' }); this.schedule(0);
      } else this.statusAs('saved');
    } catch { this.mode = 'local'; this.statusAs(this.status); }
  }

  mutate(change) {
    if (!this.ready) throw Error('not_ready');
    const op = { ...change, eventId: crypto.randomUUID(), time: Date.now() };
    if (!validOperation(op)) throw Error('invalid_operation');
    this.state = compact(applyOperation(this.state, op));
    this.updatedAt = op.time;
    this.writeLocal();
    this.onState(this.state);
    if (this.doc) { this.queue.push(op); this.statusAs('pending'); this.schedule(800); }
    else { this.lastSaved = this.updatedAt; this.statusAs(this.localOK ? 'saved' : 'error'); }
    return op;
  }

  schedule(delay = 800) { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), delay); }

  async flush() {
    if (!this.ready) return this.start();
    if (!this.doc || this.busy) return;
    if (!this.queue.length) return this.pull();
    this.busy = true; clearTimeout(this.timer);
    const sending = this.queue.length;
    this.statusAs('saving');
    try {
      const at = this.updatedAt;
      await this.doc.set({ state: JSON.stringify(this.state), updatedAt: at, version: 1 });
      this.queue = this.queue.slice(sending);
      this.lastSaved = at;
      this.statusAs(this.queue.length ? 'pending' : 'saved');
      if (this.queue.length) this.schedule(400);
    } catch (e) {
      this.statusAs(e?.code === 'auth' ? 'auth' : 'error');
      if (e?.code !== 'auth' && !['invalid_argument', 'revoked', 'quota_exceeded'].includes(e?.code)) this.schedule(5000);
    } finally { this.busy = false; }
  }
}
