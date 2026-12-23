// 重さの試験: 拡張機能を読み込んだ本物の Chromium（headless）で、X に似せたタイムライン（300 件）を
// CPU を遅くして流し、拡張機能の処理の量を測る。予算を超えたら失敗にする。
//
//   npm run perf                        # 拡張機能あり・なしを 10 秒ずつ交互に 9 組、60 秒メモリ
//   PERF_SCROLL_SECONDS=60 PERF_MEMORY_SECONDS=600 npm run perf   # 長め（18 組、メモリ 10 分）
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
// 拡張機能あり・なしのそれぞれを、合わせて SCROLL_S × ROUNDS 秒流す
const SCROLL_S = +(process.env.PERF_SCROLL_SECONDS || 30);
const ROUNDS = Math.max(1, +(process.env.PERF_ROUNDS || 3));
const MEM_S = +(process.env.PERF_MEMORY_SECONDS || 60);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 共有の CI 機は、速さが機械ごとに違い、流しているあいだにも 1.5 倍くらいぶれる（2026-12-23 の記録: 拡張機能なしの同じ作業が
// 7.5 → 11.1 → 8.9ms）。遅くなったところに当たると、中身が同じでも 50ms の境目を超えるコマが一気に増え、同じ版が落ちたり通ったりしていた。そこで、
//  - 拡張機能あり・なしの 2 つの画面を開いたまま、短い区間（SEG_S 秒）を交互に流し、すぐ隣どうしの組で比べて、組の真ん中の値を使う
//  - CPU を何倍遅くするかは、直前の「なし」の忙しさ（メインスレッドが動いている割合）が BUSY_PCT になるように、組ごとに直す
// BUSY_PCT は、速い CI 機で 4 倍遅くしたときと同じくらい（拡張機能なしなら、60 コマ/秒を保てる）。PERF_CPU を渡すと、倍率を決め打ちにする
const SEG_S = +(process.env.PERF_SEGMENT_SECONDS || 10);
const PAIRS = Math.max(1, Math.round((SCROLL_S * ROUNDS) / SEG_S));
const BUSY_PCT = +(process.env.PERF_BUSY || 26);
const FIXED = +(process.env.PERF_CPU || 0);
let RATE = FIXED || 3;
const THEMES = ['dark', 'dim', 'light'];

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
  workPerPost: 1.5, // 投稿 1 件を足すたびの、メインスレッドの仕事の量（拡張機能なしの何倍まで）。50ms などの境目がないので、描画が重くなったときに気づける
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

// 画面を開いて、測れるようにする
async function open(withExtension) {
  const ext = withExtension ? prepare() : null;
  const args = ['--no-sandbox', ...OFFLINE_ARGS, '--window-size=1280,900'];
  if (ext) args.push(`--disable-extensions-except=${ext}`, `--load-extension=${ext}`);
  const b = await puppeteer.launch({ headless: true, args, defaultViewport: { width: 1280, height: 900 } });
  const side = { b, ext, segs: [] };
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
  const p = await b.newPage();
  // x.com への通信は見本に差し替え、ほかは 503 を返す
  await p.setRequestInterception(true);
  p.on('request', (q) => {
    if (q.url().startsWith('https://x.com/')) q.respond({ contentType: 'text/html; charset=utf-8', body: mockPage({ count: 300 }) });
    else if (q.url().startsWith('data:')) q.continue();
    else q.respond({ status: 503, body: '' });
  });
  const cdp = await p.createCDPSession();
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.enable');
  await p.goto('https://x.com/home', { waitUntil: 'load' });
  await sleep(4000);
  // なじませる: 15 秒スクロールして、FF14 勢の自動判定が落ち着くまで待つ（測るのはそのあと）
  await p.evaluate(() => __mock.startScroll());
  await sleep(15000);
  await p.evaluate(() => __mock.stop());
  await sleep(5000);
  return Object.assign(side, { p, cdp });
}
async function close({ b, ext }) {
  await b.close();
  if (ext) fs.rmSync(ext, { recursive: true, force: true });
}

// CPU を遅くする。測っていない側は 1 倍に戻す（遅くしているあいだは、何もしていなくても機械の力を使うため）
const slow = ({ cdp }, rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
const busyMs = async ({ cdp }) => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value * 1000;
const nextRate = (share) => {
  if (!FIXED) RATE = Math.min(12, Math.max(1, (RATE * BUSY_PCT) / share));
};

// 1 区間流す。X のテーマも途中で 1 回変える
async function segment(side, i) {
  const { p, ext } = side;
  await slow(side, RATE);
  if (ext) await p.evaluate(() => document.dispatchEvent(new CustomEvent('sf-perf-reset')));
  const B = ext ? await readPerf(p) : null;
  const m0 = await p.evaluate(() => {
    __mock.reset();
    __mock.startScroll();
    __mock.startLiving();
    return { added: __mock.added, returning: __mock.returning };
  });
  const t0 = Date.now();
  const w0 = await busyMs(side);
  const blank = [];
  for (let s = 0; s < SEG_S; s++) {
    if (s === Math.floor(SEG_S / 2)) await p.evaluate((t) => __mock.setTheme(t), THEMES[i % THEMES.length]);
    await sleep(1000);
    if (ext) blank.push(await p.evaluate(() => document.querySelectorAll('article[data-testid="tweet"]:not([data-sf-done])').length));
  }
  const work = (await busyMs(side)) - w0;
  const wall = Date.now() - t0;
  const M = await p.evaluate(() => {
    const m = { ...__mock };
    __mock.stop();
    return m;
  });
  await sleep(300); // 残りの判定を終わらせてから数える
  const added = M.added - m0.added;
  const r = {
    rate: +RATE.toFixed(2),
    busyPct: +((work / wall) * 100).toFixed(1),
    frames: M.frames,
    dropped: M.longFrames,
    over50Ms: Math.round(M.loaf.ms - 50 * M.loaf.n), // 1 コマごとの、50ms を超えた分の合計
    long: M.loaf.n,
    added,
    workPerPost: +(work / added).toFixed(3),
    wall,
  };
  if (ext) {
    const P = await readPerf(p);
    Object.assign(r, {
      blank,
      newPosts: added - (M.returning - m0.returning),
      judged: P.judgeWork - B.judgeWork,
      extracted: P.extract - B.extract,
      maxBatchMs: +P.maxBatchMs.toFixed(1),
      over8: P.over8 - B.over8,
      calls: P.calls - B.calls,
      sharePct: +(((P.busyMs - B.busyMs) / wall) * 100).toFixed(2),
      layoutReadsInObserver: P.layoutReadsInObserver,
    });
  }
  await slow(side, 1);
  side.segs.push(r);
  return r;
}

// 何もしないとき・隠れているとき・長くスクロールしたとき（拡張機能ありだけ）
async function rest(side) {
  const { b, p, cdp } = side;
  const r = {};
  await slow(side, RATE);
  // 何もしない 20 秒（X が経過時間やいいねの数だけ書き換える）
  await p.evaluate(() => __mock.startLiving());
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
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576;
    };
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
  const [base, ext] = await Promise.all([open(false), open(true)]);
  let cur;
  try {
    // 倍率のあたりを付ける（この分は数えない）
    for (let k = 0; k < 2 && !FIXED; k++) nextRate((await segment(base, k)).busyPct);
    base.segs.length = 0;
    for (let i = 0; i < PAIRS; i++) {
      // 先に流すほうを入れ替える（だんだん遅くなる・速くなる機械で、片方だけが得をしないように）
      for (const side of i % 2 ? [ext, base] : [base, ext]) await segment(side, i);
      nextRate(base.segs[i].busyPct);
    }
    cur = await rest(ext);
  } finally {
    await Promise.all([close(base), close(ext)]);
  }
  const pairs = ext.segs.map((e, i) => [base.segs[i], e]);
  const mid = (fn) => median(pairs.map(([b, e]) => fn(b, e))); // 隣どうしの組で比べた、真ん中の値
  const sum = (k) => ext.segs.reduce((n, e) => n + e[k], 0);
  // 1 回のまとまりの最大は、SCROLL_S 秒ごとの最大の、真ん中の値
  const per = Math.max(1, Math.round(SCROLL_S / SEG_S));
  const peaks = [];
  for (let i = 0; i < PAIRS; i += per) peaks.push(Math.max(...ext.segs.slice(i, i + per).map((e) => e.maxBatchMs)));
  const checks = [
    ['新しい投稿 1 件あたりの判定', sum('judged') / sum('newPosts'), BUDGET.judgePerNewPost, '回'],
    ['投稿 1 件あたりの読み取り', sum('extracted') / sum('added'), BUDGET.extractPerAddedPost, '回'],
    ['判定が追いつかず、空白のまま待っている投稿', median(ext.segs.flatMap((e) => e.blank)), BUDGET.blankPosts, '件'],
    ['1 回のまとまりの最大', median(peaks), BUDGET.maxBatchMs, 'ms'],
    ['8ms を超えたまとまりの割合', sum('over8') / Math.max(1, sum('calls')), BUDGET.over8Share, ''],
    ['スクロール中の拡張機能の処理の割合', median(ext.segs.map((e) => e.sharePct)), BUDGET.extensionSharePct, '%'],
    ['投稿 1 件あたりのメインスレッドの仕事（拡張機能なしの何倍か）', mid((b, e) => e.workPerPost / b.workPerPost), BUDGET.workPerPost, '倍'],
    ['何もしないときの処理', cur.idleMsPerSec, BUDGET.idleMsPerSec, 'ms/秒'],
    ['タブが隠れているときの処理', cur.hiddenMsPerSec, BUDGET.hiddenMsPerSec, 'ms/秒'],
    ['監視の中での見た目の読み取り', Math.max(...ext.segs.map((e) => e.layoutReadsInObserver)), BUDGET.layoutReadsInObserver, '回'],
    // 50ms を超えたコマの数や、そのコマの時間をまるごと足した値は使わない。49ms なら 0、51ms なら 51 と数えるので、
    // 少しの差が何倍にもなる（2026-12-22 の CI: 同じ版で 0.3〜12.8% とぶれた）。超えた分だけを足す
    ['コマが 50ms を超えて延びた時間（拡張機能なしより増えた分）', mid((b, e) => ((e.over50Ms - b.over50Ms) / e.wall) * 100), BUDGET.longFramesPct, '%'],
    ['落ちたフレーム（拡張機能なしより増えた分）', mid((b, e) => ((e.dropped - b.dropped) / Math.max(1, e.frames)) * 100), BUDGET.droppedFramesPct, '%'],
  ];
  // 下回ったら失敗する項目（5 つ目に min を付ける）
  checks.push(['描けたフレーム（拡張機能なしとの比）', mid((b, e) => e.frames / Math.max(1, b.frames)), BUDGET.framesVsBaselineMin, '倍', 'min']);
  if (MEM_S > 0) checks.push(['長くスクロールしたときのメモリの増え方', cur.heapGrowthMB, BUDGET.heapGrowthMB, 'MB']);
  let ok = true;
  const rates = base.segs.map((x) => x.rate);
  console.log(`${SEG_S} 秒 × ${PAIRS} 組（あり・なしを交互）・メモリ ${MEM_S} 秒・CPU ${Math.min(...rates)}〜${Math.max(...rates)} 倍遅く（拡張機能なしの忙しさ ${median(base.segs.map((x) => x.busyPct)).toFixed(1)}%）・投稿 300 件`);
  for (const [name, v, lim, unit, kind] of checks) {
    const pass = kind === 'min' ? v >= lim : v <= lim;
    if (!pass) ok = false;
    console.log(`${pass ? '○' : '×'} ${name}: ${(+v).toFixed(2)}${unit}（予算 ${lim}${unit} ${kind === 'min' ? '以上' : 'まで'}）`);
  }
  console.log(JSON.stringify({ base: base.segs, ext: ext.segs, rest: cur }));
  if (cur.hiddenState !== 'hidden') console.log('注意: タブを隠せなかったので、隠れているときの値は当てにならない');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
