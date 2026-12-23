// 旧 X の投稿の作りを、fixture.js より細かくまねたページ（自分で書いたもの。X には接続しない）。
// 切り抜いた画像・2〜4 枚の並び・動画・リンクのカード・引用を、本物と同じ重なり方で並べる。
//   article[data-testid=tweet][role=article][tabindex=0][aria-labelledby=名前 本文 画像 操作] { overflow: hidden }
//   写真: 枠（角丸・overflow hidden）> a[role=link][href=…/photo/1] > 比率の箱 > div[data-testid=tweetPhoto]{position:absolute; inset:0; margin-top/bottom:-n%（切り抜き）}
//   動画: tweetPhoto > videoPlayer > videoComponent > video
//   カード: card.wrapper > card.layoutLarge.media > a（題名は画像の上に重なる）/ 小さいカードは a > (layoutSmall.media + layoutSmall.detail)
// 押したときに X がすること（投稿を開く・リンクを開く）は window.__clicks に残る
const C = {
  light: { bg: 'rgb(255, 255, 255)', fg: 'rgb(15, 20, 25)', sub: 'rgb(83, 100, 113)', line: 'rgb(239, 243, 244)' },
  dim: { bg: 'rgb(21, 32, 43)', fg: 'rgb(247, 249, 249)', sub: 'rgb(139, 152, 165)', line: 'rgb(56, 68, 77)' },
  dark: { bg: 'rgb(0, 0, 0)', fg: 'rgb(231, 233, 234)', sub: 'rgb(113, 118, 123)', line: 'rgb(47, 51, 54)' },
};
const PIX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
// SECRET: 画像の色。画面にこの色が出たら「画像が見えた」とわかる（検出しやすい純色）
const SECRET = 'rgb(255, 0, 170)';
function photo(t, n, ratio, crop) {
  const st = crop ? `margin-top:${crop.t || 0}%;margin-bottom:${crop.b || 0}%;margin-left:${crop.l || 0}%;margin-right:${crop.r || 0}%;` : '';
  const pic = `<div style="${st}" aria-label="画像" data-testid="tweetPhoto" class="photo"><div class="fill" style="background:${t.color || SECRET}"></div><img alt="${t.alt || '画像'}" draggable="true" src="${PIX}" class="im"></div>`;
  return `<a href="/${t.handle}/status/${t.id}/photo/${n}" role="link" class="pl"><div class="rb"><div style="padding-bottom:${ratio}%"></div><div class="fillbox">${pic}</div></div></a>`;
}
function mediaHtml(t) {
  const m = t.m;
  if (!m) return '';
  if (m.kind === 'photo') {
    const n = m.n || 1;
    if (n === 1) return `<div class="frame">${photo(t, 1, m.ratio || 56.25, m.crop)}</div>`;
    // 2〜4 枚: X は左右 2 列。3 枚は左が縦長 1 枚・右が 2 枚
    const cell = (k, r) => `<div class="cell">${photo(t, k, r, m.crop)}</div>`;
    const cols = n === 2 ? [[1], [2]] : n === 3 ? [[1], [2, 3]] : [[1, 3], [2, 4]];
    return `<div class="frame grid">${cols.map((c) => `<div class="col">${c.map((k) => cell(k, n === 2 ? 114.3 : c.length === 1 ? 114.3 : 56.6)).join('')}</div>`).join('')}</div>`;
  }
  if (m.kind === 'video') {
    return `<div class="frame"><div style="padding-bottom:${m.ratio || 56.25}%"></div><div class="fillbox"><div data-testid="tweetPhoto" class="photo"><div class="fillbox"><div data-testid="videoPlayer" class="fillbox"><div data-testid="videoComponent" class="fillbox"><video playsinline loop ${m.muted === false ? '' : 'muted'} class="im" style="background:${SECRET}"></video><div class="ctl"><button type="button" aria-label="再生" class="play">▶</button></div></div></div></div></div></div></div>`;
  }
  if (m.kind === 'card-large')
    return `<div data-testid="card.wrapper" class="frame card"><div data-testid="card.layoutLarge.media"><a href="https://t.co/abc" role="link" target="_blank" aria-label="example.com ${t.cardTitle || 'カードの題名'}" class="cl"><div class="rb"><div style="padding-bottom:52.36%"></div><div class="fillbox"><div class="fill" style="background:${SECRET}"></div><img src="${PIX}" alt="" class="im"></div></div><div class="ov"><span>${t.cardTitle || 'カードの題名'}</span></div></a></div></div><a href="https://t.co/abc" role="link" target="_blank" class="dom">example.com から</a>`;
  if (m.kind === 'card-small')
    return `<div data-testid="card.wrapper" class="frame card"><a href="https://t.co/abc" role="link" target="_blank" class="cs"><div data-testid="card.layoutSmall.media" class="csm"><div style="padding-bottom:100%"></div><div class="fillbox"><div class="fill" style="background:${SECRET}"></div></div></div><div data-testid="card.layoutSmall.detail" class="csd"><div class="sub">example.com</div><div class="ct">${t.cardTitle || 'カードの題名'}</div><div class="sub">カードの説明の文</div></div></a></div>`;
  return '';
}
function names(t, uid) {
  return `<div data-testid="User-Name" id="${uid}" class="un"><div class="un1"><a role="link" href="/${t.handle}"><span class="nm">${t.name}</span></a></div><div class="un2"><a role="link" tabindex="-1" href="/${t.handle}" class="sub"><span>@${t.handle}</span></a><span class="sub">&nbsp;·&nbsp;</span><a role="link" href="/${t.handle}/status/${t.id}" class="sub"><time datetime="2027-02-20T10:00:00Z">2時間</time></a></div></div>`;
}
function quoteHtml(q) {
  return `<div class="qwrap"><div role="link" tabindex="0" class="quote"><div class="qhead"><div class="qav" data-testid="Tweet-User-Avatar"></div><div data-testid="User-Name" class="un"><div class="un1"><span class="nm">${q.name}</span></div><div class="un2"><span class="sub">@${q.handle}</span></div></div></div>${q.text ? `<div data-testid="tweetText" lang="ja" dir="auto" class="tx qt"><span>${q.text}</span></div>` : ''}${q.m ? `<div class="qm">${mediaHtml(q)}</div>` : ''}</div></div>`;
}
function post(t) {
  const id = (s) => `id__${t.id}${s}`;
  const mid = t.m || t.q ? ` ${id('m')}` : '';
  const actions = `<div class="acw"><div role="group" id="${id('g')}" aria-label="返信 3 件、リポスト 12 件、いいね 48 件" class="ac"><button type="button" class="ab" data-testid="reply" aria-label="3 件の返信。返信する">💬 3</button><button type="button" class="ab" data-testid="retweet" aria-label="12 件のリポスト。リポストする">🔁 12</button><button type="button" class="ab" data-testid="like" aria-label="48 件のいいね。いいねする">♡ 48</button><button type="button" class="ab" aria-label="ブックマーク">🔖</button><button type="button" class="ab" aria-label="共有">⇪</button></div></div>`;
  const text = t.text ? `<div class="txw"><div data-testid="tweetText" id="${id('t')}" lang="ja" dir="auto" class="tx"><span>${t.text}</span></div></div>` : '';
  const media = t.m || t.q ? `<div aria-labelledby="${id('x')}" id="${id('m')}" class="md">${mediaHtml(t)}${t.q ? quoteHtml(t.q) : ''}</div>` : '';
  const hbtns = `<div class="hbs"><button type="button" class="hb" aria-label="Grok の操作">✦</button><button type="button" class="hb" aria-haspopup="menu" aria-label="もっと見る" data-testid="caret">…</button></div>`;
  const art = (inner) => `<div data-testid="cellInnerDiv" class="cell0"><article aria-labelledby="${id('u')} ${id('t')}${mid} ${id('g')}" role="article" tabindex="${t.detail ? -1 : 0}" data-testid="tweet">${inner}</article></div>`;
  if (t.detail) {
    // 開いたページ: 名前の行（アイコンの右）の下に、投稿の幅いっぱいの本文・画像・時刻・操作の行
    return art(`<div class="in"><div class="drow"><div class="av" data-testid="Tweet-User-Avatar"></div><div class="dn">${names(t, id('u'))}</div>${hbtns}</div>${text ? text.replace('class="txw"', 'class="txw big"') : ''}${media}<div class="when sub">午後7:00 · 2027年2月20日 · 1.2万 件の表示</div>${actions.replace('class="acw"', 'class="acw dac"')}</div>`);
  }
  return art(`<div class="in"><div class="row"><div class="avc"><div class="av" data-testid="Tweet-User-Avatar"><a href="/${t.handle}" role="link" tabindex="-1" aria-hidden="true"></a></div></div><div class="mn"><div class="hd">${names(t, id('u'))}${hbtns}</div>${text}${media}${actions}</div></div></div>`);
}
function page({ theme = 'light', tweets = [], width = 600, script = '', compose = false, extraCss = '' } = {}) {
  const c = C[theme];
  const comp = compose ? `<div class="comp"><div data-testid="tweetTextarea_0_label"><div data-testid="tweetTextarea_0" contenteditable="true" role="textbox" aria-label="投稿の本文" class="ta"></div></div><div class="cbar">ポストする</div></div>` : '';
  return `<!doctype html><html lang="ja" style="background-color:${c.bg}"><head><meta charset="utf-8"><title>ホーム / X</title><style>
  html{--line:${c.line}}
  body{margin:0;background-color:${c.bg};color:${c.fg};font:15px/20px -apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif}
  main{width:${width}px;margin:0 auto;border-left:1px solid var(--line);border-right:1px solid var(--line);box-sizing:border-box;min-height:100vh}
  article{position:relative;display:flex;flex-direction:row;overflow:hidden;cursor:pointer;border-bottom:1px solid var(--line);outline-style:none}
  article:focus-visible{outline:2px solid rgb(29,155,240);outline-offset:-2px}
  .in{flex:1 1 auto;display:flex;flex-direction:column;padding:12px 16px;min-width:0;box-sizing:border-box}.row{display:flex}.avc{flex:none;width:40px;margin-right:8px}.av{width:40px;height:40px;border-radius:50%;background:#8ecae6;overflow:hidden}
  .mn{flex:1 1 0;min-width:0;display:flex;flex-direction:column}.hd{display:flex;align-items:flex-start;margin-bottom:2px}.un{flex:1 1 auto;min-width:0;display:flex;white-space:nowrap;overflow:hidden}.un1{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}.un2{flex:0 0 auto;margin-left:4px;white-space:nowrap}.nm{font-weight:700}
  a{color:inherit;text-decoration:none}.sub{color:${c.sub}}.tx{white-space:pre-wrap;word-wrap:break-word;overflow-wrap:break-word}.md{margin-top:12px}.md>*+*{margin-top:12px}
  .hbs{display:flex;flex:none;margin-left:12px;gap:8px}.hb,.ab{background:none;border:0;color:${c.sub};font:inherit;font-size:13px;cursor:pointer}.hb{width:34px;height:34px;margin:-8px -8px -8px 0;border-radius:50%}
  .acw{margin-top:12px}.ac{display:flex;justify-content:space-between;height:20px;align-items:center;max-width:600px}.ab{padding:0}
  .frame{position:relative;border:1px solid var(--line);border-radius:16px;overflow:hidden}.rb{position:relative;overflow:hidden}.pl{display:block;width:100%;height:100%}.fillbox{position:absolute;inset:0}
  .photo{position:absolute;inset:0;z-index:0;overflow:hidden}.fill{position:absolute;inset:0}.im{position:absolute;inset:0;width:100%;height:100%}img.im{opacity:0}
  .grid{display:flex;gap:2px}.col{flex:1 1 0;display:flex;flex-direction:column;gap:2px;min-width:0}.cell{position:relative;overflow:hidden}
  .ctl{position:absolute;inset:auto 0 0 0;padding:8px}.play{width:40px;height:40px}
  .cl{display:block;position:relative}.ov{position:absolute;left:12px;bottom:12px;background:rgba(0,0,0,.77);color:#fff;padding:0 4px;border-radius:4px;font-size:13px}.dom{display:block;font-size:13px;color:${c.sub};margin-top:4px!important}
  .cs{display:flex}.csm{position:relative;width:130px;flex:none;overflow:hidden}.csd{flex:1;padding:12px;min-width:0;display:flex;flex-direction:column;justify-content:center}
  .quote{border:1px solid var(--line);border-radius:16px;overflow:hidden;cursor:pointer}.qhead{display:flex;align-items:center;padding:12px 12px 0}.qav{width:20px;height:20px;border-radius:50%;background:#ffb703;margin-right:4px;flex:none}.qt{padding:4px 12px 12px}.qm .frame{border:0;border-top:1px solid var(--line);border-radius:0}
  .drow{display:flex;align-items:center;margin-bottom:12px}.drow .av{margin-right:8px;flex:none}.dn{flex:1;min-width:0}.dn .un{flex-direction:column}.dn .un2{margin-left:0}.big .tx{font-size:17px;line-height:24px}.when{margin:16px 0}.dac{border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:12px 4px;margin-top:0}
  .comp{padding:12px 16px;border-bottom:1px solid var(--line)}.ta{min-height:28px;font-size:20px;line-height:24px;outline:none}.cbar{margin-top:12px;text-align:right;color:${c.sub}}
  ${extraCss}
  </style></head><body><main data-testid="primaryColumn">${comp}<div id="tl">${tweets.map(post).join('')}</div></main>
  <script>window.__clicks=[];
  // X のかわり: 投稿の中のリンク・投稿そのものを開く動きを記録する。既定の動作（リンクを開く）も数える
  document.getElementById('tl').addEventListener('click',(e)=>{const a=e.target.closest('a[href]');if(a){window.__clicks.push((e.defaultPrevented?'prevented:':'link:')+a.getAttribute('href'));e.preventDefault();return}const q=e.target.closest('.quote');if(q){window.__clicks.push('quote');return}const t=e.target.closest('article');if(t&&!e.target.closest('button'))window.__clicks.push('open')});
  document.addEventListener('auxclick',(e)=>{const a=e.target.closest&&e.target.closest('a[href]');if(a){window.__clicks.push((e.defaultPrevented?'auxprevented:':'aux:')+a.getAttribute('href'));e.preventDefault()}});
  // X の一覧のキーボード: 投稿に焦点があるとき Enter で開く
  document.addEventListener('keydown',(e)=>{if(e.key==='Enter'&&e.target.matches&&e.target.matches('article'))window.__clicks.push('open-key')});
  ${script}</script></body></html>`;
}
module.exports = { page, post, mediaHtml, photo, SECRET, C };
