/* ==================================================================
   scan.mjs — สแกนหุ้นทั้งยูนิเวิร์ส แล้วเขียน scan.json
   รันบน GitHub Actions ตอนกลางคืน (Node 20+ ไม่ต้องลงไลบรารีเพิ่ม)

   รันเองบนเครื่องก็ได้:  node scripts/scan.mjs
   ================================================================== */
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE=dirname(fileURLToPath(import.meta.url));
const ROOT=join(HERE,'..');
const OUT=process.env.SCAN_OUT||join(ROOT,'scan.json');
const WORKERS=Number(process.env.SCAN_WORKERS||8);
const RETRY=3;   /* 13 พ.ย. 2026: 2 -> 3 เพราะ 403 คือโดนจำกัดอัตรา ต้องให้โอกาสมากกว่าเดิม */

/* ---- งบเวลา ----
   รอบ 2026-10-04 ถูก GitHub ตัดทิ้งตอนครบ 30 นาทีพอดี คือสแกนไม่เสร็จในเวลา
   ปัญหาคือ "ถูกฆ่ากลางทาง" แปลว่าไม่มีทั้งไฟล์ใหม่และคำอธิบายว่าติดที่ไหน
   จึงตั้งเส้นตายของสคริปต์เองให้สั้นกว่าเพดานของ GitHub
   พอหมดเวลา เลิกหยิบตัวใหม่ แล้วเดินไปด่านตรวจตามปกติ
   ถ้าได้ไม่ถึงเกณฑ์ ด่านตรวจจะไม่เขียนทับและบอกเหตุผลออกมาในล็อก */
const DEADLINE_MS=Number(process.env.SCAN_DEADLINE_MIN||20)*60000;
const REQ_MS=Number(process.env.SCAN_REQ_MS||12000);     /* เดิม 20000 */
const SYM_MS=Number(process.env.SCAN_SYM_MS||26000);     /* เพดานรวมต่อหุ้นหนึ่งตัว */
const T_START=Date.now();
const left=()=>DEADLINE_MS-(Date.now()-T_START);
const STAT={ok:0,timeout:0,rate:0,http:0,short:0,other:0,ms:0};

/* โหลดเครื่องคำนวณตัวเดียวกับที่หน้าเว็บใช้ */
const engPath=[join(ROOT,'engine.js'),join(ROOT,'UPLOAD-ME','engine.js'),
               join(HERE,'engine.js')].find(p=>existsSync(p));
if(!engPath){ console.error('หา engine.js ไม่เจอ'); process.exit(1); }
new Function(readFileSync(engPath,'utf8'))();
const E=globalThis.SCANENG;

/* อ่านรายชื่อพร้อมกลุ่มอุตสาหกรรม
   บรรทัด "#@ ชื่อกลุ่ม" ทำหน้าที่เป็นหัวข้อ หุ้นใต้บรรทัดนั้นถูกติดกลุ่มนี้ */
const uniPath=join(HERE,'universe.txt');
const SEC={}; const SYMS=[];
let curSec=null;
for(const raw of readFileSync(uniPath,'utf8').split('\n')){
  const line=raw.trim();
  if(line.startsWith('#@')){ curSec=line.slice(2).trim()||null; continue }
  if(line.startsWith('#')||!line)continue;
  for(const tok of line.split(/\s+/)){
    const t=tok.trim().toUpperCase();
    if(!/^[A-Z][A-Z.0-9]{0,5}$/.test(t))continue;
    SYMS.push(t);
    if(SEC[t]==null)SEC[t]=curSec;     /* ถ้าโผล่ซ้ำ ยึดกลุ่มแรกที่เจอ */
  }
}
const UNIQ=[...new Set(SYMS)];
const SECLIST=[...new Set(Object.values(SEC).filter(Boolean))];

/* ==================================================================
   แหล่งข้อมูลราคา

   รอบ 2026-10-04: Stooq ตอบ GitHub Actions 0 จาก 536 คำขอ
   หมดเวลารอ 524 ตัว ถูกจำกัดอัตรา 0 ตัว
   "เงียบจนหมดเวลา" ไม่ใช่ "ปฏิเสธ" คือลักษณะของการบล็อกไอพีศูนย์ข้อมูล
   ไม่ใช่ปัญหาความเร็ว เพิ่มเวลารอหรือลดสายดึงเท่าไรก็ไม่ช่วย

   จึงเปลี่ยนมาใช้ Yahoo เป็นหลัก และเก็บ Stooq ไว้เป็นสำรอง
   เพราะ Stooq ยังใช้ได้ดีเมื่อเรียกจากเบราว์เซอร์ของผู้ใช้เอง
   ================================================================== */
const SRC=(process.env.SCAN_SOURCES||'yahoo,yahoo2,stooq').split(',').map(x=>x.trim()).filter(Boolean);
const SRCSTAT={};
const FILLED=[];   /* แท่งที่ไปเติมจากแหล่งสำรอง ใช้รายงานท้ายรอบ */
const MISMATCH=[]; /* เติมไม่ได้เพราะราคาคนละฐาน (split-adj vs total-return) */

/* Yahoo ใช้ขีดกลางแทนจุด เช่น BRK.B -> BRK-B  ส่วนดัชนีขึ้นต้นด้วย ^ */
function yahooSym(s){ return s.replace(/\./g,'-') }

function parseYahoo(txt){
  var j=JSON.parse(txt);
  var r=j&&j.chart&&j.chart.result&&j.chart.result[0];
  if(!r||!r.timestamp)return null;
  var q=r.indicators&&r.indicators.quote&&r.indicators.quote[0];
  if(!q)return null;
  var t=r.timestamp, bars=[];
  for(var i=0;i<t.length;i++){
    var o=q.open[i], h=q.high[i], l=q.low[i], c=q.close[i], v=q.volume[i];
    /* แท่งที่ราคาปิดว่างคือวันที่ไม่มีการซื้อขายจริง ข้ามไป ไม่เติมค่าเดิมลงไป
       ถ้าเติม ความผันผวนจะต่ำกว่าความจริงและวอลุ่มจะเพี้ยน */
    if(c==null||!isFinite(c))continue;
    bars.push({d:new Date(t[i]*1000).toISOString().slice(0,10),
      o:(o==null?c:o), h:(h==null?c:h), l:(l==null?c:l), c:c, v:(v==null?0:v)});
  }
  if(bars.length<60)return null;
  return bars;
}

function srcUrl(src,sym){
  /* query1 กับ query2 เป็นคนละเครื่องของ Yahoo ล่มไม่พร้อมกัน
     เพิ่มมาเพราะทั้งระบบพึ่ง Yahoo แหล่งเดียว ถ้าล่มคือหยุดทั้งกระดาน */
  if(src==='yahoo'||src==='yahoo2')
    return 'https://query'+(src==='yahoo2'?'2':'1')+'.finance.yahoo.com/v8/finance/chart/'
      +encodeURIComponent(yahooSym(sym))+'?interval=1d&range=15y';
  return 'https://stooq.com/q/d/l/?s='+E.stooqSym(sym)+'&i=d';
}

/* ==================================================================
   ปฏิทินตลาดสหรัฐฯ — เพิ่ม 24 ธ.ค. 2026

   ทำไมต้องมี: 22 ธ.ค. 2026 Yahoo ส่งแท่งวันนั้นมาโดยที่ช่องราคาปิดเป็น null
   ตัวอ่านข้าม null ทิ้ง (ถูกแล้ว) ผลคือ asof ถอยไปอยู่ที่ 21 ธ.ค. ทั้งกระดาน
   และไม่มีใครจับได้ เพราะตัวเช็กของค้างเทียบหุ้น 522 ตัวกันเอง — พอรูหายพร้อมกันหมด
   staleSymbols จึงว่าง แปลว่า "ปกติ"  ตัวเดียวที่จับเรื่องนี้ได้คือปฏิทินตลาดจริง
   ================================================================== */
const MKT_HOLIDAYS = new Set([
  '2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19',
  '2026-07-03','2026-09-07','2026-11-26','2026-12-25',
  '2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18',
  '2027-07-05','2027-09-06','2027-11-25','2027-12-24',
  '2028-01-17','2028-02-21','2028-04-14','2028-05-29','2028-06-19',
  '2028-07-04','2028-09-04','2028-11-23','2028-12-25'
]);
function etParts(d){
  /* เวลานิวยอร์กจริง รวม DST โดยไม่ต้องลงไลบรารี */
  const f=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hour12:false});
  const o={}; for(const p of f.formatToParts(d)) o[p.type]=p.value;
  return {date:`${o.year}-${o.month}-${o.day}`, hour:Number(o.hour)};
}
function isSession(iso){
  const w=new Date(iso+'T12:00:00Z').getUTCDay();
  return w>=1 && w<=5 && !MKT_HOLIDAYS.has(iso);
}
/* วันทำการล่าสุดที่ "ควรมีราคาปิดแล้ว" ณ เวลาที่เรียก
   ใช้ 17:00 ET เป็นเส้นแบ่ง (ปิดจริง 16:00 เผื่อเวลาให้แหล่งข้อมูลตั้งหลัก) */
function lastSessionISO(now=new Date()){
  const et=etParts(now);
  let d=new Date(et.date+'T12:00:00Z');
  if(!(isSession(et.date) && et.hour>=17)) d.setUTCDate(d.getUTCDate()-1);
  for(let i=0;i<10;i++){
    const iso=d.toISOString().slice(0,10);
    if(isSession(iso))return iso;
    d.setUTCDate(d.getUTCDate()-1);
  }
  return d.toISOString().slice(0,10);
}
function sessionsBetween(aIso,bIso){
  if(!aIso||!bIso||aIso>=bIso)return 0;
  let n=0, d=new Date(aIso+'T12:00:00Z'), end=new Date(bIso+'T12:00:00Z');
  while(d<end){ d.setUTCDate(d.getUTCDate()+1);
    const iso=d.toISOString().slice(0,10); if(isSession(iso))n++; }
  return n;
}
const EXPECTED_ASOF = lastSessionISO();
/* 5 เซสชันล่าสุดที่ควรมีครบ — ใช้จับ "รูกลางชุด" แบบ 22 ธ.ค. 2026
   (วันนั้นหายไปวันเดียว แต่วันถัดมามีปกติ การเช็กเฉพาะแท่งสุดท้ายจึงมองไม่เห็น) */
const RECENT_SESSIONS=(function(){
  const out=[]; let d=new Date(EXPECTED_ASOF+'T12:00:00Z');
  while(out.length<5){
    const iso=d.toISOString().slice(0,10);
    if(isSession(iso))out.push(iso);
    d.setUTCDate(d.getUTCDate()-1);
  }
  return out.reverse();
})();
const HOLES={};   /* วันที่ -> จำนวนสัญลักษณ์ที่ขาดวันนั้น */
/* เพดานการไล่เติมรู — ถ้าแหล่งหลักมีรูพร้อมกันทั้งกระดาน (อย่าง 22 ธ.ค. 2026)
   การยิงแหล่งสำรองทีละตัวครบ 522 ตัวคือการโดนจำกัดอัตราแน่ ๆ และงานจะเกิน 30 นาที
   ลองแค่ชุดแรก ถ้าเติมไม่ได้เลยสัก 8 ตัวแรก แปลว่าเป็นรูของตลาด/แหล่งข้อมูลเอง หยุดไล่ */
const FILL_MAX=Number(process.env.FILL_MAX||60);
let fillTried=0, fillOk=0, fillOff=false;

async function fetchOne(src,sym,budget){
  const url=srcUrl(src,sym);
  for(let a=0;a<=RETRY;a++){
    const ms=Math.min(REQ_MS,budget-Date.now(),left());
    if(ms<1500)throw new Error('หมดเวลา');
    try{
      const ctl=new AbortController();
      const t=setTimeout(()=>ctl.abort(),ms);
      const r=await fetch(url,{signal:ctl.signal,headers:{
        'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
          +'(KHTML, like Gecko) Chrome/125.0 Safari/537.36',
        'Accept':'*/*','Accept-Language':'en-US,en;q=0.9'}});
      clearTimeout(t);
      if(!r.ok)throw new Error('HTTP '+r.status);
      const txt=await r.text();
      let bars;
      if(src==='yahoo'||src==='yahoo2'){ bars=parseYahoo(txt) }
      else{
        if(/exceeded|limit/i.test(txt.slice(0,200)))throw new Error('โดนจำกัดอัตราการดึง');
        if(!/^\s*Date/i.test(txt))throw new Error('ไม่ใช่ไฟล์ CSV ที่คาดไว้');
        bars=E.parseCsv(txt);
      }
      if(!bars)throw new Error('ข้อมูลย้อนหลังน้อยกว่า 60 วัน');
      return bars;
    }catch(e){
      const m=String(e&&(e.message||e.name)||e);
      if(a===RETRY||/หมดเวลา/.test(m))throw e;
      /* 403 / โดนจำกัดอัตรา = ต้องถอยนานกว่า error ทั่วไป ไม่งั้นยิงซ้ำก็โดนซ้ำ */
      const slow=/HTTP 403|HTTP 429|จำกัดอัตรา/.test(m);
      const base=slow?2500:700;
      const back=Math.min(base*(a+1),Math.max(0,budget-Date.now()-1500));
      if(back<=0)throw e;
      await new Promise(r=>setTimeout(r,back));
    }
  }
}

/* ลองทีละแหล่งตามลำดับ แหล่งแรกที่ได้ของถือว่าจบ
   ถ้าแหล่งแรกล่มทั้งกระดาน แหล่งที่สองจะรับช่วงเองโดยไม่ต้องแก้โค้ด */
async function getCsv(sym){
  let last=null, notFound=false;
  const budget=Date.now()+SYM_MS;
  for(const src of SRC){
    try{
      let bars=await fetchOne(src,sym,budget);
      SRCSTAT[src]=(SRCSTAT[src]||0)+1;
      /* แท่งของเซสชันที่ยังไม่ปิดต้องทิ้งเสมอ — ถ้ารันระหว่างตลาดเปิด Yahoo
         จะส่งแท่งของวันนี้มาด้วย (ราคายังวิ่งอยู่) ถ้าเก็บไว้ MA/RS จะคิดจากราคาที่ยังไม่นิ่ง
         และ asof จะโชว์วันที่ที่ยังไม่มีราคาปิดจริง */
      if(bars && bars.length) bars=bars.filter(b=>b.d<=EXPECTED_ASOF);
      /* ได้ของมาแล้วแต่มีเซสชันที่ขาดไปใน 5 วันล่าสุด = มีรู ไม่ใช่ "ดึงไม่ได้"
         เดิมโค้ดเปลี่ยนแหล่งเฉพาะตอนดึงไม่ได้ทั้งก้อน รูแบบนี้จึงหลุดมาตลอด
         ลองแหล่งถัดไปแล้วเอาเฉพาะ "วันที่ที่ขาด" มาเติม ไม่ทับของเดิม */
      let miss=bars&&bars.length?RECENT_SESSIONS.filter(function(x){
        return x>bars[0].d && !bars.some(function(b){return b.d===x}) }):[];
      if(miss.length && !fillOff && fillTried<FILL_MAX){
        fillTried++;
        for(const alt of SRC){
          if(alt===src)continue;
          if(Date.now()>budget-2000)break;
          try{
            const b2=await fetchOne(alt,sym,budget);
            if(!b2||!b2.length)continue;
            const have=new Set(bars.map(x=>x.d));
            /* กันเอาราคาคนละฐานมาต่อกัน: Yahoo ปรับเฉพาะ split ส่วน Stooq ปรับปันผลด้วย
               ถ้าเอามาต่อดื้อ ๆ หุ้นปันผลสูง (O, SCHD) จะเกิดแท่งกระโดดปลอม
               วิธีเช็ก: หาวันที่ทั้งสองแหล่งมีเหมือนกันวันล่าสุด แล้วเทียบราคาปิด
               ต่างกันเกิน 0.5% = คนละฐาน ไม่เติม ปล่อยให้เป็นรูแล้วรายงานตามจริง */
            let base=null;
            for(let k=b2.length-1;k>=0 && b2.length-k<40;k--)
              if(have.has(b2[k].d)){ base=b2[k]; break }
            if(base){
              const mine=bars.find(x=>x.d===base.d);
              if(mine && base.c>0 && Math.abs(mine.c/base.c-1)>0.005){
                MISMATCH.push(sym+' '+alt+' ต่าง '+((mine.c/base.c-1)*100).toFixed(1)+'%');
                continue;
              }
            }
            const add=b2.filter(x=>!have.has(x.d) && miss.indexOf(x.d)>=0);
            if(add.length){
              bars=bars.concat(add).sort((x,y)=>x.d<y.d?-1:1);
              FILLED.push(sym+':'+add.map(x=>x.d).join(',')+'←'+alt);
              const got=new Set(add.map(x=>x.d));
              miss=miss.filter(x=>!got.has(x));
            }
            if(!miss.length)break;
          }catch(e2){ /* แหล่งสำรองไม่ได้ก็ใช้ของเดิมต่อ ไม่ทำให้ทั้งตัวล้ม */ }
        }
        if(miss.length===0)fillOk++;
        if(fillTried>=8 && fillOk===0)fillOff=true;   /* รูทั้งกระดาน เลิกไล่ */
        miss.forEach(function(x){ HOLES[x]=(HOLES[x]||0)+1 });
      }else if(miss.length){
        miss.forEach(function(x){ HOLES[x]=(HOLES[x]||0)+1 });
      }
      return bars;
    }catch(e){
      last=e;
      /* แก้ 13 พ.ย. 2026: เดิมนับ 403 ว่า "ไม่มีสัญลักษณ์นี้" ซึ่งผิด
         403 = ถูกปฏิเสธ/โดนจำกัดอัตรา (Yahoo บล็อก IP ของ GitHub Actions เป็นประจำ)
         404 = ไม่มีสัญลักษณ์จริง  ← มีแต่อันนี้ที่เชื่อถือได้
         ผลของบั๊กเดิม: หุ้นจริงอย่าง BK MMC K FI DFS ถูกติดป้ายว่าเลิกซื้อขาย */
      if((src==='yahoo'||src==='yahoo2')&&/HTTP 404/.test(String(e.message||e)))
        notFound=true;
      if(/หมดเวลา/.test(String(e.message||e)))break;
    }
  }
  const err=last||new Error('ไม่มีแหล่งข้อมูลที่ใช้ได้');
  if(notFound){
    err.notFound=true;
    err.message='ไม่พบสัญลักษณ์นี้ที่ Yahoo (404) · แหล่งสำรองก็ไม่ได้: '+err.message;
  }
  return Promise.reject(err);
}

/* ==================================================================
   บันทึกสุขภาพรายตัว — แยก "ตายถาวร" ออกจาก "พลาดชั่วคราว"

   รอบ 13 ต.ค. 2026 มี 19 ตัวดึงไม่ได้  403 จำนวน 11 ตัว หมดเวลารอ 8 ตัว
   สองอย่างนี้ต่างกันโดยสิ้นเชิง
     403 ซ้ำทุกรอบ  = หุ้นถูกซื้อกิจการ เปลี่ยนชื่อ หรือถอนออกจากตลาด
     หมดเวลารอ      = เน็ตสะดุด คนละตัวทุกรอบ รอบหน้าก็หาย

   ถ้าปนกัน ตัวเลข "พลาด 19 ตัว" จะกลายเป็นเสียงรบกวนที่ไม่มีใครดู
   จึงนับว่าตัวไหน 403 ติดกันกี่รอบ ครบเกณฑ์ค่อยติดป้ายว่าน่าจะเลิกซื้อขาย
   และ "ไม่ลบอัตโนมัติ" เพราะเดาผิดแล้วหุ้นดีจะหายไปจากกระดานเงียบๆ
   ================================================================== */
const HEALTH_PATH=process.env.SCAN_HEALTH||join(ROOT,'scan-health.json');
const RETIRE_AFTER=Number(process.env.SCAN_RETIRE_AFTER||5);
let HEALTH={};
try{ if(existsSync(HEALTH_PATH))HEALTH=JSON.parse(readFileSync(HEALTH_PATH,'utf8')).symbols||{} }catch(e){}
const isRetired=sym=>!!(HEALTH[sym]&&HEALTH[sym].gone>=RETIRE_AFTER);

const done=[],failed=[];
/* เก็บแท่งราคาไว้ทดสอบสไตล์ลงทุนในรอบเดียวกัน
   ถ้าแยกเป็นอีกงาน ต้องดาวน์โหลดใหม่ทั้ง 536 ตัว เสี่ยงโดนจำกัดอัตราซ้ำสอง
   ตัดให้เหลือ ~11.5 ปี เพื่อคุมหน่วยความจำ */
const KEEP=Number(process.env.SCAN_KEEP_BARS||2900);
const BARS={};

/* ---- สินทรัพย์อ้างอิงสำหรับหน้า Morning Brief / Market Weekly / Bot Lab ----
   ไม่ได้อยู่ในรายชื่อสแกนเพราะไม่ใช่หุ้นรายตัว แต่ทุกหน้าต้องใช้
   คีย์ซ้ายคือรหัสเดิมที่หน้าเว็บใช้อยู่ ขวาคือรหัสฝั่ง Yahoo */
const BENCH={
  '^spx':'^GSPC', '^ndq':'^IXIC', '^dji':'^DJI', '^vix':'^VIX',
  'xauusd':'GC=F', 'cl.f':'CL=F', 'btcusd':'BTC-USD', 'dx.f':'DX-Y.NYB',
  'xagusd':'SI=F', 'ethusd':'ETH-USD',
  /* ETF ที่หน้า Money Flow · กลัว·โลภ · Macro Scorecard ต้องใช้ */
  'veu.us':'VEU','eem.us':'EEM','ief.us':'IEF','shy.us':'SHY','bil.us':'BIL',
  'slv.us':'SLV','dbc.us':'DBC','uso.us':'USO','vnq.us':'VNQ','ibit.us':'IBIT',
  'rsp.us':'RSP','sphb.us':'SPHB','splv.us':'SPLV','vwo.us':'VWO',
  'ewj.us':'EWJ','ewg.us':'EWG','ewu.us':'EWU','fxi.us':'FXI','ewy.us':'EWY',
  'ewt.us':'EWT','inda.us':'INDA','vnm.us':'VNM','thd.us':'THD','ewz.us':'EWZ',
  'spy.us':'SPY','qqq.us':'QQQ','dia.us':'DIA','iwm.us':'IWM','tlt.us':'TLT',
  'hyg.us':'HYG','lqd.us':'LQD','gld.us':'GLD','uup.us':'UUP',
  'xlk.us':'XLK','xlf.us':'XLF','xle.us':'XLE','xlv.us':'XLV','xly.us':'XLY',
  'xlp.us':'XLP','xli.us':'XLI','xlu.us':'XLU','xlb.us':'XLB','xlre.us':'XLRE',
  'xlc.us':'XLC'
};
const PXDIR=process.env.PX_DIR||join(ROOT,'px');
const PXKEEP=Number(process.env.PX_KEEP_BARS||1300);
/* ชื่อไฟล์ต้องปลอดภัยกับระบบไฟล์และ URL — ^ = ขึ้นต้นดัชนี, . และ = ในรหัสฟิวเจอร์ส */
const pxName=code=>code.replace(/[^A-Za-z0-9._^-]/g,'_').replace(/\^/g,'idx-');
const BRE={};              /* ตัวนับความกว้างตลาด แยกตามวันที่ */
const BDAYS=Number(process.env.SCAN_BREADTH_DAYS||252);

/* นับหุ้นหนึ่งตัวเข้าสถิติรายวัน ย้อนหลัง BDAYS วันทำการ
   ทุกตัวเลขคิดจากข้อมูลที่มีถึงวันนั้นเท่านั้น ไม่ย้อนกลับไปแก้ */
function addBreadth(bars){
  const n=bars.length;
  if(n<210)return;                       /* สั้นเกินกว่าจะรู้ MA200 หรือกรอบ 52 สัปดาห์ */
  const c=bars.map(b=>b.c), h=bars.map(b=>b.h), lo=bars.map(b=>b.l);
  /* ผลรวมสะสมไว้หา MA เร็วๆ */
  const cum=new Array(n+1).fill(0);
  for(let i=0;i<n;i++)cum[i+1]=cum[i]+c[i];
  const ma=(i,w)=> i-w+1<0 ? null : (cum[i+1]-cum[i+1-w])/w;
  const from=Math.max(252,n-BDAYS);      /* ต้องมีประวัติ 252 วันก่อนจึงเริ่มนับ */
  for(let i=from;i<n;i++){
    const d=bars[i].d;
    let b=BRE[d];
    if(!b)b=BRE[d]={n:0,adv:0,dec:0,unch:0,a50:0,a50n:0,a200:0,a200n:0,
                    nh:0,nl:0,up4:0,dn4:0};
    b.n++;
    const prev=c[i-1];
    if(prev>0){
      const ch=(c[i]/prev-1)*100;
      if(ch>0.0001)b.adv++; else if(ch<-0.0001)b.dec++; else b.unch++;
      if(ch>=4)b.up4++; else if(ch<=-4)b.dn4++;
    }else b.unch++;
    const m50=ma(i,50), m200=ma(i,200);
    if(m50!=null){ b.a50n++; if(c[i]>m50)b.a50++ }
    if(m200!=null){ b.a200n++; if(c[i]>m200)b.a200++ }
    /* นิวไฮ/นิวโลว์ 52 สัปดาห์ เทียบกับ 252 วันก่อนหน้า ไม่รวมวันนี้ */
    let hh=-Infinity, ll=Infinity;
    for(let j=i-252;j<i;j++){ if(h[j]>hh)hh=h[j]; if(lo[j]<ll)ll=lo[j] }
    /* ต้อง "เกิน" ไฮเดิมจริงๆ ถึงนับเป็นนิวไฮ ใช้ >= ไม่ได้
       เพราะหุ้นที่ราคานิ่งสนิทจะเท่ากับทั้งไฮและโลว์เดิม
       แล้วจะถูกนับเป็นทั้งนิวไฮและนิวโลว์ในวันเดียวกัน ซึ่งขัดกันเอง */
    if(isFinite(hh)&&h[i]>hh)b.nh++;
    if(isFinite(ll)&&lo[i]<ll)b.nl++;
  }
}

let idx=0,n=0,quit=false;
async function worker(){
  while(idx<UNIQ.length){
    if(left()<=2000){ quit=true; break }
    const sym=UNIQ[idx++];
    const t1=Date.now();
    try{
      const bars=await getCsv(sym);
      const m=E.metrics(bars);
      if(!m)throw new Error('แท่งราคาน้อยกว่า 60 วัน');
      m.sym=sym;
      done.push(m);
      addBreadth(bars);
      BARS[sym]=(bars.length>KEEP?bars.slice(-KEEP):bars)
        .map(b=>({d:b.d,o:b.o,c:b.c}));
      STAT.ok++; STAT.ms+=Date.now()-t1;
      /* กลับมาดึงได้แล้ว = ล้างประวัติทิ้ง ตัวที่เคยติดป้ายก็ถอดป้ายเอง */
      if(HEALTH[sym]&&HEALTH[sym].gone)console.log(`  ${sym} กลับมาดึงได้แล้ว ถอดป้ายให้`);
      HEALTH[sym]={gone:0,lastOk:new Date().toISOString().slice(0,10)};
    }catch(e){
      const w=String(e&&(e.message||e.name)||e);
      failed.push({sym,why:w,gone:(HEALTH[sym]&&HEALTH[sym].gone)||0});
      /* นับเฉพาะอาการที่บอกว่า "ไม่มีสัญลักษณ์นี้แล้ว" ไม่นับเน็ตสะดุด */
      if(e&&e.notFound){
        const h=HEALTH[sym]||{gone:0,lastOk:null};
        h.gone=(h.gone||0)+1; h.lastWhy=w; HEALTH[sym]=h;
      }
      if(/abort|หมดเวลา/i.test(w))STAT.timeout++;
      else if(/จำกัดอัตรา/.test(w))STAT.rate++;
      else if(/^HTTP/.test(w))STAT.http++;
      else if(/น้อยกว่า 60/.test(w))STAT.short++;
      else STAT.other++;
    }
    n++;
    if(n%25===0||n===UNIQ.length)
      console.log(`  ${n}/${UNIQ.length}  ok=${done.length} fail=${failed.length}`);
  }
}

console.log(`เริ่มสแกน ${UNIQ.length} สัญลักษณ์ (${WORKERS} สายพร้อมกัน)`);
const t0=Date.now();
await Promise.all(Array.from({length:WORKERS},worker));

const usedMin=((Date.now()-T_START)/60000).toFixed(1);
console.log(`\nใช้เวลา ${usedMin} นาที  ดึงสำเร็จ ${done.length}/${UNIQ.length}`);
console.log(`  เฉลี่ยต่อตัวที่สำเร็จ ${STAT.ok?Math.round(STAT.ms/STAT.ok):0} ms`);
console.log(`  ได้ของจากแหล่ง: ${SRC.map(s=>s+' '+(SRCSTAT[s]||0)).join(' · ')}`);
console.log(`  พลาดเพราะ: หมดเวลารอ ${STAT.timeout} · ถูกจำกัดอัตรา ${STAT.rate}`+
            ` · ตอบไม่ใช่ 200 ${STAT.http} · ประวัติสั้น ${STAT.short} · อื่นๆ ${STAT.other}`);
if(quit){
  console.log(`  !! ชนเส้นตาย ${DEADLINE_MS/60000} นาที — ยังเหลือไม่ได้สแกน ${UNIQ.length-n} ตัว`);
  console.log('     ถ้าเจอบ่อย: เพิ่ม timeout-minutes ใน scan.yml และ SCAN_DEADLINE_MIN ให้สูงขึ้น');
  if(STAT.rate>STAT.ok*0.1)console.log('     เห็นการจำกัดอัตราเยอะ ลด SCAN_WORKERS ลงน่าจะเร็วกว่าเพิ่ม');
}

/* ---- ด่านตรวจก่อนเขียนทับ ----
   RS คิดจากการเทียบกันเองทั้งชุด ถ้าชุดไม่ครบ อันดับจะเพี้ยนทั้งกระดาน
   ไฟล์เก่าที่ถูกต้องย่อมดีกว่าไฟล์ใหม่ที่ผิด จึงยอมให้งานล้มเหลวดีกว่าเขียนทับ */
const MIN_RATIO=Number(process.env.SCAN_MIN_RATIO||0.7);
const MIN_RS=Number(process.env.SCAN_MIN_RS||50);
const withRS=done.filter(m=>m.rsRaw!=null).length;

if(!done.length){
  console.error('ดึงข้อมูลไม่ได้เลยสักตัว — ไม่เขียนทับไฟล์เดิม');
  process.exit(1);
}
/* ตัวที่ติดป้ายว่าเลิกซื้อขายแล้ว ไม่ควรถูกนับเป็น "ความล้มเหลว"
   ไม่งั้นพอหุ้นถูกซื้อกิจการสะสมมากขึ้นเรื่อยๆ ด่านตรวจจะเริ่มล้มทั้งที่ระบบปกติ */
const RETIRED=Object.keys(HEALTH).filter(isRetired);
const EXPECT=UNIQ.filter(s=>!isRetired(s)).length;
if(done.length<EXPECT*MIN_RATIO){
  console.error(`ดึงได้แค่ ${done.length}/${EXPECT} (ไม่นับตัวที่เลิกซื้อขาย ${RETIRED.length} ตัว) `+
    `(ต่ำกว่าเกณฑ์ ${Math.round(MIN_RATIO*100)}%) — ไม่เขียนทับไฟล์เดิม`);
  console.error('RS คิดจากการเทียบกันทั้งชุด ชุดไม่ครบ = อันดับเพี้ยนทั้งกระดาน');
  process.exit(1);
}
if(withRS<MIN_RS){
  console.error(`มีข้อมูลครบปีแค่ ${withRS} ตัว (ต้องการอย่างน้อย ${MIN_RS}) — ไม่เขียนทับไฟล์เดิม`);
  console.error('จัดอันดับจากกลุ่มเล็กเกินไป เลข RS จะไม่มีความหมาย');
  process.exit(1);
}

E.addRank(done);

/* วันที่ล่าสุดที่หุ้นส่วนใหญ่มีข้อมูล = วันอ้างอิงของชุดนี้ */
const cnt={};
done.forEach(m=>cnt[m.date]=(cnt[m.date]||0)+1);
const asof=Object.keys(cnt).sort().pop();
const stale=done.filter(m=>m.date!==asof).map(m=>m.sym);

const round=(x,d=2)=>x==null||!isFinite(x)?null:Number(x.toFixed(d));
const rows=done.map(m=>({
  s:m.sym, sec:SEC[m.sym]||null, d:m.date, c:round(m.close), b:m.bars, w:m.win,
  rs:m.rs, liq:m.liq,
  c1:round(m.chg1), c5:round(m.chg5), c21:round(m.chg21),
  c63:round(m.chg63), c252:round(m.chg252),
  fh:round(m.fromHigh), al:round(m.aboveLow),
  m50:round(m.ma50), m150:round(m.ma150), m200:round(m.ma200),
  up200:m.ma200up, ttp:m.ttPass, ttk:m.ttKnown, ttf:m.ttFull,
  vs:round(m.volSpike), dv:m.avgDollarVol50==null?null:Math.round(m.avgDollarVol50),
  obv:round(m.obv,3), rsi:round(m.rsi,1),
  pv:round(m.pivot), tp:round(m.toPivot), bl:round(m.baseLow),
  f:{vcp:m.vcp,vdu:m.vdu,ppbp:m.ppbp,np:m.nearPivot,bo:m.breakout,
     os:m.oversold,bc:m.bounce,vd:m.volDry,vu:m.volSurge}
}));
rows.sort((a,b)=>(b.rs??-1)-(a.rs??-1));

/* ---- สรุปความกว้างตลาดเป็นอนุกรมเวลา ----
   ตัดวันที่มีหุ้นรายงานน้อยกว่าครึ่งของวันปกติทิ้ง
   เพราะนั่นคือวันที่ข้อมูลมาไม่ครบ ไม่ใช่วันที่ตลาดเงียบ
   ถ้าปล่อยไว้ เส้น A/D จะมีรอยหยักปลอมๆ */
const bDates=Object.keys(BRE).sort();
const counts=bDates.map(d=>BRE[d].n).sort((a,b)=>a-b);
const medN=counts.length?counts[Math.floor(counts.length/2)]:0;
/* เกณฑ์ 80% ของวันปกติ — ไม่ใช่ 50%
   วันที่หุ้นรายงานมาแค่ 60% ก็เพี้ยนพอที่จะทำให้ A/D ผิดแล้ว
   โดยเฉพาะวันล่าสุดที่ข้อมูลบางตัวมักมาช้ากว่าเพื่อน
   ยอมตัดวันล่าสุดทิ้ง ดีกว่าแสดงความกว้างตลาดที่คำนวณจากหุ้นไม่ครบ */
const MINSHARE=Number(process.env.SCAN_BREADTH_MINSHARE||0.8);
const keep=bDates.filter(d=>BRE[d].n>=medN*MINSHARE);
const dropped=bDates.length-keep.length;
const pick=keep.slice(-BDAYS);
const B={dates:pick, n:[], adv:[], dec:[], unch:[],
  a50:[], a200:[], nh:[], nl:[], up4:[], dn4:[]};
pick.forEach(d=>{
  const b=BRE[d];
  B.n.push(b.n); B.adv.push(b.adv); B.dec.push(b.dec); B.unch.push(b.unch);
  B.a50.push(b.a50n ? +(b.a50/b.a50n*100).toFixed(2) : null);
  B.a200.push(b.a200n ? +(b.a200/b.a200n*100).toFixed(2) : null);
  B.nh.push(b.nh); B.nl.push(b.nl); B.up4.push(b.up4); B.dn4.push(b.dn4);
});

const out={
  generated:new Date().toISOString(),
  asof, expectedAsof:EXPECTED_ASOF,
  behindSessions:sessionsBetween(asof,EXPECTED_ASOF),
  filled:FILLED.slice(0,40), filledCount:FILLED.length,
  holes:Object.keys(HOLES).sort().map(d=>({d, n:HOLES[d]})),
  fillTried, fillOk, fillGaveUp:fillOff,
  fillMismatch:MISMATCH.slice(0,20), fillMismatchCount:MISMATCH.length,
  recentSessions:RECENT_SESSIONS,
  universe:UNIQ.length, scanned:done.length,
  withRS:done.filter(m=>m.rs!=null).length,
  staleSymbols:stale, failed, rows,
  sectors:SECLIST,
  noSector:done.filter(m=>!SEC[m.sym]).map(m=>m.sym),
  breadth:B, breadthDropped:dropped, breadthMedianN:medN
};
mkdirSync(dirname(OUT),{recursive:true});
/* breadth.csv — บรรทัดเดียว ให้ Google Sheet ดึงด้วย IMPORTDATA
   ชีต VI เคยต้องกรอก % หุ้นเหนือ MA200 เองทุกศุกร์ ซึ่งไม่เคยได้กรอกจริง
   ตัวเลขนี้สแกนคิดอยู่แล้วทุกคืน (breadth.a200) แค่ยังไม่เคยส่งออกมาให้ใช้ */
try{
  const li=B.dates.length-1;
  if(li>=0) writeFileSync('breadth.csv',
    'date,above_ma200,above_ma50,n\n'+[B.dates[li],B.a200[li],B.a50[li],medN].join(',')+'\n');
}catch(e){ console.log('เขียน breadth.csv ไม่สำเร็จ: '+(e.message||e)) }

writeFileSync(OUT,JSON.stringify(out));

/* ---- ไฟล์ราคารายตัวสำหรับหน้าที่ต้องใช้แท่งราคา ----
   เบราว์เซอร์ยิง Stooq และ Yahoo ตรงๆ ไม่ได้แล้ว (CORS) และตัวกลางฟรีก็ล่มหรือเก็บเงิน
   จึงต้องเตรียมไฟล์ไว้ให้ หน้าเว็บแค่มาหยิบ เปิดปุ๊บติดปั๊บ
   เก็บเฉพาะสินทรัพย์อ้างอิง ไม่เก็บทั้ง 536 ตัว เพราะ repo จะบวมวันละหลายสิบ MB */
try{
  mkdirSync(PXDIR,{recursive:true});
  const r4=x=>x==null||!isFinite(x)?null:Math.round(x*10000)/10000;
  let okB=0, badB=[];
  const codes=Object.keys(BENCH);
  /* แถวสรุปบรรทัดเดียวต่อสินทรัพย์ เอาไว้คอมมิตขึ้น repo
     ไฟล์ JSON เต็มไม่ได้คอมมิต (ใหญ่วันละหลายเมกะไบต์) งานเขียนบทสรุปเช้า
     ซึ่งรันคนละรอบกันจึงอ่านได้แต่ของเก่าค้าง repo มาตลอด — CSV นี้เล็กพอจะคอมมิตทุกวัน */
  const latest=[];
  for(const code of codes){
    try{
      let bars=await fetchOne('yahoo',BENCH[code],Date.now()+SYM_MS);
      /* บล็อกนี้ดึงเองไม่ผ่าน getCsv จึงต้องกรองแท่งของเซสชันที่ยังไม่ปิดซ้ำอีกที
         ไม่งั้นรันระหว่างตลาดเปิดแล้วไฟล์ราคาบนเว็บจะเป็นราคาที่ยังวิ่งอยู่
         (เจอจริง 24 ธ.ค. 2026: latest.csv กลายเป็นราคาระหว่างวันของ 23 ธ.ค.) */
      bars=bars.filter(x=>x.d<=EXPECTED_ASOF);
      const b=bars.length>PXKEEP?bars.slice(-PXKEEP):bars;
      writeFileSync(join(PXDIR,pxName(code)+'.json'),JSON.stringify({
        code, yahoo:BENCH[code], n:b.length,
        d:b.map(x=>x.d), o:b.map(x=>r4(x.o)), h:b.map(x=>r4(x.h)),
        l:b.map(x=>r4(x.l)), c:b.map(x=>r4(x.c)), v:b.map(x=>Math.round(x.v||0))
      }));
      /* ทองคำ: Google Sheets ไม่มี GOOGLEFINANCE ของ XAUUSD
         ชีต EW Case Book จึงเช็กจุดตาย/สุดขั้วของทองอัตโนมัติไม่ได้มาตลอด
         JSON อ่านในชีตไม่ได้ (ไม่มี IMPORTJSON) จึงเขียน CSV คู่กันไว้ให้
         ชีตดึงด้วย IMPORTDATA — เอาแค่ 500 แท่งหลัง พอย้อนถึงต้นปี 2568 */
      if(code==='xauusd'){
        const k=b.length>500?b.slice(-500):b;
        writeFileSync(join(PXDIR,'xauusd.csv'),
          'date,high,low,close\n'+k.map(x=>[x.d,r4(x.h),r4(x.l),r4(x.c)].join(',')).join('\n')+'\n');
      }
      const L=b[b.length-1], P=b[b.length-2];
      if(L) latest.push([pxName(code), L.d, r4(P&&P.c), r4(L.c)].join(','));
      okB++;
    }catch(e){ badB.push(code+' ('+(e.message||e)+')') }
  }
  if(latest.length)
    writeFileSync(join(PXDIR,'latest.csv'),
      'code,date,prev,close\n'+latest.join('\n')+'\n');

  /* หุ้นรายตัว: เขียนจากที่มีในหน่วยความจำ ไม่ต้องดึงซ้ำ
     แต่จำกัดจำนวนไว้ เพราะไฟล์พวกนี้ถูกเขียนใหม่ทั้งก้อนทุกคืน
     ถ้าเขียนครบ 518 ตัว repo จะโตวันละ ~10 MB เดือนเดียวก็ 300 MB
     เลยเก็บเฉพาะตัวที่สภาพคล่องสูงสุด ซึ่งเป็นตัวที่คนเอาไปทดสอบจริง */
  const PXTOP=Number(process.env.PX_TOP||140);
  const pick=done.slice()
    .filter(m=>m.avgDollarVol50!=null)
    .sort((a,b)=>b.avgDollarVol50-a.avgDollarVol50)
    .slice(0,PXTOP).map(m=>m.sym);
  let okS=0;
  for(const sym of pick){
    if(!BARS[sym])continue;
    const b=BARS[sym].length>PXKEEP?BARS[sym].slice(-PXKEEP):BARS[sym];
    writeFileSync(join(PXDIR,pxName(sym.toLowerCase()+'.us')+'.json'),JSON.stringify({
      code:sym.toLowerCase()+'.us', n:b.length,
      d:b.map(x=>x.d), o:b.map(x=>r4(x.o)), c:b.map(x=>r4(x.c))
    }));
    okS++;
  }
  writeFileSync(join(PXDIR,'list.json')  /* ห้ามขึ้นต้นด้วย _ เพราะ GitHub Pages ตัดทิ้ง */,JSON.stringify({
    generated:new Date().toISOString(),
    bench:Object.keys(BENCH), stocks:pick}));
  console.log(`\nเขียนไฟล์ราคา ${PXDIR}  อ้างอิง ${okB}/${codes.length} · หุ้น ${okS} ตัว`);
  if(badB.length)console.log('  อ้างอิงที่ดึงไม่ได้: '+badB.slice(0,10).join(' , '));
}catch(e){
  console.error('เขียนไฟล์ราคาไม่สำเร็จ:',e.message,'— scan.json ยังเขียนสำเร็จปกติ');
}

/* ---- ทดสอบสไตล์ลงทุน แล้วเขียนแยกไฟล์ ----
   แยกไฟล์เพราะหน้า Super Investor ต้องใช้ แต่หน้าสแกนไม่ต้องโหลดมาเปล่าๆ
   ถ้าส่วนนี้ล้ม ไม่ให้ลาก scan.json ที่เขียนสำเร็จแล้วล้มตาม */
try{
  const SOUT=process.env.STYLES_OUT||join(ROOT,'styles.json');
  const st=E.btStyles(BARS,{pick:Number(process.env.STYLES_PICK||20),
                            years:Number(process.env.STYLES_YEARS||10),
                            costBps:Number(process.env.STYLES_COST_BPS||10)});
  if(!st)throw new Error('ข้อมูลไม่พอทดสอบสไตล์');
  st.generated=new Date().toISOString();
  writeFileSync(SOUT,JSON.stringify(st));
  console.log(`\nเขียน ${SOUT}  (${(JSON.stringify(st).length/1024).toFixed(0)} KB)`);
  console.log(`  ช่วง ${st.from} ถึง ${st.to} | ${st.symbols} ตัว | ปรับพอร์ต ${st.styles[0].months} เดือน`);
  st.styles.forEach(x=>console.log(
    `  ${x.nm.padEnd(22)} โต ${String(x.mult).padStart(7)} เท่า | ต่อปี ${String(x.cagr).padStart(6)}% `+
    `| ขาดทุนลึกสุด ${String(x.maxDD).padStart(5)}% | ชนะ ${x.winMo}% ของเดือน`));
}catch(e){
  console.error('ทดสอบสไตล์ไม่สำเร็จ:',e.message,'— scan.json ยังเขียนสำเร็จปกติ');
}
console.log(`เสร็จใน ${((Date.now()-t0)/1000).toFixed(0)} วินาที`);
console.log(`เขียน ${OUT}  (${(JSON.stringify(out).length/1024).toFixed(0)} KB)`);
console.log(`วันอ้างอิง ${asof} (ควรเป็น ${EXPECTED_ASOF}`+
  `${asof===EXPECTED_ASOF?' ✓ ตรง':' ✗ ช้า '+sessionsBetween(asof,EXPECTED_ASOF)+' เซสชัน'}) `+
  `| สแกนได้ ${done.length}/${UNIQ.length} | มี RS ${out.withRS}`+
  `${FILLED.length?' | เติมแท่งที่หาย '+FILLED.length+' ตัว':''}`+
  `${Object.keys(HOLES).length?' | รูที่เติมไม่ได้: '+Object.keys(HOLES).sort().map(d=>d+'('+HOLES[d]+')').join(' '):''}`);
if(out.noSector.length)
  console.log(`ไม่ได้ติดกลุ่ม ${out.noSector.length} ตัว: ${out.noSector.slice(0,20).join(' ')}`);
else console.log(`ติดกลุ่มครบทุกตัว (${SECLIST.length} กลุ่ม)`);
console.log(`ความกว้างตลาด ${B.dates.length} วัน | หุ้นต่อวันโดยทั่วไป ${medN} ตัว`
  + (dropped?` | ตัดวันที่ข้อมูลมาไม่ครบทิ้ง ${dropped} วัน`:''));
if(stale.length)console.log(`ข้อมูลไม่ทันวันล่าสุด ${stale.length} ตัว: ${stale.slice(0,15).join(' ')}`);
/* ---- บันทึกสุขภาพ + แยกรายงานสองกลุ่มให้ชัด ---- */
try{
  const gone=Object.keys(HEALTH).filter(isRetired).sort();
  const watch=Object.keys(HEALTH).filter(s=>HEALTH[s].gone>0&&!isRetired(s)).sort();
  writeFileSync(HEALTH_PATH,JSON.stringify({
    updated:new Date().toISOString(), retireAfter:RETIRE_AFTER,
    retired:gone, watching:watch, symbols:HEALTH},null,0));
  if(gone.length){
    console.log(`\nน่าจะเลิกซื้อขายแล้ว ${gone.length} ตัว (403/404 ติดกันครบ ${RETIRE_AFTER} รอบ)`);
    console.log(`   ${gone.join(' ')}`);
    console.log('   ยังลองดึงทุกรอบ ถ้ากลับมาได้จะถอดป้ายเอง — ไม่ลบจากรายชื่อให้อัตโนมัติ');
    console.log('   ถ้าตรวจแล้วว่าเลิกจริง ค่อยลบออกจาก universe.txt ด้วยมือ');
  }
  if(watch.length)
    console.log(`เฝ้าดูอยู่ ${watch.length} ตัว: ${watch.map(s=>s+'('+HEALTH[s].gone+')').join(' ')}`);
}catch(e){ console.error('เขียนบันทึกสุขภาพไม่สำเร็จ:',e.message) }

if(failed.length){
  const perm=failed.filter(f=>f.gone>=RETIRE_AFTER-1);
  const temp=failed.filter(f=>f.gone<RETIRE_AFTER-1);
  console.log(`\nดึงไม่ได้ ${failed.length} ตัว — ถาวร ${perm.length} · ชั่วคราว ${temp.length}`);
  temp.slice(0,20).forEach(f=>console.log(`   [ชั่วคราว] ${f.sym} — ${f.why}`));
  if(temp.length>20)console.log(`   ...และอีก ${temp.length-20} ตัว`);
}
