// 登録サイトのトップ 1 場面目（仕様 2.19）: ネタバレの言葉が雨と一緒に降り、傘に当たると跳ねて伏せ字になる。
// 手前の言葉だけ傘に当たり、奥の言葉は傘の後ろを通る（奥行き）。
// 動きを減らす設定では、止まった 1 枚の絵だけを描く。
// ガラスのデザイン（2026-12-21）: 傘は右のガラスのカードの丸の中に置き、マウスで動かせる。色は style.css の変数から読む。
// 提供が終わったあとは「雨上がり」で、何も降らせない。遠隔設定の日付で「まだ終わっていない」とわかったら、そこで降らせ始める
(() => {
  const ended = () => !!window.SF_STATE && SF_STATE.phase === 'ended';
  if (!ended()) return rain();
  addEventListener('sf-phase', () => ended() || rain(), { once: true });
})();

function rain() {
  'use strict';
  const canvas = document.getElementById('rain');
  const hero = canvas.closest('.hero');
  const spot = document.getElementById('umb-spot'); // 傘の置き場所（ガラスのカードの丸）
  const copy = hero.querySelector('.hero-copy');
  const hitsEl = document.getElementById('hits');
  const head = hero.querySelector('.hc-head'); // カードの見出し。この上では言葉の札を薄くして、文字を読めるようにする
  let headBox = null;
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
  const MASK = '●●●●●';
  const FONT = '"Inter", "Zen Kaku Gothic New", "Hiragino Sans", "Noto Sans JP", sans-serif';
  // 色（テーマごとに style.css で決めている）
  const C = {};
  function readColors() {
    const cs = getComputedStyle(hero);
    for (const [k, v] of Object.entries({ rain: '--rain', fg: '--fg', soft: '--soft', edge: '--edge', hi: '--hi', umb: '--umb', umbline: '--umbline', glow: '--glow', tile: '--tile', tileM: '--tile-m' })) {
      C[k] = cs.getPropertyValue(v).trim() || '#fff';
    }
  }
  // 傘の絵（ポップアップの大きな傘と同じ形。170×150 の枠で、ふちの真ん中が 85,98）
  const CANOPY = 'M85 14 A74 74 0 0 0 11 98 Q25.8 89 40.6 98 Q55.4 89 70.2 98 Q85 89 99.8 98 Q114.6 89 129.4 98 Q144.2 89 159 98 A74 74 0 0 0 85 14 Z';
  const PANELS = [
    'M85 14 A74 74 0 0 0 11 98 Q25.8 89 40.6 98 A44.4 74 0 0 1 85 14 Z',
    'M85 14 A44.4 74 0 0 0 40.6 98 Q55.4 89 70.2 98 A14.8 74 0 0 1 85 14 Z',
    'M85 14 A14.8 74 0 0 0 70.2 98 Q85 89 99.8 98 A14.8 74 0 0 0 85 14 Z',
    'M85 14 A14.8 74 0 0 1 99.8 98 Q114.6 89 129.4 98 A44.4 74 0 0 0 85 14 Z',
    'M85 14 A44.4 74 0 0 1 129.4 98 Q144.2 89 159 98 A74 74 0 0 0 85 14 Z',
  ];
  const STICK = 'M85 14V5M85 98V134a8 8 0 0 0 16 0';
  const CANOPY_H = 84 / 74; // 傘布の高さ（半径 R に対して）

  let W = 0, H = 0, DPR = 1, phone = false, stacked = false; // stacked: 見出しの下にカードが回り込んでいる（狭い画面）
  let tiles = [], drops = [], splashes = [];
  let hits = 0, shownHits = -1;
  let t = 0, spawnAcc = 0, running = false, visible = true, ready = false;
  const umb = { x: 0, y: 0, vx: 0, tx: 0, ty: 0, R: 90, tilt: 0, lastInput: -10 };
  let rng = mulberry(7);

  function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let r = Math.imul(a ^ (a >>> 15), 1 | a); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
  const rand = (a, b) => a + (b - a) * rng();

  function layout() {
    const r = hero.getBoundingClientRect();
    W = Math.max(320, r.width); H = Math.max(480, r.height);
    phone = W < 760;
    DPR = Math.min(window.devicePixelRatio || 1, phone ? 1.5 : 1.75);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    readColors();
    place();
    stacked = copy.getBoundingClientRect().bottom <= spot.getBoundingClientRect().top + 1;
    if (!umb.x) { umb.x = umb.tx = umb.baseX; }
    umb.y = umb.ty = umb.baseY;
    const nd = phone ? 70 : 160;
    drops = [];
    for (let i = 0; i < nd; i++) drops.push(newDrop(true));
  }

  // 傘の置き場所: ガラスのカードの丸の真ん中（カードはゆっくり上下するので、描くたびに読み直す）
  function place() {
    const c = canvas.getBoundingClientRect(), s = spot.getBoundingClientRect();
    umb.R = Math.max(40, s.width * 0.3134);
    umb.baseX = s.left - c.left + s.width / 2;
    umb.baseY = s.top - c.top + s.height / 2 + umb.R * 0.31;
    const h = head.getBoundingClientRect();
    headBox = { l: h.left - c.left, r: h.right - c.left, y: h.top - c.top + h.height / 2 };
  }

  function newDrop(anywhere) {
    const z = rand(0.25, 1);
    return { x: rand(0, 1.25) * W, y: anywhere ? rand(0, H) : rand(-80, -10), z, len: 8 + z * 22, v: 700 + z * 900 };
  }

  function measure(text, size) { ctx.font = `500 ${size}px ${FONT}`; return ctx.measureText(text).width; }

  function newTile() {
    const z = rng() < 0.55 ? rand(0.78, 1) : rand(0.35, 0.7);
    const size = Math.round((phone ? 10 : 11) + z * (phone ? 4 : 5));
    const text = PHRASES[Math.floor(rng() * PHRASES.length)];
    const near = z > 0.75;
    // 手前の言葉は傘の上に落ちやすいよう、傘のまわりから多めに降らせる
    // 奥の言葉は、見出しにかからないよう右側だけに降らせる（カードが下に回り込む幅では全体）
    const x = near && rng() < 0.85 ? umb.x + rand(-1, 1) * umb.R * 1.5 : rand(stacked ? 0.04 : 0.42, 0.96) * W;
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
      umb.tx = umb.baseX + Math.sin(t * 0.55) * umb.R * 0.14;
      umb.ty = umb.baseY + Math.sin(t * 1.1) * 3;
    }
    const ax = (umb.tx - umb.x) * 38 - umb.vx * 11;
    umb.vx += ax * dt; umb.x += umb.vx * dt;
    umb.y += (umb.ty - umb.y) * Math.min(1, dt * 8);
    umb.tilt += (Math.max(-0.28, Math.min(0.28, -umb.vx * 0.0011)) - umb.tilt) * Math.min(1, dt * 10);

    // 言葉を降らせる
    const max = phone ? 14 : 22;
    spawnAcc += dt * (phone ? 2.2 : 2.6);
    while (spawnAcc > 1) { spawnAcc--; if (tiles.length < max) tiles.push(newTile()); }

    const g = 520;
    const cx = umb.x, cy = umb.y, rx = umb.R * 1.02, ry = umb.R * CANOPY_H;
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
    const wind = -0.19; // デザインの雨と同じ向き（左下へ）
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
    const gap = masked ? p.size * 0.3 : 0; // 伏せ字は字の間をあける
    const w = masked ? measure(MASK, p.size) + gap * MASK.length + p.size * 1.4 : p.w, h = p.h;
    const blur = !p.near && !phone ? (1 - p.z) * 4 : 0; // 奥の言葉はぼかす（被写界深度）
    const pad = Math.ceil(blur * 2 + (masked ? 12 : 3));
    const c = document.createElement('canvas');
    c.width = Math.ceil((w + pad * 2) * DPR); c.height = Math.ceil((h + pad * 2) * DPR);
    const g = c.getContext('2d');
    g.scale(DPR, DPR); g.translate(pad + w / 2, pad + h / 2);
    if (blur) g.filter = `blur(${blur.toFixed(1)}px)`;
    g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, h / 2);
    g.lineWidth = 1;
    if (masked) {
      // 伏せ字: 明るいガラスの札
      g.fillStyle = C.tileM;
      g.shadowColor = C.glow; g.shadowBlur = 10 * DPR;
      g.fill(); g.shadowBlur = 0;
      g.strokeStyle = C.hi; g.stroke();
      g.fillStyle = C.fg;
    } else {
      g.fillStyle = C.tile;
      g.fill();
      g.strokeStyle = C.edge; g.stroke();
      g.fillStyle = p.near ? C.fg : C.soft;
    }
    g.font = `500 ${p.size}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (gap && 'letterSpacing' in g) g.letterSpacing = `${gap.toFixed(1)}px`;
    g.fillText(text, gap / 2, 1);
    return { c, w: w + pad * 2, h: h + pad * 2 };
  }

  function drawTile(p) {
    const masked = p.flip > 0.5;
    const sy = Math.max(0.06, Math.abs(Math.cos(p.flip * Math.PI)));
    let alpha = p.near ? 1 : 0.18 + p.z * 0.4;
    // カードが見出しの下にあるときは見出しの上を避け、カードの少し上から現れるように
    if (stacked) alpha *= Math.max(0, Math.min(1, (p.y - (umb.baseY - umb.R * 3.2)) / 50));
    if (headBox && p.x + p.w / 2 > headBox.l && p.x - p.w / 2 < headBox.r) {
      const near = Math.max(0, 1 - Math.max(0, Math.abs(p.y - headBox.y) - 24) / 30);
      alpha *= 1 - 0.88 * near;
    }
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
    ctx.strokeStyle = C.rain;
    // 色の変更を減らすため、奥行きを 2 段ずつにまとめて 1 本の線として描く
    const bands = near ? [[0.7, 0.85], [0.85, 1.01]] : [[0, 0.45], [0.45, 0.7]];
    for (const [a, b] of bands) {
      const z = (a + b) / 2;
      ctx.globalAlpha = Math.min(1, 0.3 + z * 0.75);
      ctx.lineWidth = 0.6 + z * 0.8;
      ctx.beginPath();
      for (const d of drops) {
        if (d.z < a || d.z >= b) continue;
        ctx.moveTo(d.x, d.y); ctx.lineTo(d.x + d.len * 0.19, d.y - d.len);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 傘も大きさが変わったときだけ描き直す
  let umbSprite = null;
  function drawUmbrella() {
    const R = umb.R;
    if (!umbSprite || Math.abs(umbSprite.R - R) > 0.5 || umbSprite.dpr !== DPR) {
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

  // 原点は傘布のふちの真ん中
  function paintUmbrella(R) {
    const k = R / 74;
    ctx.save();
    ctx.scale(k, k); ctx.translate(-85, -98);
    // 傘布（まわりに明かり）
    ctx.fillStyle = C.umb;
    ctx.shadowColor = C.glow; ctx.shadowBlur = R * 0.4 * DPR;
    ctx.fill(new Path2D(CANOPY));
    ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    // 骨で分かれた 5 枚
    ctx.strokeStyle = C.umbline; ctx.lineWidth = 1.4; ctx.lineJoin = 'round';
    for (const d of PANELS) ctx.stroke(new Path2D(d));
    // 柄と先
    ctx.strokeStyle = C.fg; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.stroke(new Path2D(STICK));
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
      ctx.fillStyle = C.fg;
      ctx.globalAlpha = Math.max(0, Math.min(1, s.big ? s.life * 2.4 : s.life * 2)) * 0.8;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.big ? 2 : 1.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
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
        p.x = umb.x + Math.cos(a) * umb.R * k; p.y = umb.y + Math.sin(a) * umb.R * CANOPY_H * k - p.h;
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
    place(); step(dt); draw();
    perf.push(now); cost.push(performance.now() - c0);
    if (perf.length > 2000) { perf.splice(0, 1000); cost.splice(0, 1000); }
    requestAnimationFrame(frame);
  }
  const perf = [], cost = [];
  function start() {
    if (over || !ready || running || MANUAL || reduceMq.matches || !visible || document.hidden) return;
    running = true; last = performance.now(); requestAnimationFrame(frame);
  }
  function stop() { running = false; }
  // 開いているあいだに、終わりの日が過ぎていたとわかったとき
  let over = false;
  addEventListener('sf-phase', () => {
    over = SF_STATE.phase === 'ended';
    if (over) { stop(); ctx.clearRect(0, 0, canvas.width, canvas.height); } else start();
  });

  function setPointer(x, y) {
    const r = canvas.getBoundingClientRect();
    umb.tx = Math.max(umb.R * 0.6, Math.min(W - umb.R * 0.6, x - r.left));
    if (!stacked) umb.ty = Math.max(umb.R * 1.6, Math.min(H - umb.R * 0.8, y - r.top + umb.R * 0.5));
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
  window.addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { layout(); if (reduceMq.matches) drawStill(); else if (MANUAL) draw(); }); });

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
    hero.classList.add('rain-on'); // 置いてある絵の傘を隠し、canvas の傘に替える
    // 開いた瞬間から降っているように、少し先まで進めておく（数えた数は 0 に戻す）
    if (!reduceMq.matches) { for (let i = 0; i < 90; i++) step(1 / 60); hits = 0; }
    if (reduceMq.matches) drawStill();
    else if (MANUAL) draw();
    else start();
  });
}
