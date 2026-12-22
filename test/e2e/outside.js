// 投稿（article）の外に出るネタバレを止められるか（src/content/guard.js）。旧 X と新しい X の両方の作りで確かめる。
//   - 通知の抜き書き・今日のニュース・話題のページ・記事を読む画面・プロフィール: ネタバレ語のある 1 行だけに帯をかぶせる
//   - 投稿の中でも、目印に当たらない部品（アンケート・記事のカード・背景情報）の文字まで読む
//   - タブの題名（ブラウザーの履歴にも残る）: 隠しているあいだは伏せ、「表示する」で戻る
//   - 画像の一覧（メディア欄）と拡大表示: 投稿の中で隠している画像を、投稿の外でも見せない
//   - 語のない行・自分で書く欄・メッセージには触らない。傘を閉じたら、全部もとに戻る
// 目印（data-testid など）は、公開されている拡張機能のソースにあるもの。X には接続しない
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const V = 'ヴァルド';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CSS = `body{margin:0;background-color:rgb(255,255,255);color:#0f1419;font:15px/1.4 sans-serif}a{color:inherit;text-decoration:none}
.wrap{display:flex;justify-content:center;gap:28px}main{width:600px;min-height:100vh}[data-testid="sidebarColumn"],aside{width:350px}
article{display:block;padding:12px 16px;border-bottom:1px solid #eff3f4;position:relative}.row{display:flex;gap:12px}.main{flex:1;min-width:0}
.avatar{width:40px;height:40px;border-radius:50%;background:#8ecae6;display:block}.photo{height:200px;position:relative;display:block}.pic{position:absolute;inset:0;background:#2a9d8f}
.item{padding:8px 0}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;list-style:none;margin:0;padding:4px}.grid li{aspect-ratio:1;position:relative}
.modal{position:fixed;inset:0;background:#000;display:flex;z-index:50}.stage{flex:1;position:relative}.panel{width:350px;background:#fff}ul{list-style:none;margin:0;padding:0}`;
const page = ({ title, main, side = '', after = '', script = '' }) =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title><style>${CSS}</style></head><body><div id="react-root"><div class="wrap">${main}${side}</div>${after}</div><script>${script}</script></body></html>`;

// ---- 旧 X（data-testid のある画面） ----
const OLD = {
  main: (inner) => `<main role="main"><div data-testid="primaryColumn">${inner}</div></main>`,
  side: (inner) => `<div data-testid="sidebarColumn"><div><div>${inner}</div></div></div>`,
  post: ({ id, h, n, text = '', extra = '' }) => `<div data-testid="cellInnerDiv"><article data-testid="tweet" role="article"><div class="row"><div data-testid="Tweet-User-Avatar"><div class="avatar"></div></div><div class="main">
    <div data-testid="User-Name"><a href="/${h}"><span>${n}</span></a><a href="/${h}"><span>@${h}</span></a><a href="/${h}/status/${id}"><time datetime="2027-02-24T10:00:00Z">2時間</time></a></div>
    ${text ? `<div data-testid="tweetText" lang="ja" dir="auto"><span>${text}</span></div>` : ''}${extra}<div role="group"><button>💬 3</button><button>♡ 48</button></div></div></div></article></div>`,
  news: (items) => `<div><div data-testid="news_sidebar"><h2>今日のニュース</h2>${items.map((t) => `<div class="item" role="link"><b>${t}</b><div>2 時間前</div></div>`).join('')}</div></div>`,
  tile: (h, id) => `<li role="listitem"><a href="/${h}/status/${id}/photo/1" role="link"><div aria-label="画像"><div class="pic" data-pic="${id}"></div></div></a></li>`,
};
// ---- 新しい X（data-testid のない画面） ----
let k = 0;
const NEW = {
  main: (inner) => `<main><div><div id="urt:x"><ul>${inner}</ul></div></div></main>`,
  side: (inner) => `<aside><div>${inner}</div></aside>`,
  post: ({ id, h, n, text = '', extra = '' }) => {
    const p = `_r_${k++}_`;
    return `<li data-index="${k}"><div role="link" data-href="/${h}/status/${id}"><article role="none"><div class="row"><div data-post-avatar="true"><a href="/${h}"><img alt="@${h}" class="avatar" src="data:,"></a></div><div class="main">
    <div id="${p}-author"><a href="/${h}"><div dir="auto">${n}</div></a><span dir="ltr">@${h}</span><a id="${p}-time" href="/${h}/status/${id}">2時間</a></div>
    ${text ? `<div dir="auto"><span id="${p}-text">${text}</span></div>` : ''}${extra}<div id="${p}-actions" role="group"><button>3</button><button>48</button></div></div></div></article></div></li>`;
  },
  news: (items) => `<section><div><h2>ニュース</h2></div>${items.map((t) => `<a class="item" style="display:block" href="/i/story/1"><b>${t}</b><div>2 時間前</div></a>`).join('')}</section>`,
  tile: (h, id) => `<li><a class="photo" style="height:100%" aria-label="画像" href="/${h}/status/${id}/photo/1"><div class="pic" data-pic="${id}"></div></a></li>`,
};

function pagesFor(X) {
  const t = (who, text) => `(3) Xユーザーの${who}さん: 「${text}」 / X`;
  return {
    '/home': page({
      title: 'ホーム / X',
      main: X.main(
        X.post({ id: '1002', h: 'b_two', n: 'アンケ', text: 'いちばん泣いた場面は？', extra: `<div data-testid="cardPoll" id="poll"><div role="radio">${V}の最期</div><div role="radio">その他</div></div>` }) +
          X.post({ id: '1003', h: 'c_three', n: '記事', extra: `<a href="/i/article/5"><div>${V}はなぜ死んだのか</div><div>最初から整理します</div></a>` }) +
          X.post({ id: '1004', h: 'd_four', n: 'ノート', text: 'これほんと？', extra: `<div data-testid="birdwatch-pivot"><b>閲覧したユーザーが背景情報を追加しました</b><div dir="auto">${V}は終盤で死亡します。</div></div>` }) +
          X.post({ id: '1005', h: 'e_five', n: 'ふつう', text: '今日のお昼はオムライス' })
      ),
      side: X.side(X.news([`${V}の死亡にファン騒然`, '新作アニメ発表'])),
    }),
    '/notifications': page({
      title: '(3) 通知 / X',
      main: X.main(
        [`${V}が裏切ってて声出た`, '明日のランチどうする？']
          .map((x, i) => `<div data-testid="cellInnerDiv" class="item"><div dir="ltr"><b>たろう</b>さんがあなたのポストをいいねしました</div><div dir="auto" id="n${i}"><span>${x}</span></div></div>`)
          .join('')
      ),
    }),
    '/hikaru/status/1001': page({
      title: t('ひかる', `${V}が裏切ってて声出た`),
      main: X.main(X.post({ id: '1001', h: 'hikaru', n: 'ひかる', text: `${V}が裏切ってて声出た` })),
      side: X.side(`<div class="item" id="bio">${V}ロス中。8.0 クリア済み</div>`),
      script: `window.go=()=>{history.pushState({},'','/taro/status/2002');document.title=${JSON.stringify(t('たろう', '晴れました'))};document.querySelector('main').innerHTML=${JSON.stringify(
        X.main(X.post({ id: '2002', h: 'taro', n: 'たろう', text: '晴れました' })).replace(/<\/?main[^>]*>/g, '')
      )};};`,
    }),
    '/i/article/5': page({
      title: t('記事の人', `${V}はなぜ死んだのか`),
      main: X.main(`<div id="read"><div id="at">${V}はなぜ死んだのか</div><p id="p1">結論から書くと、${V}は最初から敵でした。</p><p id="p2">ここは、語のない段落です。</p></div>`),
    }),
    '/hikaru/media': page({ title: 'ひかるさんのメディア / X', main: X.main(`<div class="grid" role="list">${X.tile('hikaru', '201')}${X.tile('neko', '202')}</div>`) }),
    '/hikaru/status/201/photo/1': page({
      title: 'ひかるさん / X',
      main: X.main(''),
      after: `<div role="dialog" aria-modal="true" class="modal"><div class="stage" data-testid="swipe-to-dismiss"><div class="pic" data-pic="view" style="background-image:url('https://pbs.twimg.com/media/x.jpg')"></div></div><div class="panel">${X.post({ id: '201', h: 'hikaru', n: 'ひかる', text: 'クリア記念' })}</div></div>`,
    }),
    '/messages/1': page({ title: 'メッセージ / X', main: X.main(`<div dir="auto" id="dm">${V}の話していい？</div><div contenteditable="true" id="edit">${V}って書いてる途中</div>`) }),
  };
}

// 目に見えている文字のうち、語を含む行（自分の部品は数えない）。書いている途中の欄は別に見る
const seen = (p) =>
  p.evaluate((V) => {
    const out = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const e = n.parentElement;
      if (!n.data.includes(V) || e.closest('script, style, [contenteditable]')) continue;
      if (e.checkVisibility({ checkVisibilityCSS: true })) out.push(n.data);
    }
    return out;
  }, V);
const visible = (p, s) => p.$eval(s, (e) => e.checkVisibility({ checkVisibilityCSS: true }));

(async () => {
  const h = await launch();
  let pages = {};
  try {
    await h.ctx.route('https://x.com/**', (r) => {
      const at = new URL(r.request().url()).pathname;
      if (r.request().resourceType() !== 'document') return r.fulfill({ status: 204, body: '' });
      r.fulfill({ contentType: 'text/html; charset=utf-8', body: pages[at] || '<title>404</title>' });
    });
    await h.ctx.route('https://pbs.twimg.com/**', (r) => r.fulfill({ status: 204, body: '' }));
    await h.sw.evaluate(() => chrome.storage.local.set({ introSeen: 1 }));
    await h.sw.evaluate((v) => addWord(v, 'spoiler'), V);
    await h.sw.evaluate(() => setAuthor('hikaru', true));
    const p = await h.ctx.newPage();
    const go = async (path) => {
      await p.goto('https://x.com' + path);
      await sleep(600);
    };

    for (const [name, X] of [['旧 X', OLD], ['新しい X', NEW]]) {
      pages = pagesFor(X);
      await h.setLevel(3);

      // 1. ホーム: 目印に当たらない部品の文字でも投稿ごと隠し、ニュースは語のある 1 件だけに帯をかぶせる
      await go('/home');
      assert.deepEqual(await p.$$eval('article', (as) => as.map((a) => a.dataset.sfAction)), ['hide', 'hide', 'hide', 'show'], `${name}: アンケート・記事・背景情報の文字も読む`);
      assert.deepEqual(await seen(p), [], `${name}: ホームのどこにも語が見えていない`);
      // 右の列のニュースは、トレンドと一緒に箱ごと隠れることもある（旧 X）。見えているなら、語のない見出しはそのまま
      const news = await p.$$eval('.item b', (bs) => bs.map((b) => [b.textContent, b.checkVisibility({ checkVisibilityCSS: true })]));
      assert.equal(news[0][1], false, `${name}: 語のある見出しは見えない`);

      // 2. 通知: 抜き書きの 1 行だけ。押すと、その行だけ見える
      await go('/notifications');
      assert.deepEqual(await seen(p), [], `${name}: 通知の抜き書きに語が見えていない`);
      assert.equal(await visible(p, '#n1 span'), true, `${name}: 語のない通知はそのまま`);
      const size = await p.$eval('#n0', (e) => e.getBoundingClientRect().height);
      assert.ok(size >= 24 && size < 60, `${name}: 帯は 1 行の大きさ（${size}px）`);
      await p.focus('#n0 .sf-stray');
      await p.keyboard.press('Enter');
      await sleep(100);
      assert.equal(await visible(p, '#n0 span'), true, `${name}: キーボードでも開ける`);

      // 3. 投稿を開いたタブの題名: 通知の数は残し、本文は伏せる。「表示する」で戻り、別の投稿へ移ったら付け直す
      await go('/hikaru/status/1001');
      assert.equal(await p.title(), '(3) ネタバレの可能性があります / X', `${name}: 題名を伏せる`);
      assert.deepEqual(await seen(p), [], `${name}: プロフィールの文も見えていない`);
      await p.click('.sf-ph button:has-text("表示する")');
      await sleep(200);
      assert.match(await p.title(), /ヴァルドが裏切って/, `${name}: 開いたら題名も戻る`);
      await p.evaluate(() => window.go());
      await sleep(400);
      assert.match(await p.title(), /たろうさん: 「晴れました」/, `${name}: 隠していない投稿の題名はそのまま`);

      // 4. 記事: 語のある段落だけ
      await go('/i/article/5');
      assert.equal(await p.title(), '(3) ネタバレの可能性があります / X', `${name}: 記事の題名も伏せる`);
      assert.deepEqual(await seen(p), [], `${name}: 記事に語が見えていない`);
      assert.equal(await visible(p, '#p2'), true, `${name}: 語のない段落は読める`);

      // 5. メディア欄と拡大表示: FF14 勢の画像だけを隠す
      await go('/hikaru/media');
      assert.deepEqual(await p.$$eval('[data-pic]', (x) => x.map((e) => getComputedStyle(e).visibility)), ['hidden', 'visible'], `${name}: 一覧では、隠す人の画像だけ`);
      await go('/hikaru/status/201/photo/1');
      const pic = () => p.$eval('[data-pic="view"]', (e) => getComputedStyle(e).visibility);
      assert.equal(await pic(), 'hidden', `${name}: 拡大表示でも見せない`);
      await p.click('.sf-viewer-card button:has-text("表示する")');
      await sleep(200);
      assert.equal(await pic(), 'visible', `${name}: 「表示する」で見える`);
      assert.equal(await p.$('.sf-viewer-card'), null, `${name}: 案内は消える`);

      // 6. メッセージと、書いている途中の欄には触らない
      await go('/messages/1');
      assert.equal(await p.$('.sf-stray'), null, `${name}: メッセージはそのまま`);

      // 7. 傘を閉じたら、開いたままの画面も題名も、全部もとに戻る
      await go('/i/article/5');
      await h.setLevel(0);
      await sleep(500);
      assert.equal(await p.$('.sf-stray, [data-sf-stray], [data-sf-shot]'), null, `${name}: 帯が残らない`);
      assert.match(await p.title(), /ヴァルドはなぜ死んだのか/, `${name}: 題名が戻る`);
      assert.equal((await seen(p)).length, 2, `${name}: 文字が戻る`);
    }
    console.log('OK: 投稿の外（通知・ニュース・記事・題名・画像の一覧・拡大表示）でも、旧 X と新しい X の両方で隠れる');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
