// 架空のタイムラインを組み立てる。たたんだ投稿の表示（.sf-ph）は、拡張機能 extension/src/content/content.js が
// 実際に差し込む要素をそのまま写したもの。投稿・人の名前・語はすべて架空。
(function () {
  'use strict';
  const ICON = {
    eyeOff: 'M12 6c3.8 0 7.1 2.2 8.9 5.5a1 1 0 0 1 0 1C20.3 13.6 19.5 14.6 18.6 15.4l-1.4-1.4c.7-.6 1.3-1.3 1.7-2-1.5-2.4-4-4-6.9-4-.7 0-1.4.1-2 .3L8.4 6.7C9.5 6.2 10.7 6 12 6zM3.7 2.3l18 18-1.4 1.4-3.3-3.3c-1.5.7-3.2 1.1-5 1.1-3.8 0-7.1-2.2-8.9-5.5a1 1 0 0 1 0-1c.8-1.4 1.9-2.7 3.2-3.7L2.3 3.7l1.4-1.4zm3.9 6.7c-.9.7-1.7 1.6-2.3 2.5 1.5 2.4 4 4 6.9 4 1.2 0 2.3-.3 3.4-.7l-1.7-1.7c-.5.2-1.1.4-1.7.4a3 3 0 0 1-3-3c0-.6.2-1.2.4-1.7L7.6 9z',
  };
  const ACT = [
    '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
    '<svg viewBox="0 0 24 24"><path d="M5 9l3-3 3 3M8 6v9a2 2 0 0 0 2 2h6M19 15l-3 3-3-3M16 18V9a2 2 0 0 0-2-2H8"/></svg>',
    '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/></svg>',
    '<svg viewBox="0 0 24 24"><path d="M6 20V11M12 20V5M18 20v-6"/></svg>',
  ];

  window.POSTS = [
    { name: 'ねこごはん', handle: 'neko_gohan', time: '3分', color: '#f4a261', text: '今日のお昼はオムライス。卵がうまく巻けた！' },
    { name: 'ひかる', handle: 'hikaru_wander', time: '5分', color: '#2a9d8f', text: '8.0 クリアした！<mark>ヴァルド</mark>の正体が…まさかあの人だったなんて', spoiler: true },
    { name: 'くも＠写真', handle: 'kumo_photo', time: '12分', color: '#e76f51', text: '雨上がりの空がきれいだった', photo: 'linear-gradient(160deg,#ffb703 0%,#fb8500 55%,#6d597a 100%)' },
    { name: 'ギル長者', handle: 'gil_choja', time: '20分', color: '#8ecae6', text: '<mark>ヴァルド</mark>戦のあとのムービー、泣くしかない', spoiler: true },
    { name: 'みなと', handle: 'minato_mnt', time: '31分', color: '#90be6d', text: '新しいマウントかわいい。今日はずっと乗ってる' },
    { name: 'ろろ', handle: 'roro_craft', time: '45分', color: '#b5838d', text: '<mark>最後の街の名前</mark>、そういう意味だったのか…', spoiler: true },
    { name: 'あめ', handle: 'ame_note', time: '1時間', color: '#6d597a', text: '傘を買い替えた。青いやつ' },
  ];

  function placeholder() {
    return `<div class="sf-ph" role="note"><div class="sf-ph-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON.eyeOff}"></path></svg></div>` +
      '<div class="sf-ph-body"><div class="sf-ph-title">ネタバレの可能性があります</div><div class="sf-ph-reason">理由: 確定語</div></div>' +
      '<div class="sf-ph-actions"><button class="sf-btn sf-primary" type="button">表示する</button><button class="sf-btn" type="button">5 秒だけ見る</button><button class="sf-btn" type="button">隠す必要なかった</button><button class="sf-btn" type="button">間違った語</button></div></div>';
  }

  window.buildTimeline = function (box, posts) {
    box.innerHTML = posts.map((p, i) => `<div class="post${p.spoiler ? ' spoiler' : ''}" data-i="${i}">
      <div class="orig"><div class="row"><div class="avatar" style="background:${p.color}"></div><div class="main">
        <div class="user"><span class="name">${p.name}</span><span class="sub">@${p.handle} · ${p.time}</span></div>
        <div class="text">${p.text}</div>
        ${p.photo ? `<div class="photo" style="background:${p.photo}"></div>` : ''}
        <div class="actions"><span>${ACT[0]}${2 + i}</span><span>${ACT[1]}${5 + i * 3}</span><span>${ACT[2]}${20 + i * 7}</span><span>${ACT[3]}${(1 + i * 0.4).toFixed(1)}万</span></div>
      </div></div></div>
      ${p.spoiler ? placeholder() : ''}<div class="sweep"></div></div>`).join('');
    return [...box.querySelectorAll('.post')];
  };
})();
