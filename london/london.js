(async ()=>{
  const el=id=>document.getElementById(id),canvas=el('city'),status=el('status');
  const gl=canvas.getContext('webgl',{alpha:false,antialias:false,preserveDrawingBuffer:true});
  const ctx=gl?null:canvas.getContext('2d',{alpha:false});
  const manifest=await fetch('data/index.json').then(r=>{if(!r.ok)throw Error('Scene index unavailable');return r.json()});
  const tiles=manifest.tiles, lookup=new Map(tiles.map(t=>[t.id,t])), loaded=new Map(), pointers=new Map();
  let yaw,pitch,zoom,panX,panY,center,span,frame=0,refinement=0,revision=0,controller,loading=false,pointsLoaded=0;
  let program,u,attrs;
  if(gl){
    const shader=(type,source)=>{const obj=gl.createShader(type);gl.shaderSource(obj,source);gl.compileShader(obj);
      if(!gl.getShaderParameter(obj,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(obj));return obj;};
    program=gl.createProgram();
    gl.attachShader(program,shader(gl.VERTEX_SHADER,`attribute vec3 pos,color;attribute float rank;uniform vec3 origin,center;
    uniform vec4 rot,screen;uniform vec2 shift;uniform float cutoff;varying lowp vec3 rgb;
    void main(){vec3 p=origin+pos*0.02-center;float v=rot.y*p.x+rot.x*p.y;
    vec2 uv=vec2(rot.x*p.x-rot.y*p.y,rot.z*p.z+rot.w*v);float depth=rot.w*p.z-rot.z*v;
    gl_Position=vec4(uv*screen.xy+shift,-depth/12000.0,1.0);if(rank>cutoff)gl_Position.x=3.0;
    gl_PointSize=screen.z;rgb=color;}`));
    gl.attachShader(program,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying lowp vec3 rgb;void main(){gl_FragColor=vec4(rgb,1.0);}'));
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Could not initialize point renderer');
    gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
    u=Object.fromEntries(['origin','center','rot','screen','shift','cutoff'].map(k=>[k,gl.getUniformLocation(program,k)]));
    attrs=['pos','color','rank'].map(k=>gl.getAttribLocation(program,k));attrs.forEach(i=>gl.enableVertexAttribArray(i));
  }
  for(const t of tiles)el('area').add(new Option(t.id.replace('london9_','').replace('_',' · ').toUpperCase(),t.id));
  function reset(){
    const tile=lookup.get(el('area').value);
    center=tile?tile.origin:[0,0,40];span=tile?345:3100;
    yaw=.34;pitch=.67;zoom=1;panX=panY=0;redraw();
  }
  function redraw(){
    cancelAnimationFrame(refinement);refinement=0;
    if(!frame)frame=requestAnimationFrame(draw);
  }
  function bindTile(item,origin,step){
    gl.bindBuffer(gl.ARRAY_BUFFER,item.buf);gl.uniform3fv(u.origin,origin);
    gl.vertexAttribPointer(attrs[0],3,gl.SHORT,false,10*step,0);
    gl.vertexAttribPointer(attrs[1],3,gl.UNSIGNED_BYTE,true,10*step,6);
    gl.vertexAttribPointer(attrs[2],1,gl.UNSIGNED_BYTE,false,10*step,9);
  }
  function release(item){if(gl&&item)gl.deleteBuffer(item.buf);}
  function draw(){
    frame=0;const ratio=Math.min(2,devicePixelRatio||1),w=Math.max(1,Math.round(canvas.clientWidth*ratio)),h=Math.max(1,Math.round(canvas.clientHeight*ratio));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch),s=Math.min(w,h*1.6)*zoom/span;
    const cutoff=+el('keep').value, size=Math.max(1,Math.round(ratio*Number(el('point-size').value)));
    let image,pixels,depths;const detailQueue=[];
    if(gl){gl.viewport(0,0,w,h);gl.clearColor(.094,.161,.173,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniform4f(u.rot,cy,sy,cp,sp);gl.uniform4f(u.screen,2*s/w,2*s/h,size,0);
      gl.uniform2f(u.shift,2*panX,-2*panY);gl.uniform3fv(u.center,center);gl.uniform1f(u.cutoff,cutoff);
    }else{image=ctx.createImageData(w,h);pixels=new Uint32Array(image.data.buffer);pixels.fill(0xff2c2918);depths=new Float32Array(w*h);depths.fill(-Infinity);}
    for(const [id,item] of loaded){
      const origin=lookup.get(id).origin,dx=origin[0]-center[0],dy=origin[1]-center[1],dz=origin[2]-center[2];
      const ox=w*(.5+panX)+s*(cy*dx-sy*dy),oy=h*(.5+panY)-s*(cp*dz+sp*(sy*dx+cy*dy));
      if(ox < -400*s||ox>w+400*s||oy< -400*s||oy>h+400*s)continue;
      const large=item.level==='native' && loaded.size>3;
      const step=large && (gl || loading || pointers.size)?24:1;
      if(gl){
        bindTile(item,origin,step);
        gl.drawArrays(gl.POINTS,0,Math.ceil(item.count/step));
        if(large && !loading && !pointers.size)detailQueue.push({item,origin});
      }else{
        const d=item.buf;
        for(let i=0;i<item.count;i+=step){const k=i*10;if(d.getUint8(k+9)>cutoff)continue;
          const x=d.getInt16(k,true)*.02+dx,y=d.getInt16(k+2,true)*.02+dy,z=d.getInt16(k+4,true)*.02+dz,v=sy*x+cy*y;
          const col=Math.round(w*(.5+panX)+s*(cy*x-sy*y)),row=Math.round(h*(.5+panY)-s*(cp*z+sp*v));
          const left=col-Math.floor(size/2),top=row-Math.floor(size/2);
          if(left+size<=0||top+size<=0||left>=w||top>=h)continue;
          const dep=sp*z-cp*v,color=0xff000000|(d.getUint32(k+6,true)&0xffffff);
          for(let py=Math.max(0,top);py<Math.min(h,top+size);py++){
            for(let px=Math.max(0,left);px<Math.min(w,left+size);px++){
              const idx=py*w+px;if(dep>depths[idx]){pixels[idx]=color;depths[idx]=dep;}
            }
          }
        }
      }
    }
    if(ctx)ctx.putImageData(image,0,0);
    // Keep the coarse city visible while refining. Each frame adds one tile into the same depth buffer.
    function refine(){
      const next=detailQueue.shift();
      bindTile(next.item,next.origin,1);gl.drawArrays(gl.POINTS,0,next.item.count);
      if(detailQueue.length)refinement=requestAnimationFrame(refine);
      else {refinement=0;canvas.dataset.refined='true';}
    }
    canvas.dataset.refined=detailQueue.length?'false':'true';
    if(detailQueue.length)refinement=requestAnimationFrame(refine);
  }
  async function refresh(){
    const run=++revision;controller?.abort();controller=new AbortController();
    const signal=controller.signal, level=el('quality').value, id=el('area').value, list=id?[lookup.get(id)]:tiles;
    const wanted=new Set(list.map(t=>t.id));for(const [key,v] of loaded)if(!wanted.has(key)){release(v);loaded.delete(key);}
    for(const option of el('quality').options){
      const label={overview:'Overview',detail:'Detailed',native:'All source pixels'}[option.value];
      const mb=list.reduce((n,t)=>n+t.levels[option.value].bytes,0)/1e6;
      option.textContent=label+' · '+(mb>=1000?(mb/1000).toFixed(2)+' GB':mb.toFixed(1)+' MB');
    }
    const bytes=list.reduce((v,t)=>v+t.levels[level].bytes,0);let done=0,index=0;
    const update=()=>{status.textContent=done===list.length?
      list.length+(list.length===1?' tile · ':' tiles · ')+pointsLoaded.toLocaleString()+' loaded points before confidence filtering':
      'Loading '+done+' / '+list.length+' tiles · '+(bytes/1e6).toFixed(1)+' MB at this detail';};
    pointsLoaded=0;loading=true;update();redraw();
    async function worker(){
      while(index<list.length){
        const tile=list[index++],spec=tile.levels[level],old=loaded.get(tile.id);
        if(old?.level!==level){
          const r=await fetch('data/'+tile.id+'/'+level+'.bin.gz',{signal});if(!r.ok)throw Error('Could not load '+tile.id);
          const data=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
          if(run!==revision)return;if(data.byteLength!==spec.count*10)throw Error('Incomplete tile '+tile.id);
          let buf;if(gl){buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Uint8Array(data),gl.STATIC_DRAW);
            if(gl.getError()!==gl.NO_ERROR){gl.deleteBuffer(buf);throw Error('GPU memory limit. Select a tile or lower detail.');}}
          else buf=new DataView(data);
          release(old);loaded.set(tile.id,{buf,count:spec.count,level});redraw();
        }
        done++;pointsLoaded+=spec.count;update();
      }
    }
    try{await Promise.all(Array.from({length:3},worker));if(run===revision){loading=false;redraw();}}
    catch(e){if(run===revision){revision++;controller.abort();loading=false;redraw();status.textContent=e.message;}}
  }
  el('area').onchange=()=>{reset();refresh();};el('quality').onchange=refresh;
  el('point-size').oninput=e=>{el('size-value').textContent=e.target.value+' px';redraw();};
  el('keep').oninput=e=>{el('percent').textContent=e.target.value+'%';redraw();};
  const magnify=f=>{zoom=Math.max(.3,Math.min(100,zoom*f));redraw();};
  el('in').onclick=()=>magnify(1.35);el('out').onclick=()=>magnify(1/1.35);el('reset').onclick=reset;
  canvas.onpointerdown=e=>{pointers.set(e.pointerId,[e.clientX,e.clientY]);canvas.setPointerCapture(e.pointerId);};
  canvas.onpointermove=e=>{const old=pointers.get(e.pointerId);if(!old)return;
    if(pointers.size===2){const other=[...pointers.entries()].find(([id])=>id!==e.pointerId)[1];
      const a=Math.hypot(old[0]-other[0],old[1]-other[1]),b=Math.hypot(e.clientX-other[0],e.clientY-other[1]);if(a>1)magnify(b/a);}
    else if(e.shiftKey){panX+=(e.clientX-old[0])/canvas.clientWidth;panY+=(e.clientY-old[1])/canvas.clientHeight;}
    else {yaw+=(e.clientX-old[0])*.006;pitch=Math.max(-1.5,Math.min(1.5,pitch+(e.clientY-old[1])*.006));}
    pointers.set(e.pointerId,[e.clientX,e.clientY]);redraw();};
  canvas.onlostpointercapture=e=>{pointers.delete(e.pointerId);redraw();};
  canvas.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.0015));};
  canvas.onkeydown=e=>{if(e.key==='+'||e.key==='=')magnify(1.2);else if(e.key==='-')magnify(1/1.2);
    else if(e.key.startsWith('Arrow')){e.preventDefault();yaw+=(e.key==='ArrowRight')*.1-(e.key==='ArrowLeft')*.1;
      pitch=Math.min(1.5,Math.max(-1.5,pitch+(e.key==='ArrowUp')*.1-(e.key==='ArrowDown')*.1));redraw();}};
  new ResizeObserver(redraw).observe(canvas);reset();refresh();
})().catch(e=>document.getElementById('status').textContent=e.message);
