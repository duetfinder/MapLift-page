// Height-up, orthographic rendering of a confidence-ranked sample in one metric frame.
window.mapliftViewer = function () {
  const surface = document.querySelector('#cloud-home .surface');
  const viewport = surface.querySelector('.viewport');
  const canvas = document.querySelector('#cloud');
  const toolbar = surface.querySelector('.toolbar');
  const hint = document.querySelector('#hint');
  const orbitButton = toolbar.querySelector('[data-action="orbit"]');
  const dialog = document.getElementById('expanded');
  const cache = new Map();
  const ctx = canvas.getContext('2d', { alpha: false });
  let current, currentKey, cloud, drag, frame, previousTime, active;
  let heightColor = false, selectedView = -1, keep = 100;
  let pointSize = 1;
  let yaw, pitch, zoom, panX, panY, orbit, raster, pixels, depths;
  function reset() {
    yaw = .55; pitch = .69; zoom = 1; panX = panY = 0;
    setOrbit(false);
  }
  function setOrbit(enabled) {
    orbit = enabled;
    previousTime = 0;
    orbitButton.textContent = enabled ? 'Pause' : 'Orbit';
    orbitButton.setAttribute('aria-pressed', String(enabled));
    redraw();
  }
  function redraw() {
    if (cloud && !frame) frame = requestAnimationFrame(draw);
  }
  function draw(time) {
    frame = 0;
    if (!cloud || !ctx || !active) return;
    if (orbit && previousTime) yaw += Math.min(time - previousTime, 80) * .00026;
    previousTime = time;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(viewport.clientWidth * ratio));
    const h = Math.max(1, Math.round(viewport.clientHeight * ratio));
    if (!raster || w !== raster.width || h !== raster.height) {
      canvas.width = w; canvas.height = h;
      raster = ctx.createImageData(w, h);
      pixels = new Uint32Array(raster.data.buffer);
      depths = new Float32Array(w * h);
    }
    pixels.fill(0xff312619);
    depths.fill(-Infinity);
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const scale = Math.min(w * .87 / cloud.width, h * .86 / cloud.height) * zoom;
    const size = Math.max(1,Math.round(pointSize*ratio));
    const ox = w * (.5 + panX), oy = h * (.5 + panY);
    const { xyz } = cloud;
    const colors = heightColor ? cloud.elevationColors : cloud.colors;
    for (let i = 0; i < colors.length; i++) {
      if ((selectedView >= 0 && cloud.views[i] !== selectedView) || cloud.ranks[i] > keep) continue;
      const x = xyz[3*i], y = xyz[3*i+1], z = xyz[3*i+2];
      const v = sy*x + cy*y, depth = sp*z - cp*v;
      const col = Math.round(ox + (cy*x - sy*y)*scale);
      const row = Math.round(oy - (cp*z + sp*v)*scale);
      if (col < 0 || row < 0 || col+size > w || row+size > h) continue;
      for (let j = 0; j < size; j++) {
        let p = (row+j)*w + col;
        for (let k = 0; k < size; k++, p++) {
          if (depth > depths[p]) { depths[p] = depth; pixels[p] = colors[i]; }
        }
      }
    }
    ctx.putImageData(raster, 0, 0);
    if (orbit) redraw();
  }
  async function decode(scene) {
    const response = await fetch(scene.url);
    if (!response.ok) throw Error('Point cloud unavailable');
    const count = scene.points;
    let bytes;
    if (scene.packed) {
      // Each of the 12 bytes of a point record occupies a contiguous plane on disk.
      const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
      const planes = new Uint8Array(await new Response(stream).arrayBuffer());
      if (planes.length !== count * 12) throw Error('Incomplete compressed point cloud');
      const records = new Uint8Array(planes.length);
      for (let channel = 0; channel < 12; channel++) {
        for (let i = 0; i < count; i++) records[i * 12 + channel] = planes[channel * count + i];
      }
      bytes = records.buffer;
    } else {
      bytes = await response.arrayBuffer();
    }
    if (bytes.byteLength !== count * 12) throw Error('Incomplete point cloud');
    const data = new DataView(bytes);
    const xyz = new Float32Array(count * 3), colors = new Uint32Array(count);
    const cy = Math.cos(.55), sy = Math.sin(.55), cp = Math.cos(.69), sp = Math.sin(.69);
    const views = new Uint8Array(count), ranks = new Uint8Array(count);
    const histogram = Array.from({length:scene.viewCount}, () => new Uint32Array(101));
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      const x = xyz[3*i] = data.getInt16(i*12, true);
      const y = xyz[3*i+1] = data.getInt16(i*12+2, true);
      const z = xyz[3*i+2] = data.getInt16(i*12+4, true);
      views[i] = data.getUint8(i*12+6);
      ranks[i] = data.getUint8(i*12+7);
      histogram[views[i]][ranks[i]]++;
      colors[i] = data.getUint32(i*12+8, true);
      const v = sy*x + cy*y;
      const projected = [cy*x - sy*y, cp*z + sp*v, sp*z - cp*v];
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], projected[axis]);
        max[axis] = Math.max(max[axis], projected[axis]);
      }
    }
    // The projected bounds fit the opening view and define a stable 3D orbit center.
    const [u, vertical, depth] = min.map((value, i) => (value + max[i]) / 2);
    const v = vertical*sp - depth*cp;
    const cx = cy*u + sy*v, cyCenter = -sy*u + cy*v, cz = vertical*cp + depth*sp;
    for (let i = 0; i < xyz.length; i += 3) {
      xyz[i] -= cx; xyz[i+1] -= cyCenter; xyz[i+2] -= cz;
    }
    let bottom = Infinity, top = -Infinity;
    for (let i = 2; i < xyz.length; i += 3) {
      bottom = Math.min(bottom, xyz[i]); top = Math.max(top, xyz[i]);
    }
    const palette = [[68,1,84], [59,82,139], [33,145,140], [94,201,98], [253,231,37]];
    const elevationColors = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
      const h = 4*(xyz[3*i+2] - bottom)/Math.max(1, top - bottom);
      const k = Math.min(3, Math.floor(h)), mix = h-k;
      let packed = 0xff000000;
      for (let channel=0; channel<3; channel++) {
        packed |= Math.round((1-mix)*palette[k][channel] + mix*palette[k+1][channel]) << (channel*8);
      }
      elevationColors[i] = packed;
    }
    for (const bins of histogram) for (let i=1; i<=100; i++) bins[i]+=bins[i-1];
    return { xyz, colors, elevationColors, views, ranks, histogram, width: Math.max(1, max[0]-min[0]), height: Math.max(1, max[1]-min[1]) };
  }
  const observer = window.ResizeObserver ? new ResizeObserver(redraw) : null;
  window.addEventListener('resize', redraw);
  function controls(ready, message) {
    hint.textContent = message;
    for (const button of toolbar.querySelectorAll('button')) button.disabled = !ready;
    toolbar.querySelector('[data-action="expand"]').hidden = !dialog.showModal || dialog.open;
  }
  observer?.observe(viewport);
  dialog.addEventListener('close', () => {
    document.getElementById('cloud-home').append(surface);
    toolbar.querySelector('[data-action="expand"]').hidden = false;
    redraw();
  });
  document.getElementById('close-expanded').onclick = () => dialog.close();
  function filter(view, percent) {
    selectedView = view; keep = percent;
    if (!cloud) return;
    const count = selectedView < 0 ? cloud.histogram.reduce((sum,bins)=>sum+bins[keep],0) : cloud.histogram[selectedView][keep];
    document.getElementById('points-info').textContent = count.toLocaleString('en-US') + ' displayed points · ' +
      (selectedView < 0 ? cloud.histogram.length+' views in a shared frame' : 'view ' + (selectedView+1));
    redraw();
  }
  async function show(scene, view, percent) {
    active = true;
    if (current === scene.url) { filter(view,percent); return; }
    current = scene.url;
    cloud = null;
    filter(view,percent);
    if(currentKey!==scene.key) reset();
    currentKey=scene.key;
    const poster = viewport.querySelector('img');
    poster.src = scene.poster;
    poster.alt = 'Overview of all views at this location';
    poster.hidden = false; canvas.hidden = true;
    document.getElementById('points-info').textContent = 'Overview · all views';
    controls(false, ctx ? 'Loading point cloud…' : 'Static overview');
    if (!ctx) return;
    let pending = cache.get(scene.url);
    if (!pending) {
      pending = decode(scene).catch(error => { cache.delete(scene.url); throw error; });
      cache.set(scene.url, pending);
      if (cache.size > 3) cache.delete(cache.keys().next().value);
    }
    try {
      const result = await pending;
      if (current !== scene.url) return;
      cloud = result;
      canvas.hidden = false; poster.hidden = true;
      controls(true, heightColor ? 'Relative elevation · purple to yellow' : 'Drag to rotate · Shift-drag to pan');
      filter(selectedView,keep);
    } catch {
      if (current === scene.url) { current = null; controls(false, 'Static overview · Select location to retry'); }
    }
  }
  function magnify(factor) { zoom = Math.max(.45, Math.min(5, zoom * factor)); redraw(); }
  function rotate(dx, dy) {
    yaw += dx; pitch = Math.max(-1.45, Math.min(1.45, pitch + dy)); redraw();
  }
  document.getElementById('point-size').oninput=e=>{
    pointSize=Number(e.target.value);
    document.getElementById('size-readout').textContent=pointSize+' px';
    redraw();
  };
  toolbar.onclick = event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    switch (button.dataset.action) {
      case 'color':
        heightColor = !heightColor;
        button.setAttribute('aria-pressed', String(heightColor));
        button.textContent = heightColor ? 'Show RGB' : 'Color by height';
        hint.textContent = heightColor ? 'Relative elevation · purple (low) to yellow (high)' : 'Drag to rotate · Shift-drag to pan';
        redraw(); break;
      case 'orbit': setOrbit(!orbit); break;
      case 'in': magnify(1.2); break;
      case 'out': magnify(1/1.2); break;
      case 'reset': reset(); break;
      case 'expand':
        dialog.append(surface);
        dialog.showModal();
        button.hidden = true;
        redraw();
    }
  };
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    setOrbit(false);
    drag = { id:e.pointerId, x:e.clientX, y:e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (e.shiftKey) {
      panX += dx / viewport.clientWidth; panY += dy / viewport.clientHeight; redraw();
    } else rotate(dx*.009, dy*.009);
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.addEventListener('wheel', e => {
    if (!dialog.open && document.activeElement !== canvas) return;
    e.preventDefault(); magnify(Math.exp(-.0015 * e.deltaY));
  }, {passive:false});
  canvas.onkeydown = e => {
    const steps = {ArrowLeft:[-.12,0], ArrowRight:[.12,0], ArrowUp:[0,.10], ArrowDown:[0,-.10]};
    if (steps[e.key]) { e.preventDefault(); setOrbit(false); rotate(...steps[e.key]); }
    else if (['+','=','-'].includes(e.key)) { e.preventDefault(); magnify(e.key === '-' ? 1/1.2 : 1.2); }
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) setOrbit(false); });
  return { show, filter, pause() { active = false; setOrbit(false); } };
};
