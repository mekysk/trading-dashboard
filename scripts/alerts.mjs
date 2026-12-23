/* ==================================================================
   เตือนราคาถึงเป้า — รันทุก 15 นาทีตอนตลาดสหรัฐฯ เปิด

   ทำไมแยกเป็นไฟล์เล็ก ๆ ไม่ไปรวมกับงานสแกน:
   งานสแกนกิน 2 นาทีและดึง 522 ตัว ถ้ารันทุก 15 นาทีคือเผาเวลาเปล่า
   ตัวนี้ดึงเฉพาะตัวที่มีเป้าตั้งไว้ (ไม่เกินสิบตัว) จบใน ~10 วินาที

   ราคาเป้ามาจากแท็บ VI บล็อก ⑤ ในกูเกิลชีต ซึ่งเป็นของส่วนตัว
   GitHub Actions อ่านชีตไม่ได้ จึงให้เอเจนต์ที่อ่านชีตได้อยู่แล้ว
   (คนเฝ้าจุดตาย EW รอบเช้า) เขียน alert-targets.json ทิ้งไว้ให้
   ไฟล์นั้นมีแค่ ticker · ราคาเป้า · วันหมดอายุ ไม่มีจำนวนหุ้นหรือมูลค่า
   ================================================================== */
import {readFileSync,writeFileSync,existsSync} from 'node:fs';

const TOKEN=process.env.TG_BOT_TOKEN||'';
const CHAT=process.env.TG_CHAT_ID||'';
const REARM=Number(process.env.ALERT_REARM_PCT||2);   /* ต้องเด้งเหนือเป้ากี่ % ถึงจะเตือนซ้ำได้ */

const MKT_HOLIDAYS=new Set(['2026-12-25','2027-01-01','2027-01-18','2027-02-15','2027-03-26',
  '2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24']);
function etParts(d=new Date()){
  const f=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const o={}; for(const p of f.formatToParts(d))o[p.type]=p.value;
  return {date:`${o.year}-${o.month}-${o.day}`,hour:Number(o.hour),min:Number(o.minute)};
}
function marketOpen(){
  const et=etParts(), w=new Date(et.date+'T12:00:00Z').getUTCDay();
  if(w<1||w>5||MKT_HOLIDAYS.has(et.date))return false;
  const mins=et.hour*60+et.min;
  return mins>=9*60+30 && mins<=16*60;          /* 09:30–16:00 ET */
}

async function price(sym){
  const u='https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(sym.replace(/\./g,'-'))
    +'?interval=1m&range=1d';
  const r=await fetch(u,{headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
    +'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36'}});
  if(!r.ok)throw new Error('HTTP '+r.status);
  const j=await r.json(), m=j&&j.chart&&j.chart.result&&j.chart.result[0]&&j.chart.result[0].meta;
  const p=m&&(m.regularMarketPrice);
  if(p==null||!isFinite(p))throw new Error('ไม่มีราคาในคำตอบ');
  return {p:Number(p), prev:m.chartPreviousClose??m.previousClose??null};
}

async function tg(text){
  if(!TOKEN||!CHAT){ console.log('(ไม่มี TG_BOT_TOKEN/TG_CHAT_ID — ข้ามการส่ง)'); return false }
  const r=await fetch('https://api.telegram.org/bot'+TOKEN+'/sendMessage',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({chat_id:CHAT,text,parse_mode:'HTML',disable_web_page_preview:true})});
  if(!r.ok)console.log('ส่ง Telegram ไม่สำเร็จ: HTTP '+r.status+' '+(await r.text()).slice(0,200));
  return r.ok;
}

const today=etParts().date;
/* โหมดทดสอบ: ยิงข้อความเดียวแล้วจบ ใช้ตอนตั้ง secret เสร็จใหม่ ๆ เพื่อพิสูจน์ว่าสายต่อถึงจริง */
if(process.env.ALERT_TEST){
  const ok=await tg('<b>ทดสอบสายเตือนราคา</b>\nถ้าเห็นข้อความนี้ แปลว่า GitHub Actions ส่งเข้า Telegram ได้แล้ว\n'
    +'<i>ของจริงจะเด้งเมื่อราคาแตะเป้าในชีตเท่านั้น</i>');
  console.log(ok?'ส่งข้อความทดสอบแล้ว':'ส่งไม่สำเร็จ หรือยังไม่ได้ตั้ง secret');
  process.exit(ok?0:1);
}
if(!marketOpen()){ console.log('ตลาดปิดอยู่ ('+today+') — ไม่ต้องเช็ก'); process.exit(0) }
if(!existsSync('alert-targets.json')){ console.log('ยังไม่มี alert-targets.json'); process.exit(0) }

const T=JSON.parse(readFileSync('alert-targets.json','utf8'));
const state=existsSync('alerts-state.json')?JSON.parse(readFileSync('alerts-state.json','utf8')):{};
const live=[], fired=[], skipped=[];

for(const t of (T.targets||[])){
  if(!t.sym||!isFinite(t.target))continue;
  /* เป้าที่หมดอายุแล้วห้ามเตือน — ราคาที่ตั้งไว้เมื่อเดือนก่อนไม่ใช่ราคาที่ตั้งใจจะซื้อวันนี้ */
  if(t.expires && t.expires<today){ skipped.push(t.sym+' (เป้าหมดอายุ '+t.expires+')'); continue }
  let q; try{ q=await price(t.sym) }catch(e){ skipped.push(t.sym+' (ดึงราคาไม่ได้: '+e.message+')'); continue }
  const st=state[t.sym]||{armed:true};
  live.push({sym:t.sym,p:q.p,target:t.target,gap:(q.p/t.target-1)*100});

  if(!st.armed){
    /* เตือนไปแล้ว รอให้เด้งกลับเหนือเป้าเกิน REARM% ก่อนถึงจะเตือนได้อีก กันสแปมทุก 15 นาที */
    if(q.p > t.target*(1+REARM/100)){ st.armed=true; st.rearmedAt=new Date().toISOString() }
  }
  if(st.armed && q.p<=t.target){
    fired.push({sym:t.sym,p:q.p,target:t.target,note:t.note||'',need:t.need||''});
    st.armed=false; st.firedAt=new Date().toISOString(); st.firedPrice=q.p;
  }
  state[t.sym]=st;
}

if(fired.length){
  const lines=fired.map(f=>`🎯 <b>${f.sym}</b> ถึงเป้าแล้ว\n   ราคา $${f.p.toFixed(2)} · เป้า $${f.target.toFixed(2)}`
    +(f.need?`\n   แผนให้ซื้อ ${f.need}`:'')+(f.note?`\n   <i>${f.note}</i>`:''));
  await tg('<b>เตือนราคาถึงเป้า</b>\n\n'+lines.join('\n\n')
    +'\n\n<i>ราคาจาก Yahoo ช้าได้ถึง 15 นาที · ตรวจในชีตก่อนส่งคำสั่งจริง</i>');
}

writeFileSync('alerts-state.json',JSON.stringify(state,null,1));
writeFileSync('alerts-latest.json',JSON.stringify({
  checkedAt:new Date().toISOString(), marketDate:today,
  targetsFrom:T.generated||null, watching:live.length,
  fired:fired.map(f=>({sym:f.sym,p:f.p,target:f.target})),
  nearest:live.sort((a,b)=>a.gap-b.gap).slice(0,5),
  skipped
},null,1));
console.log(`เช็ก ${live.length} ตัว · ถึงเป้า ${fired.length}`
  +(skipped.length?' · ข้าม '+skipped.length+' ('+skipped.slice(0,3).join(' · ')+')':''));
