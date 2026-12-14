(function(){
const LIST=[
 ['Background 背景',[['aurora','Aurora 流动极光','背景里三团彩色光慢慢漂移'],['dots','Dot field 点阵涟漪','点阵网格，鼠标附近的点会亮起并被推开'],['cglow','Cursor glow 光标光晕','一团柔光跟着鼠标走'],['grain','Film grain 胶片颗粒','整页叠一层轻微的颗粒噪点']]],
 ['Header 顶栏',[['magnet','Magnetic nav 磁吸导航','鼠标靠近导航文字时文字会被吸过去'],['ticker','Live ticker 实时滚动条','顶栏下方滚动播放 Agent 事件'],['badgeglow','Badge pulse 角标呼吸','待审批数字角标呼吸发光']]],
 ['Text 文字',[['reveal','Headline reveal 标题逐词浮现','切页时标题一个词一个词模糊浮现'],['count','Count-up 数字滚动','统计数字从 0 滚动到当前值'],['scramble','Scramble IDs 编号解码','T-3107 这类编号先乱码再解出'],['gradtext','Gradient sweep 渐变流光字','大标题上有流动的渐变光']]],
 ['Cards 卡片',[['stagger','Staggered entrance 依次入场','切页时卡片一张张错开进入'],['tilt','3D tilt 悬停倾斜','鼠标在卡片上时卡片跟着轻微倾斜'],['spot','Spotlight 聚光','卡片上一圈柔光跟着鼠标'],['shine','Shine sweep 扫光','鼠标移入卡片时一道光扫过'],['trail','Border trail 流光边框','决策卡边框有光一直绕行']]],
 ['Buttons 按钮',[['ripple','Ripple 点击涟漪','点击按钮时从点击处扩散一圈波纹'],['shimmer','Shimmer 按钮反光','主按钮上每隔几秒扫过反光'],['confetti','Success burst 成功礼花','点 Approve 时从按钮处爆出彩色碎片']]],
 ['Data 数据',[['sparkdraw','Sparkline draw 趋势线绘制','小趋势线从左往右画出来'],['packets','Negotiation packets 谈判信号','谈判轨道上双方的光点向成交点汇合'],['rows','Row cascade 表格逐行','表格每一行依次滑入']]],
 ['3D store 3D 店铺',[['idle','Idle sway 自动轻摆','店铺模型自己缓慢左右转动'],['fire','Fireflies 萤火光点','店铺周围飘着暖色光点'],['burst','Resolve burst 结果光环','请求被批准/拒绝时小球处炸开光环']]],
 ['Page 页面',[['pageblur','Blur transition 模糊转场','切页滑入时带一点模糊'],['scrollrev','Scroll reveal 滚动显现','往下滚时下面的区块淡入']]]];
const ALL=LIST.flatMap(g=>g[1].map(x=>x[0]));
let on={};ALL.forEach(k=>on[k]=true);try{const sv=JSON.parse(sessionStorage.getItem('fx')||'null');if(sv)Object.assign(on,sv)}catch(e){}
const html=document.documentElement;const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
function apply(){ALL.forEach(k=>html.classList.toggle('fx-'+k,!!on[k]));try{sessionStorage.setItem('fx',JSON.stringify(on))}catch(e){}
 const st=window.__stage&&window.__stage();if(st&&st.setFX){st.setFX('idle',on.idle);st.setFX('fire',on.fire&&html.classList.contains('dark'));st.setFX('burst',on.burst)}
 document.getElementById('dotfield').style.display=on.dots?'block':'none';document.getElementById('cglow').style.display=on.cglow?'block':'none';
 const tk=document.getElementById('ticker');if(tk)tk.style.display=on.ticker?'':'none'}
/* ---------- style ---------- */
const css=`
#aurora{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;display:none}
html.fx-aurora #aurora{display:block}
#aurora i{position:absolute;width:52vmax;height:52vmax;border-radius:50%;filter:blur(90px);opacity:.22;animation:drift 26s ease-in-out infinite alternate}
#aurora i:nth-child(1){background:#4ADE9F;left:-15vmax;top:-20vmax}
#aurora i:nth-child(2){background:#8B5CF6;right:-18vmax;top:-10vmax;animation-duration:32s;animation-delay:-8s}
#aurora i:nth-child(3){background:#F59E0B;left:30vmax;bottom:-30vmax;opacity:.12;animation-duration:38s;animation-delay:-14s}
html:not(.dark) #aurora i{opacity:.10}
@keyframes drift{0%{transform:translate(0,0) scale(1)}50%{transform:translate(8vmax,6vmax) scale(1.15)}100%{transform:translate(-6vmax,10vmax) scale(.95)}}
#dotfield{position:fixed;inset:0;z-index:-1;pointer-events:none}
#cglow{position:fixed;left:0;top:0;width:520px;height:520px;margin:-260px 0 0 -260px;border-radius:50%;pointer-events:none;z-index:1;background:radial-gradient(circle,rgba(74,222,159,.10),rgba(139,92,246,.06) 40%,transparent 70%);mix-blend-mode:screen}
html:not(.dark) #cglow{background:radial-gradient(circle,rgba(31,111,84,.07),transparent 65%);mix-blend-mode:multiply}
#grain{position:fixed;inset:-50%;z-index:70;pointer-events:none;display:none;opacity:.06;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");animation:grain 1s steps(6) infinite}
html.fx-grain #grain{display:block}
@keyframes grain{0%{transform:translate(0,0)}20%{transform:translate(-3%,2%)}40%{transform:translate(2%,-3%)}60%{transform:translate(-2%,-1%)}80%{transform:translate(3%,3%)}100%{transform:translate(0,0)}}
#ticker{position:relative;z-index:4;overflow:hidden;white-space:nowrap;border-bottom:1px solid var(--line);background:rgba(255,255,255,.6);backdrop-filter:blur(10px);font-size:13px;height:34px;display:flex;align-items:center;-webkit-mask-image:linear-gradient(90deg,transparent,#000 6%,#000 94%,transparent)}
html.dark #ticker{background:rgba(14,12,19,.55)}
#ticker .run{display:inline-flex;gap:36px;padding-left:36px;animation:marq 48s linear infinite}
#ticker .run span{color:var(--mute)}#ticker .run b{color:var(--ink);font-weight:600}#ticker .run em{font-style:normal;color:var(--acc);margin-right:6px}
@keyframes marq{to{transform:translateX(-50%)}}
html.fx-badgeglow .badge{animation:bglow 2.2s ease-in-out infinite}
@keyframes bglow{0%,100%{box-shadow:0 0 0 0 rgba(74,222,159,.0)}50%{box-shadow:0 0 0 6px rgba(74,222,159,.25),0 0 18px rgba(74,222,159,.6)}}
.tnav a{transition:color .35s,transform .25s cubic-bezier(.22,1,.36,1)}
.rv-w{display:inline-block;animation:rvw .7s cubic-bezier(.22,1,.36,1) backwards}
@keyframes rvw{from{opacity:0;filter:blur(8px);transform:translateY(10px)}}
html.fx-gradtext h1,html.fx-gradtext .dtitle.big{background:linear-gradient(100deg,var(--ink) 0%,var(--ink) 35%,#4ADE9F 48%,#8B5CF6 55%,var(--ink) 68%,var(--ink) 100%)!important;background-size:250% 100%!important;-webkit-background-clip:text!important;background-clip:text!important;color:transparent!important;animation:gsw 6s ease-in-out infinite}
html.fx-gradtext h1 .rv-w{-webkit-text-fill-color:transparent}
@keyframes gsw{0%{background-position:100% 0}60%,100%{background-position:0 0}}
.stg{animation:stg .7s cubic-bezier(.22,1,.36,1) backwards}
@keyframes stg{from{opacity:0;transform:translateY(22px) scale(.985)}}
html.fx-tilt .card,html.fx-tilt .decide,html.fx-tilt .li{transition:transform .25s ease-out;transform-style:preserve-3d}
html:not(.fx-spot) .spot::before{display:none}
html.fx-shine .card,html.fx-shine .decide,html.fx-shine .li{overflow:hidden}
html.fx-shine .card::after,html.fx-shine .decide::after,html.fx-shine .li::after{content:"";position:absolute;top:0;bottom:0;left:-60%;width:40%;pointer-events:none;background:linear-gradient(100deg,transparent,rgba(255,255,255,.10),transparent);transform:skewX(-18deg);opacity:0}
html:not(.dark).fx-shine .card::after,html:not(.dark).fx-shine .decide::after,html:not(.dark).fx-shine .li::after{background:linear-gradient(100deg,transparent,rgba(31,111,84,.06),transparent)}
html.fx-shine .card:hover::after,html.fx-shine .decide:hover::after,html.fx-shine .li:hover::after{animation:shn .9s ease-out}
@keyframes shn{0%{left:-60%;opacity:1}100%{left:130%;opacity:1}}
.li{position:relative}
html:not(.fx-trail).dark .decide.big{animation:none;background:linear-gradient(var(--s1),var(--s1)) padding-box,linear-gradient(rgba(74,222,159,.5),rgba(74,222,159,.5)) border-box}
html:not(.fx-shimmer) .b.p::after{display:none}
.b,.chip{position:relative;overflow:hidden}
.rip{position:absolute;border-radius:50%;pointer-events:none;transform:scale(0);background:currentColor;opacity:.25;animation:rip .6s ease-out forwards}
@keyframes rip{to{transform:scale(1);opacity:0}}
#confetti{position:fixed;inset:0;pointer-events:none;z-index:80}
html.fx-sparkdraw .srow polyline{stroke-dasharray:1;stroke-dashoffset:1;animation:sdraw 1.4s cubic-bezier(.65,0,.35,1) .3s forwards}
@keyframes sdraw{to{stroke-dashoffset:0}}
.nt .pk{position:absolute;width:9px;height:9px;border-radius:50%;transform:translate(-50%,-50%);z-index:1;opacity:0;display:none}
html.fx-packets .nt .pk{display:block;animation:pk 2.6s cubic-bezier(.65,0,.35,1) infinite}
@keyframes pk{0%{left:var(--x0);top:var(--y0);opacity:0}15%{opacity:1}75%{left:var(--x1);top:50%;opacity:1}100%{left:var(--x1);top:50%;opacity:0}}
.rowin{animation:rowin2 .5s cubic-bezier(.22,1,.36,1) backwards}
@keyframes rowin2{from{opacity:0;transform:translateX(-14px)}}
.srv{opacity:0;transform:translateY(30px);transition:opacity .8s,transform .8s cubic-bezier(.22,1,.36,1)}.srv.in{opacity:1;transform:none}
/* panel */
#fxbtn{position:fixed;left:16px;bottom:16px;z-index:90;border:0;border-radius:999px;padding:10px 16px;font:600 13px Inter,system-ui,sans-serif;background:linear-gradient(135deg,#4ADE9F,#8B5CF6);color:#0B0A10;box-shadow:0 8px 24px rgba(0,0,0,.3);cursor:pointer}
#fxp{position:fixed;left:16px;bottom:64px;z-index:90;width:360px;max-height:70vh;overflow:auto;background:rgba(18,15,24,.96);color:#EDEBF3;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:14px 16px;font:14px/1.4 Inter,system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.5);display:none}
#fxp.on{display:block}#fxp h4{margin:12px 0 6px;font-size:12px;letter-spacing:.06em;color:#9C97AB;font-weight:600}
#fxp label{display:flex;gap:10px;align-items:flex-start;padding:5px 0;cursor:pointer}#fxp label input{margin-top:3px;accent-color:#4ADE9F}
#fxp label small{display:block;color:#9C97AB;font-size:12px}
#fxp .top{display:flex;gap:8px;align-items:center;justify-content:space-between}#fxp .top button{border:1px solid rgba(255,255,255,.16);background:transparent;color:#EDEBF3;border-radius:8px;padding:4px 10px;font:600 12px Inter,sans-serif;cursor:pointer}
@media (prefers-reduced-motion:reduce){#aurora i,#grain,#ticker .run{animation:none}}
`;
const st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
document.body.insertAdjacentHTML('afterbegin','<div id="aurora" aria-hidden="true"><i></i><i></i><i></i></div><canvas id="dotfield" aria-hidden="true"></canvas><div id="cglow" aria-hidden="true"></div><div id="grain" aria-hidden="true"></div><canvas id="confetti" aria-hidden="true"></canvas>');
/* ticker */
const hdr=document.querySelector('#console .hdr');hdr.insertAdjacentHTML('afterend','<div id="ticker" aria-hidden="true"><div class="run"></div></div>');
function fillTicker(){const S=window.__S&&window.__S();if(!S)return;const items=S.activity.slice(0,10).map(r=>`<span><em>●</em><b>${r.who}</b> · ${r.e}</span>`).join('');document.querySelector('#ticker .run').innerHTML=items+items}
/* dot field */
const dc=document.getElementById('dotfield'),dx=dc.getContext('2d');let mx=-999,my=-999,sx=-999,sy=-999;
function dsize(){dc.width=innerWidth*devicePixelRatio;dc.height=innerHeight*devicePixelRatio;dx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0)}dsize();addEventListener('resize',dsize);
addEventListener('pointermove',e=>{mx=e.clientX;my=e.clientY});
const cg=document.getElementById('cglow');
function loop(){if(on.cglow){sx+=(mx-sx)*.12;sy+=(my-sy)*.12;cg.style.transform=`translate(${sx}px,${sy}px)`}
 if(on.dots&&!document.hidden){const W=innerWidth,H=innerHeight,G=26,dark=html.classList.contains('dark');dx.clearRect(0,0,W,H);const t=performance.now()/1000;
  for(let y=G/2;y<H;y+=G)for(let x=G/2;x<W;x+=G){const ddx=x-mx,ddy=y-my,d=Math.sqrt(ddx*ddx+ddy*ddy),k=Math.max(0,1-d/170);const w=Math.sin(x*.012+t*.9)*Math.cos(y*.014+t*.7);
   const px=x+(d?ddx/d:0)*k*10,py=y+(d?ddy/d:0)*k*10;const a=(dark?.07:.08)+k*.55+w*.03;dx.fillStyle=k>0.02?`rgba(74,222,159,${a})`:(dark?`rgba(255,255,255,${a})`:`rgba(17,24,39,${a})`);dx.beginPath();dx.arc(px,py,1+k*1.6,0,6.283);dx.fill()}}
 requestAnimationFrame(loop)}
if(!reduce)requestAnimationFrame(loop);
/* magnetic nav + tilt */
addEventListener('pointermove',e=>{if(on.magnet){document.querySelectorAll('.tnav a').forEach(a=>{const r=a.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,ddx=e.clientX-cx,ddy=e.clientY-cy,d=Math.hypot(ddx,ddy);a.style.transform=d<110?`translate(${ddx*.18}px,${ddy*.25}px)`:''})}
 if(on.tilt){const c=e.target.closest&&e.target.closest('.card,.decide,.li');document.querySelectorAll('.tilted').forEach(x=>{if(x!==c){x.style.transform='';x.classList.remove('tilted')}});
  if(c&&!c.closest('.hero-l')){const r=c.getBoundingClientRect(),px=(e.clientX-r.left)/r.width-.5,py=(e.clientY-r.top)/r.height-.5;c.style.transform=`perspective(900px) rotateX(${(-py*5).toFixed(2)}deg) rotateY(${(px*6).toFixed(2)}deg) translateY(-2px)`;c.classList.add('tilted')}}});
/* ripple + confetti (capture, before re-render) */
document.addEventListener('pointerdown',e=>{const b=e.target.closest('.b,.chip');if(!b||!on.ripple)return;const r=b.getBoundingClientRect(),s=Math.max(r.width,r.height)*2.2,sp=document.createElement('span');sp.className='rip';sp.style.cssText=`width:${s}px;height:${s}px;left:${e.clientX-r.left-s/2}px;top:${e.clientY-r.top-s/2}px`;b.appendChild(sp);setTimeout(()=>sp.remove(),650)},true);
const cc=document.getElementById('confetti'),cx2=cc.getContext('2d');let parts=[];
function csize(){cc.width=innerWidth*devicePixelRatio;cc.height=innerHeight*devicePixelRatio;cx2.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0)}csize();addEventListener('resize',csize);
function confetti(x,y){const C=['#4ADE9F','#8B5CF6','#F5B851','#60A5FA','#F472B6','#FFFFFF'];for(let i=0;i<90;i++){const a=Math.random()*Math.PI*2,v=4+Math.random()*7;parts.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v-5,r:Math.random()*6.28,vr:(Math.random()-.5)*.4,c:C[i%C.length],w:5+Math.random()*5,h:3+Math.random()*4,life:0})}if(parts.length===90)requestAnimationFrame(cloop)}
function cloop(){cx2.clearRect(0,0,innerWidth,innerHeight);parts.forEach(p=>{p.vy+=.25;p.vx*=.985;p.x+=p.vx;p.y+=p.vy;p.r+=p.vr;p.life++;cx2.save();cx2.translate(p.x,p.y);cx2.rotate(p.r);cx2.globalAlpha=Math.max(0,1-p.life/110);cx2.fillStyle=p.c;cx2.fillRect(-p.w/2,-p.h/2,p.w,p.h);cx2.restore()});parts=parts.filter(p=>p.life<110&&p.y<innerHeight+40);if(parts.length)requestAnimationFrame(cloop);else cx2.clearRect(0,0,innerWidth,innerHeight)}
document.addEventListener('click',e=>{const b=e.target.closest('[data-act=approve],[data-sim=approve]');if(b&&on.confetti&&!reduce){const r=b.getBoundingClientRect();confetti(r.left+r.width/2,r.top+r.height/2)}},true);
window.addEventListener('fx:approve',e=>{if(on.confetti&&!reduce){const b=document.querySelector('[data-act=approve]');if(b){const r=b.getBoundingClientRect();confetti(r.left+r.width/2,r.top+r.height/2)}}});
/* text helpers */
function splitWords(el,base){if(!el||el.dataset.rv)return;el.dataset.rv=1;const txt=el.textContent;el.innerHTML=txt.split(/(\s+)/).map((w,i)=>/\s+/.test(w)?w:`<span class="rv-w" style="animation-delay:${(base+i*.035).toFixed(3)}s">${w}</span>`).join('')}
function countUp(el){const end=parseFloat(el.childNodes[0]&&el.childNodes[0].nodeValue);if(!isFinite(end))return;const node=el.childNodes[0],t0=performance.now(),D=1100;(function st(t){const k=Math.min(1,(t-t0)/D),e=1-Math.pow(1-k,3);node.nodeValue=Math.round(end*e);if(k<1)requestAnimationFrame(st)})(t0)}
function scramble(el){const fin=el.textContent;if(!/^[TS]-\d+$/.test(fin))return;const ch='ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';let f=0;const id=setInterval(()=>{f++;el.textContent=fin.split('').map((c,i)=>i<f/2?c:(c==='-'?'-':ch[Math.floor(Math.random()*ch.length)])).join('');if(f/2>=fin.length){clearInterval(id);el.textContent=fin}},35)}
/* negotiation packets */
function packets(){document.querySelectorAll('.nt').forEach(nt=>{if(nt.querySelector('.pk'))return;const fin=nt.querySelector('.fin');if(!fin)return;const x1=fin.style.left;const dts=[...nt.querySelectorAll('.dt')];if(!dts.length)return;
 const top=dts.filter(d=>parseFloat(d.style.top)<50),bot=dts.filter(d=>parseFloat(d.style.top)>50);[[top[0],'var(--acc)',0],[bot[0],'#C27A12',1.3]].forEach(([d,c,dl])=>{if(!d)return;const p=document.createElement('span');p.className='pk';p.style.cssText=`--x0:${d.style.left};--y0:${d.style.top};--x1:${x1};background:${c};box-shadow:0 0 10px ${c};animation-delay:${dl}s`;nt.appendChild(p)})})}
/* scroll reveal */
const io='IntersectionObserver' in window?new IntersectionObserver(es=>es.forEach(en=>{if(en.isIntersecting){en.target.classList.add('in');io.unobserve(en.target)}}),{threshold:.12}):null;
/* after each render */
window.FXafter=function(navd){fillTicker();const st=window.__stage&&window.__stage();if(st&&st.setFX&&!st._fx){st._fx=1;apply()}
 if(on.packets)packets();
 if(!navd||reduce)return;const main=document.getElementById('main');
 if(on.reveal){const h=main.querySelector('h1');if(h){if(on.gradtext)h.animate([{opacity:0,filter:'blur(8px)',transform:'translateY(10px)'},{opacity:1,filter:'blur(0)',transform:'none'}],{duration:700,easing:'cubic-bezier(.22,1,.36,1)'});else splitWords(h,.05)}splitWords(main.querySelector('.dtitle'),.25)}
 if(on.count)main.querySelectorAll('.stat .n').forEach(countUp);
 if(on.scramble)main.querySelectorAll('a').forEach(a=>scramble(a));
 if(on.stagger){[...main.querySelectorAll('.hero-l,.hero-r>*,.card,.decide,.li,.tbl,.chips,.tabs,.split2>.list>*')].slice(0,24).forEach((el,i)=>{el.classList.remove('stg');void el.offsetWidth;el.classList.add('stg');el.style.animationDelay=(i*.06).toFixed(2)+'s'})}
 if(on.rows)main.querySelectorAll('tbody tr').forEach((tr,i)=>{tr.classList.add('rowin');tr.style.animationDelay=(.2+i*.05).toFixed(2)+'s'});
 if(on.pageblur)main.animate([{filter:'blur(6px)'},{filter:'blur(0)'}],{duration:450,easing:'ease-out'});
 if(on.scrollrev&&io)[...main.children].slice(1).forEach(sec=>{const r=sec.getBoundingClientRect();if(r.top>innerHeight*.9){sec.classList.add('srv');io.observe(sec)}})};
/* panel */
document.body.insertAdjacentHTML('beforeend',`<button id="fxbtn" type="button" aria-expanded="false" aria-controls="fxp">FX · ${ALL.length} effects</button><div id="fxp" role="dialog" aria-label="Effects"><div class="top"><b>Effects 动效开关</b><span><button type="button" data-all="1">All on</button> <button type="button" data-all="0">All off</button></span></div>${LIST.map(g=>`<h4>${g[0]}</h4>${g[1].map(([k,n,d])=>`<label><input type="checkbox" data-fx="${k}" ${on[k]?'checked':''}><span>${n}<small>${d}</small></span></label>`).join('')}`).join('')}</div>`);
const fxp=document.getElementById('fxp'),fxb=document.getElementById('fxbtn');
fxb.addEventListener('click',()=>{const o=fxp.classList.toggle('on');fxb.setAttribute('aria-expanded',String(o))});
fxp.addEventListener('change',e=>{const k=e.target.dataset.fx;if(!k)return;on[k]=e.target.checked;apply();if(k==='packets'&&!on[k])document.querySelectorAll('.pk').forEach(p=>p.remove());if(k==='packets'&&on[k])packets()});
fxp.addEventListener('click',e=>{const a=e.target.dataset.all;if(a==null)return;ALL.forEach(k=>on[k]=a==='1');fxp.querySelectorAll('input').forEach(i=>i.checked=a==='1');apply();if(a==='1')packets()});
new MutationObserver(()=>{const st=window.__stage&&window.__stage();if(st&&st.setFX)st.setFX('fire',on.fire&&html.classList.contains('dark'))}).observe(html,{attributes:true,attributeFilter:['class']});
apply();
})();
