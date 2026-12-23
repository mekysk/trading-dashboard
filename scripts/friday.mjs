/* เตือนงานเงินประจำศุกร์ — ยิง Telegram ตัวเดียวกับงานเตือนราคา
   เหตุผลที่ต้องมี: Rulebook มีกฎปล่อยเงินสดรอปล่อยทุกศุกร์กับ DCA รายสัปดาห์
   แต่ไม่มีอะไรเตือนเลย พึ่งความจำล้วน ๆ และเป็นกฎที่พลาดแล้วรู้ตัวช้าเป็นเดือน */
const TOKEN=process.env.TG_BOT_TOKEN||'', CHAT=process.env.TG_CHAT_ID||'';
const SHEET='https://docs.google.com/spreadsheets/d/1SyV2Ui6xF454p96AngoxNFMUPF0TnLyTovqx2J7v-kk/edit';
const MKT_HOLIDAYS=new Set(['2026-12-25','2027-01-01','2027-01-18','2027-02-15','2027-03-26',
  '2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24']);
const th=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'});
const today=th.format(new Date());
const closed=MKT_HOLIDAYS.has(today);

const msg='<b>งานเงินประจำศุกร์</b>\n\n'
 +'1. DCA ตามคิวสัปดาห์นี้ (1 ตัวตามตาราง)\n'
 +'2. ปล่อยเงินสดรอปล่อยตามกฎ ~$135–170\n'
 +'3. กรอก Journal ของสัปดาห์ให้ครบ\n'
 +(closed?'\n⚠️ <b>วันนี้ตลาดสหรัฐฯ ปิด</b> — ส่งคำสั่งไม่ได้ เลื่อนไปวันทำการถัดไป แต่กรอก Journal ได้\n':'')
 +`\n<a href="${SHEET}">เปิดชีต</a>\n<i>ข้อ 1–2 ทำในแอปโบรกเกอร์ ระบบทำแทนไม่ได้</i>`;

if(!TOKEN||!CHAT){ console.log('ยังไม่ได้ตั้ง secret — ข้าม'); process.exit(0) }
const r=await fetch('https://api.telegram.org/bot'+TOKEN+'/sendMessage',{method:'POST',
  headers:{'Content-Type':'application/json'},
  body:JSON.stringify({chat_id:CHAT,text:msg,parse_mode:'HTML',disable_web_page_preview:true})});
console.log(r.ok?'ส่งแล้ว ('+today+(closed?' · ตลาดปิด':'')+')':'ส่งไม่สำเร็จ HTTP '+r.status);
process.exit(r.ok?0:1);
