// X のタイムラインをまねた検証用ページ（本物の X には接続しない）。
// theme: light | dim | dark
const THEMES = {
  light: { bg: 'rgb(255, 255, 255)', fg: '#0f1419', sub: '#536471', line: '#eff3f4' },
  dim: { bg: 'rgb(21, 32, 43)', fg: '#f7f9f9', sub: '#8b98a5', line: '#38444d' },
  dark: { bg: 'rgb(0, 0, 0)', fg: '#e7e9ea', sub: '#71767b', line: '#2f3336' },
};

// 開いた投稿（詳細画面）の下にある「返信をポスト」の欄。左に自分のアイコン（本物の X と同じく投稿の中にある）
const REPLY_BOX = `<div class="reply-row" style="display:flex;gap:12px;align-items:center;margin-top:12px;padding-top:12px;border-top:1px solid #2f3336">
  <div class="avatar me" style="background:#888;width:40px;height:40px;border-radius:50%;flex:none"></div>
  <div role="textbox" contenteditable="true" aria-label="返信をポスト" style="flex:1;min-height:24px;color:#71767b">返信をポスト</div>
  <span class="reply-btn" style="padding:6px 14px;border-radius:99px;background:#787a7a">返信</span></div>`;

// 名前の行の右端にある X のボタン（本物は Grok のボタンと「…」）
const HEAD_BTNS = `<span class="head-btns" style="margin-left:auto;display:flex;gap:2px"><button type="button" aria-label="Grok の操作" class="hb">✦</button><button type="button" aria-haspopup="menu" aria-label="もっと見る" class="hb caret">…</button></span>`;

const COLORS = ['#f4a261', '#2a9d8f', '#e76f51', '#8ecae6', '#b5838d', '#6d597a', '#90be6d'];

// 開いた投稿（詳細画面のいちばん上）。本物の X と同じ並び: 見出し（アイコン・名前・…）、全幅の本文と画像、
// 日時と表示回数の行、返信・リポスト・いいね・ブックマーク・共有の行、「関連性が高い」「引用を表示」の行、区切り線、返信の欄
function focal(t, i, newX) {
  const k = `_r_${i}_`;
  const time = newX
    ? `<a id="${k}-time" href="/${t.handle}/status/${t.id}" class="sub">午後3:10 · 2026年12月20日</a>`
    : `<a href="/${t.handle}/status/${t.id}" class="sub"><time datetime="2026-12-20T06:10:00Z">午後3:10 · 2026年12月20日</time></a>`;
  const user = newX
    ? `<div id="${k}-author" class="x-middot-group"><a href="/${t.handle}"><div dir="auto" class="name">${t.name}</div></a><span dir="ltr" class="sub">@${t.handle}</span></div>`
    : `<div data-testid="User-Name"><a role="link" href="/${t.handle}"><span class="name">${t.name}</span></a><a href="/${t.handle}" class="sub"><span>@${t.handle}</span></a></div>`;
  // 本文のない引用（引用だけの投稿）は、本文の要素そのものがない
  const text = !t.text ? '' : newX ? `<span id="${k}-text" dir="auto" class="text" style="font-size:17px">${t.text}</span>` : `<div data-testid="tweetText" class="text" lang="ja" style="font-size:17px">${t.text}</div>`;
  // 引用された投稿。本物の X と同じく、外側の日時の行より前にあり、名前の行・日時・本文・画像を持つ
  const q = t.quote;
  const quote = !q
    ? ''
    : newX
      ? `<div role="link" data-href="/${q.handle}/status/${q.id}" data-slot="embedded-tweet-frame" class="quote"><article role="none" class="flex flex-col gap-1"><div id="${k}q-author" class="x-middot-group"><a href="/${q.handle}"><div dir="auto" class="qname">${q.name}</div></a><span dir="ltr" class="sub">@${q.handle}</span><a id="${k}q-time" href="/${q.handle}/status/${q.id}" class="sub">11時間</a></div><span id="${k}q-text" dir="auto" class="qtext">${q.text}</span>${q.media ? `<div id="${k}q-attachments" class="photo qphoto" style="background:linear-gradient(135deg,${q.media})"></div>` : ''}</article></div>`
      : `<div role="link" tabindex="0" class="quote"><div data-testid="User-Name"><a role="link" href="/${q.handle}"><span class="qname">${q.name}</span></a><span class="sub">@${q.handle}</span><a href="/${q.handle}/status/${q.id}"><time>11時間</time></a></div><div data-testid="tweetText" class="qtext">${q.text}</div>${q.media ? `<div data-testid="tweetPhoto" class="photo qphoto" style="background:linear-gradient(135deg,${q.media})"></div>` : ''}</div>`;
  const media = t.media
    ? newX
      ? `<div id="${k}-attachments" class="photo" style="height:300px;background:linear-gradient(135deg,${t.media})"></div>`
      : `<div data-testid="tweetPhoto" class="photo" style="height:300px;background:linear-gradient(135deg,${t.media})"></div>`
    : '';
  const icon = (x) => `<button type="button" class="act" style="background:none;border:0;color:inherit;font:inherit;padding:4px">${x}</button>`;
  // 返信・リポスト・いいねなどの行。t.actWrap: この行が、高さの決まった横並びの箱に入っている作り
  // （2026-12-21 の報告「開いた状態で 5 秒だけ見るを押すと帯が出ない」から考えた形。行のすぐ後ろに足したものは、箱の中で横に並んで切れる）
  const group = `<div role="group" class="actions" style="max-width:none;padding:10px 0;border-bottom:1px solid #2f3336${t.actWrap ? ';flex:1' : ''}">${icon('💬 5')}${icon('🔁 260')}${icon('♡ 1441')}${icon('🔖 143')}${icon('⇪')}</div>`;
  const acts = t.actWrap ? `<div class="act-wrap" style="display:flex;flex-direction:row;height:48px;overflow:hidden">${group}</div>` : group;
  // t.flat: 本物の X の並びに近い形。見出し・本文・引用・日時・ボタンの行が、投稿の中の 1 つの列にじかに並ぶ
  // （省くと、本文と画像を 1 つの箱で包んだ形）。2026-12-21 の報告（引用がそのまま見えた）はこの並びで起きる
  const inner = `<div class="row" style="align-items:center"><div class="avatar" style="background:${COLORS[i % COLORS.length]}"></div><div style="flex:1">${user}</div>${HEAD_BTNS}</div>
    ${t.flat ? `${text}${media}${quote}` : `<div style="margin-top:12px">${text}${media}${quote}</div>`}
    <div class="date-row sub" style="padding:14px 0;border-bottom:1px solid #2f3336">${time} · <b>12万</b> 件の表示</div>
    ${acts}
    <div class="sort-row" style="display:flex;justify-content:space-between;padding:12px 0"><button type="button" style="background:none;border:0;color:inherit;font:inherit;font-weight:700">関連性が高い ⌄</button><a href="/${t.handle}/status/${t.id}/quotes" class="sub">引用を表示</a></div>
    ${REPLY_BOX}`;
  const body = t.flat ? `<div class="focal-col" style="display:flex;flex-direction:column;gap:8px">${inner}</div>` : inner;
  return newX
    ? `<li><article role="none" class="flex flex-col gap-1 group/post" style="cursor:default">${body}</article></li>`
    : `<div data-testid="cellInnerDiv"><article data-testid="tweet" tabindex="-1" style="cursor:default">${body}</article></div>`;
}

function tweet(t, i) {
  if (t.reply) return focal(t, i, false);
  const media = t.media
    ? `<div aria-labelledby="m${i}"><div data-testid="tweetPhoto" class="photo" style="background:linear-gradient(135deg,${t.media})"><div class="photo-art">${t.art || '🏔️ 🌲 ☁️'}</div>${t.alt ? `<img alt="${t.alt}" src="data:," style="display:none">` : ''}</div></div>`
    : '';
  const quote = t.quote
    ? `<div role="link" class="quote"><div data-testid="User-Name"><a role="link" href="/${t.quote.handle}"><span class="name">${t.quote.name}</span></a><span class="sub">@${t.quote.handle}</span><a href="/${t.quote.handle}/status/${t.quote.id}"><time>1日</time></a></div><div data-testid="tweetText">${t.quote.text}</div></div>`
    : '';
  return `<div data-testid="cellInnerDiv"><article data-testid="tweet" tabindex="0"><div class="row">
    <div class="avatar" style="background:${COLORS[i % COLORS.length]}"></div>
    <div class="main">
      <div data-testid="User-Name" class="user"><a role="link" href="/${t.handle}"><span class="name">${t.name}</span></a>
        <a href="/${t.handle}" class="sub"><span>@${t.handle}</span></a><span class="sub">·</span>
        <a href="/${t.handle}/status/${t.id}" class="sub"><time datetime="2027-02-20T10:00:00Z">${t.time || '2時間'}</time></a>${HEAD_BTNS}</div>
      <div data-testid="tweetText" class="text" lang="ja">${t.text}</div>
      ${media}${quote}
      <div role="group" class="actions"><span>💬 ${t.r || 3}</span><span>🔁 ${t.rt || 12}</span><span>♡ ${t.l || 48}</span><span>📊 ${t.v || '1.2万'}</span></div>
    </div></div></article></div>`;
}

// 新しい X（2026 年 11 月から順に配られている、data-testid のない画面）をまねた投稿。
// 公開されている報告（GitHub の各拡張機能の issue）にある目印で組み立てる:
//   article（引用は投稿の中の article）、本文 id=…-text、投稿者 id=…-author、パーマリンク id=…-time、
//   画像・動画 id=…-attachments、アイコン [data-post-avatar] img[alt=@ID]。<time> はない
function tweetNew(t, i) {
  if (t.reply) return focal(t, i, true);
  const k = `_r_${i}_`;
  const media = t.media
    ? `<div id="${k}-attachments" class="photo" style="background:linear-gradient(135deg,${t.media})"><a aria-label="Image" data-engagement-action="media" href="/${t.handle}/status/${t.id}/photo/1"><div class="photo-art">${t.art || '🏔️ 🌲 ☁️'}</div></a></div>`
    : '';
  const quote = t.quote
    ? `<div role="link" data-href="/${t.quote.handle}/status/${t.quote.id}" data-slot="embedded-tweet-frame" class="quote"><article role="none" class="flex flex-col gap-1"><div id="${k}q-author" class="x-middot-group"><a href="/${t.quote.handle}"><div dir="auto" class="name">${t.quote.name}</div></a><span dir="ltr" class="sub">@${t.quote.handle}</span><a id="${k}q-time" href="/${t.quote.handle}/status/${t.quote.id}" class="sub">1日</a></div><span id="${k}q-text" dir="auto" class="text">${t.quote.text}</span></article></div>`
    : '';
  return `<li><div role="link" data-href="/${t.handle}/status/${t.id}"><article role="none" class="flex flex-col gap-1 group/post"><div class="row">
    <div data-post-avatar="true"><a href="/${t.handle}"><img alt="@${t.handle}" class="avatar" style="background:${COLORS[i % COLORS.length]}" src="data:,"></a></div>
    <div class="main">
      <div id="${k}-author" class="user x-middot-group"><a href="/${t.handle}"><div dir="auto" class="name">${t.name}</div></a>
        <span dir="ltr" class="sub">@${t.handle}</span><span class="sub">·</span>
        <a id="${k}-time" href="/${t.handle}/status/${t.id}" class="sub">${t.time || '2時間'}</a>${HEAD_BTNS}</div>
      <span id="${k}-text" dir="auto" class="text">${t.text}</span>
      ${media}${quote}
      <div id="${k}-counts" role="group" aria-label="${t.r || 3} replies, ${t.rt || 12} reposts, ${t.l || 48} likes" class="actions"><span>💬 ${t.r || 3}</span><span>🔁 ${t.rt || 12}</span><span>♡ ${t.l || 48}</span></div>
    </div></div></article></div></li>`;
}

const DEFAULT_TWEETS = [
  { id: '101', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライスにしました。卵がうまく巻けた🍳' },
  { id: '102', handle: 'hikaru_tiamat', name: 'ひかる@Tiamat', text: '8.0 メインクエスト終わった…ヴァルドのところで泣いた', time: '5分' },
  { id: '103', handle: 'ff_xiv_jp', name: 'ファイナルファンタジーXIV', text: '本日のメンテナンスは終了しました。', media: '#3a6ea5, #c0d6df' },
  { id: '104', handle: 'kumo_photo', name: 'くも@写真', text: '朝の空がきれいだった', media: '#ffb703, #fb8500' },
  { id: '105', handle: 'gil_master', name: 'ギル長者', text: '新ジョブ楽しい！ #FF14 #白銀のワンダラー' },
  { id: '106', handle: 'tanaka_dev', name: '田中', text: 'このツイートおもしろい', quote: { id: '102', handle: 'hikaru_tiamat', name: 'ひかる@Tiamat', text: '8.0 メインクエスト終わった…' } },
];

// me: X を使っている本人の ID（左の列の「プロフィール」の行き先になる）
function page({ theme = 'light', tweets = DEFAULT_TWEETS, late = null, extras = false, newX = false, me = null } = {}) {
  const c = THEMES[theme];
  const one = newX ? tweetNew : tweet;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ホーム / X</title><style>
  body{margin:0;background-color:${c.bg};color:${c.fg};font:15px/1.4 -apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
  .wrap{display:flex;justify-content:center;gap:28px}
  .nav{width:240px;padding:12px;font-size:20px;font-weight:700}
  .nav div{padding:12px}
  main{width:600px;border-left:1px solid ${c.line};border-right:1px solid ${c.line};min-height:100vh}
  .head{position:sticky;top:0;background:${c.bg};padding:16px;font-weight:800;font-size:20px;border-bottom:1px solid ${c.line};z-index:3}
  article{display:block;padding:12px 16px;border-bottom:1px solid ${c.line};cursor:pointer}
  .row{display:flex;gap:12px}.avatar{width:40px;height:40px;border-radius:50%;flex:none}
  .main{flex:1;min-width:0}.user{display:flex;gap:4px;align-items:baseline}
  .name{font-weight:700;color:${c.fg}}a{text-decoration:none;color:inherit}.sub{color:${c.sub}}
  .text{margin:2px 0 10px;white-space:pre-wrap}
  .photo-art{font-size:64px;letter-spacing:24px;display:grid;place-items:center;height:100%}.photo{height:220px;border-radius:16px;border:1px solid ${c.line};margin-bottom:10px}
  .quote{border:1px solid ${c.line};border-radius:16px;padding:10px 12px;margin-bottom:10px}
  .hb{width:34px;height:34px;border-radius:50%;border:0;background:none;color:${c.sub};font-size:16px;cursor:pointer}
  .actions{display:flex;justify-content:space-between;color:${c.sub};max-width:420px;font-size:13px}
  aside{width:350px;padding:12px}
  .box{border:1px solid ${c.line};border-radius:16px;padding:12px 16px;margin-top:12px}
  .box h2{font-size:20px;margin:0 0 8px}
  </style></head><body><div class="wrap">
  <nav class="nav" aria-label="メインのナビゲーション"><div>𝕏</div><div>ホーム</div><div>話題を検索</div><div>通知</div><div>${me ? `<a href="/${me}" ${newX ? 'aria-label="プロフィール"' : 'data-testid="AppTabBar_Profile_Link"'}>プロフィール</a>` : 'プロフィール'}</div></nav>
  <main${newX ? '' : ' data-testid="primaryColumn"'}>${extras ? `<div class="head" role="tablist"><a role="tab" aria-selected="true" href="#">おすすめ</a> <a role="tab" aria-selected="false" href="#">フォロー中</a></div>
    <div class="compose"><div data-testid="tweetTextarea_0_label"><div data-testid="tweetTextarea_0" contenteditable="true" role="textbox" style="min-height:40px;border:1px solid ${c.line};padding:8px"></div></div></div>` : '<div class="head">おすすめ</div>'}
    <section id="tl">${newX ? `<div id="urt:home"><ul style="list-style:none;margin:0;padding:0">${tweets.map(one).join('')}</ul></div>` : tweets.map(one).join('')}${!extras ? '' : newX ? '<ul><li data-index="9" id="reco-cell"><div>おすすめユーザー <a href="/ff_fan">@ff_fan</a> <a href="/i/connect_people">さらに表示</a></div></li></ul>' : '<div data-testid="cellInnerDiv" id="reco-cell"><div data-testid="UserCell">おすすめユーザー: @ff_fan</div></div>'}</section></main>
  <div${newX ? '' : ' data-testid="sidebarColumn"'}><aside><div class="box"><h2>検索</h2></div>
    <div class="box" aria-label="タイムライン: トレンド"><h2>いまどうしてる？</h2>
      <div data-testid="trend">日本のトレンド<br><b>ヴァルド</b></div><div data-testid="trend">ゲーム · トレンド<br><b>#FF14</b></div></div></aside>${!extras ? '' : newX ? '<aside><section id="reco-side"><div class="box"><h2>おすすめユーザー</h2><a href="/ff_fan">@ff_fan</a> <a href="/i/connect_people">さらに表示</a></div></section><section id="keep-side"><div class="box"><h2>プレミアムにサブスクライブ</h2></div></section></aside>' : '<aside id="reco-side"><div class="box"><h2>おすすめユーザー</h2><div data-testid="UserCell">@ff_fan</div></div></aside>'}</div>
  </div>
  ${extras ? `<script>document.querySelectorAll('[role=tab]').forEach(t=>t.addEventListener('click',e=>{e.preventDefault();document.querySelectorAll('[role=tab]').forEach(x=>x.setAttribute('aria-selected',String(x===t)))}))</script>` : ''}
  ${late ? `<script>setTimeout(()=>document.getElementById('tl').insertAdjacentHTML('beforeend', ${JSON.stringify(one(late, 9))}), 600)</script>` : ''}
  </body></html>`;
}

module.exports = { page, tweet, tweetNew, DEFAULT_TWEETS, THEMES };
