{
const $=id=>document.getElementById(id);
const F=['hon','first','last','org','title','mobile','phone','email','url','street','zip','city','country','note'];
let worker=null,wlang='',lang='lat',orig='';
const LANGS={lat:['deu','eng'],nord:['swe','dan','nor','fin','eng'],tr:['tur','eng'],plcz:['pol','ces','slk','eng'],cyr:['rus','ukr','bul','eng'],zh:['chi_sim','chi_tra','eng'],ar:['ara','eng']};
let curPass=1;
const MT={zh:'zh-CN',ar:'ar'};
try{const l=localStorage.getItem('kscan-lang');if(LANGS[l])lang=l}catch(e){}
$('lang').value=lang;
$('lang').addEventListener('change',()=>{lang=$('lang').value;try{localStorage.setItem('kscan-lang',lang)}catch(e){}status('Sprachdaten werden geladen …','',true);getWorker().then(()=>status('Bereit.','ok')).catch(()=>status('Sprachdaten konnten nicht geladen werden – Internet?','err'))});

const status=(t,cls,busy)=>{const s=$('status');s.className='status '+(cls||'');s.textContent='';if(busy){const d=document.createElement('div');d.className='spin';s.appendChild(d)}s.appendChild(document.createTextNode(t))};

// Bild verkleinern + Graustufen + lokaler Schwellwert (entfernt Papierstruktur und Schatten)
function binarize(g,W,H,p){
  // leicht weichzeichnen (3×3), damit Papierstruktur nicht als Schrift zählt
  const t=new Float32Array(W*H),u=new Float32Array(W*H);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;t[i]=(g[i-(x>0)]+g[i]+g[i+(x<W-1)])/3}
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;u[i]=(t[i-(y>0)*W]+t[i]+t[i+(y<H-1)*W])/3}
  g=u;
  const I=new Float64Array((W+1)*(H+1));
  for(let y=0;y<H;y++){let s=0;for(let x=0;x<W;x++){s+=g[y*W+x];I[(y+1)*(W+1)+x+1]=I[y*(W+1)+x+1]+s}}
  const R=Math.max(8,Math.round(Math.max(W,H)/20)),T=0.18;
  for(let y=0;y<H;y++){const y1=Math.max(0,y-R),y2=Math.min(H-1,y+R);
    for(let x=0;x<W;x++){const x1=Math.max(0,x-R),x2=Math.min(W-1,x+R);
      const cnt=(x2-x1+1)*(y2-y1+1),sum=I[(y2+1)*(W+1)+x2+1]-I[y1*(W+1)+x2+1]-I[(y2+1)*(W+1)+x1]+I[y1*(W+1)+x1];
      const v=g[y*W+x]*cnt<sum*(1-T)?0:255,o=(y*W+x)*4;p[o]=p[o+1]=p[o+2]=v;p[o+3]=255}}
}
const KEEP=/@|^(Dr|Prof|Dipl|Ing|Mag|Tel|Fax|Mobil|M|T|F|E)\b/i;
const LBLW=/^(tel(efon|\.)?|phone|office|b[üu]ro|fon|mobil(e)?|mob\.?|handy|cell|funk|fax|cep|kom\.?|puh\.?|gsm|тел\.?|моб\.?|факс|e-?mail|mail|web(site)?|internet|skype|[tmfew])\W*$/i;
function keepWord(w){
  const t=w.text.trim().replace(/^[^\p{L}\p{N}+(@|\/&]+(?=\p{L})/u,'');if(!t)return false;w.text=t;
  if(/^[|\/&]$/.test(t))return w.confidence>=60;
  const an=(t.match(/[\p{L}\p{N}@]/gu)||[]).length;if(!an)return false;
  if(KEEP.test(t))return w.confidence>=20;
  if(/^[(+]?\d[\d,.)\-\/]*$/.test(t))return w.confidence>=25;
  return an>=3?w.confidence>=25:w.confidence>=65;
}
function layout(data){
  const L=[];
  for(const b of data.blocks||[])for(const pa of b.paragraphs)for(const ln of pa.lines)L.push(ln);
  const segs=[];
  for(const ln of L){
    const ws=ln.words.filter(keepWord);if(!ws.length)continue;
    const conf=ws.reduce((a,w)=>a+w.confidence,0)/ws.length;
    if(conf<50&&!ws.some(w=>w.text.includes('@')))continue;
    const hs=ws.map(w=>w.bbox.y1-w.bbox.y0).sort((a,b)=>a-b),h=hs[hs.length>>1];
    let cur=[ws[0]];const push=()=>segs.push({t:cur.map(w=>w.text).join(' '),x0:cur[0].bbox.x0,x1:cur[cur.length-1].bbox.x1,y:Math.min(...cur.map(w=>w.bbox.y0))});
    for(let i=1;i<ws.length;i++){if(ws[i].bbox.x0-ws[i-1].bbox.x1>h*2.2&&!(cur.length===1&&LBLW.test(cur[0].text))){push();cur=[]}cur.push(ws[i])}
    push();
  }
  // Spalten: Abschnitte, die sich horizontal überlappen, gehören zusammen
  segs.sort((a,b)=>a.y-b.y||a.x0-b.x0);
  const cols=[];
  for(const s of segs){
    let best=null,bo=0.3;
    for(const c of cols){const m=c[c.length-1];const ov=Math.min(s.x1,m.x1)-Math.max(s.x0,m.x0),nw=Math.min(s.x1-s.x0,m.x1-m.x0)||1;if(ov/nw>bo){bo=ov/nw;best=c}}
    if(best)best.push(s);else cols.push([s]);
  }
  return cols.map(c=>c.map(s=>s.t).join('\n')).join('\n');
}
// liefert zwei Bilder: Schwarz-Weiß (lokaler Schwellwert) und das unveränderte Foto
function prep(file){return new Promise((res,rej)=>{const img=new Image();img.onload=()=>{
  const k=Math.min(2000/Math.max(img.width,img.height),3);
  const W=Math.round(img.width*k),H=Math.round(img.height*k);
  const c=document.createElement('canvas');c.width=W;c.height=H;
  const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(img,0,0,W,H);
  const c2=document.createElement('canvas');c2.width=W;c2.height=H;c2.getContext('2d').drawImage(c,0,0);
  const d=x.getImageData(0,0,W,H),p=d.data,g=new Float32Array(W*H);
  for(let i=0,j=0;i<p.length;i+=4,j++)g[j]=.299*p[i]+.587*p[i+1]+.114*p[i+2];
  binarize(g,W,H,p);x.putImageData(d,0,0);res([c,c2])};img.onerror=rej;img.src=URL.createObjectURL(file)})}

function getWorker(){
  if(worker&&wlang===lang)return worker;
  if(worker){const old=worker;old.then(w=>w.terminate()).catch(()=>{})}
  wlang=lang;
  worker=Tesseract.createWorker(LANGS[lang],1,{logger:m=>{if(m.status==='recognizing text')status('Text wird erkannt (Durchgang '+curPass+'/2) … '+Math.round(m.progress*100)+' %','',true);else if(/load/.test(m.status))status('Sprachdaten werden geladen (nur beim ersten Mal länger) …','',true)}});
  return worker;
}

// ---------- Schrift normalisieren + übersetzen ----------
const CJK=/[\u3400-\u9fff\uf900-\ufaff]/, ARA=/[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/;
function norm(t){
  t=t.normalize('NFKC')
   .replace(/[\u0660-\u0669]/g,d=>d.charCodeAt(0)-0x660).replace(/[\u06f0-\u06f9]/g,d=>d.charCodeAt(0)-0x6f0)
   .replace(/([\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])/g,'$1');
  return t;
}
async function translate(line,src){
  const u='https://api.mymemory.translated.net/get?langpair='+encodeURIComponent(src+'|de')+'&q='+encodeURIComponent(line);
  const ctl=new AbortController();const to=setTimeout(()=>ctl.abort(),12000);
  try{const r=await fetch(u,{signal:ctl.signal});const j=await r.json();
    const t=j&&j.responseData&&j.responseData.translatedText;
    if(!t||/MYMEMORY WARNING|QUERY LENGTH|INVALID/i.test(t))throw new Error('mt');
    return t.replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&amp;/g,'&');
  }finally{clearTimeout(to)}
}
// Chinesischer Name: Zeile mit 2–4 Han-Zeichen
function zhName(lines){const l=lines.find(x=>/^[\u3400-\u9fff]{2,4}$/.test(x.replace(/\s/g,'')));if(!l)return null;const c=l.replace(/\s/g,'');const two=/^(欧阳|司马|上官|诸葛|东方|皇甫|尉迟|公孙|慕容|长孙|宇文|司徒|夏侯)/.test(c);return{last:c.slice(0,two?2:1),first:c.slice(two?2:1)}}

// ---------- Auswertung ----------
const ORG_I=/\b(University|Universität|Universitaet|Hochschule|Institut|Institute|College|Akademie|Academy|Klinikum|Stiftung)\b/i;
const ORG_CS=/(\b(GmbH|mbH|AG|UG|KG|SE|OHG|GbR|e\.\s?V\.|Ltd\.?|LTD|Inc\.?|LLC|Corp\.?|S\.A\.|S\.p\.A\.|S\.r\.l\.|B\.V\.|N\.V\.|ApS|AB|Oy|Oyj|AS|ASA|s\.r\.o\.|Kft\.?|Sp\.?\s?z\s?[oO0]\.?\s?[oO0]\.?|sp\.?\s?z\s?[oO0]\.?\s?[oO0]\.?)(?=$|[\s,.&])|A\/S|A\.\s?[ŞS]\.|a\.\s?s\.|Ltd\.?\s?Şti\.?|ООО|ОАО|ЗАО|ПАО|ТОВ|ПрАТ|ПАТ|ИП|АО(?=$|\s|\s?«)|^(000|OOO)\s?«?\p{Script=Cyrillic})/u;
const ORG={test:l=>ORG_I.test(l)||ORG_CS.test(l)};
const ORG2=/\b(Holding|Group|Gruppe|Werke?|Solutions|Consulting|Technologies|Systems)\b/i;
const TITLE=/(Gesch[äa]ftsf[üu]hr|Direkt|Dyrekt|Direct|M[üu]d[üu]r|[řr]editel|chef\b|Chef|p[äa][äa]llikk|johtaja|sjef|Leder|leder|Prezes|Kierownik|Директор|директор|Менеджер|менеджер|Начальник|начальник|Руководит|руководит|Керівник|керівник|Генеральн|Комерційн|Коммерческ|Vorstand|Managing|Board|Board|Leiter|Leitung|Manager|Director|Direktor|Head|CEO|CTO|CFO|COO|Vorstand|Inhaber|Founder|Gr[üu]nder|Partner|Berater|Consultant|Engineer|Ingenieur|Expert|Experte|Spezialist|Specialist|Vertrieb|Sales|Einkauf|Purchas|Projekt|Project|Entwickl|Develop|Assistent|Referent|Sachbearbeit|Officer|President|Prokurist|Account|Key|Technik|Operations|Marketing|Produkt|Product)/i;
const STREET=/(stra(ß|ss)e|str\.|weg|platz|allee|gasse|ring|damm|ufer|chaussee|steig|pfad|road|street|st\.|avenue|ave\.|park|gatan|gaten|vägen|veien|vej|gade|katu|tie|straat|laan|plein|cad\.|caddesi|sokak|ulice)\s*(No:?\s*)?\d+|^(ul\.|ul |ulica|ул\.|вул\.|пр\.|просп)/iu;
const LABEL=/^(tel(efon)?|phone|fon|t|mobil(e)?|handy|cell|m|fax|f|e-?mail|e|mail|web|www|w|internet)\s*[.:]?\s*/i;

const LBL=/^\W*(tel(efon)?|phone|office|b[üu]ro|fon|mobil(e)?|handy|cell|fax|cep|kom|puh|gsm|тел|моб|факс|e-?mail|mail|web(site)?|internet|t|m|f|e|w)\W*$/i;
// Mobilfunk-Vorwahlen je Land (für Nummern ohne Bezeichnung)
const MOBRE=/^(\+490?1[5-7]|01[5-7]|\+430?6[5-9]|06[5-9]|\+410?7[5-9]|\+316|\+33[67]|\+447|\+467|\+47[49]|\+3584|\+35850|\+48[5-8]|\+420[67]|\+905|\+79|\+380[5-9]|\+3069|\+393|\+346|\+346|\+3519)/;
// Akademische Titel (vorne) und Abschlüsse (hinten)
const PRE=/^(Prof\.?|Dr\.?(\s?-?\s?Ing\.?|\s?rer\.\s?\w+\.|\s?med\.|\s?h\.\s?c\.)?|Dipl\.?\s?-?\s?(Ing|Kfm|Kffr|Kff|Inf|Phys|Chem|Math|Volksw|Betriebsw|Wirt\.?\s?-?\s?Ing|Wi\.?\s?-?\s?Ing)\.?(\s?\((FH|TH|BA|DH)\))?|Ing\.|Mag\.|Bc\.|Mgr\.)\s*/i;
const SUF=/[,\s]+(M\.?\s?Sc\.?|B\.?\s?Sc\.?|M\.?\s?Eng\.?|B\.?\s?Eng\.?|M\.?\s?A\.|B\.?\s?A\.|MBA|LL\.?\s?M\.?|Ph\.?\s?D\.?|PhD|MSc|BSc)\s*$/i;
function splitTitles(l){
  let pre=[],suf=[],m;
  while((m=l.match(PRE))&&m[0].trim()){pre.push(m[0].trim());l=l.slice(m[0].length)}
  while((m=l.match(SUF))){suf.unshift(m[1].trim());l=l.slice(0,m.index)}
  return{pre:pre.join(' '),suf:suf.join(', '),rest:l.replace(/,\s*$/,'').trim()};
}
// ß wird von der Texterkennung oft als B gelesen (StraBe → Straße)
const fixSz=(l,lg)=>lg!=='lat'||/@|www\.|https?:/i.test(l)?l:l.replace(/([a-zäöü])B(?=[a-zäöü])/g,'$1ß').replace(/([A-Za-zäöü])ii(?=[a-z])/g,'$1ü');
// Störzeichen am Zeilenanfang/-ende entfernen, reine Störzeilen verwerfen
function clean(l){
  l=l.replace(/^[^\p{L}\p{N}+(@]+/u,'').replace(/[^\p{L}\p{N}.)]+$/u,'').replace(/^[a-zA-Z|]\s(?=\p{Lu})/u,'').trim();
  const good=(l.match(/[\p{L}\p{N}@+]/gu)||[]).length;
  return (l.length<2||good/l.length<0.6)?'':l;
}

// GROSSSCHRIFT in normale Schreibweise (SIMON BRIELMANN → Simon Brielmann)
const tc=s=>s&&!/\p{Ll}/u.test(s)&&(s.match(/\p{L}/gu)||[]).length>1?s.toLowerCase().replace(/(^|[\s\-.'(\/])(\p{L})/gu,(m,a,b)=>a+b.toUpperCase()):s;
// Straße aus einer Zeile herausschneiden, Störwörter davor weglassen
const SX=/[\p{L}\-]*(stra(ß|ss)e|str\.|weg|platz|allee|gasse|ring|damm|ufer|chaussee|steig|pfad|road|street|avenue|gatan|gaten|vägen|veien|vej|gade|katu|tie|straat|laan|plein|cad\.|caddesi|sokak|sk\.|ulice|třída)\s*(No:?\s*)?\d+(\s?[-–\/]\s?\d+)?\s?[a-z]?\b/iu;
function streetOf(l){
  if(/^(ul\.|ul |ulica|ул\.|вул\.|пр\.|просп)/i.test(l))return l;
  const m=l.match(SX);if(!m)return l;
  const before=l.slice(0,m.index).trim().split(/\s+/).filter(Boolean);let pre=[];
  for(let i=before.length-1;i>=0&&/^[A-ZÄÖÜ][\p{L}\-]{2,}$/u.test(before[i])&&!/:$/.test(before[i]);i--)pre.unshift(before[i]);
  return [...pre,m[0]].join(' ').trim();
}

// Buchstaben ohne Akzente (für Vergleiche mit E-Mail und Domain)
const fold=x=>x.toLowerCase().replace(/ß/g,'ss').replace(/[æ]/g,'ae').replace(/[øœ]/g,'o').replace(/ł/g,'l').replace(/ı/g,'i').replace(/đ/g,'d').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function parse(text,lg='lat'){
  const out={};F.forEach(k=>out[k]='');
  let lines=text.split(/\n|\s[·•\-–]\s/).map(l=>clean(fixSz(l.replace(/\s\|\s/g,' | ').replace(/[_~`«»•·]/g,' ').replace(/\s+/g,' ').trim(),lg))).filter(Boolean);
  // Hausnummer und PLZ zusammengelesen (15|72116 → 1572116): trennen
  lines=lines.map(l=>l.replace(/((?:str\.|stra(?:ß|ss)e|weg|platz|allee|gasse|ring|damm)\s*)(\d{6,9})(?=\s+\p{Lu})/iu,(m,a,n)=>{let r=n.slice(0,-5);if(r.length>=3&&/[1]$/.test(r))r=r.slice(0,-1);return a+r+' '+n.slice(-5)}));
  const all=lines.join('\n');
  // E-Mail
  const ems=(all.replace(/\s*@\s*/g,'@').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)||[]).map(e=>e.toLowerCase()).filter(e=>!/^www\./.test(e));
  if(ems.length)out.email=ems[0];
  else{const m=all.match(/([a-z0-9._%+-]+)@([a-z0-9-]+?)(de|com|co|at|ch|nl|eu|net|org|pl|gr|se|no|dk|fi|tr|ru|it|fr|es)\b/i);if(m)out.email=(m[1]+'@'+m[2]+'.'+m[3]).toLowerCase().replace(/^[^a-z0-9]+/,'')}
  // Web
  const w=all.split('\n').filter(l=>!/@/.test(l)).join('\n').match(/\b((https?:\/\/)?(www\.)[A-Za-z0-9.-]+\.[A-Za-z]{2,}(\/\S*)?)/i);
  const free=/gmail|gmx|web\.de|yahoo|outlook|hotmail|icloud|t-online|aol\.|freenet/;
  if(w)out.url=w[1].toLowerCase().replace(/^.*?(www\.)/,'$1');
  if(out.url&&!/^(https?:\/\/)?www\.[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/.test(out.url))out.url='';
  if(!out.url){const bd=all.match(/^([a-z0-9-]+\.)+(de|com|co|at|ch|nl|eu|io|net|org|pl|gr|se|no|dk|fi|tr|ru|it|fr|es|uk|cz|hu)$/im);if(bd)out.url=bd[0].toLowerCase()}
  if(!out.url&&out.email&&!free.test(out.email))out.url='www.'+out.email.split('@')[1];
  const used=new Set();
  lines.forEach((l,i)=>{if(/@|www\.|https?:/i.test(l)||LBL.test(l)||/:$/.test(l))used.add(i)});
  // Telefon
  lines.forEach((l,i)=>{
    if(/@/.test(l))return;
    const nums=l.match(/(\+|\(?0)[\d\s\/().\-–]{6,}\d/g);if(!nums)return;
    nums.forEach(n=>{
      const digits=n.replace(/\D/g,'');if(digits.length<7||digits.length>16)return;
      let before=l.slice(0,l.indexOf(n)).toLowerCase();
      if(!before.trim()&&i>0&&LBL.test(lines[i-1]))before=lines[i-1].toLowerCase();
      else if(!before.trim()&&lines[i+1]&&/^\W*fax\W*$/i.test(lines[i+1]))before='fax';
      used.add(i);
      if(/fax|\bf\b/.test(before))return;
      const c=n.replace(/[–]/g,'-').replace(/^(\+\d{1,3})\)\s*/,'$1 ').replace(/\s+/g,' ').trim();
      const cd=c.replace(/[\s\/().-]/g,'');
      const mob=/mobil|mobiel|\bmob|handy|cell|funk|\bcep\b|\bkom\b|gsm|моб|\bm\b/.test(before)||(!/fax|факс|tel|phone|office|b[üu]ro|fon|zentrale|puh|тел/.test(before)&&MOBRE.test(cd));
      if(mob&&!out.mobile)out.mobile=c;else if(!mob&&!out.phone)out.phone=c;else if(!out.mobile&&before.trim()&&!/fax/.test(before))out.mobile=c;
    });
  });
  // Adresse: nur die erste nehmen, alle weiteren Adresszeilen ignorieren
  const ZIP=/(?<![\d\p{L}])(?:D-|DE-|A-|CH-|PL-|S-|SE-|N-|DK-|FIN-|CZ-)?(\d{2}-\d{3}|\d{3}\s\d{2}|\d{4,6})\s+(\p{Lu}[^\d,|·]{1,40})/u;
  lines.forEach((l,i)=>{
    const z=l.match(ZIP);
    if(!z||/[+@]/.test(l))return;
    used.add(i);
    if(out.zip)return;
    const dist=l.slice(z.index+z[0].length).match(/^\s*(\d{1,2})\b(?!\d)/);
    out.zip=z[1].replace(/\s/g,'');out.city=z[2].split(/\s[-–·]\s?|,|\s{2,}/)[0].replace(/\s+(Tel|Fax|Mobil|Mob|Phone|E-?Mail)\b.*$/i,'').replace(/\s+(Germany|Deutschland|Austria|Österreich|Schweiz|Switzerland)$/i,'').trim();
    if(dist&&!/\d/.test(out.city))out.city+=' '+dist[1];
    const pre=l.slice(0,z.index).replace(/[\s,|·\-–]+$/,'').trim();
    if(pre&&STREET.test(pre))out.street=streetOf(pre);
    else if(i>0&&(STREET.test(lines[i-1])||/\d+\s?[a-z]?$/i.test(lines[i-1]))&&!/[@+]/.test(lines[i-1])){out.street=streetOf(lines[i-1]);used.add(i-1)}
  });
  if(!out.zip){
    const CT=/^(Germany|Deutschland|Austria|Österreich|Schweiz|Switzerland|Greece|Griechenland|Hellas|Italy|Italia|Italien|France|Frankreich|Spain|Spanien|Netherlands|Niederlande|Poland|Polen|China|USA)$/i;
    lines.some((l,i)=>{
      if(/[+@]|tel|fax|mob/i.test(l))return false;
      const m=l.match(/(?:^|[\s,])(\d{2}\s?\d{3}|\d{4})(?=$|[\s,])/);if(!m||!/\p{L}{3}/u.test(l))return false;
      const parts=l.replace(m[1],'').split(/[,\-–]|\s{2,}/).map(x=>x.trim()).filter(x=>/^\p{L}[\p{L} .]{2,}$/u.test(x));
      const c=parts.filter(x=>!CT.test(x));const co=parts.find(x=>CT.test(x));
      if(!c.length)return false;
      out.zip=m[1].replace(/\s/g,'');out.city=c[c.length-1];if(co)out.country=co;used.add(i);
      if(i>0&&!used.has(i-1)&&/\p{L}{3}.*\d+\s?[a-z]?$/u.test(lines[i-1])&&!/[@+]/.test(lines[i-1])){out.street=streetOf(lines[i-1]);used.add(i-1)}
      return true});
  }
  if(/\s\/\s/.test(out.city))out.city=out.city.split(/\s\/\s/).pop();
  lines.forEach((l,i)=>{if((STREET.test(l)||/^postfach/i.test(l))&&!/@/.test(l)){if(!out.street)out.street=streetOf(l.replace(/,.*$/,'').replace(/[\s·\-–]+$/,''));used.add(i)}});
  const CTRY='Deutschland|Germany|Österreich|Austria|Schweiz|Switzerland|Netherlands|Niederlande|Nederland|France|Frankreich|Italia|Italien|Italy|Poland|Polska|Polen|China|USA|Greece|Griechenland|Sweden|Schweden|Sverige|Norway|Norwegen|Norge|Denmark|Dänemark|Danmark|Finland|Finnland|Suomi|Turkey|Türkei|Türkiye|Czech Republic|Tschechien|Hungary|Ungarn|Spain|Spanien|España|Belgium|Belgien|Russia|Russland|Ukraine|United Kingdom|UK';
  const ct=all.match(new RegExp('(?:^|[,|·]\\s*)('+CTRY+')\\s*$','im'))||all.match(new RegExp('\\b('+CTRY+')\\b','i'));if(ct&&!out.country)out.country=ct[1];
  if(!out.country){const cc=(out.mobile||out.phone||'').replace(/[\s().\/-]/g,'').match(/^\+(\d{1,3})/);
    const C={'49':'Deutschland','43':'Österreich','41':'Schweiz','46':'Schweden','47':'Norwegen','45':'Dänemark','358':'Finnland','354':'Island','90':'Türkei','48':'Polen','420':'Tschechien','421':'Slowakei','7':'Russland','380':'Ukraine','359':'Bulgarien','30':'Griechenland','31':'Niederlande','32':'Belgien','33':'Frankreich','39':'Italien','34':'Spanien','351':'Portugal','44':'Vereinigtes Königreich','353':'Irland','36':'Ungarn','40':'Rumänien','385':'Kroatien','386':'Slowenien','352':'Luxemburg','86':'China','852':'Hongkong','886':'Taiwan','81':'Japan','82':'Südkorea','971':'Vereinigte Arabische Emirate','966':'Saudi-Arabien','968':'Oman','974':'Katar','20':'Ägypten','260':'Sambia','27':'Südafrika','1':'USA','91':'Indien'};
    if(cc){const d=cc[1];out.country=C[d.slice(0,3)]||C[d.slice(0,2)]||C[d.slice(0,1)]||''}
    else if(lg==='lat'&&out.zip&&/^\d{5}$/.test(out.zip))out.country='Deutschland';}
  lines.forEach((l,i)=>{if(/^(Deutschland|Germany|Österreich|Austria|Schweiz|Switzerland)$/i.test(l))used.add(i)});
  // Firma: starke Rechtsformen/Institutionen vor schwachen Wörtern, Domain als Hinweis
  const dm=out.email&&!free.test(out.email)?out.email.split('@')[1].split('.'):[];
  const sl=dm.length>2&&/^(com|co|org|net|gov|edu|ac|or)$/.test(dm[dm.length-2])?3:2;const domain=dm.length>1?dm[dm.length-sl]:'';const dtok=domain.split('-').filter(Boolean);
  const GEN=/^(group|gruppe|gmbh|ag|se|kg|holding|systems?|solutions?|consulting|technologies|tech|international|online|energy|de|com|co)$/i;
  const tl=x=>fold(x).replace(/[^a-z0-9]/g,''),tle=x=>x.toLowerCase().replace(/[äæ]/g,'ae').replace(/[öø]/g,'oe').replace(/ü/g,'ue').replace(/å/g,'aa').replace(/ß/g,'ss').replace(/[^a-z0-9]/g,'');
  const hasDom=l=>dtok.some(t=>t.length>2&&!GEN.test(t)&&(tl(l).includes(t)||tle(l).includes(t)));
  let oi=-1,os=-1;
  lines.forEach((l,i)=>{if(used.has(i)||/@|www\./i.test(l))return;const sc=(ORG.test(l)?4:ORG2.test(l)?1:0);if(!sc)return;const t=sc+(hasDom(l)?2:0)+(/\p{Ll}/u.test(l)?0.5:0);if(t>os){os=t;oi=i}});
  if(oi>-1){out.org=lines[oi];used.add(oi);
    // mehrzeilige Namen in Großschrift (UNIVERSITY / OF WESTERN / MACEDONIA)
    if(!/\p{Ll}/u.test(out.org))for(let j=oi+1;j<lines.length&&j<oi+3&&!used.has(j)&&!/\p{Ll}|\d|@/u.test(lines[j]);j++){out.org+=' '+lines[j];used.add(j)}
    // alles nach der Rechtsform abschneiden
    out.org=out.org.replace(/^(000|OOO)(?=\s?«?\p{Script=Cyrillic})/u,'ООО').replace(/^(ООО|ТОВ|ОАО|ЗАО|ПАО|АО)\s?«?([^»]+)»?$/u,'$1 «$2»');
    const lf=out.org.match(/^.*(«[^»]+»|\bGmbH|mbH(\s?&\s?Co\.?\s?KG)?|AG|KG|Co\.?\s?KG|SE|e\.\s?V\.|Ltd\.?|Inc\.?|LLC|[sS]p\.?\s?z\s?[oO0]\.?\s?[oO0]\.?|s\.?r\.?o\.|A\/S|ApS|AB|Oy|S\.A\.|S\.p\.A\.|B\.V\.|N\.V\.|A\.Ş\.|ООО|АО|ПАО)/u);
    if(lf)out.org=lf[0].replace(/(s)p\.?\s?z\s?[oO0]\.?\s?[oO0]\.?$/i,(m,a)=>a+'p. z o.o.');
    if(!/\p{Ll}/u.test(out.org.replace(/\b(GmbH|AG|KG|SE|mbH)\b/g,'')))out.org=tc(out.org).replace(/\b(Of|And|For|The|Und|Für|De|Der|Die)\b/g,m=>m.toLowerCase()).replace(/^./,c=>c.toUpperCase()).replace(/\b(Gmbh|Ag|Kg|Se)\b/g,m=>({Gmbh:'GmbH',Ag:'AG',Kg:'KG',Se:'SE'})[m]);
  }
  if(out.org)out.org=out.org.replace(/^[A-Z]\s(?=\p{Lu}\p{Ll})/u,'');
  // Keine Rechtsform gefunden: Zeile suchen, die dem Domainnamen entspricht (z. B. BRIELMANN + AUTOKRANE)
  if(!out.org&&dtok.length){
    const di=lines.findIndex((l,i)=>!used.has(i)&&!/\d/.test(l)&&l.split(/\s+/).every(x=>dtok.includes(tl(x))));
    if(di>-1){out.org=lines[di];used.add(di);const nx=lines[di+1];
      if(nx&&!used.has(di+1)&&/^[\p{L}&\-]{3,}( [\p{L}&\-]+)?$/u.test(nx)&&!TITLE.test(nx)){out.org+=' '+nx;used.add(di+1)}
      out.org=tc(out.org)}
  }
  // Firmenname ohne Bezug zur Domain (Logo nicht gelesen): Domainnamen voranstellen
  if(out.org&&dtok.length&&!hasDom(out.org)&&!/[^\p{Script=Latin}\p{N}\p{P}\p{Z}\p{S}]/u.test(out.org)){
    const k=dtok.filter(t=>!GEN.test(t)).sort((a,b)=>b.length-a.length)[0];
    if(k)out.org=(k.length<=4?k.toUpperCase():k[0].toUpperCase()+k.slice(1))+' '+out.org;
  }
  // Name: 2–4 Wörter (ohne Titel), Großbuchstaben, keine Ziffern
  const local=(out.email.split('@')[0]||'').toLowerCase().replace(/[^a-z]/g,'');
  let best=-1,bs=-99,bt=null;
  lines.forEach((l,i)=>{
    if(used.has(i)||/\d/.test(l)||ORG.test(l))return;
    const t=splitTitles(l);const ws=t.rest.split(' ').filter(Boolean);
    if(ws.length<2||ws.length>4)return;
    let sc=0;
    if(ws.every(x=>/^\p{Lu}(\p{Ll}[\p{Ll}'\-]*|[\p{Lu}'\-]+)\.?$/u.test(x)||/^(von|van|de|der|zu|al|el|bin|ibn|abu|bint)$/i.test(x)))sc+=3;
    if(t.pre||t.suf)sc+=3;
    if(TITLE.test(t.rest))sc-=4;
    if(ws.some(x=>x.length>14))sc-=3;
    if(ws.some(x=>/(ung|ion|tät|schaft|dienst|handel|technik|recycling|services?|systems?|solutions?|ment|ware|anlagen)$/i.test(x)))sc-=3;
    if(i+1<lines.length&&(TITLE.test(lines[i+1])||splitTitles(lines[i+1]).pre))sc+=1;
    if(i>0&&splitTitles(lines[i-1]).pre&&!splitTitles(lines[i-1]).rest)sc+=2;
    const lwt=tl(ws[ws.length-1]);if(lwt.length>2&&(domain.includes(lwt)||tl(out.org).includes(lwt)))sc+=2;
    const lw=tl(ws[ws.length-1]),lwe=tle(ws[ws.length-1]),fw=tl(ws[0]);
    if(local&&lw.length>2&&(local.includes(lw)||local.includes(lwe)))sc+=5;
    if(local&&fw.length>1&&local.includes(fw))sc+=2;
    sc-=i*0.2;
    if(sc>bs){bs=sc;best=i;bt=t}
  });
  if(best>-1&&bs>0){
    used.add(best);
    const ws=bt.rest.split(' ').filter(Boolean);
    let li=ws.length-1;while(li>1&&/^(von|van|de|der|zu|al|el|bin|ibn|abu|bint)$/i.test(ws[li-1]))li--;
    out.first=ws.slice(0,li).join(' ');out.last=ws.slice(li).join(' ');
    out.hon=bt.pre;out.suf=bt.suf;
    if(!out.hon&&best>0&&!used.has(best-1)){const tp=splitTitles(lines[best-1]);if(tp.pre&&!tp.rest){out.hon=tp.pre;used.add(best-1)}}
    // Position: Nachbarzeile mit Titelwort, sonst Zeile direkt darunter
    const cand=[best+1,best-1,best+2].filter(j=>j>=0&&j<lines.length&&!used.has(j)&&!/\d{3}/.test(lines[j]));
    const nxt=cand.includes(best+1)&&/^[\p{L} &\/.,|-]+$/u.test(lines[best+1])&&!ORG.test(lines[best+1]);
    const t=nxt?best+1:cand.find(j=>TITLE.test(lines[j]));
    if(t!=null){out.title=lines[t];used.add(t);
      if(/\b(of|for|and|und|für|&)$/i.test(out.title)&&lines[t+1]&&!used.has(t+1)&&!/\d|@/.test(lines[t+1])){out.title+=' '+lines[t+1];used.add(t+1)}}
  } else if(local&&/[._-]/.test(out.email.split('@')[0])){
    const [a,b]=out.email.split('@')[0].split(/[._-]/);const cap=s=>s?s[0].toUpperCase()+s.slice(1):'';out.first=cap(a);out.last=cap(b);
  }
  if(!out.title){const t=lines.findIndex((l,i)=>!used.has(i)&&TITLE.test(l)&&!/\d{3}/.test(l));if(t>-1){out.title=lines[t];used.add(t)}}
  if(out.title)out.title=out.title.replace(/[^\p{L}\p{N}&\/(). ,|-]/gu,'').replace(/\s*([\/|])\s*/g,' $1 ').replace(/\s+/g,' ').trim();
  for(const k of ['hon','first','last','title','street','city','country'])out[k]=tc(out[k]);
  if(!out.org&&out.email){const d=out.email.split('@')[1].split('.');const n=d[d.length-2];if(n&&!/gmail|gmx|web|yahoo|outlook|hotmail|icloud|online/.test(n))out.org=n[0].toUpperCase()+n.slice(1)}
  return out;
}

// Bestes Ergebnis aus mehreren Durchgängen wählen und Lücken auffüllen
function pick(rs){
  const W={first:3,last:3,email:3,phone:2,mobile:2,org:2,zip:1,city:1,street:1,title:1};
  const sc=x=>x.conf/10+Object.entries(W).reduce((a,[k,w])=>a+(x.r[k]?w:0),0);
  rs.sort((a,b)=>sc(b)-sc(a));const r={...rs[0].r};
  for(const x of rs.slice(1))for(const k in x.r)if(!r[k]&&x.r[k])r[k]=x.r[k];
  return r;
}
// ende pick

$('cam').addEventListener('change',async e=>{
  const file=e.target.files[0];if(!file)return;
  const sh=$('shot');sh.querySelector('img')?.remove();
  const img=document.createElement('img');img.alt='Visitenkarte';img.src=URL.createObjectURL(file);sh.appendChild(img);sh.classList.add('has');$('empty').hidden=true;
  status('Bild wird vorbereitet …','',true);
  try{
    const imgs=await prep(file);
    const wk=await getWorker();
    const rs=[];curPass=0;
    for(const c of imgs){curPass++;
      const {data}=await wk.recognize(c,{},{text:true,blocks:true});
      const t=norm(MT[lang]?(data.text||''):(layout(data)||data.text||''));rs.push({conf:data.confidence,text:t,r:parse(t,lang)})}
    const best=rs.slice().sort((a,b)=>b.conf-a.conf)[0];
    let text=best.text;orig='';
    const lines=text.split(/\n/).map(l=>l.trim()).filter(Boolean);
    const foreign=lines.filter(l=>CJK.test(l)||ARA.test(l));
    const trt=$('trt');trt.textContent='';trt.hidden=true;
    let mtFail=false;
    if(MT[lang]&&foreign.length){
      status('Wird übersetzt …','',true);
      orig=lines.join('\n');
      const res=await Promise.all(foreign.map(l=>translate(l,MT[lang]).catch(()=>{mtFail=true;return null})));
      const map=new Map();foreign.forEach((l,i)=>{if(res[i])map.set(l,res[i])});
      text=lines.map(l=>map.get(l)||l).join('\n');
      foreign.forEach(l=>{const tr=document.createElement('tr');const a=document.createElement('td');a.dir='auto';a.textContent=l;const b=document.createElement('td');b.textContent=map.get(l)||'– keine Übersetzung –';tr.append(a,b);trt.appendChild(tr)});
      trt.hidden=false;
    }
    const r=MT[lang]?parse(text,lang):pick(rs);
    if(lang==='zh'){const n=zhName(lines);if(n){r.first=n.first;r.last=n.last}}
    F.forEach(k=>{if(k!=='note')$(k).value=r[k]||''});if(r.suf)$('hon').value=[r.hon,r.suf].filter(Boolean).join(' / ');
    $('raw').textContent=lines.join('\n');$('rawbox').hidden=false;
    if(MT[lang]&&!foreign.length)status('Keine '+(lang==='zh'?'chinesischen':'arabischen')+' Zeichen gefunden – richtige Sprache gewählt?','err');
    else if(mtFail)status('Erkannt, Übersetzung teilweise fehlgeschlagen (Internet?) – bitte prüfen.','err');
    else status('Fertig – bitte kurz prüfen und Notizen ergänzen.','ok');
    if(MT[lang])$('rawbox').open=true;
  }catch(err){console.error(err);status('Konnte die Karte nicht lesen – Internet beim ersten Mal nötig. Felder ggf. selbst ausfüllen.','err')}
  e.target.value='';
});

const esc=s=>String(s||'').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/([,;])/g,'\\$1');
function vcard(v){
  const note=(v.note?v.note+'\n\n':'')+'Gescannt am '+new Date().toLocaleDateString('de-DE')+(orig?'\n\nOriginal:\n'+orig:'');
  const L=['BEGIN:VCARD','VERSION:3.0',`N:${esc(v.last)};${esc(v.first)};;${esc(v.hon)};`,`FN:${esc([v.hon,v.first,v.last].filter(Boolean).join(' ')||v.org||'Kontakt')}`];
  if(v.org)L.push('ORG:'+esc(v.org));
  if(v.title)L.push('TITLE:'+esc(v.title));
  if(v.mobile)L.push('TEL;TYPE=CELL:'+esc(v.mobile));
  if(v.phone)L.push('TEL;TYPE=WORK,VOICE:'+esc(v.phone));
  if(v.email)L.push('EMAIL;TYPE=INTERNET,WORK:'+esc(v.email));
  if(v.url)L.push('URL:'+esc(v.url));
  if(v.street||v.city||v.zip||v.country)L.push(`ADR;TYPE=WORK:;;${esc(v.street)};${esc(v.city)};;${esc(v.zip)};${esc(v.country)}`);
  L.push('NOTE:'+esc(note),'END:VCARD');
  return L.join('\r\n')+'\r\n';
}

$('save').addEventListener('click',()=>{
  const v={};F.forEach(k=>v[k]=$(k).value.trim());
  if(!v.first&&!v.last&&!v.org){status('Bitte mindestens Name oder Firma eintragen.','err');return}
  const txt=vcard(v);
  // iOS Safari öffnet eine vCard direkt als Kontaktvorschau → "Neuen Kontakt erstellen"
  location.href='data:text/vcard;charset=utf-8,'+encodeURIComponent(txt);
  status('Jetzt „Neuen Kontakt erstellen“ tippen.','ok');
});

$('reset').addEventListener('click',()=>{
  F.forEach(k=>$(k).value='');$('shot').querySelector('img')?.remove();$('shot').classList.remove('has');$('empty').hidden=false;$('rawbox').hidden=true;orig='';status('');window.scrollTo(0,0);
});

// Texterkennung schon im Hintergrund vorladen
window.addEventListener('load',()=>{if(window.Tesseract)getWorker().then(()=>{if(!$('status').textContent.startsWith('Fertig')&&!$('shot').classList.contains('has'))status('Bereit.','ok')}).catch(()=>{})});
}
