(async () => {
  const $ = id => document.getElementById(id);
  if('IntersectionObserver' in window) await new Promise(resolve=>{
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();resolve();}
    },{rootMargin:'360px'});
    observer.observe($('atlas'));
  });
  const root = 'assets/explorer/';
  const rows = await fetch(root+'index.json').then(r => { if (!r.ok) throw Error('Missing index'); return r.json(); });
  const byId = new Map(rows.map(r=>[r.id,r]));
  const viewer = window.mapliftViewer();
  const defaultKeep = Number($('confidence').defaultValue);
  const state = {site:rows[0].id,mode:'dataset',source:'real',view:0,layer:'height',scope:'all',keep:defaultKeep};
  let density='dense';
  function normalize() {
    const groups=byId.get(state.site).groups;
    if (!groups[state.source]) state.source='real';
    state.view=Math.min(groups[state.source].views.length-1,Math.max(0,state.view));
  }
  const model = () => state.mode==='model';
  const keep = () => model()?state.keep:100;
  const selected = () => state.scope==='single'?state.view:-1;
  const dir = () => root+state.site+'/'+state.source+'/';
  const group = () => byId.get(state.site).groups[state.source];
  const prefix = () => dir()+'v'+(state.view+1);
  const name = view => view.name.replaceAll('_',' ');
  function url() {
    const u=new URL(location.href);
    for (const k of ['site','mode','source','layer','scope','keep']) u.searchParams.set(k,state[k]);
    u.searchParams.set('view',state.view+1);u.hash='atlas';return u;
  }
  function change(values) {
    Object.assign(state,values);normalize();
    if (state.layer==='valid' && model()) state.layer='height';
    if (url().href!==location.href) history.pushState(null,'',url());
    render();
  }
  function restore() {
    const q=new URLSearchParams(location.search);
    state.site=byId.has(q.get('site'))?q.get('site'):rows[0].id;
    state.mode=q.get('mode')==='model'?'model':'dataset';
    state.source=q.get('source')==='simulated'?'simulated':'real';
    state.view=(parseInt(q.get('view'),10)||1)-1;normalize();
    state.layer=['height','offset',...(model()?[]:['valid'])].includes(q.get('layer'))?q.get('layer'):'height';
    state.scope=q.get('scope')==='single'?'single':'all';
    state.keep=Math.min(100,Math.max(1,parseInt(q.get('keep'),10)||defaultKeep));
    render();
  }
  const thumbs=new Map();
  for (const row of rows) {
    const link=document.createElement('a'),img=document.createElement('img');
    img.src=root+row.id+'/real/v1-thumb.webp';img.alt=row.city+' · '+row.site;img.loading='lazy';
    link.append(img);link.dataset.site=row.id;thumbs.set(row.id,link);
    link.onclick=e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();change({site:row.id,view:0});};
    $('locations').append(link);
  }
  let rasterKey='',request=0,layerPixels,rankPixels,paintFrame,viewKey='',arrows;
  function loadImage(src) {
    const img=new Image();img.src=src;return img.decode().then(()=>img);
  }
  function getPixels(img) {
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0);return ctx.getImageData(0,0,c.width,c.height);
  }
  function drawArrows(ctx, field) {
    ctx.clearRect(0,0,field.width,field.width);
    ctx.lineCap='round';ctx.lineJoin='round';
    const pixel=field.width/512, path=new Path2D();
    for(const [x,y,east,north] of field.samples) {
      if(rankPixels && rankPixels.data[4*(y*field.width+x)]>keep()) continue;
      const dx=east/field.gsd,dy=-north/field.gsd,len=Math.hypot(dx,dy);
      if(len<pixel) continue;
      const head=Math.min(len*.48,5*pixel),ux=dx/len,uy=dy/len;
      const tx=x+.5+dx,ty=y+.5+dy;
      path.moveTo(x+.5,y+.5);path.lineTo(tx,ty);
      path.moveTo(tx-head*ux+.48*head*uy,ty-head*uy-.48*head*ux);
      path.lineTo(tx,ty);path.lineTo(tx-head*ux-.48*head*uy,ty-head*uy+.48*head*ux);
    }
    ctx.strokeStyle='#13352c';ctx.lineWidth=2.9*pixel;ctx.stroke(path);
    ctx.strokeStyle='#fff197';ctx.lineWidth=1.25*pixel;ctx.stroke(path);
  }
  function paint() {
    if (paintFrame) return;
    paintFrame=requestAnimationFrame(()=>{
      paintFrame=0;if (!layerPixels && !arrows) return;
      const c=$('overlay'),ctx=c.getContext('2d');
      if(arrows){
        if(c.width!==arrows.width || c.height!==arrows.width) c.width=c.height=arrows.width;
        drawArrows(ctx,arrows);return;
      }
      if (c.width!==layerPixels.width || c.height!==layerPixels.height) {c.width=layerPixels.width;c.height=layerPixels.height;}
      if (rankPixels) {
        const data=layerPixels.data,rank=rankPixels.data,pct=keep();
        for(let p=0;p<data.length;p+=4) data[p+3]=rank[p]<=pct?255:0;
      }
      ctx.putImageData(layerPixels,0,0);
    });
  }
  async function rasters() {
    const v=group().views[state.view], p=prefix(), rgb=p+(model() && v.width!==512?'-input.png':'-rgb.png');
    const type=state.layer, isPred=model();
    const file=p+(type==='valid'?'-valid.png':(isPred?'-pred-':'-gt-')+(type==='offset'?'arrows.json':type+'.png'));
    if (rasterKey===file) {paint();return;}
    rasterKey=file;const id=++request;arrows=layerPixels=rankPixels=null;
    $('overlay').hidden=true;$('rgb').src=rgb;$('rgb').alt=name(v)+' · '+byId.get(state.site).city;
    $('open-map').href=rgb;
    const n=isPred?512:v.width,g=isPred?v.input_gsd:v.gsd;
    $('raster-caption').textContent=n+' × '+n+' · '+g.toFixed(3)+' m/pixel';
    try {
      const [picture,ranks]=await Promise.all([type==='offset'?fetch(file).then(r=>{if(!r.ok)throw Error('Missing vectors');return r.json();}):loadImage(file),isPred?loadImage(p+'-rank.png'):null,loadImage(rgb)]);
      if (id!==request) return;
      if(type==='offset') arrows={width:n,gsd:g,samples:picture};else layerPixels=getPixels(picture);
      rankPixels=ranks?getPixels(ranks):null;
      $('overlay').hidden=false;paint();
    } catch { if(id===request){rasterKey='';$('atlas-status').textContent='Layer unavailable. Select the view again to retry.';} }
  }
  function viewButtons() {
    const key=dir();const wrap=$('views');
    if(viewKey!==key) {
      viewKey=key;wrap.style.setProperty('--view-count',group().views.length);wrap.replaceChildren(...group().views.map((v,i)=>{
        const b=document.createElement('button'),img=document.createElement('img'),box=document.createElement('span');
        const title=document.createElement('strong'),source=document.createElement('small');
        img.alt='';img.src=dir()+'v'+(i+1)+'-thumb.webp';title.textContent='View '+(i+1);
        source.textContent=state.source==='simulated'?name(v)+' · '+v.tilt.toFixed(0)+'°':name(v);
        box.append(title,source);b.append(img,box);b.onclick=()=>change({view:i});return b;
      }));
    }
    [...wrap.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===state.view)));
  }
  function retention() {
    $('confidence-value').textContent=state.keep+'%';$('confidence').value=state.keep;
    viewer.filter(selected(),keep());paint();
  }
  function render() {
    const row=byId.get(state.site);
    for(const [id,a] of thumbs) {
      a.href='?site='+id+'&mode='+state.mode+'&source='+(byId.get(id).groups[state.source]?state.source:'real')+'#atlas';
      if(id===state.site)a.setAttribute('aria-current','true');else a.removeAttribute('aria-current');
    }
    $('atlas-status').textContent='';
    for(const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed',String(b.dataset.mode===state.mode));
    for(const b of document.querySelectorAll('[data-source]')) {b.hidden=!row.groups[b.dataset.source];b.setAttribute('aria-pressed',String(b.dataset.source===state.source));}
    $('cloud-scope').options[0].textContent='All '+group().views.length+' views';
    $('confidence-control').hidden=!model();$('layer').querySelector('[value="valid"]').disabled=model();
    $('cloud-scope').value=state.scope;$('layer').value=state.layer;
    $('cloud-title').textContent=model()?'Predicted point cloud':'Label point cloud';
    $('raster-legend').innerHTML=state.layer==='height'?'Height above ground · 0 m <i class="ramp"></i> 100+ m':state.layer==='offset'?'XY displacement sampled on a regular grid. Arrows point from each map pixel to its reconstructed XY position at map scale · north is up.':'Validity · white = valid, black = excluded.';
    $('geometry-note').textContent=model()?'Confidence is ranked across the jointly predicted maps. The retention slider filters the geometric overlay and the sampled 3D points.':'Height and offset labels use the valid surface mask. XY offsets are measured from the nominal map grid in the first view’s coordinate frame.';
    viewButtons();rasters();
    const kind=model()?'pred':'gt',g=group();
    const native=density==='native' && !model() && g.native_points, high=density!=='standard';
    const nativeOption = $('density').querySelector('[value="native"]');
    if (nativeOption) nativeOption.hidden = model() || !g.native_points;
    $('density').value=native?'native':(high?'dense':'standard');
    
    const cloudFile = (native?'gt-native':(high?kind+'-dense':kind)) + (g.packed_clouds?'.bin.gz':'.bin');
    viewer.show({key:dir()+kind,url:dir()+cloudFile,packed:g.packed_clouds,poster:dir()+kind+'-poster.webp',points:native?g.native_points:(high?(model()?g.dense_pred_points:g.dense_points):g.counts[kind]),viewCount:g.views.length},selected(),keep());
    retention();
  }
  $('density').onchange=e=>{density=e.target.value;render();};
  for(const b of document.querySelectorAll('[data-mode]')) b.onclick=()=>change({mode:b.dataset.mode});
  for(const b of document.querySelectorAll('[data-source]')) b.onclick=()=>change({source:b.dataset.source,view:0});
  $('layer').onchange=e=>change({layer:e.target.value});
  $('cloud-scope').onchange=e=>change({scope:e.target.value});
  $('confidence').oninput=e=>{state.keep=Number(e.target.value);retention();};
  $('confidence').onchange=()=>history.replaceState(null,'',url());
  $('wipe-control').oninput=e=>$('wipe').style.setProperty('--wipe',e.target.value+'%');
  const wipe=$('wipe'), home=wipe.parentElement, dialog=$('map-dialog');
  $('expand-map').hidden=!dialog.showModal;
  $('expand-map').onclick=()=>{dialog.append(wipe);dialog.showModal();};
  $('close-map').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{home.querySelector('.card-caption').before(wipe);$('expand-map').focus();});
  window.addEventListener('popstate',restore);restore();
})().catch(()=>{document.getElementById('atlas-status').innerHTML='Open the <a href="assets/explorer/gallery.html">static gallery</a> to browse the scene maps.';});

(async () => {
  const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  let cfg={};
  try {cfg=await (await fetch('resources.json')).json();} catch {}
  for (const [id,url] of Object.entries({arxiv:cfg.arxiv,demo:cfg.space || (local?location.protocol+'//'+location.hostname+':18848/':'')})) {
    if (url) {const link=document.getElementById(id);link.href=url;link.removeAttribute("title");}
  }
})();

(() => {
  const video=document.getElementById('london-film'), chapters=[...document.querySelectorAll('.chapters button')];
  for(const button of chapters) button.addEventListener('click',()=>{
    video.currentTime=Number(button.dataset.start);
    video.play().catch(()=>{});
  });
  function markChapter(){
    const t=video.currentTime;
    chapters.forEach((b,i)=>b.setAttribute('aria-pressed',String(Number(b.dataset.start)<=t && (i+1===chapters.length || t<Number(chapters[i+1].dataset.start)))));
  }
  video.addEventListener('timeupdate',markChapter);
  video.addEventListener('seeked',markChapter);
})();

document.getElementById('copy-bib').onclick=async function(){
  const code=document.getElementById('bibtex');
  try {
    await navigator.clipboard.writeText(code.textContent);
    this.textContent='Copied';
  } catch {
    const range=document.createRange();range.selectNodeContents(code);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
    this.textContent='BibTeX selected';
  }
};
