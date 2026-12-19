// X の画面の作りに近い見本（表示のくずれ・チカチカを確かめるため）。
//  - 投稿（article）は X と同じく横並びの flex で、中に縦並びの箱が 1 つ
//  - タイムラインは X と同じく、投稿の枠（cellInnerDiv）を絶対位置で縦に並べ、枠の高さが変わったら並べ直す
//  - 画像は X と同じく、縦横の比の箱（padding-bottom）の中に、絶対位置で全面に置く（1 文字のクラスで位置を決める）
//  - 引用の投稿・リポストの見出し・引用の中の小さな画像・動画・複数の画像
//  - X は自分で描き直す（クラスや style を付け直す、経過時間を書き換える）
function page({ theme = 'dark' } = {}) {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ホーム / X</title><style>
body{margin:0;font:15px/1.4 sans-serif}
body.light{background-color:rgb(255,255,255);color:#0f1419}
body.dark{background-color:rgb(0,0,0);color:#e7e9ea}
.col{width:600px;margin:0 auto;position:relative}
.cell{position:absolute;left:0;right:0;top:0}
.a{position:absolute}.i{top:0;left:0;right:0;bottom:0}.r{position:relative}.o{overflow:hidden}.rd{border-radius:16px}.bd{border:1px solid #2f3336}
article{display:flex;flex-direction:row;border-bottom:1px solid #2f3336}.in{flex:1 1 auto;display:flex;flex-direction:column;padding:12px 16px;min-width:0}
.row{display:flex;gap:12px}.av{width:40px;height:40px;border-radius:50%;flex:none;background:#8ecae6}.mn{flex:1 1 0;min-width:0}
.ph{background:linear-gradient(135deg,#e74c3c,#f1c40f,#2ecc71,#3498db)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:2px}
.qt{margin-top:10px;padding:10px}.qrow{display:flex;gap:10px}.thumb{width:80px;height:80px;flex:none}
.sc{font-size:13px;opacity:.7}
</style></head><body class="${theme}"><main role="main"><div data-testid="primaryColumn"><section><div aria-label="タイムライン: ホーム" class="col" id="tl"></div></section></div></main>
<script>
(() => {
  const tl = document.getElementById('tl');
  const user = (h, n, id) => '<div data-testid="User-Name"><a role="link" href="/' + h + '"><span>' + n + '</span></a> <a href="/' + h + '"><span class="sc">@' + h + '</span></a> <a href="/' + h + '/status/' + id + '"><time datetime="2027-02-20T10:00:00Z">3時間</time></a></div>';
  // X の画像: 比の箱の中に、絶対位置で全面
  const photo = (pct) => '<div class="r o rd bd"><div style="padding-bottom:' + pct + '%"></div><div class="a i"><div data-testid="tweetPhoto" class="a i"><div class="a i ph"></div><img class="a i" alt="画像" src="data:," style="opacity:0"></div></div></div>';
  const video = () => '<div class="r o rd bd"><div style="padding-bottom:56.25%"></div><div class="a i"><div data-testid="videoPlayer" class="a i"><div data-testid="videoComponent" class="a i"><video class="a i" muted playsinline></video><div class="a i ph"></div></div></div></div></div>';
  const thumb = () => '<div class="thumb r o rd"><div data-testid="tweetPhoto" class="a i"><div class="a i ph"></div></div></div>';
  const POSTS = [
    { h: 'lily', n: 'リリー', text: '大会本番 #オーバーウォッチ', media: photo(56.25) },
    { h: 'haru', n: 'ハル', text: 'MV のイラストを描かせていただきました', repost: 'ニレさんがリポスト', media: photo(75) },
    { h: 'sora', n: 'そら', text: '引用です #プロセカ', quote: { h: 'murakar', n: 'ムラカ', text: '是非よろしくお願い致します！', thumb: true } },
    { h: 'kai', n: 'カイ', text: '4 枚', media: '<div class="grid rd o">' + [1, 2, 3, 4].map(() => photo(56.25)).join('') + '</div>' },
    { h: 'mio', n: 'ミオ', text: '動画です', media: video() },
    { h: 'ren', n: 'レン', text: '引用（大きい画像つき）', quote: { h: 'yui', n: 'ユイ', text: '写真', media: photo(56.25) } },
    { h: 'nao', n: 'ナオ', text: '文字だけの投稿' },
    // リンクのカード（説明文に FF14）。X はカードが画面に見えていないと中身を外し、見えると描き直す
    { h: 'lily_doll3', n: 'リリードール', text: '大会本番 #オーバーウォッチ', card: '夕方FF14/夜中OW多め' },
  ];
  let id = 500;
  function cell(p) {
    const c = document.createElement('div');
    c.className = 'cell';
    c.setAttribute('data-testid', 'cellInnerDiv');
    const q = p.quote
      ? '<div role="link" tabindex="0" class="qt rd bd"><div class="qrow">' + (p.quote.thumb ? thumb() : '') + '<div>' + user(p.quote.h, p.quote.n, ++id) + '<div><span>' + p.quote.text + '</span></div></div></div>' + (p.quote.media || '') + '</div>'
      : '';
    const card = p.card ? '<div data-testid="card.wrapper" class="rd bd o" style="margin-top:10px;min-height:2px"></div>' : '';
    c.innerHTML = '<article data-testid="tweet" tabindex="0"><div class="in">' + (p.repost ? '<div class="sc">🔁 ' + p.repost + '</div>' : '') +
      '<div class="row"><div class="av"></div><div class="mn">' + user(p.h, p.n, ++id) +
      '<div data-testid="tweetText" lang="ja"><span>' + p.text + '</span></div>' + card + (p.media ? '<div style="margin-top:10px">' + p.media + '</div>' : '') + q +
      '<div role="group" class="sc">💬 1　🔁 2　♡ <span>12</span></div></div></div></div></article>';
    return c;
  }
  // X と同じく、枠の高さを測って縦に並べる（高さが変わったら並べ直す）
  function layout() {
    let y = 0;
    for (const c of tl.children) { c.style.transform = 'translateY(' + y + 'px)'; y += c.offsetHeight; }
    tl.style.height = y + 'px';
  }
  const ro = new ResizeObserver(layout);
  // カード: 見えているときだけ中身を描く（X と同じ）
  const io = new IntersectionObserver((es) => {
    for (const e of es) {
      const w = e.target;
      if (e.isIntersecting && !w.firstChild) w.innerHTML = '<div class="qrow"><div class="thumb r o"><div data-testid="card.layoutSmall.media" class="a i"><div class="a i ph"></div></div></div><div><div class="sc">twitch.tv</div><div>リリードール - Twitch</div><div class="sc">' + w.dataset.desc + '</div></div></div>';
      else if (!e.isIntersecting && w.firstChild) w.textContent = '';
    }
  });
  function add(p) {
    const c = cell(p);
    tl.appendChild(c);
    ro.observe(c);
    const w = c.querySelector('[data-testid="card.wrapper"]');
    if (w) { w.dataset.desc = p.card; io.observe(w); }
  }
  POSTS.forEach(add);
  layout();
  const S = (window.__mock = { relayouts: 0 });
  // X が自分で描き直す: 画像のクラスと style を付け直し、経過時間を書き換える
  S.living = setInterval(() => {
    for (const m of tl.querySelectorAll('[data-testid="tweetPhoto"], [data-testid="videoPlayer"]')) {
      m.className = m.className; // 同じクラスを付け直す
      m.style.zIndex = m.style.zIndex === '0' ? '' : '0';
    }
    for (const t of tl.querySelectorAll('time')) t.firstChild.data = (Math.random() * 5 | 0) + 1 + '時間';
    for (const v of tl.querySelectorAll('video')) v.play && v.play().catch(() => {});
  }, 300);
  S.addMore = () => POSTS.forEach(add);
  S.setTheme = (t) => { document.body.className = t; };
})();
</script></body></html>`;
}
module.exports = { page };
