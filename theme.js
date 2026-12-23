/* ==================================================================
   ตัวสลับธีม — แทรกปุ่มเข้าไปในหัวเว็บทุกหน้าอัตโนมัติ
   จำค่าที่เลือกไว้ใน localStorage และใช้กับทุกหน้าในเว็บ
   ================================================================== */
(function(){
  var KEY='dash_theme';
  var THEMES=[
    {id:'obsidian', name:'Obsidian Gold', c:'#f5b942'},
    {id:'emerald',  name:'Emerald Vault', c:'#34d399'},
    {id:'royal',    name:'Royal Amethyst',c:'#a78bfa'},
    {id:'platinum', name:'Platinum Noir', c:'#cbd5e1'},
    {id:'neon',     name:'Neon District', c:'#22d3ee'},
    {id:'crimson',  name:'Crimson Night', c:'#fb7185'},
    {id:'sbdark',   name:'Almanac Dark',   c:'#D7A23E'},
    {id:'paper',    name:'Paper Light ☀',  c:'#B07D1A'}
  ];
  /* ใส่ธีมก่อนหน้าจอวาด กันภาพกระพริบ */
  var MKEY='dash_mode';
  var cur=null,mode=null;
  try{ cur=localStorage.getItem(KEY); mode=localStorage.getItem(MKEY) }catch(e){}
  if(!cur||!THEMES.some(function(t){return t.id===cur}))cur='obsidian';
  if(mode!=='light'&&mode!=='dark')mode=(cur==='paper'?'light':'dark');
  document.documentElement.setAttribute('data-theme',cur);
  document.documentElement.setAttribute('data-mode',mode);

  function applyMode(m){
    mode=m;
    document.documentElement.setAttribute('data-mode',m);
    try{ localStorage.setItem(MKEY,m) }catch(e){}
    var b=document.getElementById('modeBtn');
    if(b)b.innerHTML=(m==='light'?'☀ สว่าง':'☾ มืด');
  }

  function apply(id){
    cur=id;
    document.documentElement.setAttribute('data-theme',id);
    try{ localStorage.setItem(KEY,id) }catch(e){}
    document.querySelectorAll('.themepop button').forEach(function(b){
      b.classList.toggle('on', b.dataset.t===id);
    });
  }

  function build(){
    var bar=document.querySelector('.hbar');
    if(!bar||document.getElementById('themeBtn'))return;
    var host=bar.querySelector('.right')||bar;

    var wrap=document.createElement('span');
    wrap.className='themebtn';

    var btn=document.createElement('button');
    btn.className='btn'; btn.id='themeBtn'; btn.type='button';
    btn.title='เปลี่ยนธีมสี';
    btn.innerHTML='◐ ธีม';

    var pop=document.createElement('div');
    pop.className='themepop'; pop.style.display='none';
    pop.innerHTML='<div class="ttl">ชุดสี</div>'+THEMES.map(function(t){
      return '<button type="button" data-t="'+t.id+'"'+(t.id===cur?' class="on"':'')+'>'
        +'<span class="swatch" style="background:'+t.c+';color:'+t.c+'"></span>'+t.name+'</button>';
    }).join('');

    btn.onclick=function(e){
      e.stopPropagation();
      pop.style.display=pop.style.display==='none'?'block':'none';
    };
    pop.onclick=function(e){
      var b=e.target.closest('button[data-t]');
      if(b){ apply(b.dataset.t); }
      e.stopPropagation();
    };
    document.addEventListener('click',function(){ pop.style.display='none' });

    var mb=document.createElement('button');
    mb.className='btn'; mb.id='modeBtn'; mb.type='button';
    mb.title='สลับโหมดสว่าง / มืด';
    mb.innerHTML=(mode==='light'?'☀ สว่าง':'☾ มืด');
    mb.onclick=function(){ applyMode(mode==='light'?'dark':'light') };

    wrap.appendChild(btn); wrap.appendChild(pop);
    host.appendChild(mb); host.appendChild(wrap);
  }

  /* ============================================================
     เมนูด้านซ้าย
     ============================================================ */
  var PAGES=[
    {g:'', items:[
      {h:'agents.html', n:'ทีม AI Agent',  i:'🤖'},
      {h:'brief.html',  n:'Morning Brief', i:'☀'},
      {h:'weekly.html', n:'Market Weekly', i:'📅'},
      {h:'overview.html',n:'Macroeconomics', i:'🧭'},
      {h:'analyze.html',n:'Analyze', i:'⚡'},
      {h:'https://docs.google.com/spreadsheets/d/1SyV2Ui6xF454p96AngoxNFMUPF0TnLyTovqx2J7v-kk/edit#gid=1629886240', n:'VI Portfolio ↗', i:'💼'}]}
  ];
  function curPage(){
    var f=(location.pathname.split('/').pop()||'index.html').toLowerCase();
    if(!f||f==='/')f='index.html';
    return f;
  }
  function buildNav(){
    if(document.getElementById('sidenav'))return;
    /* เปิดอยู่ใน overview.html → ซ่อนโลโก้/เมนู แต่เก็บปุ่มโหลดข้อมูลไว้ */
    if(window.self!==window.top){
      var st=document.createElement('style');
      st.textContent='body>header{position:static!important}body>header .logo,body>header nav.sitelinks{display:none!important}';
      document.head.appendChild(st);
      /* ซ่อนเฉพาะ nav ที่เป็นลิงก์ข้ามหน้า — nav ของ market.html เป็นแท็บภายใน ต้องเห็น */
      document.querySelectorAll('header nav').forEach(function(n){
        if(n.querySelectorAll('a[href$=".html"]').length>=2)n.classList.add('sitelinks');
      });
      return;
    }
    var hbar=document.querySelector('.hbar');
    if(!hbar)return;
    var cur=curPage();

    var logo=document.querySelector('.logo');
    var brandHtml=logo?logo.innerHTML:'TRADING <span>DASHBOARD</span>';

    var aside=document.createElement('aside');
    aside.id='sidenav';
    aside.innerHTML='<div class="sbrand">'+brandHtml+'</div>'
      +PAGES.map(function(g){
        return (g.g?'<div class="sgrp">'+g.g+'</div>':'')
          +g.items.map(function(it){
            var on=(it.h===cur)||(cur===''&&it.h==='index.html');
            return '<a href="'+it.h+'"'+(on?' class="on"':'')+(/^https?:/.test(it.h)?' target="_blank" rel="noopener"':'')+'>'
              +'<i>'+it.i+'</i>'+it.n+'</a>';
          }).join('');
      }).join('');

    var scrim=document.createElement('div');
    scrim.id='navScrim';
    scrim.onclick=function(){ aside.classList.remove('open'); scrim.classList.remove('on'); };

    document.body.appendChild(aside);
    document.body.appendChild(scrim);
    document.body.classList.add('hasnav');

    /* ซ่อนเมนูเดิม — เฉพาะ nav ที่เป็นลิงก์ข้ามหน้า
       ของ market.html <nav> คือแท็บภายใน ห้ามซ่อน */
    document.querySelectorAll('header nav').forEach(function(n){
      var links=n.querySelectorAll('a[href$=".html"]');
      if(links.length>=2)n.classList.add('sitelinks');
    });

    /* ปุ่ม ☰ สำหรับจอเล็ก */
    var tg=document.createElement('button');
    tg.className='btn'; tg.id='navToggle'; tg.type='button'; tg.innerHTML='☰';
    tg.title='เมนู';
    tg.onclick=function(e){
      e.stopPropagation();
      aside.classList.toggle('open');
      scrim.classList.toggle('on', aside.classList.contains('open'));
    };
    hbar.insertBefore(tg, hbar.firstChild);
  }


  /* ============================================================
     แถบเตือนข้อมูลเก่า — ใส่ให้ทุกหน้าอัตโนมัติ

     ปัญหาที่เจอจริงเมื่อ 13 ต.ค. 2026: งานสแกนรอบวันอังคารไม่ทำงาน
     ข้อมูลบนเว็บจึงค้างอยู่ที่ราคาปิดวันศุกร์ที่ 9  เก่าไป 1 วันทำการ
     แต่ไม่มีหน้าไหนบอกเลยสักหน้า เปิดมาเห็นตัวเลขสวยๆ เหมือนปกติ

     สำหรับกระดานเทรด นี่อันตรายกว่าหน้าว่าง เพราะหน้าว่างยังรู้ว่าเสีย
     แต่ตัวเลขเก่าที่ดูเหมือนใหม่ จะถูกเอาไปตัดสินใจจริง
     ============================================================ */
  var STALE_SKIP=['journal.html','plan.html'];  /* หน้าที่ไม่ได้พึ่ง scan.json · botlab ตัดออกแล้ว พอร์ต Bot เลิกถาวร 22 ธ.ค. 2026 */
  /* ---------- ปฏิทินตลาดสหรัฐฯ (เพิ่ม 24 ธ.ค. 2026) ----------
     เดิมหน้าเว็บนับ "วันทำการ" แบบจันทร์-ศุกร์ดิบ ๆ และยอมให้ช้าได้ 1 วันเสมอ
     22 ธ.ค. 2026 Yahoo ส่งแท่งวันนั้นมาโดยราคาปิดเป็น null ทั้งกระดานจึงค้างที่ 21 ธ.ค.
     ความช้า 1 วันเลยถูกมองว่าปกติ ไม่มีป้ายอะไรขึ้นเลยสองวันเต็ม
     ตัวที่จับเรื่องนี้ได้มีอย่างเดียวคือเทียบกับปฏิทินตลาดจริง */
  var MKT_HOL={'2026-01-01':1,'2026-01-19':1,'2026-02-16':1,'2026-04-03':1,'2026-05-25':1,
    '2026-06-19':1,'2026-07-03':1,'2026-09-07':1,'2026-11-26':1,'2026-12-25':1,
    '2027-01-01':1,'2027-01-18':1,'2027-02-15':1,'2027-03-26':1,'2027-05-31':1,
    '2027-06-18':1,'2027-07-05':1,'2027-09-06':1,'2027-11-25':1,'2027-12-24':1,
    '2028-01-17':1,'2028-02-21':1,'2028-04-14':1,'2028-05-29':1,'2028-06-19':1,
    '2028-07-04':1,'2028-09-04':1,'2028-11-23':1,'2028-12-25':1};
  function isSession(iso){
    var w=new Date(iso+'T12:00:00Z').getUTCDay();
    return w>=1&&w<=5&&!MKT_HOL[iso];
  }
  function etNow(){
    try{
      var f=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',
        year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hour12:false});
      var o={}; f.formatToParts(new Date()).forEach(function(p){o[p.type]=p.value});
      return {date:o.year+'-'+o.month+'-'+o.day, hour:Number(o.hour)};
    }catch(e){
      var d=new Date(Date.now()-5*3600*1000);   /* สำรองหยาบ ๆ ถ้าเบราว์เซอร์ไม่รองรับ */
      return {date:d.toISOString().slice(0,10), hour:d.getUTCHours()};
    }
  }
  /* วันทำการล่าสุดที่ควรมีราคาปิดแล้ว — ใช้ 17:00 ET เป็นเส้นแบ่ง (ปิดจริง 16:00) */
  function lastSessionISO(){
    var et=etNow(), d=new Date(et.date+'T12:00:00Z');
    if(!(isSession(et.date)&&et.hour>=17))d.setUTCDate(d.getUTCDate()-1);
    for(var i=0;i<10;i++){
      var iso=d.toISOString().slice(0,10);
      if(isSession(iso))return iso;
      d.setUTCDate(d.getUTCDate()-1);
    }
    return d.toISOString().slice(0,10);
  }
  function sessionsBetween(a,b){
    if(!a||!b||a>=b)return 0;
    var n=0,d=new Date(a+'T12:00:00Z'),end=new Date(b+'T12:00:00Z');
    while(d<end){ d.setUTCDate(d.getUTCDate()+1);
      var iso=d.toISOString().slice(0,10); if(isSession(iso))n++; }
    return n;
  }
  window.MKT={lastSessionISO:lastSessionISO,sessionsBetween:sessionsBetween,isSession:isSession};

  function tradingDaysBetween(a,b){
    /* นับเฉพาะวันจันทร์-ศุกร์ ไม่นับวันหยุดนักขัตฤกษ์ (ยอมคลาดได้ 1 วัน)
       ถ้านับวันปฏิทินดิบ ทุกเช้าวันจันทร์จะขึ้นเตือนทั้งที่ข้อมูลถูกต้อง */
    var n=0, d=new Date(a);
    /* ต้องเพิ่มวันก่อนแล้วค่อยเช็กว่าเลยปลายทางหรือยัง
       ถ้าเช็กก่อนเพิ่ม รอบสุดท้ายจะนับวันที่ยังมาไม่ถึงเข้าไปด้วย
       ทำให้ขึ้นเตือนทั้งที่ข้อมูลยังสด (เจอตอนทดสอบ ศ.9 -> จ.12 ได้ 2 ทั้งที่ควรเป็น 1) */
    while(true){
      d.setUTCDate(d.getUTCDate()+1);
      if(d>b)break;
      var w=d.getUTCDay(); if(w>=1&&w<=5)n++;
    }
    return n;
  }
  /* ป้ายวันที่ข้อมูล ข้างปุ่มดึงข้อมูล
     แถบเตือนตัวใหญ่จะขึ้นเฉพาะตอนข้อมูลเก่าจริงๆ ซึ่งแปลว่าเวลาปกติ
     จะไม่มีอะไรบอกเลยว่าตัวเลขบนหน้าเป็นของวันไหน ต้องเดาเอง
     ป้ายนี้บอกตลอดเวลา และเปลี่ยนสีตามอายุข้อมูล */
  var THMON=['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.',
             'ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
  function thDate(d){ return d.getUTCDate()+' '+THMON[d.getUTCMonth()] }
  function dateChip(asof,gap){
    var bar=document.querySelector('.hbar'); if(!bar)return;
    var host=bar.querySelector('.right')||bar;
    var el=document.getElementById('dataChip');
    if(!el){
      el=document.createElement('span');
      el.id='dataChip'; el.className='syncchip';
      /* วางไว้หน้าสุดของกลุ่มปุ่ม จะได้อยู่ติดกับปุ่มดึงข้อมูล */
      host.insertBefore(el,host.firstChild);
    }
    var age = gap<=0 ? 'ตรงกับปฏิทินตลาด'
            : gap===1 ? 'ช้า 1 เซสชัน'
            : 'ช้า '+gap+' เซสชัน';
    el.className='syncchip '+(gap>=2?'bad':gap>=1?'warn':'ok');
    el.textContent='📅 ข้อมูล '+thDate(asof);
    el.title='ตัวเลขบนหน้านี้คิดจากราคาปิดวันที่ '
      +asof.toISOString().slice(0,10)+' · '+age;
  }

  function staleBar(){
    if(STALE_SKIP.indexOf(curPage())>=0)return;
    fetch('scan.json?t='+Date.now(),{cache:'no-store'}).then(function(r){
      if(!r.ok)throw new Error('ไม่พบ scan.json');
      return r.json();
    }).then(function(j){
      if(!j||!j.asof)return;
      var expected=j.expectedAsof||lastSessionISO();
      /* งานสแกนบอกเองว่าช้ากี่เซสชัน ถ้าไฟล์เก่ายังไม่มีช่องนี้ก็คิดเองจากปฏิทิน */
      var behind=(typeof j.behindSessions==='number')?j.behindSessions
                 :sessionsBetween(j.asof,expected);
      dateChip(new Date(j.asof+'T00:00:00Z'),behind);
      if(behind<=0)return;
      var sev=behind>=2?'bad':'warn';
      var why=behind===1
        ? 'อาจเป็นช่วงรอรอบสแกน 06:00 หรือแหล่งข้อมูลยังไม่ส่งราคาปิดของวันนั้นมา'
        : 'งานสแกนไม่ทำงาน หรือแหล่งข้อมูลมีรูหลายวัน';
      var bar=document.createElement('div');
      bar.id='staleBar'; bar.className='stalebar '+sev;
      bar.innerHTML='<b>ช้ากว่าปฏิทินตลาด '+behind+' เซสชัน</b> — ตัวเลขบนหน้านี้คิดจากราคาปิด '
        +j.asof+' แต่ตลาดปิดล่าสุดไปแล้วเมื่อ '+expected+' · '+why
        +(j.filledCount?' · รอบล่าสุดเติมแท่งที่หายจากแหล่งสำรอง '+j.filledCount+' ตัว':'')
        +' <a href="https://github.com/mekysk/trading-dashboard/actions/workflows/scan.yml" '
        +'target="_blank" rel="noopener">ดูสถานะงาน ↗</a>'
        +'<button type="button" class="x" title="ปิด">✕</button>';
      bar.querySelector('.x').onclick=function(){ bar.remove() };
      var main=document.querySelector('main');
      if(main)main.insertBefore(bar,main.firstChild); else document.body.appendChild(bar);
    }).catch(function(){ /* หน้าที่ไม่ได้ใช้ scan.json ก็ไม่ต้องเตือนอะไร */ });
  }



  /* ============================================================
     ซิงค์ข้อมูลข้ามเครื่อง — เรียกตอนเปิดหน้า ถ้าตั้งค่าไว้แล้ว

     ของส่วนตัว (พอร์ต สมุดเทรด watchlist) เก็บใน localStorage
     ซึ่งแยกตามที่อยู่เว็บและแยกตามเครื่อง  เปิดคนละที่จึงไม่เห็นกัน
     ตัวนี้ทำให้ตามกันได้ โดยข้อมูลถูกเข้ารหัสก่อนออกจากเครื่องเสมอ

     กติกา: ห้ามทำให้หน้าเว็บพังถ้าซิงค์ล้มเหลว
     ข้อมูลในเครื่องคือของจริง คลาวด์เป็นแค่สำเนา
     ============================================================ */
  function syncChip(txt,kind,title){
    var bar=document.querySelector('.hbar'); if(!bar)return;
    var host=bar.querySelector('.right')||bar;
    var el=document.getElementById('syncChip');
    if(!el){ el=document.createElement('a'); el.id='syncChip';
      el.href='sync.html'; el.className='syncchip'; host.insertBefore(el,host.firstChild) }
    el.className='syncchip '+(kind||'');
    el.textContent=txt;
    el.title=title||'ตั้งค่าซิงค์ข้ามเครื่อง';
  }
  function runSync(){
    if(typeof SYNC==='undefined'||!SYNC.ready())return;   /* ยังไม่ตั้งค่า = เงียบไว้ */
    syncChip('☁ กำลังซิงค์','busy');
    SYNC.auto().then(function(r){
      if(r.conflict){
        syncChip('☁ ขัดกัน','bad',r.msg+' — กดเพื่อไปเลือกเอง');
        return;
      }
      syncChip('☁ '+r.state,'ok','ซิงค์เรียบร้อย กดเพื่อดูรายละเอียด');
      /* ถ้าดึงของใหม่ลงมา หน้าที่เปิดอยู่ยังถือข้อมูลเก่าในหน่วยความจำ
         ต้องโหลดใหม่ ไม่งั้นผู้ใช้จะเห็นของเก่าแล้วเผลอแก้ทับของใหม่ */
      if(r.reload){
        syncChip('☁ ได้ข้อมูลใหม่ กำลังโหลดหน้า','ok');
        setTimeout(function(){ location.reload() },700);
      }
    }).catch(function(e){
      var m=String(e&&e.message||e);
      syncChip('☁ ซิงค์ไม่สำเร็จ','bad',m);
    });
  }

  /* เปิดให้หน้าอื่นเรียกใช้ตัวนับวันทำการได้
     ตัวนี้เคยมีบั๊กนับเกิน 1 วัน แก้แล้วและทดสอบแล้ว
     ถ้าหน้าอื่นเขียนตัวนับของตัวเองขึ้นมาใหม่ บั๊กเดิมจะกลับมาอีกรอบ
     จึงให้ใช้ตัวเดียวกันทั้งเว็บ */
  window.TRADINGDAYS=tradingDaysBetween;

  function boot(){ buildNav(); build(); staleBar(); runSync(); }
  if(document.readyState==='loading')
    document.addEventListener('DOMContentLoaded',boot);
  else boot();
})();
