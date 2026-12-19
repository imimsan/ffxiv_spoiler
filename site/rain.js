// 登録サイトのトップ 1 場面目（仕様 2.19）: ネタバレの言葉が雨と一緒に降り、傘に当たると跳ねて伏せ字になる。
// 手前の言葉だけ傘に当たり、奥の言葉は傘の後ろを通る（奥行き）。
// 動きを減らす設定では、止まった 1 枚の絵だけを描く。
(() => {
  'use strict';
  const canvas = document.getElementById('rain');
  const hero = canvas.closest('.nhero');
  const hitsEl = document.getElementById('hits');
  let ctx = canvas.getContext('2d');
  const params = new URLSearchParams(location.search);
  const MANUAL = params.has('manual'); // 録画用: 時間を外から進める
  const reduceMq = matchMedia('(prefers-reduced-motion: reduce)');

  // 語の例はすべて架空
  const PHRASES = [
    'ヴァルドの正体は…', '最後に裏切るのは', '黒幕はまさかの', 'ラスボス戦で', 'エンディングで泣いた',
    'あの二人が結婚', '白銀の塔の頂上で', 'ミルシェが仲間に', 'タイトルの意味が', '最後の街の名前',
    'まさかの再登場', 'クリア後のあの場面', '8.0 のラストで', 'ヴァルドが…',
  ];
  const MASK = '●●●●';
  const FONT = '"Umbrella Rounded", "Hiragino Maru Gothic ProN", "Noto Sans JP", sans-serif';

  let W = 0, H = 0, DPR = 1, phone = false;
  let tiles = [], drops = [], splashes = [];
  let hits = 0, shownHits = -1;
  let t = 0, spawnAcc = 0, running = false, visible = true, ready = false;
  const umb = { x: 0, y: 0, vx: 0, tx: 0, ty: 0, R: 160, tilt: 0, lastInput: -10 };
  let rng = mulberry(7);

  function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let r = Math.imul(a ^ (a >>> 15), 1 | a); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
  const rand = (a, b) => a + (b - a) * rng();

  function layout() {
    const r = hero.getBoundingClientRect();
    W = Math.max(320, r.width); H = Math.max(480, r.height);
    phone = W < 760;
    DPR = Math.min(window.devicePixelRatio || 1, phone ? 1.5 : 1.75);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    umb.R = phone ? Math.min(W * 0.3, 130) : Math.max(150, Math.min(Math.min(W, H) * 0.24, 240));
    umb.baseX = phone ? W * 0.5 : W * 0.7;
    umb.baseY = phone ? H * 0.8 : H * 0.56;
    if (!umb.x) { umb.x = umb.tx = umb.baseX; }
    umb.y = umb.ty = umb.baseY;
    const nd = phone ? 90 : 240;
    drops = [];
    for (let i = 0; i < nd; i++) drops.push(newDrop(true));
  }

  function newDrop(anywhere) {
    const z = rand(0.25, 1);
    return { x: rand(-0.1, 1.1) * W, y: anywhere ? rand(0, H) : rand(-80, -10), z, len: 8 + z * 22, v: 700 + z * 900 };
  }

  function measure(text, size) { ctx.font = `700 ${size}px ${FONT}`; return ctx.measureText(text).width; }

  function newTile() {
    const z = rng() < 0.55 ? rand(0.78, 1) : rand(0.35, 0.7);
    const size = Math.round((phone ? 11 : 13) + z * (phone ? 6 : 9));
    const text = PHRASES[Math.floor(rng() * PHRASES.length)];
    const near = z > 0.75;
    // 手前の言葉は傘の上に落ちやすいよう、傘のまわりから多めに降らせる
    const x = near && rng() < 0.85 ? umb.x + rand(-1, 1) * umb.R : rand(0.04, 0.96) * W;
    return {
      x, y: -40, vx: rand(-20, 20), vy: rand(40, 90) * z, a: rand(-0.25, 0.25), va: rand(-0.6, 0.6),
      z, size, text, near, w: measure(text, size) + size * 1.4, h: size * 2, hit: false, flip: 0, life: 0,
    };
  }

  function addHit() {
    hits++;
  }

  function step(dt) {
    t += dt;
    // 傘: 入力がしばらくなければ、ゆっくり左右にゆれる
    if (t - umb.lastInput > 2.2) {
      umb.tx = umb.baseX + Math.sin(t * 0.55) * (phone ? W * 0.16 : W * 0.12);
      umb.ty = umb.baseY + Math.sin(t * 1.1) * 6;
    }
    const ax = (umb.tx - umb.x) * 38 - umb.vx * 11;
    umb.vx += ax * dt; umb.x += umb.vx * dt;
    umb.y += (umb.ty - umb.y) * Math.min(1, dt * 8);
    umb.tilt += (Math.max(-0.28, Math.min(0.28, -umb.vx * 0.0011)) - umb.tilt) * Math.min(1, dt * 10);

    // 言葉を降らせる
    const max = phone ? 16 : 30;
    spawnAcc += dt * (phone ? 3 : 3.6);
    while (spawnAcc > 1) { spawnAcc--; if (tiles.length < max) tiles.push(newTile()); }

    const g = 520;
    const cx = umb.x, cy = umb.y, rx = umb.R * 1.02, ry = umb.R * 0.6;
    for (const p of tiles) {
      p.life += dt;
      p.vy += g * p.z * dt;
      p.vy = Math.min(p.vy, 260 + p.z * 380);
      p.vx *= 1 - dt * 0.4;
      p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.va * dt;
      if (p.hit) p.flip = Math.min(1, p.flip + dt * 3.2);
      if (!p.near) continue;
      // 傘（上半分の楕円）との当たり判定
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
          p.vx += umb.vx * 0.7 + nx * 120; p.vy -= 60;
          p.va = Math.max(-2.5, Math.min(2.5, p.va + nx * 1.5 + umb.vx * 0.002));
          if (!p.hit) { p.hit = true; addHit(); burst(p.x, p.y + p.h * 0.4, 10, true); }
        }
      }
    }
    tiles = tiles.filter((p) => p.y < H + 80 && p.x > -300 && p.x < W + 300);

    // 雨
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
    for (const s of splashes) { s.life -= dt; s.vy += 900 * dt; s.x += s.vx * dt; s.y += s.vy * dt; }
    splashes = splashes.filter((s) => s.life > 0);
  }

  function burst(x, y, n, big) {
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + rand(-1.2, 1.2);
      const sp = rand(80, big ? 340 : 200);
      splashes.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.25, big ? 0.6 : 0.35), big });
    }
    if (splashes.length > 260) splashes.splice(0, splashes.length - 260);
  }

  // ---- 描画 ----

  // 言葉の札は、作るときに一度だけ小さな canvas に描いておき、毎フレームは貼るだけにする（軽さのため）
  function sprite(p, masked) {
    const text = masked ? MASK : p.text;
    const w = masked ? measure(MASK, p.size) + p.size * 1.4 : p.w, h = p.h;
    const blur = !p.near && !phone ? (1 - p.z) * 4 : 0; // 奥の言葉はぼかす（被写界深度）
    const pad = Math.ceil(blur * 2 + (masked ? 12 : 3));
    const c = document.createElement('canvas');
    c.width = Math.ceil((w + pad * 2) * DPR); c.height = Math.ceil((h + pad * 2) * DPR);
    const g = c.getContext('2d');
    g.scale(DPR, DPR); g.translate(pad + w / 2, pad + h / 2);
    if (blur) g.filter = `blur(${blur.toFixed(1)}px)`;
    g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, h / 2);
    if (masked) {
      g.fillStyle = 'rgba(190, 224, 255, 0.95)';
      g.shadowColor = 'rgba(140, 200, 255, 0.7)'; g.shadowBlur = 10 * DPR;
      g.fill(); g.shadowBlur = 0;
      g.fillStyle = '#0b2f52';
    } else {
      g.fillStyle = p.near ? 'rgba(20, 30, 52, 0.86)' : 'rgba(30, 44, 74, 0.7)';
      g.fill();
      g.lineWidth = 1.2; g.strokeStyle = p.near ? 'rgba(255, 140, 165, 0.75)' : 'rgba(255, 160, 180, 0.35)';
      g.stroke();
      g.fillStyle = '#ffe9ee';
    }
    g.font = `700 ${p.size}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 0, 1);
    return { c, w: w + pad * 2, h: h + pad * 2 };
  }

  function drawTile(p) {
    const masked = p.flip > 0.5;
    const sy = Math.max(0.06, Math.abs(Math.cos(p.flip * Math.PI)));
    let alpha = p.near ? 1 : 0.18 + p.z * 0.4;
    // スマホでは見出しの上を避け、霧の中から現れるように
    if (phone) alpha *= Math.max(0, Math.min(1, (p.y - H * 0.56) / 50));
    if (alpha <= 0.01) return;
    const sp = masked ? (p.sprM ||= sprite(p, true)) : (p.spr ||= sprite(p, false));
    ctx.globalAlpha = alpha;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.scale(1, sy);
    ctx.drawImage(sp.c, -sp.w / 2, -sp.h / 2, sp.w, sp.h);
    ctx.globalAlpha = 1;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  function drawDrops(near) {
    ctx.lineCap = 'round';
    // 色の変更を減らすため、奥行きを 3 段にまとめて 1 本の線として描く
    const bands = near ? [[0.7, 0.85], [0.85, 1.01]] : [[0, 0.45], [0.45, 0.7]];
    for (const [a, b] of bands) {
      const z = (a + b) / 2;
      ctx.strokeStyle = `rgba(190, 220, 255, ${(0.08 + z * 0.32).toFixed(2)})`;
      ctx.lineWidth = 0.6 + z * 1.1;
      ctx.beginPath();
      for (const d of drops) {
        if (d.z < a || d.z >= b) continue;
        ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.len * 0.12, d.y - d.len);
      }
      ctx.stroke();
    }
  }

  function canopyPath(R) {
    const ry = R * 0.62, n = 7;
    ctx.beginPath();
    ctx.ellipse(0, 0, R, ry, 0, Math.PI, 0);
    // ふちのスカラップ
    for (let i = n; i > 0; i--) {
      const x1 = -R + (2 * R * i) / n, x0 = -R + (2 * R * (i - 1)) / n;
      ctx.quadraticCurveTo((x0 + x1) / 2, -R * 0.13, x0, 0);
    }
    ctx.closePath();
  }

  // 傘も大きさが変わったときだけ描き直す
  let umbSprite = null;
  function drawUmbrella() {
    const R = umb.R;
    if (!umbSprite || umbSprite.R !== R || umbSprite.dpr !== DPR) {
      const size = R * 4.6;
      const c = document.createElement('canvas');
      c.width = c.height = Math.ceil(size * DPR);
      const real = ctx;
      ctx = c.getContext('2d');
      ctx.scale(DPR, DPR); ctx.translate(size / 2, size / 2);
      paintUmbrella(R);
      ctx = real;
      umbSprite = { c, size, R, dpr: DPR };
    }
    ctx.save();
    ctx.translate(umb.x, umb.y); ctx.rotate(umb.tilt);
    ctx.drawImage(umbSprite.c, -umbSprite.size / 2, -umbSprite.size / 2, umbSprite.size, umbSprite.size);
    ctx.restore();
  }

  function paintUmbrella(R) {
    ctx.save();
    // 傘の下の明かり
    const glow = ctx.createRadialGradient(0, R * 0.2, 0, 0, R * 0.2, R * 2.1);
    glow.addColorStop(0, 'rgba(140, 200, 255, 0.22)');
    glow.addColorStop(1, 'rgba(140, 200, 255, 0)');
    ctx.fillStyle = glow; ctx.fillRect(-R * 2.2, -R * 1.6, R * 4.4, R * 3.8);
    // 柄
    ctx.strokeStyle = '#dbeeff'; ctx.lineWidth = Math.max(3, R * 0.028); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, -R * 0.62); ctx.lineTo(0, R * 1.05);
    ctx.arc(R * 0.11, R * 1.05, R * 0.11, Math.PI, 0, true); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -R * 0.62); ctx.lineTo(0, -R * 0.76); ctx.stroke();
    // 傘布
    canopyPath(R);
    const g = ctx.createLinearGradient(0, -R * 0.62, 0, 0);
    g.addColorStop(0, '#e6f3ff'); g.addColorStop(0.45, '#9fcdfb'); g.addColorStop(1, '#3f8de0');
    ctx.fillStyle = g;
    ctx.shadowColor = 'rgba(120, 190, 255, 0.55)'; ctx.shadowBlur = R * 0.35;
    ctx.fill(); ctx.shadowBlur = 0;
    // 骨
    ctx.save(); canopyPath(R); ctx.clip();
    ctx.strokeStyle = 'rgba(11, 47, 82, 0.22)'; ctx.lineWidth = 1.4;
    for (let i = 1; i < 7; i++) {
      const x = -R + (2 * R * i) / 7;
      ctx.beginPath(); ctx.moveTo(0, -R * 0.62); ctx.quadraticCurveTo(x * 0.55, -R * 0.32, x, 0); ctx.stroke();
    }
    // つや
    const sh = ctx.createRadialGradient(-R * 0.35, -R * 0.45, 0, -R * 0.35, -R * 0.45, R * 0.7);
    sh.addColorStop(0, 'rgba(255, 255, 255, 0.55)'); sh.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sh; ctx.fillRect(-R, -R, 2 * R, R);
    ctx.restore();
    // ふちの光
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(0, 0, R, R * 0.62, 0, Math.PI * 1.08, Math.PI * 1.62); ctx.stroke();
    ctx.restore();
  }

  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawDrops(false);
    for (const p of tiles) if (!p.near) drawTile(p);
    drawUmbrella();
    for (const p of tiles) if (p.near) drawTile(p);
    drawDrops(true);
    for (const s of splashes) {
      ctx.fillStyle = s.big ? `rgba(200, 230, 255, ${Math.min(1, s.life * 2.4)})` : `rgba(200, 230, 255, ${s.life * 2})`;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.big ? 2.2 : 1.3, 0, Math.PI * 2); ctx.fill();
    }
    if (hits !== shownHits) { shownHits = hits; hitsEl.textContent = hits.toLocaleString('ja-JP'); }
  }

  // ---- 動きを減らす設定: 止まった 1 枚 ----
  function drawStill() {
    rng = mulberry(11);
    tiles = []; splashes = [];
    umb.x = umb.baseX; umb.y = umb.baseY; umb.vx = 0; umb.tilt = 0;
    const n = phone ? 8 : 14;
    for (let i = 0; i < n; i++) {
      const p = newTile();
      if (p.near) {
        // 傘のふちで跳ねた瞬間の位置に置いて、伏せ字にしておく
        const a = Math.PI + rand(0.15, 2.95);
        const k = rand(1.15, 1.6);
        p.x = umb.x + Math.cos(a) * umb.R * k; p.y = umb.y + Math.sin(a) * umb.R * 0.62 * k - p.h;
        p.hit = true; p.flip = 1; p.a = rand(-0.4, 0.4);
      } else {
        p.y = rand(0.05, 0.9) * H;
      }
      tiles.push(p);
    }
    hits = tiles.filter((p) => p.hit).length;
    draw();
  }

  // ---- ループ ----
  let last = 0;
  function frame(now) {
    if (!running) return;
    const dt = Math.min(1 / 30, (now - last) / 1000 || 1 / 60);
    last = now;
    const c0 = performance.now();
    step(dt); draw();
    perf.push(now); cost.push(performance.now() - c0);
    if (perf.length > 2000) { perf.splice(0, 1000); cost.splice(0, 1000); }
    requestAnimationFrame(frame);
  }
  const perf = [], cost = [];
  function start() {
    if (!ready || running || MANUAL || reduceMq.matches || !visible || document.hidden) return;
    running = true; last = performance.now(); requestAnimationFrame(frame);
  }
  function stop() { running = false; }

  function setPointer(x, y) {
    const r = canvas.getBoundingClientRect();
    umb.tx = Math.max(umb.R * 0.6, Math.min(W - umb.R * 0.6, x - r.left));
    if (!phone) umb.ty = Math.max(H * 0.35, Math.min(H * 0.78, y - r.top + umb.R * 0.2));
    umb.lastInput = t;
  }
  hero.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) setPointer(e.clientX, e.clientY); });
  hero.addEventListener('pointerdown', (e) => setPointer(e.clientX, e.clientY));

  new IntersectionObserver((es) => { visible = es[0].isIntersecting; visible ? start() : stop(); }).observe(hero);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  function applyMotion() {
    if (reduceMq.matches) { stop(); drawStill(); } else { rng = mulberry(7); tiles = []; start(); }
  }
  reduceMq.addEventListener('change', applyMotion);
  let rz = 0;
  window.addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { layout(); if (reduceMq.matches || MANUAL) draw(); }); });

  // 録画・計測用の口
  window.__proto = {
    step(ms) { const n = Math.max(1, Math.round(ms / (1000 / 120))); for (let i = 0; i < n; i++) step(ms / 1000 / n); draw(); },
    pointer(x, y) { setPointer(x, y); },
    perf, cost,
    get hits() { return hits; },
  };

  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => {
    layout();
    ready = true;
    // 開いた瞬間から降っているように、少し先まで進めておく（数えた数は 0 に戻す）
    if (!reduceMq.matches) { for (let i = 0; i < 90; i++) step(1 / 60); hits = 0; }
    if (reduceMq.matches) drawStill();
    else if (MANUAL) draw();
    else start();
  });
})();
