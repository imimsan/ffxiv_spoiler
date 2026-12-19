// 夜の雨と傘（登録サイトのトップページ試作 prototypes/top/rain.js をもとに、動画用に作り直したもの）。
// 動画では時間を外から指定するので、seek(t) で「0 秒から t 秒まで、決まった刻みで進めた状態」を描く。
// 乱数は種を固定しているので、同じ t なら毎回同じ絵になる。語の例はすべて架空。
(function () {
  'use strict';
  const PHRASES = [
    'ヴァルドの正体は…', '最後に裏切るのは', '黒幕はまさかの', 'ラスボス戦で', 'エンディングで泣いた',
    'あの二人が結婚', '白銀の塔の頂上で', 'ミルシェが仲間に', 'タイトルの意味が', '最後の街の名前',
    'まさかの再登場', 'クリア後のあの場面', '8.0 のラストで', 'ヴァルドが…',
  ];
  const MASK = '●●●●';
  const FONT = '"Umbrella Rounded", sans-serif';
  const DT = 1 / 60;

  function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let r = Math.imul(a ^ (a >>> 15), 1 | a); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }

  // opts: { W, H, R（傘の半径）, baseX, baseY, sway（左右のゆれ幅）, drops, maxTiles, spawn（1 秒あたりの語）, size, seed, onHit }
  window.RainScene = function RainScene(canvas, opts) {
    const o = Object.assign({ drops: 260, maxTiles: 30, spawn: 3.6, size: 1, seed: 7, sway: 0.12, warm: 1.5 }, opts);
    const W = o.W, H = o.H;
    canvas.width = W; canvas.height = H;
    let ctx = canvas.getContext('2d');
    let rng, tiles, drops, splashes, hits, simT, spawnAcc;
    const umb = { x: o.baseX, y: o.baseY, vx: 0, tx: o.baseX, ty: o.baseY, R: o.R, tilt: 0 };
    const rand = (a, b) => a + (b - a) * rng();
    const spriteCache = new Map();

    function reset() {
      rng = mulberry(o.seed);
      tiles = []; splashes = []; hits = 0; simT = 0; spawnAcc = 0;
      umb.x = umb.tx = o.baseX; umb.y = umb.ty = o.baseY; umb.vx = 0; umb.tilt = 0;
      drops = [];
      for (let i = 0; i < o.drops; i++) drops.push(newDrop(true));
      // 始まった瞬間から降っているように、少し先まで進めておく（数えた数は 0 に戻す）
      for (let i = 0; i < o.warm / DT; i++) step(DT, true);
      hits = 0; simT = 0;
    }

    function newDrop(anywhere) {
      const z = rand(0.25, 1);
      return { x: rand(-0.1, 1.1) * W, y: anywhere ? rand(0, H) : rand(-80, -10), z, len: (8 + z * 22) * o.size, v: (700 + z * 900) * o.size };
    }

    function measure(text, size) { ctx.font = `700 ${size}px ${FONT}`; return ctx.measureText(text).width; }

    function newTile() {
      const z = rng() < 0.55 ? rand(0.78, 1) : rand(0.35, 0.7);
      const size = Math.round((13 + z * 9) * o.size);
      const idx = Math.floor(rng() * PHRASES.length);
      const near = z > 0.75;
      const x = near && rng() < 0.85 ? umb.x + rand(-1, 1) * umb.R : rand(0.04, 0.96) * W;
      return {
        x, y: -40 * o.size, vx: rand(-20, 20), vy: rand(40, 90) * z, a: rand(-0.25, 0.25), va: rand(-0.6, 0.6),
        z, size, idx, near, w: measure(PHRASES[idx], size) + size * 1.4, h: size * 2, hit: false, flip: 0,
      };
    }

    function burst(x, y, n, big) {
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + rand(-1.2, 1.2);
        const sp = rand(80, big ? 340 : 200) * o.size;
        splashes.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.25, big ? 0.6 : 0.35), big });
      }
      if (splashes.length > 260) splashes.splice(0, splashes.length - 260);
    }

    function step(dt, warming) {
      simT += dt;
      const t = simT + (warming ? 0 : o.warm);
      umb.tx = o.baseX + Math.sin(t * 0.55) * W * o.sway;
      umb.ty = o.baseY + Math.sin(t * 1.1) * 6;
      const ax = (umb.tx - umb.x) * 38 - umb.vx * 11;
      umb.vx += ax * dt; umb.x += umb.vx * dt;
      umb.y += (umb.ty - umb.y) * Math.min(1, dt * 8);
      umb.tilt += (Math.max(-0.28, Math.min(0.28, -umb.vx * 0.0011)) - umb.tilt) * Math.min(1, dt * 10);

      spawnAcc += dt * o.spawn;
      while (spawnAcc > 1) { spawnAcc--; if (tiles.length < o.maxTiles) tiles.push(newTile()); }

      const g = 520 * o.size;
      const cx = umb.x, cy = umb.y, rx = umb.R * 1.02, ry = umb.R * 0.6;
      for (const p of tiles) {
        p.vy += g * p.z * dt;
        p.vy = Math.min(p.vy, (260 + p.z * 380) * o.size);
        p.vx *= 1 - dt * 0.4;
        p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.va * dt;
        if (p.hit) p.flip = Math.min(1, p.flip + dt * 3.2);
        if (!p.near) continue;
        const py = p.y + p.h * 0.45;
        const dx = p.x - cx, dy = py - cy;
        const d = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
        if (d < 1 && dy < ry * 0.15) {
          let nx = dx / (rx * rx), ny = dy / (ry * ry);
          const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
          const k = 1 / Math.sqrt(Math.max(d, 1e-4));
          p.x = cx + dx * k * 1.01; p.y = cy + dy * k * 1.01 - p.h * 0.45;
          const vn = p.vx * nx + p.vy * ny;
          if (vn < 0) {
            const e = 0.5;
            p.vx -= (1 + e) * vn * nx; p.vy -= (1 + e) * vn * ny;
            p.vx += umb.vx * 0.7 + nx * 120 * o.size; p.vy -= 60 * o.size;
            p.va = Math.max(-2.5, Math.min(2.5, p.va + nx * 1.5 + umb.vx * 0.002));
            if (!p.hit) { p.hit = true; hits++; burst(p.x, p.y + p.h * 0.4, 10, true); }
          }
        }
      }
      tiles = tiles.filter((p) => p.y < H + 80 && p.x > -300 && p.x < W + 300);

      const wind = 0.12;
      for (const d of drops) {
        d.y += d.v * dt; d.x += d.v * wind * dt;
        if (d.z > 0.7) {
          const dx = d.x - cx, dy = d.y - cy;
          if (dy < 0 && (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) < 1) {
            if (rng() < 0.35) burst(d.x, d.y, 2, false);
            Object.assign(d, newDrop(false));
            continue;
          }
        }
        if (d.y > H + 30) Object.assign(d, newDrop(false));
      }
      for (const s of splashes) { s.life -= dt; s.vy += 900 * o.size * dt; s.x += s.vx * dt; s.y += s.vy * dt; }
      splashes = splashes.filter((s) => s.life > 0);
    }

    // ---- 描画 ----
    function sprite(p, masked) {
      const key = `${p.idx}|${p.size}|${p.near ? 1 : Math.round(p.z * 10)}|${masked ? 1 : 0}`;
      if (spriteCache.has(key)) return spriteCache.get(key);
      const text = masked ? MASK : PHRASES[p.idx];
      const w = masked ? measure(MASK, p.size) + p.size * 1.4 : p.w, h = p.h;
      const blur = !p.near ? (1 - p.z) * 4 * o.size : 0;
      const pad = Math.ceil(blur * 2 + (masked ? 12 : 3) * o.size);
      const c = document.createElement('canvas');
      c.width = Math.ceil(w + pad * 2); c.height = Math.ceil(h + pad * 2);
      const g = c.getContext('2d');
      g.translate(pad + w / 2, pad + h / 2);
      if (blur) g.filter = `blur(${blur.toFixed(1)}px)`;
      g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, h / 2);
      if (masked) {
        g.fillStyle = 'rgba(190, 224, 255, 0.95)';
        g.shadowColor = 'rgba(140, 200, 255, 0.7)'; g.shadowBlur = 10 * o.size;
        g.fill(); g.shadowBlur = 0;
        g.fillStyle = '#0b2f52';
      } else {
        g.fillStyle = p.near ? 'rgba(20, 30, 52, 0.86)' : 'rgba(30, 44, 74, 0.7)';
        g.fill();
        g.lineWidth = 1.2 * o.size; g.strokeStyle = p.near ? 'rgba(255, 140, 165, 0.75)' : 'rgba(255, 160, 180, 0.35)';
        g.stroke();
        g.fillStyle = '#ffe9ee';
      }
      g.font = `700 ${p.size}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text, 0, 1);
      const s = { c, w: w + pad * 2, h: h + pad * 2 };
      spriteCache.set(key, s);
      return s;
    }

    function drawTile(p) {
      const masked = p.flip > 0.5;
      const sy = Math.max(0.06, Math.abs(Math.cos(p.flip * Math.PI)));
      const alpha = p.near ? 1 : 0.18 + p.z * 0.4;
      const sp = sprite(p, masked);
      ctx.globalAlpha = alpha;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.scale(1, sy);
      ctx.drawImage(sp.c, -sp.w / 2, -sp.h / 2, sp.w, sp.h);
      ctx.globalAlpha = 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    function drawDrops(near) {
      ctx.lineCap = 'round';
      const bands = near ? [[0.7, 0.85], [0.85, 1.01]] : [[0, 0.45], [0.45, 0.7]];
      for (const [a, b] of bands) {
        const z = (a + b) / 2;
        ctx.strokeStyle = `rgba(190, 220, 255, ${(0.08 + z * 0.32).toFixed(2)})`;
        ctx.lineWidth = (0.6 + z * 1.1) * o.size;
        ctx.beginPath();
        for (const d of drops) {
          if (d.z < a || d.z >= b) continue;
          ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.len * 0.12, d.y - d.len);
        }
        ctx.stroke();
      }
    }

    function canopyPath(R) {
      const n = 7;
      ctx.beginPath();
      ctx.ellipse(0, 0, R, R * 0.62, 0, Math.PI, 0);
      for (let i = n; i > 0; i--) {
        const x1 = -R + (2 * R * i) / n, x0 = -R + (2 * R * (i - 1)) / n;
        ctx.quadraticCurveTo((x0 + x1) / 2, -R * 0.13, x0, 0);
      }
      ctx.closePath();
    }

    function paintUmbrella(R) {
      ctx.save();
      const glow = ctx.createRadialGradient(0, R * 0.2, 0, 0, R * 0.2, R * 2.1);
      glow.addColorStop(0, 'rgba(140, 200, 255, 0.22)');
      glow.addColorStop(1, 'rgba(140, 200, 255, 0)');
      ctx.fillStyle = glow; ctx.fillRect(-R * 2.2, -R * 1.6, R * 4.4, R * 3.8);
      ctx.strokeStyle = '#dbeeff'; ctx.lineWidth = Math.max(3, R * 0.028); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, -R * 0.62); ctx.lineTo(0, R * 1.05);
      ctx.arc(R * 0.11, R * 1.05, R * 0.11, Math.PI, 0, true); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -R * 0.62); ctx.lineTo(0, -R * 0.76); ctx.stroke();
      canopyPath(R);
      const g = ctx.createLinearGradient(0, -R * 0.62, 0, 0);
      g.addColorStop(0, '#e6f3ff'); g.addColorStop(0.45, '#9fcdfb'); g.addColorStop(1, '#3f8de0');
      ctx.fillStyle = g;
      ctx.shadowColor = 'rgba(120, 190, 255, 0.55)'; ctx.shadowBlur = R * 0.35;
      ctx.fill(); ctx.shadowBlur = 0;
      ctx.save(); canopyPath(R); ctx.clip();
      ctx.strokeStyle = 'rgba(11, 47, 82, 0.22)'; ctx.lineWidth = 1.4;
      for (let i = 1; i < 7; i++) {
        const x = -R + (2 * R * i) / 7;
        ctx.beginPath(); ctx.moveTo(0, -R * 0.62); ctx.quadraticCurveTo(x * 0.55, -R * 0.32, x, 0); ctx.stroke();
      }
      const sh = ctx.createRadialGradient(-R * 0.35, -R * 0.45, 0, -R * 0.35, -R * 0.45, R * 0.7);
      sh.addColorStop(0, 'rgba(255, 255, 255, 0.55)'); sh.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = sh; ctx.fillRect(-R, -R, 2 * R, R);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(0, 0, R, R * 0.62, 0, Math.PI * 1.08, Math.PI * 1.62); ctx.stroke();
      ctx.restore();
    }

    let umbSprite = null;
    function drawUmbrella() {
      const R = umb.R;
      if (!umbSprite) {
        const size = R * 4.6;
        const c = document.createElement('canvas');
        c.width = c.height = Math.ceil(size);
        const real = ctx;
        ctx = c.getContext('2d');
        ctx.translate(size / 2, size / 2);
        paintUmbrella(R);
        ctx = real;
        umbSprite = { c, size };
      }
      ctx.save();
      ctx.translate(umb.x, umb.y); ctx.rotate(umb.tilt);
      ctx.drawImage(umbSprite.c, -umbSprite.size / 2, -umbSprite.size / 2, umbSprite.size, umbSprite.size);
      ctx.restore();
    }

    function draw() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      drawDrops(false);
      for (const p of tiles) if (!p.near) drawTile(p);
      drawUmbrella();
      for (const p of tiles) if (p.near) drawTile(p);
      drawDrops(true);
      for (const s of splashes) {
        ctx.fillStyle = s.big ? `rgba(200, 230, 255, ${Math.min(1, s.life * 2.4)})` : `rgba(200, 230, 255, ${s.life * 2})`;
        ctx.beginPath(); ctx.arc(s.x, s.y, (s.big ? 2.2 : 1.3) * o.size, 0, Math.PI * 2); ctx.fill();
      }
    }

    let ready = false;
    return {
      // t 秒の状態を描く。戻るときは最初から計算し直す（同じ t なら同じ絵）
      seek(t) {
        if (!ready) { reset(); ready = true; }
        if (t + 1e-9 < simT) reset();
        const n = Math.floor((t - simT) / DT + 1e-6);
        for (let i = 0; i < n; i++) step(DT, false);
        draw();
        if (o.onHit) o.onHit(hits);
      },
      get hits() { return hits; },
    };
  };
})();
