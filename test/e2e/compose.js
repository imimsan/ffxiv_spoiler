// 投稿を書く欄で、自分の書いている文を隠さず、「ネタバレ語が入っています」の案内を出すことを確かめる。
// 2026-12-23 の報告: 本物の X で、書いている文が「ネタバレの可能性」の 1 行で隠れ、案内も出なかった。
// 新しい X（2026 年 11 月から順に配られている画面）の投稿欄は、目印（data-testid）のない textarea と、
// その上（または下）に同じ文字を描いた面の組。面のほうは入力欄ではないので、「投稿の外の文」と取り違えていた。
// サーバーなしで動く。語は架空のもの。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { launch } = require('./harness.js');

const V = 'ヴァルド';
const css = `body{margin:0;background:#000;color:#e7e9ea;font:16px/1.5 sans-serif}nav,aside{position:absolute;top:0;width:220px;padding:12px}nav{left:0}aside{right:0}
main{width:600px;margin:0 auto;min-height:900px;border:solid #2f3336;border-width:0 1px}button{font:inherit;color:inherit;background:none;border:0;padding:8px}
.send{background:#eff3f4;color:#0f1419;border-radius:99px;padding:8px 18px;font-weight:700}.veil{position:fixed;inset:0;background:#5b708366;z-index:50}
[role=dialog]{position:fixed;left:50%;top:40px;translate:-50%;width:600px;background:#151515;border-radius:16px;z-index:60;display:flex;flex-direction:column}
.bar{display:flex;justify-content:space-between;padding:8px 12px}.body{display:flex;gap:12px;padding:4px 16px}.ava{width:40px;height:40px;border-radius:50%;background:#888;flex:none}
.grow{display:grid;flex:1;min-width:0}.grow>*{grid-area:1/1;margin:0;padding:8px 0;font:inherit;white-space:pre-wrap;overflow-wrap:break-word}
textarea,[contenteditable]{resize:none;border:0;outline:0;background:none;color:inherit;font:inherit;width:100%;box-sizing:border-box;min-height:40px}.tools{display:flex;align-items:center;gap:4px;padding:8px 12px}.tools .send{margin-left:auto}
.line{display:flex;gap:12px;padding:12px 16px;border-bottom:1px solid #2f3336;align-items:center}.dm{position:fixed;right:0;bottom:0;width:320px;background:#151515;border:1px solid #2f3336;z-index:40}`;
// 欄と、同じ文字を描いた面。how: size（高さを合わせるための、見えない面）| over（文字を描くのは面で、textarea の文字は見えない）
const field = (label, how) => `<div class="grow"><div class="mirror" aria-hidden="true" dir="auto" style="${how === 'size' ? 'visibility:hidden' : 'pointer-events:none'}"></div>
  <textarea aria-label="${label}" placeholder="${label}" aria-multiline="true" rows="1" dir="auto"${how === 'over' ? ' style="color:transparent;caret-color:#fff"' : ''}></textarea></div>`;
const tools = (send) => `<div class="tools"><button aria-label="メディアを追加">▣</button><button aria-label="GIFを追加">GIF</button><button type="button" class="send">${send}</button></div>`;
const post = (id, h, text) => `<article><div><a href="/${h}" id="${id}-author">${h}</a> <a href="/${h}/status/${id}"><time datetime="2027-02-20T10:00:00Z">1分</time></a><div><span id="${id}-text" dir="auto">${text}</span></div></div></article>`;
const page = (main, after = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ホーム / X</title><style>${css}</style></head><body><div id="app">
  <nav><a href="/home">ホーム</a><br><button type="button">ポストする</button></nav><main>${main}<div dir="auto" id="other">${V}の最期にファン騒然</div>${post('901', 'neko_gohan', '今日のお昼はオムライス')}</main><aside>検索</aside>${after}</div>
<script>
  // X と同じように、打つたびに、同じ文字を面にも描く
  document.addEventListener('input', (e) => { const m = e.target.closest('.grow')?.querySelector('.mirror'); if (m) m.textContent = e.target.value + '\\u200b'; });
</script></body></html>`;
const dialog = (inner) => `<div class="veil"></div><div role="dialog" aria-labelledby="ct"><div class="bar"><button aria-label="閉じる">✕</button><h2 id="ct" hidden>ポストを作成</h2><button>下書き</button></div>${inner}</div>`;
const body = (f) => `<div class="body"><div class="ava"></div>${f}</div>`;

const CASES = {
  '新しい X の投稿の窓（見えない面）': page('', dialog(body(field('いまどうしてる？', 'size')) + tools('ポスト'))),
  '新しい X の投稿の窓（文字を描く面）': page('', dialog(body(field('いまどうしてる？', 'over')) + tools('ポスト'))),
  'ホームの上の投稿欄': page(`<div>${body(field('いまどうしてる？', 'over'))}${tools('ポストする')}</div>`),
  '返信の窓（元の投稿が上にある）': page('', dialog(post('902', 'sora', 'おはよう') + body(field('返信をポスト', 'size')) + tools('返信'))),
  '返信の 1 行（アイコン・欄・ボタンが横並び）': page(`<div class="line"><div class="ava"></div>${field('返信をポスト', 'over')}<button class="send">返信</button></div>`),
  // 開いた投稿の中にある、返信の欄（新しい X）。書いた語で、元の投稿ごと隠さない
  '開いた投稿の中の返信の欄': ['/sora/status/902', page(`<article class="flex" id="focal"><div><a href="/sora">sora</a> <a href="/sora/status/902">午後1:00 · 2027年2月20日</a></div><div class="max-w-full whitespace-pre-wrap" dir="auto">おはよう</div>
    <form><div data-composer="v1">${body(field('返信をポスト', 'over'))}${tools('返信')}</div></form></article>`)],
  '開いた投稿の中の返信の欄（目印なし）': ['/sora/status/902', page(`<article class="flex" id="focal"><div><a href="/sora">sora</a> <a href="/sora/status/902">午後1:00 · 2027年2月20日</a></div><div class="max-w-full whitespace-pre-wrap" dir="auto">おはよう</div>
    <div>${body(field('返信をポスト', 'over').replace('class="mirror"', 'class="mirror whitespace-pre-wrap"'))}${tools('返信')}</div></article>`)],
  '続きのポスト（欄が 2 つ）': page('', dialog(body(field('いまどうしてる？', 'size')) + body(field('別のポストを追加', 'size').replace('<textarea', '<textarea id="box"')) + tools('すべてポスト'))),
  '英語の画面': page('', dialog(body(field("What's happening?", 'size')) + tools('Post'))),
  '文字だけを書ける欄': page('', dialog(body(`<div class="grow"><div id="box" contenteditable="plaintext-only" aria-label="いまどうしてる？"></div></div>`) + tools('ポスト'))),
  'ボタンの名前が変わった': page('', dialog(body(field('いまどうしてる？', 'size')) + tools('送る'))),
  '欄とボタンの名前が変わった（投稿の窓の URL で見分ける）': ['/compose/post', page('', dialog(body(field('ポストを書く', 'over')) + tools('送る')))],
  '前からの X': page(`<div><div class="body"><div class="ava"></div><div style="flex:1"><div data-testid="tweetTextarea_0_label"><div data-testid="tweetTextarea_0" id="box" contenteditable="true" role="textbox"></div></div></div></div>${tools('ポストする')}</div>`),
};
// 投稿ではない欄。案内は出さないが、書いている文は隠さない
const OTHERS = {
  'メッセージの小窓': page(`<div>${body(field('いまどうしてる？', 'over').replace('<textarea', '<textarea data-no'))}${tools('ポストする')}</div>`, `<div class="dm">${field('メッセージを作成', 'over').replace('<textarea', '<textarea id="box"')}<button aria-label="送信">➤</button></div>`),
};

const text = (p) => p.evaluate(() => { const b = document.querySelector('#box, textarea'); return typeof b.value === 'string' ? b.value : b.textContent; });

(async () => {
  const h = await launch();
  let html = '';
  try {
    await h.ctx.route('https://x.com/**', (r) => (r.request().resourceType() === 'document' ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }) : r.fulfill({ status: 204, body: '' })));
    await h.setLevel(1);
    await h.sw.evaluate(async (v) => {
      await chrome.storage.local.set({ myWords: SF.encode([{ v, kind: 'spoiler' }]) });
      await chrome.storage.local.remove('pending');
    }, V);
    const open = async (page) => {
      const [at, body] = Array.isArray(page) ? page : ['/home', page];
      html = body;
      const p = await h.ctx.newPage();
      await p.goto(`https://x.com${at}`);
      await p.waitForSelector('#other[data-sf-stray]', { state: 'attached', timeout: 5000 }); // ほかの人の文は、これまでどおり隠す
      return p;
    };
    // 書いている文が、描かれている（自分のカバーが上にない）
    const readable = (p) =>
      p.evaluate(() => {
        const b = document.querySelector('#box, textarea');
        const r = b.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + 30, r.top + 18);
        const m = b.parentElement.querySelector('.mirror');
        return !top.closest('.sf-stray') && !(m && m.dataset.sfStray) && !b.closest('[data-sf-stray]');
      });
    let n = 0;
    for (const [name, page] of Object.entries(CASES)) {
      const p = await open(page);
      const box = p.locator('#box, textarea').first();
      await box.click();
      await p.keyboard.type(`${V}がよかった`);
      await p.waitForSelector('.sf-compose', { timeout: 3000 }).catch(() => assert.fail(`${name}: 案内が出ない`));
      assert.ok(await readable(p), `${name}: 書いている文を隠さない`);
      await p.waitForTimeout(400); // 案内を出したあとも、投稿を判定し直す
      const act = await p.$eval('#focal', (e) => e.dataset.sfAction).catch(() => 'show');
      assert.equal(act, 'show', `${name}: 返信に語を書いても、元の投稿は隠さない`);
      const at = await p.evaluate(() => {
        const r = (e) => e.getBoundingClientRect();
        const c = document.querySelector('.sf-compose');
        const b = r(document.querySelector('#box, textarea'));
        const hit = document.elementFromPoint(r(c).left + r(c).width / 2, r(c).top + r(c).height / 2);
        return { below: r(c).top >= b.bottom - 8, wide: r(c).width, seen: !!hit && !!hit.closest('.sf-compose'), inside: r(c).right <= innerWidth && r(c).left >= 0, say: c.innerText.replace(/\s+/g, ' ') };
      });
      assert.ok(at.below && at.seen && at.inside && at.wide >= 220, `${name}: 欄の下に広く出る ${JSON.stringify(at)}`);
      assert.match(at.say, /ネタバレ語が入っています/);
      assert.ok(!at.say.includes(V), '語そのものは出さない');
      if (fs.existsSync('/tmp/shots')) await p.screenshot({ path: `/tmp/shots/compose-${++n}.png`, clip: { x: 330, y: 0, width: 620, height: 330 } });
      await p.click('.sf-compose button:has-text("タグを付ける")');
      await p.waitForFunction(() => !document.querySelector('.sf-compose'), null, { timeout: 2000 });
      assert.match(await text(p), /よかった #ネタバレ注意$/, `${name}: タグが付く`);
      // もう 1 度書く。「このままでいい」のあとは、同じ語では聞かない
      await box.click();
      await p.keyboard.press('Control+A');
      await p.keyboard.type(`${V}だよ`);
      await p.waitForSelector('.sf-compose');
      await p.click('.sf-compose button:has-text("このままでいい")');
      await p.keyboard.type(' つづき');
      await p.waitForTimeout(600);
      assert.equal(await p.$('.sf-compose'), null, `${name}: 同じ語では、もう聞かない`);
      assert.ok(await readable(p), `${name}: 書き足しても隠さない`);
      // 送ると、X は欄を空にする（文字を打ったときの合図は出ない）。「このままでいい」は、次のポストに持ち越さない
      await p.evaluate(() => {
        const b = document.querySelector('#box, textarea');
        if (typeof b.value === 'string') b.value = '';
        else b.textContent = '';
        const m = b.parentElement.querySelector('.mirror');
        if (m) m.textContent = '';
        document.body.append(document.createElement('i'));
      });
      await p.waitForTimeout(300);
      await box.click();
      await p.keyboard.type(V);
      await p.waitForSelector('.sf-compose', { timeout: 3000 }).catch(() => assert.fail(`${name}: 次のポストでも聞く`));
      assert.ok(await p.$('#other[data-sf-stray]'), `${name}: ほかの人の文は隠れたまま`);
      const focal = await p.$('#focal');
      if (focal) assert.equal(await focal.getAttribute('data-sf-action'), 'show', `${name}: 返信に語を書いても、元の投稿は隠さない`);
      await p.close();
      console.log('  ✔', name);
    }
    for (const [name, page] of Object.entries(OTHERS)) {
      const p = await open(page);
      await p.locator('#box').click();
      await p.keyboard.type(`${V}がよかった`);
      await p.waitForTimeout(900);
      assert.equal(await p.$('.sf-compose'), null, `${name}: 案内は出さない`);
      assert.ok(await p.evaluate(() => !document.querySelector('.dm [data-sf-stray], .dm .sf-stray')), `${name}: 書いている文を隠さない`);
      await p.close();
      console.log('  ✔', name);
    }
    console.log('OK: 投稿を書く欄（新しい X・前からの X・返信・続き・英語）で、自分の文は隠さず、案内が欄の下に出る');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
