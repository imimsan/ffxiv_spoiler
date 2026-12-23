// 重さの試験: 拡張機能を読み込んだ本物の Chromium（headless）で、X に似せたタイムライン（300 件）を
// CPU を遅くして流し、拡張機能の処理の量を測る。予算を超えたら失敗にする。
//
//   npm run perf                        # 30 秒スクロール × 3 回、60 秒メモリ
//   PERF_SCROLL_SECONDS=60 PERF_MEMORY_SECONDS=600 npm run perf   # 長め（10 分）
//
// 本物の X には接続しない（x.com への通信はこの見本に差し替え、ほかは 503 を返す）。
// 最終確認は、本物の X を開いて Chrome のタスクマネージャーで見る。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const puppeteer = require('puppeteer');
const { page: mockPage } = require('./mock-x.js');
const { offlineCopy, OFFLINE_ARGS } = require('./offline.js');

// PERF_EXTENSION で、比べたい別の版のフォルダを指定できる
const EXT = process.env.PERF_EXTENSION || path.join(__dirname, '../../extension');
const SCROLL_S = +(process.env.PERF_SCROLL_SECONDS || 30);
const MEM_S = +(process.env.PERF_MEMORY_SECONDS || 60);
// 拡張機能あり・なしを交互に何回か流して、真ん中の値で比べる（共有の CI 機はぶれが大きいため）
const ROUNDS = Math.max(1, +(process.env.PERF_ROUNDS || 3));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// CPU を何倍遅くするかは、機械の速さに合わせて決める（calibrate）。PERF_CPU で決め打ちもできる。
// 共有の CI 機は、速さが回ごとに違う。どれも 4 倍遅くしていたときは、遅い機械では、条件そのものが重くなっていた
// （2026-12-23: 中身が同じでも、50ms を超えて延びた時間が 0.2% の回と 2.3% の回があった。拡張機能なしでも、長いコマが 0 回の機械と 78 回の機械があった）。
// そこで、拡張機能なしの見本を流したときに、メインスレッドが動いている割合が BUSY_PCT になる倍率を、その場で測って決める
const BUSY_PCT = +(process.env.PERF_BUSY || 26); // 速い CI 機で 4 倍遅くしたときと同じくらい（拡張機能なしなら、60 コマ/秒を保てる）
let RATE = +(process.env.PERF_CPU || 0);

// 予算（ここを超えたら失敗）
const BUDGET = {
  judgePerNewPost: 1.02, // 新しい投稿 1 件あたりの判定（戻ってきた投稿は 0 回のはず）
  extractPerAddedPost: 1.1, // 投稿 1 件あたりの読み取り
  maxBatchMs: 12, // 1 回のまとまりの処理の最大（目標は 8ms。ガベージコレクションなどのぶれで、まれに少し超える）
  over8Share: 0.01, // 8ms を超えたまとまりの割合
  extensionSharePct: 5, // スクロール中の拡張機能の処理の割合
  idleMsPerSec: 2, // 何もしないときの処理（1 秒あたり）
  hiddenMsPerSec: 1, // タブが隠れているときの処理（1 秒あたり）
  layoutReadsInObserver: 0, // 監視の中での見た目の読み取り
  longFramesPct: 2, // コマが 50ms を超えて延びた時間の、拡張機能なしより増えた分（流した時間に対する割合）
  droppedFramesPct: 5, // 落ちたフレームの、拡張機能なしより増えた分（描けたフレームに対する割合）
  heapGrowthMB: 3, // 長くスクロールしたときのメモリの増え方（前半と後半の差）
  framesVsBaselineMin: 0.8, // 描けたフレームの数（拡張機能なしの何倍以上）。描画が重いと減る
  // 投稿 1 件を足すたびの、メインスレッドの仕事の量（拡張機能なしの何倍まで）。50ms などの境目がないので、描画が重くなったときに気づける。
  // 2026-12-23 の実測は、手元と CI で 1.15〜1.30 倍、本番のリストを当てた参考の計測で 1.45〜1.51 倍。空振りしないよう、少し余裕を持たせる
  workPerPost: 1.5,
  blankPosts: 12, // 判定を待っていて、まだ描いていない投稿の数（1 秒ごとに数えた真ん中の値）。X が 1 度に足す 6 件の 2 回分まで
};

// 計測用の 2 ファイルを content_scripts に差し込んだ写しを作る
function prepare() {
  // 本番のサーバーにはつながない写し
  const dir = offlineCopy(EXT);
  fs.mkdirSync(path.join(dir, 'perf'));
  fs.copyFileSync(path.join(__dirname, 'inst-pre.js'), path.join(dir, 'perf/pre.js'));
  fs.copyFileSync(path.join(__dirname, 'inst-post.js'), path.join(dir, 'perf/post.js'));
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const js = m.content_scripts[0].js;
  js.splice(js.indexOf('src/content/content.js'), 0, 'perf/post.js');
  js.unshift('perf/pre.js');
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  return dir;
}

// 配られたリストの見本（本物の語は使わない。投稿の本文には出てこない作りの語）。
// 話題の語「FF14」だけは、見本の投稿にも出てくる。これがないと、画像のカバーも FF14 勢の自動判定もほとんど動かず、実際より軽く見える
// （2026-12-22: 出てこない語だけのリストでは処理の割合が 2%、本番のリストでは 4〜6% だった）
function sharedList() {
  const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
  const word = (i, k) => `${k}${i.toString(36)}ぱむ${(i * 7919).toString(36)}`;
  const n = +(process.env.PERF_SHARED_WORDS || 2000);
  const spoiler = Array.from({ length: n }, (_, i) => word(i, 'ねた'));
  const related = ['FF14', ...Array.from({ length: n - 1 }, (_, i) => word(i, 'かん'))];
  const authors = Array.from({ length: Math.floor(n / 2) }, (_, i) => `perf_author_${i}`);
  return { version: 'perf', spoiler: enc(spoiler), related: enc(related), authors: enc(authors), counts: { spoiler: n, related: n, authors: authors.length } };
}

async function readPerf(p) {
  return p.evaluate(() => {
    document.dispatchEvent(new CustomEvent('sf-perf-read'));
    const a = document.documentElement.getAttribute('data-sf-perf');
    return a ? JSON.parse(a) : null;
  });
}

// 見本のページを開く（x.com への通信は見本に差し替え、ほかは 503 を返す）
const metrics = async (cdp) => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
const busyMs = async (cdp) => (await metrics(cdp)).TaskDuration * 1000;
async function openMock(b) {
  const p = await b.newPage();
  await p.setRequestInterception(true);
  p.on('request', (q) => {
    if (q.url().startsWith('https://x.com/')) q.respond({ contentType: 'text/html; charset=utf-8', body: mockPage({ count: 300 }) });
    else if (q.url().startsWith('data:')) q.continue();
    else q.respond({ status: 503, body: '' });
  });
  const cdp = await p.createCDPSession();
  await cdp.send('Performance.enable');
  return [p, cdp];
}

async function calibrate() {
  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', ...OFFLINE_ARGS, '--window-size=1280,900'], defaultViewport: { width: 1280, height: 900 } });
  try {
    const [p, cdp] = await openMock(b);
    await p.goto('https://x.com/home', { waitUntil: 'load' });
    await sleep(1500);
    await p.evaluate(() => __mock.startScroll());
    await sleep(3000);
    let rate = 3;
    let share = 0;
    for (let i = 0; i < 4; i++) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      await sleep(500);
      const t = Date.now();
      const b0 = await busyMs(cdp);
      await sleep(3000);
      share = ((await busyMs(cdp)) - b0) / (Date.now() - t) * 100;
      rate = Math.min(10, Math.max(1, (rate * BUSY_PCT) / share));
    }
    console.log(`この機械では、CPU を ${rate.toFixed(2)} 倍遅くする（拡張機能なしの忙しさが ${BUSY_PCT}% になる倍率。最後に測った値は ${share.toFixed(1)}%）`);
    return rate;
  } finally {
    await b.close();
  }
}

async function run(withExtension, full) {
  const ext = withExtension ? prepare() : null;
  const args = ['--no-sandbox', ...OFFLINE_ARGS, '--window-size=1280,900'];
  if (ext) args.push(`--disable-extensions-except=${ext}`, `--load-extension=${ext}`);
  const b = await puppeteer.launch({ headless: true, args, defaultViewport: { width: 1280, height: 900 } });
  const r = {};
  try {
    if (ext) {
      const sw = await (await b.waitForTarget((t) => t.type() === 'service_worker', { timeout: 20000 })).worker();
      await sleep(1000);
      const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
      await sw.evaluate(async (myWords, shared, real) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({
          settings: Object.assign({}, settings, { level: 3, levelChosen: true, palette: 'pink' }),
          myWords,
          introSeen: Date.now(),
          // 配られたリストも本番に近い大きさにしておく（語 2,000 件ずつ・FF14 勢 1,000 人）。
          // PERF_REAL_LIST=1 のときは、本番で配っているリストと遠隔設定そのもの（読むだけ）
          shared: real ? real.shared : shared,
          ...(real && real.remoteConfig ? { remoteConfig: real.remoteConfig } : {}),
        });
      }, enc(['ヴァルド', 'ゼノリス', 'アルヴィナ'].map((v) => ({ v, kind: 'spoiler' }))), sharedList(), REAL);
      for (const t of b.targets()) if (t.type() === 'page' && t.url().includes('welcome')) await (await t.page()).close();
    }
    const [p, cdp] = await openMock(b);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
    await cdp.send('HeapProfiler.enable');
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576;
    };
    await p.goto('https://x.com/home', { waitUntil: 'load' });
    await sleep(4000);
    // なじませる: 15 秒スクロールして、FF14 勢の自動判定が落ち着くまで待つ（測るのはそのあと）
    await p.evaluate(() => __mock.startScroll());
    await sleep(15000);
    await p.evaluate(() => __mock.stop());
    await sleep(5000);
    if (ext) await p.evaluate(() => document.dispatchEvent(new CustomEvent('sf-perf-reset')));
    const B = ext ? await readPerf(p) : null;
    const m0 = await p.evaluate(() => ({ added: __mock.added, returning: __mock.returning }));

    // スクロール（X のテーマも途中で 2 回変える）
    await p.evaluate(() => { __mock.reset(); __mock.startScroll(); __mock.startLiving(); });
    const ts = Date.now();
    const work0 = await busyMs(cdp);
    for (let s = 0; s < SCROLL_S; s++) {
      if (s === Math.floor(SCROLL_S / 3)) await p.evaluate(() => __mock.setTheme('dark'));
      if (s === Math.floor((2 * SCROLL_S) / 3)) await p.evaluate(() => __mock.setTheme('dim'));
      await sleep(1000);
      if (ext) (r.blank = r.blank || []).push(await p.evaluate(() => document.querySelectorAll('article[data-testid="tweet"]:not([data-sf-done])').length));
    }
    const wall = Date.now() - ts;
    const work = (await busyMs(cdp)) - work0;
    const M = await p.evaluate(() => ({ ...__mock }));
    r.frames = M.frames;
    r.droppedFrames = M.longFrames;
    r.longTasks = M.longTasks;
    r.loaf = Object.fromEntries(Object.entries(M.loaf || {}).map(([k, v]) => [k, Math.round(v)]));
    const added = M.added - m0.added;
    r.workPerPost = +(work / added).toFixed(3);
    const newPosts = added - (M.returning - m0.returning);
    if (ext) {
      const P = await readPerf(p);
      Object.assign(r, {
        postsAdded: added,
        newPosts,
        judgePerNewPost: (P.judgeWork - B.judgeWork) / newPosts,
        extractPerAddedPost: (P.extract - B.extract) / added,
        maxBatchMs: P.maxBatchMs,
        over8Share: (P.over8 - B.over8) / Math.max(1, P.calls - B.calls),
        extensionSharePct: ((P.busyMs - B.busyMs) / wall) * 100,
        layoutReadsInObserver: P.layoutReadsInObserver,
      });
    }
    if (ext && full) {
      // 何もしない 20 秒（X が経過時間やいいねの数だけ書き換える）
      await p.evaluate(() => { __mock.stop(); __mock.startLiving(); });
      await sleep(1000);
      const I0 = await readPerf(p);
      await sleep(20000);
      const I1 = await readPerf(p);
      r.idleMsPerSec = (I1.busyMs - I0.busyMs) / 20;
      // タブを隠す 20 秒
      const other = await b.newPage();
      await other.bringToFront();
      await sleep(500);
      r.hiddenState = await p.evaluate(() => document.visibilityState);
      const H0 = await readPerf(p);
      await sleep(20000);
      const H1 = await readPerf(p);
      r.hiddenMsPerSec = (H1.hiddenBusyMs - H0.hiddenBusyMs) / 20;
      await p.bringToFront();
      await p.evaluate(() => __mock.stop());
      // 長くスクロールしたときのメモリ（ガベージコレクションのあと、15 秒ごと）
      if (MEM_S > 0) {
        await p.evaluate(() => __mock.startScroll());
        const samples = [];
        for (let s = 0; s < MEM_S; s += 15) {
          await sleep(15000);
          samples.push(await heap());
        }
        await p.evaluate(() => __mock.stop());
        const third = Math.max(1, Math.floor(samples.length / 3));
        const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
        r.heapSamplesMB = samples.map((x) => +x.toFixed(1));
        r.heapGrowthMB = avg(samples.slice(-third)) - avg(samples.slice(0, third));
        r.memoryPosts = await p.evaluate(() => __mock.added);
      }
    }
  } finally {
    await b.close();
    if (ext) fs.rmSync(ext, { recursive: true, force: true });
  }
  return r;
}

const median = (a) => {
  const v = [...a].sort((x, y) => x - y);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};

// 本番で配っているリストと遠隔設定を読む（GET だけ。拡張機能そのものは本番につながない）
let REAL = null;
async function loadRealList() {
  const api = /API_BASE:\s*'([^']+)'/.exec(fs.readFileSync(path.join(EXT, 'src/shared/config.js'), 'utf8'))[1];
  const get = async (p) => (await fetch(api + p)).json();
  const v = await get('/v1/version');
  const list = await get(`/v1/list?v=${encodeURIComponent(v.list)}`);
  const conf = v.config ? await get(`/v1/config?v=${encodeURIComponent(v.config)}`) : null;
  REAL = {
    shared: { version: list.version, spoiler: list.spoiler, related: list.related, authors: list.authors, counts: list.counts },
    remoteConfig: conf ? { version: conf.version, body: conf.config } : null,
  };
  console.log('本番のリスト:', JSON.stringify(list.counts), '遠隔設定:', conf ? JSON.stringify(conf.config) : 'なし');
}

async function main() {
  if (process.env.PERF_REAL_LIST) await loadRealList();
  if (!RATE) RATE = await calibrate();
  const bases = [];
  const exts = [];
  let cur = null;
  for (let i = 0; i < ROUNDS; i++) {
    bases.push(await run(false));
    const e = await run(true, i === 0);
    if (i === 0) cur = e;
    exts.push(e);
  }
  const over50 = (x) => x.loaf.ms - 50 * x.loaf.n; // 1 コマごとの、50ms を超えた分の合計
  const base = {
    frames: median(bases.map((x) => x.frames)),
    longFramesMs: median(bases.map(over50)),
    droppedFrames: median(bases.map((x) => x.droppedFrames)),
    workPerPost: Math.min(...bases.map((x) => x.workPerPost)),
  };
  // 機械の都合でぶれる値は、何回か流した真ん中の値を使う。仕事の量だけは、いちばん少なかった回どうしで比べる
  // （ほかの仕事にじゃまされると増えるだけで、減ることはないため）
  const ext = {
    frames: median(exts.map((x) => x.frames)),
    longFramesMs: median(exts.map(over50)),
    droppedFrames: median(exts.map((x) => x.droppedFrames)),
    workPerPost: Math.min(...exts.map((x) => x.workPerPost)),
    maxBatchMs: median(exts.map((x) => x.maxBatchMs)),
    extensionSharePct: median(exts.map((x) => x.extensionSharePct)),
    blankPosts: median(exts.map((x) => median(x.blank))),
  };
  const checks = [
    ['新しい投稿 1 件あたりの判定', cur.judgePerNewPost, BUDGET.judgePerNewPost, '回'],
    ['投稿 1 件あたりの読み取り', cur.extractPerAddedPost, BUDGET.extractPerAddedPost, '回'],
    ['判定が追いつかず、空白のまま待っている投稿', ext.blankPosts, BUDGET.blankPosts, '件'],
    ['1 回のまとまりの最大', ext.maxBatchMs, BUDGET.maxBatchMs, 'ms'],
    ['8ms を超えたまとまりの割合', cur.over8Share, BUDGET.over8Share, ''],
    ['スクロール中の拡張機能の処理の割合', ext.extensionSharePct, BUDGET.extensionSharePct, '%'],
    ['投稿 1 件あたりのメインスレッドの仕事（拡張機能なしの何倍か）', ext.workPerPost / base.workPerPost, BUDGET.workPerPost, '倍'],
    ['何もしないときの処理', cur.idleMsPerSec, BUDGET.idleMsPerSec, 'ms/秒'],
    ['タブが隠れているときの処理', cur.hiddenMsPerSec, BUDGET.hiddenMsPerSec, 'ms/秒'],
    ['監視の中での見た目の読み取り', cur.layoutReadsInObserver, BUDGET.layoutReadsInObserver, '回'],
    // 拡張機能なしとの比べ。50ms を超えたコマの数や、そのコマの時間をまるごと足した値は使わない。49ms なら 0、51ms なら 51 と数えるので、
    // 遅い機械では、少しの差が何倍にもなる（2026-12-22 の CI: 同じ版で 0.3〜12.8% とぶれた）。超えた分だけを足すと、同じ記録で 0.1〜1.0% に収まり、
    // 重い版（0.2.5 までの版に本番のリストを当てたとき）は 4.6% まで上がる
    ['コマが 50ms を超えて延びた時間（拡張機能なしより増えた分）', (ext.longFramesMs - base.longFramesMs) / (SCROLL_S * 10), BUDGET.longFramesPct, '%'],
    // これも、前は「何倍か」を比べていた。CI の機械では拡張機能なしの側が 1〜73 コマとぶれ、同じ版でも 0.9〜2.6 倍になって当てにならないので、
    // 増えた分で比べる（2026-12-22 までの CI: 0.3.0 で 0.4〜2.9%。0.2.5 までの版は、本番のリストを当てると 1.7〜7.7%）
    ['落ちたフレーム（拡張機能なしより増えた分）', ((ext.droppedFrames - base.droppedFrames) / Math.max(1, ext.frames)) * 100, BUDGET.droppedFramesPct, '%'],
  ];
  // 下回ったら失敗する項目（4 つ目に min を付ける）
  checks.push(['描けたフレーム（拡張機能なしとの比）', ext.frames / Math.max(1, base.frames), BUDGET.framesVsBaselineMin, '倍', 'min']);
  if (MEM_S > 0) checks.push(['長くスクロールしたときのメモリの増え方', cur.heapGrowthMB, BUDGET.heapGrowthMB, 'MB']);
  let ok = true;
  console.log(`スクロール ${SCROLL_S} 秒 × ${ROUNDS} 回（あり・なしを交互）・メモリ ${MEM_S} 秒・CPU ${RATE.toFixed(2)} 倍遅く・投稿 300 件`);
  for (const [name, v, lim, unit, kind] of checks) {
    const pass = kind === 'min' ? v >= lim : v <= lim;
    if (!pass) ok = false;
    console.log(`${pass ? '○' : '×'} ${name}: ${(+v).toFixed(2)}${unit}（予算 ${lim}${unit} ${kind === 'min' ? '以上' : 'まで'}）`);
  }
  console.log(JSON.stringify({ baseline: bases, extension: exts.map((e, i) => (i === 0 ? e : { frames: e.frames, workPerPost: e.workPerPost, droppedFrames: e.droppedFrames, longTasks: e.longTasks, loaf: e.loaf, maxBatchMs: e.maxBatchMs, extensionSharePct: e.extensionSharePct, blank: e.blank })) }));
  if (cur.hiddenState !== 'hidden') console.log('注意: タブを隠せなかったので、隠れているときの値は当てにならない');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
