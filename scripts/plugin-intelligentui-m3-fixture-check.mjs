import {chromium} from '@playwright/test';
import {readFileSync, writeFileSync} from 'node:fs';
const fixture = JSON.parse(readFileSync('docs/plugin-intelligentui-m1h-trig-example.json','utf8'));
const html = fixture.blocks.find(b=>b.kind==='html').html;
writeFileSync('/tmp/m3fixture-final.html', html);
const browser = await chromium.launch({executablePath: process.env.CHROME || '/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome', headless:true, args:['--no-sandbox','--disable-background-networking']});
const failures = [];
const evidence = {at:new Date().toISOString(), htmlChars:html.length, compactEnvelopeChars:JSON.stringify(fixture).length, checks:{}, failures};
function check(cond,msg){ if(!cond) failures.push(msg); }
function luminance(rgb){ const m=/rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb); if(!m) return 0; const c=[+m[1],+m[2],+m[3]].map(v=>v/255).map(v=>v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)); return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]; }
function contrast(a,b){ const l1=luminance(a),l2=luminance(b); const hi=Math.max(l1,l2),lo=Math.min(l1,l2); return (hi+0.05)/(lo+0.05); }
const layoutChecks = {};
for(const width of [360,720]) {
  for(const scheme of ['light','dark']) {
    const page = await browser.newPage({viewport:{width,height:820}, colorScheme:scheme});
    await page.goto('file:///tmp/m3fixture-final.html');
    await page.waitForTimeout(100);
    const out = await page.evaluate(() => {
      const ids=['p','ra','si','co','ta'];
      const shapes={};
      for(const id of ids){ const el=document.getElementById(id); const b=el.getBBox(); const r=el.getBoundingClientRect(); const cs=getComputedStyle(el); shapes[id]={bbox:[b.x,b.y,b.width,b.height].map(v=>+v.toFixed(2)), rect:[r.width,r.height].map(v=>+v.toFixed(2)), parent:el.parentElement?.id||el.parentElement?.localName, display:cs.display, visibility:cs.visibility, opacity:cs.opacity}; }
      const rows=[...document.querySelectorAll('.g p')].map(el=>{const r=el.getBoundingClientRect(); return {text:el.textContent, left:+r.left.toFixed(1), right:+r.right.toFixed(1), top:+r.top.toFixed(1), bottom:+r.bottom.toFixed(1), clientW:el.clientWidth, scrollW:el.scrollWidth, clientH:el.clientHeight, scrollH:el.scrollHeight};});
      const btn=document.getElementById('send'); const br=btn.getBoundingClientRect();
      const range=document.createRange(); range.selectNodeContents(btn); const lines=new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size;
      const bs=getComputedStyle(document.body);
      return {shapes, rows, button:{left:+br.left.toFixed(1),right:+br.right.toFixed(1),top:+br.top.toFixed(1),bottom:+br.bottom.toFixed(1),w:+br.width.toFixed(1),h:+br.height.toFixed(1),text:btn.textContent, clientW:btn.clientWidth, scrollW:btn.scrollWidth, clientH:btn.clientHeight, scrollH:btn.scrollHeight, lines, color:getComputedStyle(btn).color, bg:getComputedStyle(btn).backgroundColor}, body:{bg:bs.backgroundColor,color:bs.color,innerWidth, scrollW:document.documentElement.scrollWidth, scrollH:document.documentElement.scrollHeight}, htmlBg:getComputedStyle(document.documentElement).backgroundColor};
    });
    const key=`${width}-${scheme}`;
    layoutChecks[key]=out;
    for(const id of ['p','ra','si','co','ta']){
      const s=out.shapes[id];
      check(s && s.bbox[2]>0 && s.bbox[3]>0, `${key}: ${id} bbox zero ${JSON.stringify(s)}`);
      check(s && s.rect[0]>0 && s.rect[1]>0, `${key}: ${id} rect zero ${JSON.stringify(s)}`);
      check(s && s.parent==='s', `${key}: ${id} wrong parent ${s?.parent}`);
      check(s && s.display!=='none' && s.visibility!=='hidden' && Number(s.opacity)>0, `${key}: ${id} hidden`);
    }
    for(const row of out.rows){ check(row.left>=0 && row.right<=width+0.5, `${key}: row outside viewport ${row.text} ${row.left}..${row.right}`); check(row.scrollW<=row.clientW+1, `${key}: row horizontal overflow ${row.text}`); check(row.scrollH<=row.clientH+1, `${key}: row vertical overflow ${row.text}`); }
    check(out.button.left>=0 && out.button.right<=width+0.5 && out.button.top>=0 && out.button.bottom<=820, `${key}: button outside viewport`);
    check(out.button.scrollW<=out.button.clientW+1 && out.button.scrollH<=out.button.clientH+1, `${key}: button text overflow`);
    check(out.button.lines===1, `${key}: button lines ${out.button.lines}`);
    check(out.body.scrollW<=width+1, `${key}: page horizontal overflow ${out.body.scrollW}>${width}`);
    const bgL=luminance(out.body.bg), fgL=luminance(out.body.color);
    const textContrast=contrast(out.body.bg,out.body.color);
    const btnContrast=contrast(out.button.bg,out.button.color);
    check(scheme==='dark'?bgL<0.02:bgL>0.8, `${key}: scheme bg mismatch ${out.body.bg}`);
    check(textContrast>=7, `${key}: text contrast ${textContrast.toFixed(2)}`);
    check(btnContrast>=4.5, `${key}: button contrast ${btnContrast.toFixed(2)}`);
    out.contrast={text:+textContrast.toFixed(2), button:+btnContrast.toFixed(2)};
    await page.screenshot({path:`docs/plugin-intelligentui-m3-fixture-${key}.png`});
    await page.close();
  }
}
// Geometry/runtime drag checks at 360 light + dark
const dragChecks={};
for(const scheme of ['light','dark']) {
  const page=await browser.newPage({viewport:{width:360,height:820}, colorScheme:scheme});
  await page.goto('file:///tmp/m3fixture-final.html');
  const box=await page.locator('#s').boundingBox();
  const cx=box.x+box.width/2, cy=box.y+box.height/2, r=box.width/2*(90/140);
  const read=()=>page.evaluate(()=>{ const ids=['p','ra','si','co','ta']; const shapes={}; for(const id of ids){const el=document.getElementById(id),r=el.getBoundingClientRect(); const b=el.getBBox(); shapes[id]={w:+b.width.toFixed(1),h:+b.height.toFixed(1),rw:+r.width.toFixed(1),rh:+r.height.toFixed(1),x:+b.x.toFixed(1),y:+b.y.toFixed(1)};} return {vals:['deg','rad','sin','cos','tan'].map(id=>document.getElementById(id).textContent), shapes}; });
  const drag=async(tx,ty)=>{ await page.mouse.move(cx+r,cy); await page.mouse.down(); await page.mouse.move(tx,ty,{steps:8}); await page.mouse.up(); await page.waitForTimeout(60); return await read(); };
  const cases={
    'q1-45':[cx+r*Math.SQRT1_2,cy-r*Math.SQRT1_2,45,'+','+','+'],
    'q2-135':[cx-r*Math.SQRT1_2,cy-r*Math.SQRT1_2,135,'+','-','-'],
    'q3-225':[cx-r*Math.SQRT1_2,cy+r*Math.SQRT1_2,225,'-','-','+'],
    'q4-315':[cx+r*Math.SQRT1_2,cy+r*Math.SQRT1_2,315,'-','+','-'],
    'axis-0':[cx+r,cy,0,'0','+','0'],
    'axis-90':[cx,cy-r,90,'+','0','undef'],
    'axis-180':[cx-r,cy,180,'0','-','0'],
    'axis-270':[cx,cy+r,270,'-','0','undef']
  };
  for(const [name,[tx,ty,angle,signSin,signCos,signTan]] of Object.entries(cases)){
    const out=await drag(tx,ty);
    const [deg,rad,sin,cos,tan]=out.vals;
    const degN=Math.round(parseFloat(deg));
    const expected=angle===0?360:angle; // atan2 may return 0..2pi; 0 gives 0
    check(Math.abs(degN-(angle===0?0:angle))<=3 || (angle===0 && degN===0), `${scheme}/${name}: angle ${deg} expected ${angle}`);
    const sinN=parseFloat(sin), cosN=parseFloat(cos);
    if(signSin==='+') check(sinN>0, `${scheme}/${name}: sin sign ${sin}`); if(signSin==='-') check(sinN<0, `${scheme}/${name}: sin sign ${sin}`); if(signSin==='0') check(Math.abs(sinN)<0.01, `${scheme}/${name}: sin zero ${sin}`);
    if(signCos==='+') check(cosN>0, `${scheme}/${name}: cos sign ${cos}`); if(signCos==='-') check(cosN<0, `${scheme}/${name}: cos sign ${cos}`); if(signCos==='0') check(Math.abs(cosN)<0.01, `${scheme}/${name}: cos zero ${cos}`);
    if(signTan==='undef') check(tan==='未定义', `${scheme}/${name}: tan undef ${tan}`);
    else if(signTan==='+') check(parseFloat(tan)>0, `${scheme}/${name}: tan sign ${tan}`);
    else if(signTan==='-') check(parseFloat(tan)<0, `${scheme}/${name}: tan sign ${tan}`);
    else check(tan==='0.000', `${scheme}/${name}: tan zero ${tan}`);
    for(const id of ['p','ra','si','co','ta']){ const s=out.shapes[id]; check(s.w>0 && s.h>0 && s.rw>0 && s.rh>0, `${scheme}/${name}: ${id} zero ${JSON.stringify(s)}`); }
    dragChecks[`${scheme}-${name}`]={vals:out.vals,shapes:out.shapes};
  }
  await page.close();
}
// Touch drag via real CDP touch events (360 light)
const touchPage=await browser.newPage({viewport:{width:360,height:820},hasTouch:true,isMobile:true});
await touchPage.goto('file:///tmp/m3fixture-final.html');
const tbox=await touchPage.locator('#s').boundingBox();
const tcx=tbox.x+tbox.width/2, tcy=tbox.y+tbox.height/2, tr=tbox.width/2*(90/140);
const client=await touchPage.context().newCDPSession(touchPage);
const pt=(x,y)=>({x:Math.round(x),y:Math.round(y),radiusX:2,radiusY:2,force:1,id:1});
await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pt(tcx+tr,tcy)]});
const ttx=tcx+tr*Math.SQRT1_2, tty=tcy-tr*Math.SQRT1_2;
for(let i=1;i<=8;i++){ await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(tcx+tr+(ttx-(tcx+tr))*i/8, tcy+(tty-tcy)*i/8)]}); await touchPage.waitForTimeout(20); }
await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
await touchPage.waitForTimeout(80);
const touchResult=await touchPage.evaluate(()=>({vals:['deg','rad','sin','cos','tan'].map(id=>document.getElementById(id).textContent), p:[document.getElementById('p').getAttribute('cx'),document.getElementById('p').getAttribute('cy')], pBox:(()=>{const b=document.getElementById('p').getBBox();return [b.width,b.height];})()}));
check(Math.abs(parseFloat(touchResult.vals[0]) - 45) <= 3, `touch drag angle ${touchResult.vals[0]}`);
check(Math.abs(parseFloat(touchResult.vals[2]) - 0.707) < 0.03, `touch drag sin ${touchResult.vals[2]}`);
await touchPage.close();
evidence.layout=layoutChecks; evidence.drag=dragChecks; evidence.touch=touchResult; evidence.ok=failures.length===0;
writeFileSync('docs/plugin-intelligentui-m3-fixture-evidence.json', JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify({ok:evidence.ok, failures, htmlChars:evidence.htmlChars, compactEnvelopeChars:evidence.compactEnvelopeChars, touch:touchResult},null,2));
await browser.close();
if(!evidence.ok) process.exitCode=1;
