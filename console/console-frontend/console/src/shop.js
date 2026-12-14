window.ShopScene=function(host,opts){
const T=THREE;opts=opts||{};
const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;
const scene=new T.Scene();
const cam=new T.PerspectiveCamera(27,1,0.1,200);cam.position.set(16.5,8.8,22.5);cam.lookAt(.6,1.7,0);
const hemi=new T.HemisphereLight(0xfff6e8,0xb9c4cc,1.15);scene.add(hemi);
const sun=new T.DirectionalLight(0xfff1dc,2.1);sun.position.set(9,16,7);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
Object.assign(sun.shadow.camera,{left:-11,right:11,top:11,bottom:-11,near:1,far:50});sun.shadow.bias=-0.0004;sun.shadow.radius=4;scene.add(sun);
const fill=new T.DirectionalLight(0xdfe9ff,0.45);fill.position.set(-10,6,-4);scene.add(fill);
const root=new T.Group();scene.add(root);
const M={};const mat=(c,o)=>{const k=c+JSON.stringify(o||{});return M[k]||(M[k]=new T.MeshStandardMaterial(Object.assign({color:c,roughness:.82,metalness:0},o||{})))};
function box(w,h,d,c,x,y,z,o,parent){const m=new T.Mesh(new T.BoxGeometry(w,h,d),typeof c==='object'?c:mat(c,o));m.position.set(x,y+h/2,z);m.castShadow=true;m.receiveShadow=true;(parent||root).add(m);return m}
function cyl(rt,rb,h,c,x,y,z,seg,parent){const m=new T.Mesh(new T.CylinderGeometry(rt,rb,h,seg||20),mat(c));m.position.set(x,y+h/2,z);m.castShadow=true;m.receiveShadow=true;(parent||root).add(m);return m}
function ball(r,c,x,y,z,parent){const m=new T.Mesh(new T.SphereGeometry(r,16,12),mat(c,{roughness:.6}));m.position.set(x,y,z);m.castShadow=true;(parent||root).add(m);return m}
/* ground: diorama base */
const shm=new T.ShadowMaterial({opacity:.16});const sh=new T.Mesh(new T.PlaneGeometry(60,60),shm);sh.rotation.x=-Math.PI/2;sh.position.y=-.01;sh.receiveShadow=true;scene.add(sh);
box(15,.5,12,'#E7E1D6',0,-.5,0);
box(15,.06,3.2,'#CFC8BC',0,0,4.4); // road strip front
for(let i=-6;i<=6;i+=2)box(1,.02,.18,'#F7F3EC',i,.06,4.4);
box(15,.14,2.2,'#EEE9E0',0,0,1.9); // sidewalk
box(15,.16,.12,'#D8D1C4',0,0,2.94);
/* building */
const W=7,D=5.4,G=3.2,U=2.7,bx=-1,bz=-1.4;
box(W,G,D,'#2F5D50',bx,.14,bz); // ground floor facade colour
box(W+.2,.25,D+.2,'#E9E1D2',bx,G+.14,bz);
box(W,U,D,'#F1E9DA',bx,G+.39,bz); // upper
box(W+.3,.35,D+.3,'#E2D8C6',bx,G+U+.39,bz); // parapet base
box(W+.3,.5,.18,'#E9E1D2',bx,G+U+.74,bz+D/2+.06);box(W+.3,.5,.18,'#E9E1D2',bx,G+U+.74,bz-D/2-.06);
box(.18,.5,D+.3,'#E9E1D2',bx-W/2-.06,G+U+.74,bz);box(.18,.5,D+.3,'#E9E1D2',bx+W/2+.06,G+U+.74,bz);
/* roof items */
cyl(.55,.55,1.1,'#A9B4BB',bx-1.8,G+U+.74,bz-1.2);cyl(.58,.58,.12,'#8E9AA2',bx-1.8,G+U+1.84,bz-1.2);
box(1.1,.7,.8,'#D5D9DC',bx+1.6,G+U+.74,bz-1.4);box(.9,.05,.6,'#9AA4AB',bx+1.6,G+U+1.44,bz-1.4);
/* front windows ground floor */
const fz=bz+D/2+.01;
const glass=new T.MeshStandardMaterial({color:'#DDEBF2',roughness:.1,metalness:.1,transparent:true,opacity:.28});
function shopWindow(x,w){box(w-.2,1.8,.04,'#E9E3D6',x,.66,fz+.01);
 const cols=['#E8754F','#F2C14E','#6BA368','#4F7CAC','#D9534F','#F4EFE6'];
 for(let r=0;r<3;r++){box(w-.3,.04,.12,'#B89B76',x,.82+r*.56,fz+.05);
  for(let k=0;k<Math.floor((w-.4)/.27);k++)box(.2,.26+((k+r)%3)*.07,.08,cols[(k*5+r*2)%cols.length],x-(w-.5)/2+.12+k*.27,.86+r*.56,fz+.06)}
 const g=box(w-.2,1.8,.02,glass,x,.66,fz+.16);g.castShadow=false;
 box(w,.1,.2,'#F4EFE6',x,.56,fz+.08);box(w,.1,.2,'#F4EFE6',x,2.46,fz+.08);box(.1,1.9,.2,'#F4EFE6',x-w/2+.05,.56,fz+.08);box(.1,1.9,.2,'#F4EFE6',x+w/2-.05,.56,fz+.08);box(.06,1.8,.12,'#F4EFE6',x,.66,fz+.1)}
shopWindow(bx-2.0,2.3);shopWindow(bx+2.15,2.0);
// door
box(1.1,2.45,.08,'#F4EFE6',bx+.45,.14,fz);box(.86,2.25,.05,glass,bx+.45,.18,fz+.05).castShadow=false;box(.06,.4,.06,'#C9A24A',bx+.78,1.25,fz+.1);
box(W,.32,.1,'#24493F',bx,.14,fz+.02); // kick plate
/* sign board */
const cv=document.createElement('canvas');cv.width=1024;cv.height=160;const cx=cv.getContext('2d');cx.fillStyle='#24493F';cx.fillRect(0,0,1024,160);cx.fillStyle='#F6EBD3';cx.font='700 92px Inter,Helvetica,Arial,sans-serif';cx.textAlign='center';cx.textBaseline='middle';cx.letterSpacing='18px';cx.fillText('G R O C E R Y',512,86);
const tex=new T.CanvasTexture(cv);tex.colorSpace=T.SRGBColorSpace;
const sign=new T.Mesh(new T.BoxGeometry(5.2,.8,.14),[mat('#24493F'),mat('#24493F'),mat('#24493F'),mat('#24493F'),new T.MeshStandardMaterial({map:tex,roughness:.7}),mat('#24493F')]);sign.position.set(bx,2.95,fz+.1);sign.castShadow=true;root.add(sign);
/* awning: striped slanted */
const aw=new T.Group();aw.position.set(bx,2.62,fz+.12);root.add(aw);const n=14,aww=W-.1;
for(let i=0;i<n;i++){const s=new T.Mesh(new T.BoxGeometry(aww/n,.05,1.25),mat(i%2?'#F6F1E6':'#2F7A5F'));s.position.set(-aww/2+aww/n*(i+.5),0,.62);s.castShadow=true;aw.add(s);
 const fl=new T.Mesh(new T.CylinderGeometry(aww/n/2,aww/n/2,.05,12,1,false,0,Math.PI),mat(i%2?'#F6F1E6':'#2F7A5F'));fl.rotation.z=Math.PI/2;fl.rotation.y=Math.PI/2;fl.position.set(-aww/2+aww/n*(i+.5),-.02,1.25);aw.add(fl)}
aw.rotation.x=.32;
/* upper windows */
function upWin(x,z,rotY){const g=new T.Group();g.position.set(x,G+.39,z);g.rotation.y=rotY||0;root.add(g);
 box(1.2,1.5,.08,'#FFFFFF',0,.55,0,null,g);box(1.0,1.3,.06,'#9FBFCD',0,.65,.03,{roughness:.2},g);box(.05,1.3,.08,'#FFFFFF',0,.65,.05,null,g);
 box(1.3,.12,.24,'#E2D8C6',0,.45,.12,null,g);box(1.2,.22,.3,'#7A5A3E',0,.2,.22,null,g);
 [-.42,-.14,.14,.42].forEach((dx,i)=>ball(.12,i%2?'#E25B4A':'#F2C14E',dx,.5,.24,g))}
upWin(bx-2.2,fz);upWin(bx,fz);upWin(bx+2.2,fz);
upWin(bx+W/2+.01,bz+1.2,Math.PI/2);upWin(bx+W/2+.01,bz-1.2,Math.PI/2);
// side ground floor wall window (right side)
box(.08,1.5,2.4,'#F4EFE6',bx+W/2+.01,.8,bz+.6);box(.05,1.3,2.2,'#CFE3EC',bx+W/2+.05,.9,bz+.6,{transparent:true,opacity:.6,roughness:.15});
/* produce stand outside */
box(3.6,.5,.9,'#B3855A',bx-1.6,.14,fz+.75);
[[bx-2.75,'#F08A24'],[bx-1.6,'#D94436'],[bx-.45,'#8DB646']].forEach(([x,c])=>{box(1.0,.42,.7,'#C99A68',x,.64,fz+.75);for(let i=0;i<4;i++)for(let j=0;j<3;j++)ball(.12,c,x-.36+i*.24,1.16,fz+.53+j*.22)});
// chalkboard
const cb=new T.Group();cb.position.set(bx+1.55,.14,fz+1.0);cb.rotation.y=-.25;root.add(cb);box(.7,1.0,.06,'#3B3F3C',0,.1,0,null,cb);box(.06,1.1,.06,'#8A6A4A',-.33,0,-.03,null,cb);box(.06,1.1,.06,'#8A6A4A',.33,0,-.03,null,cb);
// plants
function pot(x,z,s){cyl(.28*s,.22*s,.45*s,'#C9714E',x,.14,z);ball(.42*s,'#6FA35B',x,.14+.45*s+.32*s,z);ball(.3*s,'#7DB368',x+.18*s,.14+.45*s+.55*s,z+.1)}
pot(bx+2.7,fz+.85,1);pot(bx-3.25,fz+.4,.8);
// tree
cyl(.12,.16,1.9,'#8A6A4A',bx+5.0,.14,-1.2);ball(1.05,'#6FA35B',bx+5.0,2.6,-1.2);ball(.75,'#7DB368',bx+5.55,2.2,-1.6);ball(.7,'#5E9150',bx+4.5,2.3,-.8);
// lamp
cyl(.05,.07,3.2,'#2B2E30',bx-4.2,.14,2.6,10);box(.34,.4,.34,'#2B2E30',bx-4.2,3.3,2.6);box(.26,.3,.26,'#FFE7A8',bx-4.2,3.35,2.6,{emissive:'#FFD780',emissiveIntensity:.6});
// bench
box(1.4,.08,.4,'#8A6A4A',bx-4.6,.6,1.3);box(.08,.46,.36,'#2B2E30',bx-5.2,.14,1.3);box(.08,.46,.36,'#2B2E30',bx-4.0,.14,1.3);
/* delivery van */
const van=new T.Group();van.position.set(5.9,.06,4.6);root.add(van);
box(2.6,1.35,1.3,'#F7F7F5',0,.32,0,null,van);box(.9,.95,1.26,'#F7F7F5',1.65,.32,0,null,van);box(.05,.5,1.0,'#9FBFCD',2.11,.72,0,{roughness:.2},van);
box(2.62,.22,1.32,'#2F7A5F',0,.7,0,null,van);
[[-.8,.66],[-.8,-.66],[1.4,.66],[1.4,-.66]].forEach(([x,z])=>{const w=new T.Mesh(new T.CylinderGeometry(.26,.26,.2,18),mat('#2B2E30'));w.rotation.x=Math.PI/2;w.position.set(x,.3,z);w.castShadow=true;van.add(w)});
/* anchors for pinned labels */
const anchors={van:new T.Vector3(5.9,1.9,4.6),'h:stock':new T.Vector3(bx-2.75,1.35,fz+.75),'h:chiller':new T.Vector3(bx+3.6,1.9,bz+.6),'h:sign':new T.Vector3(bx-1.2,3.45,fz+.2),'h:till':new T.Vector3(bx+.45,2.1,fz+.1)};
/* live agent traffic */
const door=new T.Vector3(bx+.45,1.3,fz+.55);
const bubbles=[];const waiting={};
const bGeo=new T.SphereGeometry(.27,20,14),ringGeo=new T.TorusGeometry(.44,.045,8,32);
const MC={mcp:'#7C93A8',a2a:'#1F6F54',ok:'#16A34A',no:'#C2412D'};
function bez(a,b,c,t,out){const u=1-t;return out.set(u*u*a.x+2*u*t*b.x+t*t*c.x,u*u*a.y+2*u*t*b.y+t*t*c.y,u*u*a.z+2*u*t*b.z+t*t*c.z)}
function mk(kind){const g=new T.Group();const m=new T.Mesh(bGeo,new T.MeshStandardMaterial({color:MC[kind],emissive:MC[kind],emissiveIntensity:.35,roughness:.4}));m.castShadow=true;g.add(m);
 if(kind==='a2a'){const r=new T.Mesh(ringGeo,new T.MeshBasicMaterial({color:MC.a2a,transparent:true,opacity:.55}));r.rotation.x=Math.PI/2;g.add(r);g.userData.ring=r}
 g.userData.mesh=m;root.add(g);return g}
function startPt(side){return new T.Vector3(side<0?-7.2:7.2,.5,4.4+(Math.random()-.5)*.8)}
function spawnMCP(){const side=Math.random()<.5?-1:1,g=mk('mcp'),a=startPt(side),c=door.clone(),b=a.clone().lerp(c,.5);b.y=3.2;g.scale.setScalar(.85);
 bubbles.push({g,a,b,c,t:0,dur:1.1,phase:'in',kind:'mcp'})}
const slots=[[-4.4,4.2],[-.7,5.3],[3.0,4.2],[1.2,6.2]];
function slotPos(k){const s=slots[k%slots.length];return new T.Vector3(bx+s[0],s[1],fz+1.15)}
function setWaiting(ids,instant){const keep={};ids.forEach((id,k)=>{keep[id]=1;if(!waiting[id]){const g=mk('a2a'),side=k%2?1:-1,a=startPt(side),c=slotPos(k),b=a.clone().lerp(c,.5);b.y=5;const o={g,a,b,c,t:instant||reduce?1:0,dur:1.6,phase:'park',kind:'a2a',id};if(o.t>=1)g.position.copy(c);waiting[id]=o;bubbles.push(o);anchors['w:'+id]=new T.Vector3()}else{const o=waiting[id];o.c=slotPos(k)}});
 for(const id in waiting)if(!keep[id])release(id,'ok')}
function release(id,res){const o=waiting[id];if(!o)return;if(fxBurst)burst(o.g.position.clone(),res==='no'?'#FF7A70':'#4ADE9F');delete waiting[id];delete anchors['w:'+id];const col=MC[res]||MC.ok;o.g.userData.mesh.material.color.set(col);o.g.userData.mesh.material.emissive.set(col);if(o.g.userData.ring)o.g.userData.ring.material.color.set(col);
 o.a=o.g.position.clone();o.c=startPt(Math.random()<.5?-1:1);o.c.y=.5;o.b=o.a.clone().lerp(o.c,.5);o.b.y=5.2;o.t=0;o.dur=1.4;o.phase='out'}
let fxBurst=false;let ambient=null;function setAmbient(on){if(on&&!ambient)ambient=setInterval(()=>{if(el.isConnected&&!document.hidden){spawnMCP();opts.onMCP&&opts.onMCP()}},2300);if(!on&&ambient){clearInterval(ambient);ambient=null}}
/* interaction */
let rotY=-.12,tgt=-.12,drag=null;root.rotation.y=rotY;
const el=renderer.domElement;el.style.display='block';el.style.width='100%';el.style.height='100%';el.style.cursor='grab';el.style.touchAction='pan-y';
let tgtE=null,curE=null,lastDrag=0;el.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,r:tgt,e:tgtE};el.style.cursor='grabbing';el.setPointerCapture(e.pointerId)});
el.addEventListener('pointermove',e=>{if(drag){tgt=drag.r+(e.clientX-drag.x)*.008;tgtE=Math.max(.1,Math.min(1.25,drag.e+(e.clientY-drag.y)*.005));lastDrag=performance.now()}});
el.addEventListener('pointerup',()=>{drag=null;lastDrag=performance.now();el.style.cursor='grab'});
el.addEventListener('dblclick',()=>{tgt=-.12+Math.round((rotY+.12)/(Math.PI*2))*Math.PI*2;tgtE=E0});
host.appendChild(el);
let vanState=0,vanT=0;const reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
function sendVan(){if(vanState)return;vanState=1;vanT=0}
const base=new T.Vector3(16.5,8.8,22.5),look=new T.Vector3(.6,1.7,0);const OFF=base.clone().sub(look),R0=OFF.length(),E0=Math.asin(OFF.y/R0),AZ=Math.atan2(OFF.x,OFF.z);tgtE=E0;curE=E0;let camK=1;
function placeCam(){const r=R0*camK;cam.position.set(look.x+r*Math.cos(curE)*Math.sin(AZ),look.y+r*Math.sin(curE),look.z+r*Math.cos(curE)*Math.cos(AZ));cam.lookAt(look)}
function resize(){const r=host.getBoundingClientRect();if(!r.width)return;renderer.setSize(r.width,r.height,false);cam.aspect=r.width/r.height;camK=Math.max(1,1.5/cam.aspect);placeCam();cam.updateProjectionMatrix()}
new ResizeObserver(resize).observe(host);resize();
const v=new T.Vector3();let last=performance.now();
function frame(t){const dt=Math.min(.05,(t-last)/1000);last=t;
 fxFrame(dt,t/1000);focusFrame(t/1000);rotY+=(tgt-rotY)*.12;root.rotation.y=rotY;if(Math.abs(tgtE-curE)>.0005){curE+=(tgtE-curE)*.12;placeCam()}
 if(vanState===1){vanT+=dt;van.position.x=5.9+(reduce?20:vanT*vanT*7);if(van.position.x>16){vanState=2;vanT=0;van.visible=false}}
 else if(vanState===2){vanT+=dt;if(vanT>2.5){van.visible=true;van.position.x=-16;vanState=3}}
 else if(vanState===3){van.position.x+=Math.max(.02,(5.9-van.position.x)*.06)*(reduce?50:1);if(van.position.x>=5.9){van.position.x=5.9;vanState=0}}
 anchors.van.set(van.position.x,1.9,van.position.z);const tm=t/1000;for(let i=bubbles.length-1;i>=0;i--){const o=bubbles[i];if(o.t<1){o.t=Math.min(1,o.t+dt/o.dur);const e=o.t<.5?2*o.t*o.t:1-Math.pow(-2*o.t+2,2)/2;bez(o.a,o.b,o.c,e,o.g.position)}
  if(o.t>=1){if(o.kind==='mcp'&&o.phase==='in'){o.phase='back';o.a=o.c.clone();o.c=startPt(o.a.x>0?-1:1);o.c.x=-o.c.x;o.b=o.a.clone().lerp(o.c,.5);o.b.y=2.6;o.t=0;o.dur=1.0;o.g.userData.mesh.material.color.set('#16A34A');o.g.userData.mesh.material.emissive.set('#16A34A')}
   else if(o.phase==='back'||o.phase==='out'){root.remove(o.g);bubbles.splice(i,1);continue}
   else if(o.phase==='park'){const P=o.g.position;P.x+=(o.c.x-P.x)*.08;P.z+=(o.c.z-P.z)*.08;P.y+=(o.c.y+Math.sin(tm*2+i)*.08-P.y)*.15;if(o.g.userData.ring){o.g.userData.ring.rotation.z=tm;const sc=1+.12*Math.sin(tm*3+i);o.g.userData.ring.scale.setScalar(sc)}}}
  if(o.kind==='a2a'&&anchors['w:'+o.id])anchors['w:'+o.id].copy(o.g.position).add(new T.Vector3(0,.35,0))}
 if(el.isConnected){renderer.render(scene,cam);if(opts.onLabels){const r=el.getBoundingClientRect(),out={};for(const k in anchors){v.copy(anchors[k]).applyMatrix4(root.matrixWorld);v.project(cam);out[k]={x:(v.x*.5+.5)*r.width,y:(-v.y*.5+.5)*r.height}}opts.onLabels(out)}}
 requestAnimationFrame(frame)}
requestAnimationFrame(frame);

/* fx: idle sway, fireflies, bursts */
let idle=false,fireOn=false,hold=false;const bursts=[];
const ffN=60,ffGeo=new T.BufferGeometry(),ffPos=new Float32Array(ffN*3),ffSeed=[];
for(let i=0;i<ffN;i++){ffSeed.push([Math.random()*14-7,Math.random()*5+.6,Math.random()*10-4,Math.random()*6.28]);}
ffGeo.setAttribute('position',new T.BufferAttribute(ffPos,3));
const ffc=document.createElement('canvas');ffc.width=ffc.height=64;const fx=ffc.getContext('2d');const gr=fx.createRadialGradient(32,32,0,32,32,32);gr.addColorStop(0,'rgba(255,230,160,1)');gr.addColorStop(.3,'rgba(255,200,110,.6)');gr.addColorStop(1,'rgba(255,190,90,0)');fx.fillStyle=gr;fx.fillRect(0,0,64,64);
const ff=new T.Points(ffGeo,new T.PointsMaterial({size:.35,map:new T.CanvasTexture(ffc),transparent:true,depthWrite:false,blending:T.AdditiveBlending}));ff.visible=false;root.add(ff);
function burst(pos,col){const m=new T.Mesh(new T.TorusGeometry(.5,.05,8,40),new T.MeshBasicMaterial({color:col,transparent:true,opacity:.9}));m.position.copy(pos);root.add(m);
 const pts=[];for(let i=0;i<24;i++){const p=new T.Mesh(new T.SphereGeometry(.06,8,6),new T.MeshBasicMaterial({color:col,transparent:true}));p.position.copy(pos);p.userData.v=new T.Vector3(Math.random()-.5,Math.random()*.9+.2,Math.random()-.5).multiplyScalar(4);root.add(p);pts.push(p)}
 bursts.push({m,pts,t:0})}
function fxFrame(dt,tm){
 if(idle&&!drag&&!hold&&performance.now()-lastDrag>4000){tgt+=dt*.12}
 if(ff.visible){for(let i=0;i<ffN;i++){const s=ffSeed[i];ffPos[i*3]=s[0]+Math.sin(tm*.4+s[3])*.6;ffPos[i*3+1]=s[1]+Math.sin(tm*.7+s[3]*2)*.35;ffPos[i*3+2]=s[2]+Math.cos(tm*.35+s[3])*.6}ffGeo.attributes.position.needsUpdate=true;ff.material.opacity=.6+.4*Math.sin(tm*2)}
 for(let i=bursts.length-1;i>=0;i--){const b=bursts[i];b.t+=dt;const k=b.t/1.1;b.m.scale.setScalar(1+k*5);b.m.material.opacity=Math.max(0,.9-k);b.m.rotation.x=Math.PI/2;
  b.pts.forEach(p=>{p.userData.v.y-=dt*5;p.position.addScaledVector(p.userData.v,dt);p.material.opacity=Math.max(0,1-k)});
  if(k>=1){root.remove(b.m);b.pts.forEach(p=>root.remove(p));bursts.splice(i,1)}}}
/* focus ring */
const fring=new T.Mesh(new T.RingGeometry(.55,.68,48),new T.MeshBasicMaterial({color:'#4ADE9F',transparent:true,opacity:.0,side:T.DoubleSide,depthTest:false}));fring.renderOrder=10;root.add(fring);let fkey=null,fa=0;
function focus(k){fkey=k}
function focusFrame(tm){const target=fkey&&anchors[fkey];fa+=((target?1:0)-fa)*.15;fring.material.opacity=fa*.9;fring.visible=fa>.02;if(target){fring.position.copy(target);fring.quaternion.copy(cam.quaternion);root.updateMatrixWorld();const inv=new T.Quaternion();root.getWorldQuaternion(inv);fring.quaternion.premultiply(inv.invert());const sc=1+.12*Math.sin(tm*4);fring.scale.setScalar(sc*(fkey.startsWith('w:')?.9:1.1))}}
/* night mode */
const NIGHT={'#E7E1D6':'#2A2631','#CFC8BC':'#1E1B24','#EEE9E0':'#36313F','#F7F3EC':'#6A6476','#D8D1C4':'#403A49','#E9E3D6':'#FFE2A8'};
const WARM={'#9FBFCD':1,'#E9E3D6':1};const orig=new Map();
const shopLight=new T.PointLight(0xffc27a,0,9,1.6);shopLight.position.set(bx,1.6,fz+1.2);scene.add(shopLight);
const upLight=new T.PointLight(0xffd59a,0,10,1.8);upLight.position.set(bx,4.6,fz+1.6);scene.add(upLight);
const lampLight=new T.PointLight(0xffd780,0,7,1.6);lampLight.position.set(bx-4.2,3.1,2.8);scene.add(lampLight);
function setTheme(dark){scene.traverse(o=>{if(!o.isMesh||!o.material||Array.isArray(o.material)||!o.material.color)return;const m=o.material;if(!orig.has(m))orig.set(m,{c:'#'+m.color.getHexString().toUpperCase(),e:m.emissive?m.emissive.getHex():0,ei:m.emissiveIntensity||0});const O=orig.get(m);
  if(dark&&NIGHT[O.c]){m.color.set(NIGHT[O.c])}else m.color.set(O.c);
  if(m.emissive){if(dark&&WARM[O.c]){m.emissive.set('#FFB65C');m.emissiveIntensity=O.c==='#9FBFCD'?.85:.55}else if(dark&&O.ei>0){m.emissiveIntensity=2.2}else{m.emissive.setHex(O.e);m.emissiveIntensity=O.ei}}});
 hemi.intensity=dark?.42:1.15;hemi.color.set(dark?0x9aa6d6:0xfff6e8);hemi.groundColor.set(dark?0x1a1626:0xb9c4cc);
 sun.intensity=dark?.55:2.1;sun.color.set(dark?0xa9b8ff:0xfff1dc);fill.intensity=dark?.25:.45;
 shopLight.intensity=dark?14:0;upLight.intensity=dark?6:0;lampLight.intensity=dark?9:0;shm.opacity=dark?.35:.16;renderer.toneMappingExposure=dark?1.15:1.05}
return{el,sendVan,resize,setWaiting,release,spawnMCP,setAmbient,setTheme,focus,hold:v=>{hold=v},setFX:(k,v)=>{if(k==='idle'){idle=v}if(k==='fire')ff.visible=v;if(k==='burst')fxBurst=v}};
};
