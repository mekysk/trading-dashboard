/* ดึงตัวชี้วัดมาโครจาก FRED มาเติมหน้า Macroeconomics ให้อัตโนมัติ
   ----------------------------------------------------------------
   ทำไมต้องรันบน GitHub Actions: FRED ไม่เปิด CORS เบราว์เซอร์จึงเรียกตรงไม่ได้
   (ลองแล้วเมื่อ 25 ธ.ค. 2026 ทั้ง fredgraph.csv และ api.stlouisfed.org ถูกบล็อกหมด)
   ฝั่งเซิร์ฟเวอร์ไม่มีข้อจำกัดนี้ จึงดึงที่นี่แล้วเขียนเป็นไฟล์ให้หน้าเว็บอ่าน เหมือน scan.json

   ครอบคลุม 8 จาก 12 ตัวชี้วัด — ที่เหลือ (ISM New Orders, ISM Prices Paid, LEI, Fed path)
   เจ้าของข้อมูลปิดไว้ ไม่มีทางดึงฟรี ต้องกรอกมือเดือนละครั้ง
*/
import {writeFileSync,readFileSync,existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE=dirname(fileURLToPath(import.meta.url));
const OUT=process.env.MACRO_OUT||join(HERE,'..','macro-fred.json');
const UA='Mekysk Dashboard (github.com/mekysk/trading-dashboard)';
const notes=[];

const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function series(id){
  const url='https://fred.stlouisfed.org/graph/fredgraph.csv?id='+encodeURIComponent(id);
  for(let a=0;a<3;a++){
    try{
      const ctl=new AbortController(); const t=setTimeout(()=>ctl.abort(),20000);
      const r=await fetch(url,{signal:ctl.signal,headers:{'User-Agent':UA}});
      clearTimeout(t);
      if(!r.ok)throw new Error('HTTP '+r.status);
      const txt=await r.text();
      const rows=txt.trim().split(/\r?\n/).slice(1).map(l=>{
        const [d,v]=l.split(',');
        return {d:(d||'').trim(), v:Number(v)};
      }).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x.d)&&isFinite(x.v));
      if(!rows.length)throw new Error('ไม่มีแถวข้อมูล');
      return rows;
    }catch(e){
      if(a===2){notes.push(id+': '+e.message); return null}
      await sleep(1200*(a+1));
    }
  }
  return null;
}

/* ค่าล่าสุด และค่า ณ วันที่ย้อนหลัง n วัน (เอาแถวสุดท้ายที่ไม่เกินวันนั้น) */
const last=rows=>rows[rows.length-1];
function at(rows,daysBack){
  const target=new Date(Date.parse(last(rows).d+'T00:00:00Z')-daysBack*86400000)
    .toISOString().slice(0,10);
  for(let i=rows.length-1;i>=0;i--) if(rows[i].d<=target) return rows[i];
  return null;
}

const vals={}, asof={};
function put(key,curRows,f,prevDays){
  if(!curRows)return;
  const c=last(curRows), p=at(curRows,prevDays==null?91:prevDays);
  if(c)  vals[key+'_c']=Math.round(f(c.v)*1000)/1000;
  if(p)  vals[key+'_p']=Math.round(f(p.v)*1000)/1000;
  if(c)  asof[key]=c.d;
}

const [ic,pce,be,tips,walcl,tga,rrp,hy,t2s,dxy]=await Promise.all([
  series('IC4WSA'), series('PCEPILFE'), series('T5YIFR'), series('DFII10'),
  series('WALCL'), series('WTREGEN'), series('RRPONTSYD'),
  series('BAMLH0A0HYM2'), series('T10Y2Y'), series('DTWEXBGS')]);

put('claims',  ic,  v=>v/1000);          /* ราย -> พันราย */
put('be5y5y',  be,  v=>v);               /* % */
put('real10y', tips,v=>v);               /* % */
put('hyoas',   hy,  v=>v*100);           /* % -> bp */
put('t10y2y',  t2s, v=>v*100);           /* % -> bp */
put('dxy',     dxy, v=>v);               /* ดัชนี — หน้าให้คะแนนจาก % เปลี่ยนแปลง ไม่ใช่ระดับ */

/* Core PCE แบบ 3 เดือน annualized — ดัชนีเดือนล่าสุดเทียบ 3 เดือนก่อน ยกกำลัง 4 */
if(pce){
  const ann=(rows,endIdx)=>{
    const c=rows[endIdx], p=rows[endIdx-3];
    return (c&&p&&p.v>0)?(Math.pow(c.v/p.v,4)-1)*100:null;
  };
  const n=pce.length-1;
  const cur=ann(pce,n), prv=ann(pce,n-3);
  if(cur!=null)vals.pce_c=Math.round(cur*100)/100;
  if(prv!=null)vals.pce_p=Math.round(prv*100)/100;
  asof.pce=pce[n].d;
}

/* Net Liquidity = งบดุลเฟด − เงินคงคลัง − RRP (หน่วยในไฟล์หน้าเว็บคือ ล้านล้านดอลลาร์)
   WALCL/WTREGEN เป็น "ล้าน" ส่วน RRPONTSYD เป็น "พันล้าน" — คนละหน่วย ต้องแปลงก่อนลบ
   ถ้าผลลัพธ์หลุดช่วง 2-10 ล้านล้าน แปลว่า FRED เปลี่ยนหน่วย ให้ทิ้งไปเลยดีกว่าใส่เลขผิด */
if(walcl&&tga&&rrp){
  const liq=(daysBack)=>{
    const a=daysBack==null?last(walcl):at(walcl,daysBack);
    const b=daysBack==null?last(tga):at(tga,daysBack);
    const c=daysBack==null?last(rrp):at(rrp,daysBack);
    if(!a||!b||!c)return null;
    const t=a.v/1e6 - b.v/1e6 - c.v/1e3;
    return (t>2&&t<10)?Math.round(t*1000)/1000:null;
  };
  const c=liq(null), p=liq(91);
  if(c==null)notes.push('netliq: ผลลัพธ์หลุดช่วงที่สมเหตุผล — อาจเปลี่ยนหน่วย ไม่ส่งค่าออก');
  if(c!=null)vals.netliq_c=c;
  if(p!=null)vals.netliq_p=p;
  if(c!=null)asof.netliq=last(walcl).d;
}

/* ทริปไวร์: HY OAS กว้างขึ้นกี่ bp ใน 1 เดือน (เกิน 100 = ตัดวงจร) */
let oasChg=null;
if(hy){
  const c=last(hy), p=at(hy,30);
  if(c&&p)oasChg=Math.round((c.v-p.v)*100);
}

/* ---- ทริปไวร์: เตือนเข้า Telegram เอง ไม่ต้องเปิดหน้าเว็บ ----
   เกณฑ์เดียวกับหน้า Macro: HY OAS ถ่างเกิน 100 bp ใน 1 เดือน = ตัดวงจร · VIX เกิน 30 = เตือน
   ส่งเฉพาะตอน "สถานะเปลี่ยน" ไม่งั้นจะเตือนซ้ำทุกวันจนคนเลิกอ่าน */
let vix=null;
try{
  const r=await fetch('https://raw.githubusercontent.com/mekysk/trading-dashboard/data/px/idx-vix.json');
  if(r.ok){const d=await r.json(); vix={v:d.c[d.c.length-1], d:d.d[d.d.length-1]}}
}catch(e){notes.push('vix: '+e.message)}

const fired   = oasChg!=null && oasChg>100;
const vixWarn = vix!=null && vix.v>30;

let prev={};
if(existsSync(OUT)){try{prev=JSON.parse(readFileSync(OUT,'utf8')).trip||{}}catch(e){}}
const msgs=[];
if(fired && !prev.fired)
  msgs.push('⛔ TRIPWIRE ทำงาน\nHY OAS ถ่างขึ้น '+oasChg+' bp ใน 1 เดือน (เกิน 100)\n'
    +'เพดานพอร์ตถูกบังคับลงเหลือ 25% · หยุดเปิดไม้ Trend ใหม่ · ชะลอการเติมเงิน VI');
if(!fired && prev.fired)
  msgs.push('✅ TRIPWIRE เคลียร์แล้ว\nHY OAS เปลี่ยน '+(oasChg>=0?'+':'')+oasChg+' bp ใน 1 เดือน\n'
    +'กลับมาใช้เพดานตามปกติ เปิดหน้า Macro ดูโหมดเติมเงินงวดนี้');
if(vixWarn && !prev.vixWarn)
  msgs.push('⚠ VIX ปิดที่ '+vix.v+' (เกิน 30)\nไม่ใช่ตัวตัดวงจร แต่ให้ทบทวนด้วยมือ ลดขนาดไม้ใหม่ลง');
if(process.env.TRIP_TEST==='1')
  msgs.push('🧪 ทดสอบสายเตือนทริปไวร์ของหน้า Macro\nสถานะจริงตอนนี้: HY OAS เปลี่ยน '
    +(oasChg>=0?'+':'')+oasChg+' bp ใน 1 เดือน · VIX '+(vix?vix.v:'—')
    +'\nยังไม่มีสัญญาณตัดวงจร — ข้อความนี้ส่งเพราะกดทดสอบเท่านั้น');
if(msgs.length && process.env.TG_BOT_TOKEN && process.env.TG_CHAT_ID){
  for(const m of msgs){
    try{
      const r=await fetch('https://api.telegram.org/bot'+process.env.TG_BOT_TOKEN+'/sendMessage',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chat_id:process.env.TG_CHAT_ID,text:m})});
      if(!r.ok)notes.push('telegram: HTTP '+r.status);
    }catch(e){notes.push('telegram: '+e.message)}
  }
  console.log('ส่ง Telegram',msgs.length,'ข้อความ');
}else if(msgs.length){
  notes.push('มีเรื่องต้องเตือน '+msgs.length+' เรื่อง แต่ไม่ได้ตั้ง TG_BOT_TOKEN/TG_CHAT_ID');
}

const out={
  generated:new Date().toISOString(),
  source:'FRED (fredgraph.csv) — ไม่ต้องใช้ API key',
  covers:'8 ใน 12 ตัวชี้วัด · ISM New Orders · ISM Prices Paid · LEI · Fed path ยังต้องกรอกมือ',
  vals, asof,
  trip:{oasChg, fired, vixWarn, vix:vix?vix.v:null, vixAsof:vix?vix.d:null},
  notes
};
writeFileSync(OUT,JSON.stringify(out,null,1));
console.log('เขียน',OUT,'· ได้',Object.keys(vals).length,'ช่อง · เตือน',notes.length);
if(notes.length)console.log(notes.join('\n'));
