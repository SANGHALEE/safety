import { IDS } from './course-ids.mjs';
export { IDS };
export const emptyState=()=>({version:1,concepts:{},history:[],sessions:[],settings:{length:10},exams:{}});
// 기출 풀이 기록: exams['20220424-17'] = {n:푼 횟수, c:맞힌 횟수, g:마지막 고른 번호, ok:마지막 정답 여부, t:시각}
const EXAM_KEY=/^(\d{8}|\d{4}-\d(_\d)?)-\d{1,3}$/;
function validExams(e){if(e===undefined)return true;if(!e||typeof e!=='object'||Array.isArray(e))return false;let keys=Object.keys(e);if(keys.length>10000)return false;return keys.every(k=>{let v=e[k];return EXAM_KEY.test(k)&&v&&Number.isInteger(v.n)&&v.n>=0&&Number.isInteger(v.c)&&v.c>=0&&v.c<=v.n&&Number.isInteger(v.g)&&v.g>=0&&v.g<=4&&typeof v.ok==='boolean'&&finite(v.t);});}
export const emptyConcept=()=>({read:false,flag:false,note:'',total:0,correct:0,evidence:[],recent:[],due:0,streak:0});
const finite=(n,min=0,max=8640000000000000)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<max;
const text=(x,max)=>typeof x==='string'&&x.length<=max;
export function validState(x){
 if(!x||x.version!==1||!x.concepts||Array.isArray(x.concepts)||typeof x.concepts!=='object'||!Array.isArray(x.history)||!Array.isArray(x.sessions)||!x.settings||![5,10,15,20].includes(x.settings.length))return false;
 if(Object.keys(x.concepts).some(k=>!IDS.includes(k))||x.history.length>100000||x.sessions.length>50000)return false;
 for(let c of Object.values(x.concepts)){if(!c||typeof c.read!=='boolean'||typeof c.flag!=='boolean'||!text(c.note,10000)||!Number.isInteger(c.total)||c.total<0||!Number.isInteger(c.correct)||c.correct<0||c.correct>c.total||!Array.isArray(c.evidence)||c.evidence.length>4||!c.evidence.every(f=>Number.isInteger(f)&&f>=0&&f<4)||!Array.isArray(c.recent)||c.recent.length>8||!c.recent.every(v=>typeof v==='boolean')||!finite(c.due)||!Number.isInteger(c.streak)||c.streak<0)return false;}
 return x.history.every(validAnswer)&&x.sessions.every(validSession)&&validExams(x.exams);
}
function validAnswer(r){return r&&IDS.includes(r.id)&&finite(r.time)&&Number.isInteger(r.family)&&r.family>=0&&r.family<4&&typeof r.correct==='boolean'&&typeof r.skipped==='boolean'&&typeof r.usedHint==='boolean'&&text(r.q,2000)&&text(r.kind,100)&&text(r.answer,1000)&&text(r.given,1000);}
function validSession(r){return r&&finite(r.time)&&text(r.name,200)&&Number.isInteger(r.correct)&&Number.isInteger(r.total)&&r.total>0&&r.total<=200&&r.correct>=0&&r.correct<=r.total;}
export function validOperation(o){
 if(!o||!text(o.eventId,100)||o.eventId.length<8||!finite(o.time)||!text(o.type,30))return false;
 if(o.type==='answer')return validAnswer(o.record);
 if(o.type==='session')return validSession(o.record);
 if(o.type==='settings')return [5,10,15,20].includes(o.length);
 if(o.type==='replace')return validState(o.state);
 if(o.type==='exam')return !!o.record&&EXAM_KEY.test(o.record.key)&&Number.isInteger(o.record.given)&&o.record.given>=0&&o.record.given<=4&&typeof o.record.correct==='boolean';
 if(o.type==='concept'){if(!IDS.includes(o.id)||!o.patch||typeof o.patch!=='object')return false;let keys=Object.keys(o.patch);return keys.length>0&&keys.every(k=>['read','flag','note'].includes(k))&&(!('read'in o.patch)||typeof o.patch.read==='boolean')&&(!('flag'in o.patch)||typeof o.patch.flag==='boolean')&&(!('note'in o.patch)||text(o.patch.note,10000));}
 return false;
}
export function applyOperation(state,o){
 if(!validOperation(o))throw Error('Invalid study operation');
 let s=structuredClone(state);
 if(o.type==='replace')return structuredClone(o.state);
 if(o.type==='settings'){s.settings.length=o.length;return s;}
 if(o.type==='session'){s.sessions.push(o.record);s.sessions.sort((a,b)=>a.time-b.time);return s;}
 if(o.type==='exam'){let r=o.record,e={n:0,c:0,...(s.exams||{})[r.key]};s.exams={...(s.exams||{}),[r.key]:{n:e.n+1,c:e.c+(r.correct?1:0),g:r.given,ok:r.correct,t:o.time}};return s;}
 let id=o.type==='answer'?o.record.id:o.id,c={...emptyConcept(),...s.concepts[id]};
 if(o.type==='concept'){
  if('read'in o.patch)c.read=o.patch.read;
  if('note'in o.patch)c.note=o.patch.note;
  if('flag'in o.patch){c.flag=o.patch.flag;if(c.flag){c.evidence=[];c.recent=[];c.streak=0;c.due=o.time;}else c.due=o.time+86400000;}
 }else{
  let r=o.record,independent=r.correct&&!r.usedHint&&!r.skipped;
  c.total++;if(r.correct)c.correct++;
  c.evidence=independent?[...new Set([...c.evidence,r.family])]:[];
  c.recent=[...c.recent,independent].slice(-8);c.streak=independent?c.streak+1:0;
  let clear=c.evidence.length>=3&&c.recent.filter(Boolean).length/c.recent.length>=.75;
  if(!independent){c.flag=true;c.due=o.time;}
  else if(clear){c.flag=false;let days=[1,3,7,14][Math.min(3,Math.max(0,Math.floor((c.streak-3)/3)))];c.due=o.time+days*86400000;}
  s.history.push(r);s.history.sort((a,b)=>a.time-b.time);
 }
 s.concepts[id]=c;return s;
}
