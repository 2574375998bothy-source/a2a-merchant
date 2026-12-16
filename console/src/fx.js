let __dot='74,222,159',__dotAt=0;function dotRGB(){const n=performance.now();if(n-__dotAt>800){__dotAt=n;const v=getComputedStyle(document.documentElement).getPropertyValue('--dot').trim();if(v)__dot=v}return __dot}
(function(){
const LIST=[
 ['Background 背景',[['aurora','Aurora 流动极光','背景里三团彩色光慢慢漂移'],['dots','Dot field 点阵涟漪','点阵网格，鼠标附近的点会亮起并被推开'],['cglow','Cursor glow 光标光晕','一团柔光跟着鼠标走'],['grain','Film grain 胶片颗粒','整页叠一层轻微的颗粒噪点']]],
 ['Header 顶栏',[['badgeglow','Badge pulse 角标呼吸','待审批数字角标呼吸发光']]],
 ['Text 文字',[['reveal','Headline reveal 标题逐词浮现','切页时标题一个词一个词模糊浮现'],['count','Count-up 数字滚动','统计数字从 0 滚动到当前值'],['scramble','Scramble IDs 编号解码','T-4104 这类编号先乱码再解出'],['gradtext','Gradient sweep 渐变流光字','大标题上有流动的渐变光']]],
 ['Cards 卡片',[['stagger','Staggered entrance 依次入场','切页时卡片一张张错开进入'],['tilt','3D tilt 悬停倾斜','鼠标在卡片上时卡片跟着轻微倾斜'],['spot','Spotlight 聚光','卡片上一圈柔光跟着鼠标'],['shine','Shine sweep 扫光','鼠标移入卡片时一道光扫过'],['trail','Border trail 流光边框','决策卡边框有光一直绕行']]],
 ['Buttons 按钮',[['ripple','Ripple 点击涟漪','点击按钮时从点击处扩散一圈波纹'],['shimmer','Shimmer 按钮反光','主按钮上每隔几秒扫过反光']]],
 ['Data 数据',[['sparkdraw','Sparkline draw 趋势线绘制','小趋势线从左往右画出来'],['packets','Negotiation packets 谈判信号','谈判轨道上双方的光点向成交点汇合'],['rows','Row cascade 表格逐行','表格每一行依次滑入']]],
 ['3D scene 3D 场景',[['idle','Idle sway 自动轻摆','模型自己缓慢转动'],['fire','Fireflies 萤火光点','夜间模式下场景里飘着暖色光点']]],
 ['Page 页面',[['pageblur','Blur transition 模糊转场','切页滑入时带一点模糊'],['scrollrev','Scroll reveal 滚动显现','往下滚时下面的区块淡入']]]];
const ALL=LIST.flatMap(g=>g[1].map(x=>x[0]));
let on={};ALL.forEach(k=>on[k]=true);try{const sv=JSON.parse(sessionStorage.getItem('fx2')||'null');if(sv)Object.assign(on,sv)}catch(e){}
const html=document.documentElement;const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
function apply(){ALL.forEach(k=>html.classList.toggle('fx-'+k,!!on[k]));try{sessionStorage.setItem('fx2',JSON.stringify(on))}catch(e){}
 const st=window.__stage&&window.__stage();if(st&&st.setFX){st.setFX('idle',on.idle);st.setFX('fire',on.fire&&html.classList.contains('dark'));st.setFX('burst',false)}
 document.getElementById('dotfield').style.display=on.dots?'block':'none';document.getElementById('cglow').style.display=on.cglow?'block':'none';}
/* ---------- style ---------- */
const css=`
#aurora{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;display:none}
html.fx-aurora #aurora{display:block}
#aurora i{position:absolute;width:52vmax;height:52vmax;border-radius:50%;opacity:.22;animation:drift 26s ease-in-out infinite alternate;will-change:transform;-webkit-mask:radial-gradient(closest-side,#000 0,rgba(0,0,0,.55) 45%,transparent 100%);mask:radial-gradient(closest-side,#000 0,rgba(0,0,0,.55) 45%,transparent 100%)}
#aurora i:nth-child(1){background:#4ADE9F;left:-15vmax;top:-20vmax}
#aurora i:nth-child(2){background:#8B5CF6;right:-18vmax;top:-10vmax;animation-duration:32s;animation-delay:-8s}
#aurora i:nth-child(3){background:#F59E0B;left:30vmax;bottom:-30vmax;opacity:.12;animation-duration:38s;animation-delay:-14s}
html:not(.dark) #aurora i{opacity:.10}
@keyframes drift{0%{transform:translate(0,0) scale(1)}50%{transform:translate(8vmax,6vmax) scale(1.15)}100%{transform:translate(-6vmax,10vmax) scale(.95)}}
#dotfield{position:fixed;inset:0;z-index:-1;pointer-events:none}
#cglow{position:fixed;left:0;top:0;width:900px;height:900px;margin:-450px 0 0 -450px;border-radius:50%;pointer-events:none;z-index:0;opacity:0;transition:opacity .9s ease;background:radial-gradient(closest-side,rgba(74,222,159,.075),rgba(110,140,240,.045) 45%,rgba(139,92,246,.02) 70%,transparent);will-change:transform}
#cglow.on{opacity:1}
html:not(.dark) #cglow{background:radial-gradient(closest-side,rgba(31,140,96,.06),rgba(120,110,230,.03) 55%,transparent)}
#grain{position:fixed;inset:-50%;z-index:70;pointer-events:none;display:none;opacity:.06;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");animation:grain 1s steps(6) infinite;will-change:transform}
html.fx-grain #grain{display:block}
@keyframes grain{0%{transform:translate(0,0)}20%{transform:translate(-3%,2%)}40%{transform:translate(2%,-3%)}60%{transform:translate(-2%,-1%)}80%{transform:translate(3%,3%)}100%{transform:translate(0,0)}}

html.fx-badgeglow .badge{animation:bglow 2.2s ease-in-out infinite}
@keyframes bglow{0%,100%{box-shadow:0 0 0 0 rgba(74,222,159,.0)}50%{box-shadow:0 0 0 6px rgba(74,222,159,.25),0 0 18px rgba(74,222,159,.6)}}
.tnav a{transition:color .35s,transform .25s cubic-bezier(.22,1,.36,1)}
.rv-w{display:inline-block;animation:rvw .7s cubic-bezier(.22,1,.36,1) backwards}
@keyframes rvw{from{opacity:0;filter:blur(8px);transform:translateY(10px)}}
html.fx-gradtext h1,html.fx-gradtext .dtitle.big{background:linear-gradient(100deg,var(--ink) 0%,var(--ink) 35%,#4ADE9F 48%,#8B5CF6 55%,var(--ink) 68%,var(--ink) 100%)!important;background-size:250% 100%!important;-webkit-background-clip:text!important;background-clip:text!important;color:transparent!important;animation:gsw 6s ease-in-out infinite}
html.fx-gradtext h1 .rv-w{-webkit-text-fill-color:transparent}
@keyframes gsw{0%{background-position:100% 0}60%,100%{background-position:0 0}}
.stg{animation:stg .55s cubic-bezier(.16,1,.3,1) backwards}
@keyframes stg{from{opacity:0;transform:translateX(var(--dx,0px)) scale(.985);filter:blur(6px)}60%{filter:blur(0)}}
html.fx-tilt .card,html.fx-tilt .decide,html.fx-tilt .li{transition:transform .25s ease-out;transform-style:preserve-3d}
html:not(.fx-spot) .spot::before{display:none}
html.fx-shine .card::after,html.fx-shine .decide::after,html.fx-shine .li::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;opacity:0;background:linear-gradient(115deg,transparent 0%,transparent 38%,rgba(255,255,255,.035) 44%,rgba(255,255,255,.075) 50%,rgba(255,255,255,.035) 56%,transparent 62%,transparent 100%);background-size:280% 100%;background-position:120% 0;transition:opacity .5s ease}
html:not(.dark).fx-shine .card::after,html:not(.dark).fx-shine .decide::after,html:not(.dark).fx-shine .li::after{background-image:linear-gradient(115deg,transparent 0%,transparent 38%,rgba(255,255,255,.35) 44%,rgba(255,255,255,.6) 50%,rgba(255,255,255,.35) 56%,transparent 62%,transparent 100%)}
html.fx-shine .card:hover::after,html.fx-shine .decide:hover::after,html.fx-shine .li:hover::after{opacity:1;animation:shn 1.6s cubic-bezier(.33,0,.15,1) forwards}
@keyframes shn{from{background-position:120% 0}to{background-position:-20% 0}}
.li{position:relative}
html:not(.fx-trail).dark .decide.big{animation:none;background:linear-gradient(var(--s1),var(--s1)) padding-box,linear-gradient(rgba(74,222,159,.5),rgba(74,222,159,.5)) border-box}
html:not(.fx-shimmer) .b.p::after{display:none}
.b,.chip{position:relative;overflow:hidden}
.rip{position:absolute;border-radius:50%;pointer-events:none;transform:scale(0);background:currentColor;opacity:.25;animation:rip .6s ease-out forwards}
@keyframes rip{to{transform:scale(1);opacity:0}}
html.fx-sparkdraw .srow polyline{stroke-dasharray:1;stroke-dashoffset:1;animation:sdraw 1.4s cubic-bezier(.65,0,.35,1) .3s forwards}
@keyframes sdraw{to{stroke-dashoffset:0}}
.nt .pk{position:absolute;width:9px;height:9px;border-radius:50%;transform:translate(-50%,-50%);z-index:1;opacity:0;display:none}
html.fx-packets .nt .pk{display:block;animation:pk 2.6s cubic-bezier(.65,0,.35,1) infinite}
@keyframes pk{0%{left:var(--x0);top:var(--y0);opacity:0}15%{opacity:1}75%{left:var(--x1);top:50%;opacity:1}100%{left:var(--x1);top:50%;opacity:0}}
.rowin{animation:rowin2 .5s cubic-bezier(.22,1,.36,1) backwards}
@keyframes rowin2{from{opacity:0;transform:translateX(-14px)}}
.srv{opacity:0;transform:translateY(30px);transition:opacity .8s,transform .8s cubic-bezier(.22,1,.36,1)}.srv.in{opacity:1;transform:none}
/* panel */
#fxbtn{display:none!important;position:fixed;left:16px;bottom:16px;z-index:90;border:0;border-radius:999px;padding:10px 16px;font:600 13px Inter,system-ui,sans-serif;background:linear-gradient(135deg,#4ADE9F,#8B5CF6);color:#0B0A10;box-shadow:0 8px 24px rgba(0,0,0,.3);cursor:pointer}
#fxp{position:fixed;left:16px;bottom:64px;z-index:90;width:360px;max-height:70vh;overflow:auto;background:rgba(18,15,24,.96);color:#EDEBF3;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:14px 16px;font:14px/1.4 Inter,system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.5);display:none}
#fxp.on{display:block}#fxp h4{margin:12px 0 6px;font-size:12px;letter-spacing:.06em;color:#9C97AB;font-weight:600}
#fxp label{display:flex;gap:10px;align-items:flex-start;padding:5px 0;cursor:pointer}#fxp label input{margin-top:3px;accent-color:#4ADE9F}
#fxp label small{display:block;color:#9C97AB;font-size:12px}
#fxp .top{display:flex;gap:8px;align-items:center;justify-content:space-between}#fxp .top button{border:1px solid rgba(255,255,255,.16);background:transparent;color:#EDEBF3;border-radius:8px;padding:4px 10px;font:600 12px Inter,sans-serif;cursor:pointer}
@media (prefers-reduced-motion:reduce){#aurora i,#grain{animation:none}}
`;
const st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
document.body.insertAdjacentHTML('afterbegin','<div id="aurora" aria-hidden="true"><i></i><i></i><i></i></div><canvas id="dotfield" aria-hidden="true"></canvas><div id="cglow" aria-hidden="true"></div><div id="grain" aria-hidden="true"></div>');
/* dot field */
const dc=document.getElementById('dotfield'),dx=dc.getContext('2d');let mx=-999,my=-999,sx=-999,sy=-999;
const dpr=Math.min(devicePixelRatio||1,1.25);function dsize(){dc.width=innerWidth*dpr;dc.height=innerHeight*dpr;dc.style.width=innerWidth+'px';dc.style.height=innerHeight+'px';dx.setTransform(dpr,0,0,dpr,0,0)}dsize();addEventListener('resize',dsize);
addEventListener('pointermove',e=>{mx=e.clientX;my=e.clientY});
const cg=document.getElementById('cglow');
let lastMove=0;addEventListener('pointermove',()=>{lastMove=performance.now()});
let dLast=0;function loop(now){if(document.hidden){requestAnimationFrame(loop);return}const moving=now-lastMove<1500;if(on.cglow&&(moving||cg.classList.contains('on'))){if(sx<-900){sx=mx;sy=my}sx+=(mx-sx)*.06;sy+=(my-sy)*.06;cg.style.transform=`translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`;cg.classList.toggle('on',performance.now()-lastMove<2200&&mx>0)}
 if(on.dots&&now-dLast>(moving?33:120)){dLast=now;const W=innerWidth,H=innerHeight,G=26,dark=html.classList.contains('dark');dx.clearRect(0,0,W,H);const t=performance.now()/1000;
  for(let y=G/2;y<H;y+=G)for(let x=G/2;x<W;x+=G){const ddx=x-mx,ddy=y-my,d=Math.sqrt(ddx*ddx+ddy*ddy),k=Math.max(0,1-d/170);const w=Math.sin(x*.012+t*.9)*Math.cos(y*.014+t*.7);
   const px=x+(d?ddx/d:0)*k*10,py=y+(d?ddy/d:0)*k*10;const a=(dark?.07:.08)+k*.55+w*.03;dx.fillStyle=k>0.02?`rgba(${dotRGB()},${a})`:(dark?`rgba(255,255,255,${a})`:`rgba(17,24,39,${a})`);dx.beginPath();dx.arc(px,py,1+k*1.6,0,6.283);dx.fill()}}
 requestAnimationFrame(loop)}
if(!reduce)requestAnimationFrame(loop);
/* tilt */
addEventListener('pointermove',e=>{if(on.tilt){const c=e.target.closest&&e.target.closest('.card,.decide,.li');document.querySelectorAll('.tilted').forEach(x=>{if(x!==c){x.style.transform='';x.classList.remove('tilted')}});
  if(c&&!c.closest('.hero-l')){const r=c.getBoundingClientRect(),px=(e.clientX-r.left)/r.width-.5,py=(e.clientY-r.top)/r.height-.5;c.style.transform=`perspective(900px) rotateX(${(-py*5).toFixed(2)}deg) rotateY(${(px*6).toFixed(2)}deg) translateY(-2px)`;c.classList.add('tilted')}}});
/* ripple + confetti (capture, before re-render) */
document.addEventListener('pointerdown',e=>{const b=e.target.closest('.b,.chip');if(!b||!on.ripple)return;const r=b.getBoundingClientRect(),s=Math.max(r.width,r.height)*2.2,sp=document.createElement('span');sp.className='rip';sp.style.cssText=`width:${s}px;height:${s}px;left:${e.clientX-r.left-s/2}px;top:${e.clientY-r.top-s/2}px`;b.appendChild(sp);setTimeout(()=>sp.remove(),650)},true);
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
window.FXafter=function(navd){const st=window.__stage&&window.__stage();if(st&&st.setFX&&!st._fx){st._fx=1;apply()}
 if(on.packets)packets();
 if(!navd||reduce)return;const main=document.getElementById('main');
 if(on.reveal){const h=main.querySelector('h1');if(h){if(on.gradtext)h.animate([{opacity:0,filter:'blur(8px)',transform:'translateY(10px)'},{opacity:1,filter:'blur(0)',transform:'none'}],{duration:700,easing:'cubic-bezier(.22,1,.36,1)'});else splitWords(h,.05)}splitWords(main.querySelector('.dtitle'),.25)}
 if(on.count)main.querySelectorAll('.stat .n').forEach(countUp);
 if(on.scramble)main.querySelectorAll('a').forEach(a=>scramble(a));
 if(on.stagger){const mid=innerWidth/2;[...main.querySelectorAll('.hero-l,.hero-r>*,.card,.decide,.li,.tbl,.chips,.tabs,.split2>.list>*,.fb')].slice(0,26).forEach((el,i)=>{const r=el.getBoundingClientRect();const c=r.left+r.width/2;const dx=Math.abs(c-mid)<r.width*.15?(i%2?48:-48):(c<mid?-64:64);el.style.setProperty('--dx',dx+'px');el.classList.remove('stg');void el.offsetWidth;el.classList.add('stg');el.style.animationDelay=(i*.045).toFixed(3)+'s'})}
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
