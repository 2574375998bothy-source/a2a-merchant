/* West Coast backhaul diorama: Seattle -> Yakima -> Los Angeles.
   Same API as the old ShopScene so the console code keeps working. */
window.RouteScene=function(host,opts){
const T=THREE;opts=opts||{};
const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
let prMax=Math.min(window.devicePixelRatio||1,1.5);renderer.setPixelRatio(prMax);
renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;let shadowFrames=30;
renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;
const scene=new T.Scene();
const cam=new T.PerspectiveCamera(27,1,0.1,240);
const hemi=new T.HemisphereLight(0xfff6e8,0xb9c4cc,1.15);scene.add(hemi);
const sun=new T.DirectionalLight(0xfff1dc,2.0);sun.position.set(8,18,10);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
Object.assign(sun.shadow.camera,{left:-13,right:13,top:10,bottom:-10,near:1,far:60});sun.shadow.bias=-0.0004;sun.shadow.radius=4;scene.add(sun);
const fill=new T.DirectionalLight(0xdfe9ff,0.45);fill.position.set(-10,6,-4);scene.add(fill);
const root=new T.Group();scene.add(root);
const M={};const mat=(c,o)=>{const k=c+JSON.stringify(o||{});return M[k]||(M[k]=new T.MeshStandardMaterial(Object.assign({color:c,roughness:.85,metalness:0},o||{})))};
function box(w,h,d,c,x,y,z,o,parent){const m=new T.Mesh(new T.BoxGeometry(w,h,d),typeof c==='object'?c:mat(c,o));m.position.set(x,y+h/2,z);m.castShadow=true;m.receiveShadow=true;(parent||root).add(m);return m}
function cyl(rt,rb,h,c,x,y,z,seg,parent,o){const m=new T.Mesh(new T.CylinderGeometry(rt,rb,h,seg||16),mat(c,o));m.position.set(x,y+h/2,z);m.castShadow=true;m.receiveShadow=true;(parent||root).add(m);return m}
function ball(r,c,x,y,z,parent,seg){const m=new T.Mesh(new T.SphereGeometry(r,seg||12,seg?Math.max(6,seg-4):9),mat(c,{roughness:.7}));m.position.set(x,y,z);m.castShadow=true;(parent||root).add(m);return m}
function cone(r,h,c,x,y,z,seg){const m=new T.Mesh(new T.ConeGeometry(r,h,seg||6),mat(c,{flatShading:true}));m.position.set(x,y+h/2,z);m.castShadow=true;m.receiveShadow=true;root.add(m);return m}
const Y0=0; // board top
/* ---------- board ---------- */
const shm=new T.ShadowMaterial({opacity:.16});const sh=new T.Mesh(new T.PlaneGeometry(80,80),shm);sh.rotation.x=-Math.PI/2;sh.position.y=-.62;sh.receiveShadow=true;scene.add(sh);
box(19,.6,11.6,'#E7E1D6',0,-.6,0);
box(19.04,.08,11.64,'#D8D1C4',0,-.62,0);
/* ocean along the back (west), wavy coastline */
const coast=x=>-3.0+.38*Math.sin(x*.62+.4)+.22*Math.sin(x*1.7);
const sp=new T.Shape();sp.moveTo(-9.5,5.8);for(let x=-9.5;x<=9.5001;x+=.25)sp.lineTo(x,-coast(x));sp.lineTo(9.5,5.8);sp.lineTo(-9.5,5.8);
const ocean=new T.Mesh(new T.ShapeGeometry(sp,40),mat('#B9D3DC',{roughness:.35}));ocean.rotation.x=-Math.PI/2;ocean.position.y=Y0+.012;ocean.receiveShadow=true;root.add(ocean);
// surf line
const sl=[];for(let x=-9.4;x<=9.4;x+=.2)sl.push(new T.Vector3(x,Y0+.03,coast(x)+.05));
const surf=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(sl),160,.028,5),mat('#F7F3EC'));root.add(surf);
// a few wave ticks
for(let i=0;i<16;i++){const x=-9+i*1.15+(i%3)*.2,z=coast(x)-.7-(i%4)*.55;box(.5,.015,.04,'#DCEAF0',x,Y0+.02,z)}
/* ---------- mountains ---------- */
const RNG=(s=>()=>(s=(s*16807)%2147483647)/2147483647)(7);
/* organic low-poly peaks: jittered ring vertices, darker rock at the foot */
const hj=(x,y,z,k)=>{const v=Math.sin(x*127.1+y*311.7+z*74.7+k*19.3)*43758.5453;return v-Math.floor(v)};
function peakGeo(r,h,seg,jit,lo,hi){const g=new T.ConeGeometry(r,h,seg,3);const a=g.attributes.position,col=[],c0=new T.Color(lo),c1=new T.Color(hi),c=new T.Color();
 for(let i=0;i<a.count;i++){let x=a.getX(i),y=a.getY(i),z=a.getZ(i);const top=y>h/2-1e-4;if(!top){const k=hj(+x.toFixed(3),+y.toFixed(3),+z.toFixed(3),r),f=1-jit+2*jit*k;x*=f;z*=f;if(y>-h/2+1e-4)y+=(hj(+x.toFixed(2),y,+z.toFixed(2),7)-.5)*h*.12}a.setXYZ(i,x,y,z);c.copy(c0).lerp(c1,Math.min(1,Math.max(0,(y+h/2)/h*1.35)));col.push(c.r,c.g,c.b)}
 g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.computeVertexNormals();return g}
function peak(r,h,x,z,lo,hi,cap,seg){const m=new T.Mesh(peakGeo(r,h,seg||8,.16,lo,hi),mat('#ffffff',{flatShading:true,vertexColors:true}));m.position.set(x,Y0+h/2,z);m.rotation.y=RNG()*6.28;m.castShadow=true;m.receiveShadow=true;root.add(m);
 if(cap){const ch=h*.32,cm=new T.Mesh(peakGeo(r*.33,ch,seg||8,.1,'#EDE8DF','#FBF9F5'),mat('#ffffff',{flatShading:true,vertexColors:true}));cm.position.set(0,h/2-ch/2+.005,0);cm.scale.setScalar(1.02);m.add(cm)}return m}
function foot(x0,x1,z0,z1,c){const g=new T.SphereGeometry(1,20,10,0,Math.PI*2,0,Math.PI/2);const m=new T.Mesh(g,mat(c,{flatShading:true}));m.scale.set((x1-x0)*.55+.3,.1,(z1-z0)*.6+.3);m.position.set((x0+x1)/2,Y0,(z0+z1)/2);m.receiveShadow=true;root.add(m)}
function range(x0,x1,z0,z1,n,h0,h1,c,cap){foot(x0,x1,z0,z1,cap?'#D8CFBC':'#DCD4C2');for(let i=0;i<n;i++){const x=x0+(x1-x0)*RNG(),z=z0+(z1-z0)*RNG(),h=h0+(h1-h0)*RNG(),r=h*.6;peak(r,h,x,z,cap?'#A89C84':'#B9AE96',cap?'#D3C9B2':'#D6CDB6',cap&&h>1.0)}}
range(-6.2,-4.6,-2.5,-1.2,5,.8,1.4,'#C9BFA9',true);range(-7.9,-6.9,.6,2.8,5,.7,1.3,'#C9BFA9',true);range(-5.0,-4.4,2.9,3.8,3,.6,1.0,'#C9BFA9',true); // Cascades, pass left open
peak(.98,2.05,-4.4,-2.0,'#9E927B','#CFC4AC',true,10); // a big volcano
range(1.6,5.4,1.4,2.6,10,.6,1.15,'#C9BFA9',true); // Sierra
range(-2.2,.8,-1.0,-.3,6,.35,.7,'#CEC5B0',false); // coast range (low)
/* ---------- stations ---------- */
const P={sea:new T.Vector3(-7.4,Y0,-1.75),yak:new T.Vector3(-3.6,Y0,2.35),la:new T.Vector3(7.0,Y0,-1.55),hq:new T.Vector3(.9,Y0,3.7)};
function pad(p,r,c){const m=new T.Mesh(new T.CylinderGeometry(r,r,.05,40),mat(c||'#EEE9E0'));m.position.set(p.x,Y0+.025,p.z);m.receiveShadow=true;root.add(m);return m}
function city(p,n,seed,spread){const R=(s=>()=>(s=(s*48271)%2147483647)/2147483647)(seed);for(let i=0;i<n;i++){const a=R()*6.28,d=R()*spread,x=p.x+Math.cos(a)*d,z=p.z+Math.sin(a)*d*.8,h=.25+R()*R()*1.4,w=.22+R()*.18;
  box(w,h,w,i%3?'#F1E9DA':'#E2D8C6',x,Y0+.05,z);if(h>.6)box(w*.82,h*.7,w*1.01,'#9FBFCD',x,Y0+.05+h*.12,z,{roughness:.25})}}
/* Seattle */
pad(P.sea,1.05);city(P.sea,16,11,.95);
cyl(.025,.04,1.9,'#E9E3D6',P.sea.x+.55,Y0+.05,P.sea.z+.35,8);cyl(.2,.08,.08,'#E9E3D6',P.sea.x+.55,Y0+1.6,P.sea.z+.35,20);cyl(.03,.03,.25,'#E9E3D6',P.sea.x+.55,Y0+1.68,P.sea.z+.35,6);
/* fleet yard at Seattle: parked trailer */
box(.95,.32,.3,'#F7F7F5',P.sea.x+.2,Y0+.12,P.sea.z+.95);
/* Yakima: orchard + packing shed */
pad(P.yak,1.15,'#E3E7D2');
for(let i=0;i<5;i++)for(let j=0;j<4;j++){const x=P.yak.x-.95+i*.38,z=P.yak.z+.15+j*.3;cyl(.025,.035,.16,'#8A6A4A',x,Y0+.05,z,6);ball(.13,'#6FA35B',x,Y0+.28,z);ball(.03,'#D94436',x+.07,Y0+.3,z+.08,null,6);ball(.03,'#D94436',x-.06,Y0+.34,z+.05,null,6)}
box(.9,.42,.62,'#B3855A',P.yak.x+.55,Y0+.05,P.yak.z-.5);box(.96,.06,.68,'#8E6B48',P.yak.x+.55,Y0+.47,P.yak.z-.5);
for(let i=0;i<3;i++)for(let j=0;j<2;j++)box(.14,.11,.14,'#C99A68',P.yak.x-.1+i*.17,Y0+.05+j*.115,P.yak.z-.95);
/* Los Angeles: city + distribution centre with docks + palms */
pad(P.la,1.15);city(P.la,18,29,1.0);
const dc=new T.Group();dc.position.set(P.la.x-.6,Y0+.05,P.la.z+1.05);root.add(dc);box(1.5,.42,.62,'#E9E3D6',0,0,0,null,dc);box(1.56,.05,.68,'#CFC8BC',0,.42,0,null,dc);
for(let i=0;i<4;i++)box(.22,.24,.02,i===1?'#2F9E6E':'#7A7F86',-.55+i*.37,0,.32,null,dc);
function palm(x,z){cyl(.02,.03,.5,'#8A6A4A',x,Y0+.05,z,6);for(let k=0;k<5;k++){const f=new T.Mesh(new T.ConeGeometry(.05,.3,4),mat('#5E9150',{flatShading:true}));f.position.set(x,Y0+.58,z);f.rotation.z=Math.PI/2.4;f.rotation.y=k*1.256;root.add(f)}}
palm(P.la.x+1.05,P.la.z+.9);palm(P.la.x+1.3,P.la.z+.45);palm(P.la.x-1.45,P.la.z+.5);
/* Dispatch (the fleet's agent) */
pad(P.hq,.75,'#E2E8E4');
box(.75,.5,.55,'#2F5D50',P.hq.x,Y0+.05,P.hq.z);box(.8,.05,.6,'#24493F',P.hq.x,Y0+.55,P.hq.z);box(.6,.16,.02,'#9FBFCD',P.hq.x,Y0+.25,P.hq.z+.28,{roughness:.2});
cyl(.018,.018,.9,'#2B2E30',P.hq.x+.25,Y0+.6,P.hq.z-.12,6);const beacon=ball(.06,'#4ADE9F',P.hq.x+.25,Y0+1.52,P.hq.z-.12);beacon.material=new T.MeshStandardMaterial({color:'#4ADE9F',emissive:'#4ADE9F',emissiveIntensity:1.2});
/* ---------- routes ---------- */
const V=(x,z)=>new T.Vector3(x,Y0+.06,z);
const legEmpty=new T.CatmullRomCurve3([V(P.sea.x+.6,P.sea.z+.35),V(-6.4,-.9),V(-5.0,.6),V(-4.3,1.6),V(P.yak.x-.2,P.yak.z-.25)]);
const legLoaded=new T.CatmullRomCurve3([V(P.yak.x+.3,P.yak.z-.3),V(-1.6,1.35),V(.6,.55),V(2.8,.25),V(4.8,-.2),V(P.la.x-.8,P.la.z+.35)]);
const legDirect=new T.CatmullRomCurve3([V(P.sea.x+.7,P.sea.z+.1),V(-4.6,-1.85),V(-1.2,-1.55),V(2.0,-1.2),V(4.8,-1.35),V(P.la.x-.85,P.la.z+.05)]);
function tube(curve,r,c,o){const m=new T.Mesh(new T.TubeGeometry(curve,180,r,6),mat(c,o));m.castShadow=false;m.receiveShadow=true;root.add(m);return m}
// road bed under the two legs the truck uses

const tEmpty=tube(legEmpty,.07,'#7C93A8',{emissive:'#7C93A8',emissiveIntensity:.2});
const tLoaded=tube(legLoaded,.085,'#2F9E6E',{emissive:'#2F9E6E',emissiveIntensity:.35});
// direct empty return: dotted
const dots=[];{const L=legDirect.getLength(),n=Math.floor(L/.32);for(let i=0;i<=n;i++){const p=legDirect.getPointAt(i/n);const d=new T.Mesh(new T.SphereGeometry(.045,8,6),new T.MeshStandardMaterial({color:'#8B7CF6',emissive:'#8B7CF6',emissiveIntensity:.3,transparent:true,opacity:.75}));d.position.copy(p);root.add(d);dots.push(d)}}
// flow particles on the loaded leg
const flow=[];for(let i=0;i<7;i++){const m=new T.Mesh(new T.SphereGeometry(.075,10,8),new T.MeshBasicMaterial({color:'#7CF0B8',transparent:true,opacity:.0}));root.add(m);flow.push({m,o:i/7})}
/* ---------- scenery: road beds, farmland, forests (instanced, cheap) ---------- */
[[legEmpty,.13],[legLoaded,.15]].forEach(([c,r])=>{const m=tube(c,r,'#D6CEBF');m.scale.y=.18;m.position.y=.004});
const ROUTEPTS=[legEmpty,legLoaded,legDirect].flatMap(c=>c.getSpacedPoints(90));
const clear=(x,z,d)=>ROUTEPTS.every(p=>(p.x-x)**2+(p.z-z)**2>d*d)&&Object.values(P).every(p=>(p.x-x)**2+(p.z-z)**2>1.45*1.45)&&z>coast(x)+.35&&Math.abs(x)<9.2&&z<5.5;
const RN=(s=>()=>(s=(s*16807)%2147483647)/2147483647)(91);
{const FC=['#D9DDB8','#C9D3A0','#E4D9B4','#BFCB94','#DCCFA8'],plots=[];
 const field=(x0,x1,z0,z1,w,d)=>{for(let x=x0;x<x1;x+=w)for(let z=z0;z<z1;z+=d){const cx=x+w/2,cz=z+d/2;if(clear(cx,cz,.22))plots.push([cx,cz,w*.92,d*.9])}};
 field(-2.9,-.4,2.55,4.4,.42,.3);field(.9,4.7,-.95,-.45,.46,.25);field(.4,4.6,.75,1.15,.5,.2);
 const im=new T.InstancedMesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial({roughness:.95}),plots.length),o=new T.Object3D();
 plots.forEach(([x,z,w,d],i)=>{o.position.set(x,Y0+.012,z);o.scale.set(w,.024,d);o.updateMatrix();im.setMatrixAt(i,o.matrix);im.setColorAt(i,new T.Color(FC[Math.floor(RN()*FC.length)]))});
 im.receiveShadow=true;root.add(im)}
function forest(spots,kind){const cone=kind==='pine'?new T.ConeGeometry(.09,.32,6):new T.IcosahedronGeometry(.1,0),trunk=new T.CylinderGeometry(.015,.02,.1,5);
 const cm=new T.InstancedMesh(cone,new T.MeshStandardMaterial({roughness:.8,flatShading:true}),spots.length),tm=new T.InstancedMesh(trunk,mat('#7E6247'),spots.length),o=new T.Object3D(),G=kind==='pine'?['#4F7A55','#5C8A5E','#456E4C']:['#7FA266','#8DAE6E','#6E9458'];
 spots.forEach(([x,z],i)=>{const s=.75+RN()*.6;o.position.set(x,Y0+.05*s,z);o.scale.setScalar(s);o.rotation.y=RN()*6;o.updateMatrix();tm.setMatrixAt(i,o.matrix);o.position.y=Y0+(kind==='pine'?.26:.17)*s;o.updateMatrix();cm.setMatrixAt(i,o.matrix);cm.setColorAt(i,new T.Color(G[i%3]))});
 cm.castShadow=true;cm.receiveShadow=true;root.add(cm,tm)}
const scatter=(n,x0,x1,z0,z1)=>{const out=[];for(let k=0;out.length<n&&k<n*30;k++){const x=x0+(x1-x0)*RN(),z=z0+(z1-z0)*RN();if(clear(x,z,.2))out.push([x,z])}return out};
forest([...scatter(46,-8.9,-3.9,-2.6,3.9)],'pine');forest([...scatter(16,-2.6,1.2,-1.4,.3),...scatter(14,5.0,8.9,.4,3.6),...scatter(8,1.4,5.6,1.2,2.9)],'oak');
/* ---------- the truck ---------- */
const truck=new T.Group();root.add(truck);const tb=new T.Group();truck.add(tb);tb.scale.setScalar(.46);
box(2.2,.95,.82,'#F7F7F5',-.55,.28,0,null,tb);box(2.22,.14,.84,'#2F9E6E',-.55,.55,0,null,tb); // reefer trailer + stripe
const reefer=box(.18,.5,.6,'#D5D9DC',.6,.55,0,null,tb);const rl=box(.05,.07,.12,'#4ADE9F',.7,.82,0,{emissive:'#4ADE9F',emissiveIntensity:1.4},tb);
box(.75,.78,.82,'#2F5D50',1.15,.28,0,null,tb);box(.05,.36,.7,'#9FBFCD',1.53,.62,0,{roughness:.2},tb);box(.82,.12,.86,'#24493F',1.15,.22,0,null,tb);
[[-1.35,.43],[-1.35,-.43],[-1.0,.43],[-1.0,-.43],[.95,.43],[.95,-.43],[1.3,.43],[1.3,-.43]].forEach(([x,z])=>{const w=new T.Mesh(new T.CylinderGeometry(.17,.17,.14,14),mat('#2B2E30'));w.rotation.x=Math.PI/2;w.position.set(x,.17,z);w.castShadow=true;tb.add(w)});
const cargo=new T.Group();tb.add(cargo);for(let i=0;i<4;i++)box(.3,.22,.5,'#C99A68',-1.4+i*.36,1.24,0,null,cargo);cargo.visible=false;
/* ---------- anchors for HTML labels ---------- */
const anchors={van:new T.Vector3(),'h:seattle':new T.Vector3(P.sea.x-.2,1.15,P.sea.z),'h:yakima':new T.Vector3(P.yak.x-.4,.75,P.yak.z+.6),'h:la':new T.Vector3(P.la.x+.2,1.25,P.la.z),'h:hq':new T.Vector3(P.hq.x,1.0,P.hq.z),
 'm:empty':legEmpty.getPointAt(.5).clone().add(new T.Vector3(.35,.25,0)),'m:loaded':legLoaded.getPointAt(.5).clone().add(new T.Vector3(0,.25,.15)),'m:direct':legDirect.getPointAt(.24).clone().add(new T.Vector3(0,.25,-.25))};
/* ---------- truck run ---------- */
// state: 0 parked at Seattle, 1 empty leg, 2 loading at Yakima, 3 loaded leg, 4 unloading at LA, 5 fade back
let run=0,rt=0;const reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
const tmpA=new T.Vector3(),tmpB=new T.Vector3();
function placeOn(curve,u){u=Math.max(0,Math.min(1,u));curve.getPointAt(u,tmpA);curve.getPointAt(Math.min(1,u+.01),tmpB);if(u>=.99)curve.getPointAt(.98,tmpB).sub(tmpA).negate().add(tmpA);truck.position.copy(tmpA);truck.position.y=Y0+.06;
 const dx=tmpB.x-tmpA.x,dz=tmpB.z-tmpA.z;if(dx*dx+dz*dz>1e-8)truck.rotation.y=Math.atan2(-dz,dx)}
function park(){placeOn(legEmpty,0);truck.rotation.y=-.3;cargo.visible=false;truck.visible=true}
park();
function sendVan(){if(run)return;run=1;rt=0}
const legSpeed={1:3.2,3:6.5};
function truckFrame(dt){if(!run)return;rt+=dt*(reduce?8:1);
 if(run===1){placeOn(legEmpty,rt/legSpeed[1]);if(rt>=legSpeed[1]){run=2;rt=0}}
 else if(run===2){if(rt>.6)cargo.visible=true;if(rt>1.6){run=3;rt=0;opts.onLeg&&opts.onLeg('loaded')}}
 else if(run===3){placeOn(legLoaded,rt/legSpeed[3]);if(rt>=legSpeed[3]){run=4;rt=0;opts.onLeg&&opts.onLeg('arrived')}}
 else if(run===4){if(rt>1.2)cargo.visible=false;if(rt>2.2){run=5;rt=0}}
 else if(run===5){truck.visible=Math.floor(rt*8)%2===0;if(rt>.8){run=0;park()}}}
/* ---------- agent traffic ---------- */
const bubbles=[];const waiting={};
const bGeo=new T.SphereGeometry(.22,20,14),ringGeo=new T.TorusGeometry(.36,.04,8,32);
const MC={mcp:'#7C93A8',a2a:'#1F6F54',ok:'#16A34A',no:'#C2412D'};
function bez(a,b,c,t,out){const u=1-t;return out.set(u*u*a.x+2*u*t*b.x+t*t*c.x,u*u*a.y+2*u*t*b.y+t*t*c.y,u*u*a.z+2*u*t*b.z+t*t*c.z)}
function mk(kind){const g=new T.Group();const m=new T.Mesh(bGeo,new T.MeshStandardMaterial({color:MC[kind],emissive:MC[kind],emissiveIntensity:.35,roughness:.4}));m.castShadow=true;g.add(m);
 if(kind==='a2a'){const r=new T.Mesh(ringGeo,new T.MeshBasicMaterial({color:MC.a2a,transparent:true,opacity:.55}));r.rotation.x=Math.PI/2;g.add(r);g.userData.ring=r}
 g.userData.mesh=m;root.add(g);return g}
const door=new T.Vector3(P.hq.x,Y0+.75,P.hq.z+.35);
function startPt(side){return new T.Vector3(side<0?-9.2:9.2,.6,4.6+(Math.random()-.5)*.8)}
function spawnMCP(){const side=Math.random()<.5?-1:1,g=mk('mcp'),a=startPt(side),c=door.clone(),b=a.clone().lerp(c,.5);b.y=3.0;g.scale.setScalar(.85);bubbles.push({g,a,b,c,t:0,dur:1.2,phase:'in',kind:'mcp'})}
const slots=[[-2.6,2.3],[2.4,2.6],[-.2,3.3],[1.2,3.8]];
function slotPos(k){const s=slots[k%slots.length];return new T.Vector3(P.hq.x+s[0],s[1],P.hq.z+.2)}
function setWaiting(ids,instant){const keep={};ids.forEach((id,k)=>{keep[id]=1;if(!waiting[id]){const g=mk('a2a'),side=k%2?1:-1,a=startPt(side),c=slotPos(k),b=a.clone().lerp(c,.5);b.y=4.6;const o={g,a,b,c,t:instant||reduce?1:0,dur:1.6,phase:'park',kind:'a2a',id};if(o.t>=1)g.position.copy(c);waiting[id]=o;bubbles.push(o);anchors['w:'+id]=new T.Vector3()}else{waiting[id].c=slotPos(k)}});
 for(const id in waiting)if(!keep[id])release(id,'ok')}
function release(id,res){const o=waiting[id];if(!o)return;if(fxBurst)burst(o.g.position.clone(),res==='no'?'#FF7A70':'#4ADE9F');delete waiting[id];delete anchors['w:'+id];const col=MC[res]||MC.ok;o.g.userData.mesh.material.color.set(col);o.g.userData.mesh.material.emissive.set(col);if(o.g.userData.ring)o.g.userData.ring.material.color.set(col);
 o.a=o.g.position.clone();o.c=startPt(Math.random()<.5?-1:1);o.b=o.a.clone().lerp(o.c,.5);o.b.y=4.8;o.t=0;o.dur=1.4;o.phase='out'}
let fxBurst=false,ambient=null;function setAmbient(on){if(on&&!ambient)ambient=setInterval(()=>{if(el.isConnected&&!document.hidden){spawnMCP();opts.onMCP&&opts.onMCP()}},2600);if(!on&&ambient){clearInterval(ambient);ambient=null}}
/* ---------- camera & interaction ---------- */
let rotY=0,tgt=0,drag=null;root.rotation.y=rotY;
const el=renderer.domElement;el.style.display='block';el.style.width='100%';el.style.height='100%';el.style.cursor='grab';el.style.touchAction='pan-y';
const base=new T.Vector3(0,11.0,16.4),look=new T.Vector3(0,-.9,.9);const OFF=base.clone().sub(look),R0=OFF.length(),E0=Math.asin(OFF.y/R0),AZ=Math.atan2(OFF.x,OFF.z);let tgtE=E0,curE=E0,camK=1,lastDrag=0;
el.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,r:tgt,e:tgtE};el.style.cursor='grabbing';el.setPointerCapture(e.pointerId)});
el.addEventListener('pointermove',e=>{if(drag){tgt=drag.r+(e.clientX-drag.x)*.008;tgtE=Math.max(.12,Math.min(1.3,drag.e+(e.clientY-drag.y)*.005));lastDrag=performance.now()}});
el.addEventListener('pointerup',()=>{drag=null;lastDrag=performance.now();el.style.cursor='grab'});
el.addEventListener('dblclick',()=>{tgt=Math.round(rotY/(Math.PI*2))*Math.PI*2;tgtE=E0});
host.appendChild(el);
function placeCam(){const r=R0*camK;cam.position.set(look.x+r*Math.cos(curE)*Math.sin(AZ),look.y+r*Math.sin(curE),look.z+r*Math.cos(curE)*Math.cos(AZ));cam.lookAt(look)}
function resize(){const r=host.getBoundingClientRect();if(!r.width)return;shadowFrames=Math.max(shadowFrames||0,3);renderer.setSize(r.width,r.height,false);cam.aspect=r.width/r.height;camK=Math.max(cam.aspect>2.2?1.14:.96,1.95/cam.aspect);placeCam();cam.updateProjectionMatrix()}
new ResizeObserver(resize).observe(host);resize();
/* ---------- frame ---------- */
const v=new T.Vector3();let last=performance.now();
let shRot=1e9,dead=false,seen=true,lastDraw=0,slow=0;
try{new IntersectionObserver(es=>{seen=es[es.length-1].isIntersecting}).observe(host)}catch(e){}
function busy(){return run!==0||drag||bursts.length>0||Math.abs(tgtE-curE)>.0005||bubbles.some(o=>o.t<1)}
function frame(t){if(dead)return;if(document.hidden||!seen||!el.isConnected){last=t;requestAnimationFrame(frame);return}
 const gap=t-lastDraw,want=busy()?(slow>20?33:15):33;if(gap<want){requestAnimationFrame(frame);return}
 if(gap>48&&gap<400)slow++;else if(slow>0)slow-=.25;if(slow>40&&prMax>1){prMax=1;renderer.setPixelRatio(1);resize()}lastDraw=t;const dt=Math.min(.05,(t-last)/1000);last=t;const tm=t/1000;
 fxFrame(dt,tm);focusFrame(tm);rotY+=(tgt-rotY)*.12;root.rotation.y=rotY;if(Math.abs(tgtE-curE)>.0005){curE+=(tgtE-curE)*.12;placeCam()}
 truckFrame(dt);anchors.van.copy(truck.position).add(new T.Vector3(0,.85,0));
 rl.material.emissiveIntensity=1+.8*Math.sin(tm*5);beacon.material.emissiveIntensity=.8+.6*Math.sin(tm*3);
 dots.forEach((d,i)=>{d.material.opacity=.35+.35*(.5+.5*Math.sin(tm*2.2-i*.35))});
 const fOn=run===3||run===0;flow.forEach(f=>{const u=(f.o+tm*.06)%1;legLoaded.getPointAt(u,f.m.position);f.m.position.y+=.06;f.m.material.opacity=fOn?.75*Math.sin(u*Math.PI):0});
 for(let i=bubbles.length-1;i>=0;i--){const o=bubbles[i];if(o.t<1){o.t=Math.min(1,o.t+dt/o.dur);const e=o.t<.5?2*o.t*o.t:1-Math.pow(-2*o.t+2,2)/2;bez(o.a,o.b,o.c,e,o.g.position)}
  if(o.t>=1){if(o.kind==='mcp'&&o.phase==='in'){o.phase='back';o.a=o.c.clone();o.c=startPt(o.a.x>0?-1:1);o.c.x=-o.c.x;o.b=o.a.clone().lerp(o.c,.5);o.b.y=2.6;o.t=0;o.dur=1.0;o.g.userData.mesh.material.color.set('#16A34A');o.g.userData.mesh.material.emissive.set('#16A34A')}
   else if(o.phase==='back'||o.phase==='out'){root.remove(o.g);bubbles.splice(i,1);continue}
   else if(o.phase==='park'){const p=o.g.position;p.x+=(o.c.x-p.x)*.08;p.z+=(o.c.z-p.z)*.08;p.y+=(o.c.y+Math.sin(tm*2+i)*.08-p.y)*.15;if(o.g.userData.ring){o.g.userData.ring.rotation.z=tm;o.g.userData.ring.scale.setScalar(1+.12*Math.sin(tm*3+i))}}}
  if(o.kind==='a2a'&&anchors['w:'+o.id])anchors['w:'+o.id].copy(o.g.position).add(new T.Vector3(0,.3,0))}
 if(el.isConnected){if(shadowFrames>0||run!==0||Math.abs(rotY-shRot)>1e-4||bubbles.some(o=>o.t<1)){renderer.shadowMap.needsUpdate=true;shRot=rotY;if(shadowFrames>0)shadowFrames--}themeNew();renderer.render(scene,cam);if(opts.onLabels){const r=el.getBoundingClientRect(),out={};root.updateMatrixWorld();for(const k in anchors){if(k==='van'&&!truck.visible)continue;v.copy(anchors[k]).applyMatrix4(root.matrixWorld);v.project(cam);if(v.z>1)continue;out[k]={x:(v.x*.5+.5)*r.width,y:(-v.y*.5+.5)*r.height}}opts.onLabels(out)}}
 requestAnimationFrame(frame)}
requestAnimationFrame(frame);
/* ---------- fx: idle spin, fireflies, bursts ---------- */
let idle=false,hold=false;const bursts=[];
const ffN=60,ffGeo=new T.BufferGeometry(),ffPos=new Float32Array(ffN*3),ffSeed=[];
for(let i=0;i<ffN;i++)ffSeed.push([Math.random()*18-9,Math.random()*4+.6,Math.random()*10-5,Math.random()*6.28]);
ffGeo.setAttribute('position',new T.BufferAttribute(ffPos,3));
const ffc=document.createElement('canvas');ffc.width=ffc.height=64;const fx=ffc.getContext('2d');const gr=fx.createRadialGradient(32,32,0,32,32,32);gr.addColorStop(0,'rgba(255,230,160,1)');gr.addColorStop(.3,'rgba(255,200,110,.6)');gr.addColorStop(1,'rgba(255,190,90,0)');fx.fillStyle=gr;fx.fillRect(0,0,64,64);
const ff=new T.Points(ffGeo,new T.PointsMaterial({size:.3,map:new T.CanvasTexture(ffc),transparent:true,depthWrite:false,blending:T.AdditiveBlending}));ff.visible=false;root.add(ff);
function burst(pos,col){const m=new T.Mesh(new T.TorusGeometry(.45,.05,8,40),new T.MeshBasicMaterial({color:col,transparent:true,opacity:.9}));m.position.copy(pos);root.add(m);
 const pts=[];for(let i=0;i<24;i++){const p=new T.Mesh(new T.SphereGeometry(.055,8,6),new T.MeshBasicMaterial({color:col,transparent:true}));p.position.copy(pos);p.userData.v=new T.Vector3(Math.random()-.5,Math.random()*.9+.2,Math.random()-.5).multiplyScalar(4);root.add(p);pts.push(p)}
 bursts.push({m,pts,t:0})}
function fxFrame(dt,tm){if(idle&&!drag&&!hold&&performance.now()-lastDrag>4000)tgt+=dt*.08;
 if(ff.visible){for(let i=0;i<ffN;i++){const s=ffSeed[i];ffPos[i*3]=s[0]+Math.sin(tm*.4+s[3])*.6;ffPos[i*3+1]=s[1]+Math.sin(tm*.7+s[3]*2)*.35;ffPos[i*3+2]=s[2]+Math.cos(tm*.35+s[3])*.6}ffGeo.attributes.position.needsUpdate=true;ff.material.opacity=.6+.4*Math.sin(tm*2)}
 for(let i=bursts.length-1;i>=0;i--){const b=bursts[i];b.t+=dt;const k=b.t/1.1;b.m.scale.setScalar(1+k*5);b.m.material.opacity=Math.max(0,.9-k);b.m.rotation.x=Math.PI/2;
  b.pts.forEach(p=>{p.userData.v.y-=dt*5;p.position.addScaledVector(p.userData.v,dt);p.material.opacity=Math.max(0,1-k)});
  if(k>=1){root.remove(b.m);b.pts.forEach(p=>root.remove(p));bursts.splice(i,1)}}}
/* ---------- focus ring ---------- */
const fring=new T.Mesh(new T.RingGeometry(.5,.62,48),new T.MeshBasicMaterial({color:'#4ADE9F',transparent:true,opacity:0,side:T.DoubleSide,depthTest:false}));fring.renderOrder=10;root.add(fring);let fkey=null,fa=0;
function focus(k){fkey=k}
function focusFrame(tm){const target=fkey&&anchors[fkey];fa+=((target?1:0)-fa)*.15;fring.material.opacity=fa*.9;fring.visible=fa>.02;if(target){fring.position.copy(target);root.updateMatrixWorld();const inv=new T.Quaternion();root.getWorldQuaternion(inv);fring.quaternion.copy(cam.quaternion).premultiply(inv.invert());fring.scale.setScalar((1+.12*Math.sin(tm*4))*(fkey.startsWith('w:')?.8:1.1))}}
/* ---------- night mode ---------- */
const NIGHT={'#E7E1D6':'#2A2631','#D8D1C4':'#1E1B24','#EEE9E0':'#36313F','#E3E7D2':'#2F3A30','#E2E8E4':'#2C3A35','#B9D3DC':'#18233A','#DCEAF0':'#2A3B58','#F7F3EC':'#8F8AA0','#C9BFA9':'#3E3848','#BDB29A':'#453E50','#CEC5B0':'#3A3444','#D3CCBF':'#3A3545','#F1E9DA':'#4A4458','#E2D8C6':'#3F3A4C','#FFFFFF':'#9A93AC','#D8CFBC':'#2E2A36','#DCD4C2':'#2D2935','#D6CEBF':'#25222C'};
const WARM={'#9FBFCD':1};const orig=new Map();
const cityA=new T.PointLight(0xffc27a,0,6,1.6);cityA.position.set(P.sea.x,1.6,P.sea.z+.6);scene.add(cityA);
const cityB=new T.PointLight(0xffc27a,0,6,1.6);cityB.position.set(P.la.x,1.6,P.la.z+.6);scene.add(cityB);
const yard=new T.PointLight(0x9af0c8,0,5,1.6);yard.position.set(P.hq.x,1.4,P.hq.z+.6);scene.add(yard);
/* one calm palette per theme: light = soft pink + mint, dark = ice blue + light orange on neutral grey.
   Every material keeps its original colour in ORIG and is re-derived from it, so switching themes never drifts. */
const PALS={light:{land:'#F2E8E6',veg:'#7FC4A8',ocean:'#F2D8E0',route:'#3FA581',route2:'#E3A1B6',field:'#F5D6DE',lift:.01},
 dark:{land:'#5A5D63',veg:'#5F6E75',ocean:'#2B3742',route:'#9FD3F2',route2:'#F6BC8C',field:'#5A4C42',lift:0}};
const toHsl=h=>{const r=parseInt(h.slice(1,3),16)/255,g=parseInt(h.slice(3,5),16)/255,b=parseInt(h.slice(5,7),16)/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2;let H=0,S=0;
 if(mx!==mn){const d=mx-mn;S=l>.5?d/(2-mx-mn):d/(mx+mn);H=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;H*=60}return [H,S,l]};
const toHex=(H,S,L)=>{L=Math.min(.98,Math.max(.03,L));const k=n=>(n+H/30)%12,a=S*Math.min(L,1-L),f=n=>L-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));return '#'+[f(0),f(8),f(4)].map(x=>Math.round(x*255).toString(16).padStart(2,'0')).join('').toUpperCase()};
const palMemo=new Map();
function palColor(hex,dark){const key=hex+(dark?'d':'l');if(palMemo.has(key))return palMemo.get(key);const c=dark?PALS.dark:PALS.light;
 const role=(t,l,base,k)=>{const q=toHsl(t);return toHex(q[0],q[1],q[2]+(l-base)*(k||.9)+c.lift)};let out=hex;
 if(hex!=='#FFFFFF'){const [h,s,l]=toHsl(hex);
  if(s>.45&&h>95&&h<175&&l<.78)out=role(c.route,l,.52,.5);
  else if(s>.5&&h>235&&h<275)out=c.route2;
  else if(h>180&&h<215&&s>.15&&l>.55)out=role(c.ocean,l,.80);
  else if(h>30&&h<80&&l>.62&&s>.3)out=role(c.field,l,.80);
  else if(h>55&&h<175&&s>.12&&l<.80)out=role(c.veg,l,.48);
  else if(s<.42&&l>.55)out=dark?role(c.land,l,.75,.55):role(c.land,l,.86,.9);
  else if(dark&&s<.42)out=role(c.land,l,.86,.4)}
 palMemo.set(key,out);return out}
const ORIG=new Map();let curDark=false;const cc=new T.Color();
function themeMat(m,dark){if(!m||Array.isArray(m)||!m.color)return;if(!ORIG.has(m))ORIG.set(m,{c:'#'+m.color.getHexString().toUpperCase(),e:m.emissive?'#'+m.emissive.getHexString().toUpperCase():null,ei:m.emissiveIntensity||0});
 const O=ORIG.get(m);m.color.set(palColor(O.c,dark));
 if(m.emissive&&O.e&&O.e!=='#000000'){m.emissive.set(palColor(O.e,dark));m.emissiveIntensity=O.ei*(dark?.25:.55)}
 if(m.emissive&&dark&&WARM[O.c]){m.emissive.set('#FFB65C');m.emissiveIntensity=.45}else if(m.emissive&&WARM[O.c]&&!dark){m.emissive.set(O.e||'#000000');m.emissiveIntensity=O.ei}}
function themeArr(o,attr,key,dark){const a=attr.array;if(!o.userData[key])o.userData[key]=a.slice();const src=o.userData[key];
 for(let i=0;i<a.length;i+=3){cc.setRGB(src[i],src[i+1],src[i+2]);cc.set(palColor('#'+cc.getHexString().toUpperCase(),dark));a[i]=cc.r;a[i+1]=cc.g;a[i+2]=cc.b}attr.needsUpdate=true}
/* objects spawned later (packets, bursts, bubbles) pick up the theme on their first frame */
function themeNew(){scene.traverse(o=>{const m=o.material;if(m&&!Array.isArray(m)&&m.color&&!ORIG.has(m))themeMat(m,curDark)})}
function setTheme(dark){shadowFrames=10;curDark=!!dark;
 scene.traverse(o=>{themeMat(o.material,curDark);if(o.isInstancedMesh&&o.instanceColor)themeArr(o,o.instanceColor,'ic0',curDark);else if(o.isMesh&&o.geometry&&o.geometry.attributes.color)themeArr(o,o.geometry.attributes.color,'vc0',curDark)});
 /* dark is a soft dusk, not a neon night: neutral light, warm windows, no coloured yard glow */
 hemi.intensity=dark?.9:1.15;hemi.color.set(dark?0xdcd6cc:0xfff6e8);hemi.groundColor.set(dark?0x2a2a26:0xb9c4cc);
 sun.intensity=dark?1.15:2.0;sun.color.set(dark?0xffefd8:0xfff1dc);fill.intensity=dark?.35:.45;
 cityA.intensity=cityB.intensity=dark?2.5:0;yard.intensity=0;shm.opacity=dark?.3:.16;renderer.toneMappingExposure=dark?1.0:1.05}
return{dispose(){dead=true;setAmbient(false);try{renderer.dispose();renderer.forceContextLoss()}catch(e){}},el,sendVan,resize,setWaiting,release,spawnMCP,setAmbient,setTheme,focus,running:()=>run!==0,hold:v=>{hold=v},setFX:(k,v)=>{if(k==='idle')idle=v;if(k==='fire')ff.visible=v;if(k==='burst')fxBurst=v}};
};
window.ShopScene=window.RouteScene;
