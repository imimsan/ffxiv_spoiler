// 投稿の外のネタバレ（タブの題名・通知・ニュース・画像の一覧・拡大表示）と、更新したときの交代
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');

test.afterEach(closeAll);

const post = (id, handle, text) => `<div data-testid="cellInnerDiv"><article data-testid="tweet"><div><div data-testid="User-Name"><a href="/${handle}"><span>${handle}</span></a>
  <a href="/${handle}"><span>@${handle}</span></a><a href="/${handle}/status/${id}"><time>1分</time></a></div><div data-testid="tweetText" lang="ja" dir="auto"><span>${text}</span></div><div role="group"><button>1</button></div></div></article></div>`;
const html = (title, main) => `<!doctype html><html lang="ja"><head><title>${title}</title></head><body><main role="main">${main}</main></body></html>`;
const wait = async (f, ms = 8000) => {
  for (let t = 0; t < ms; t += 50) {
    if (f()) return true;
    await sleep(50);
  }
  return false;
};

test('投稿の外: ネタバレ語のある 1 行だけを隠し、「表示する」で開いた行は描き直されても隠さない', async () => {
  const h = await open({
    html: html('通知 / X', `<div id="n"><div dir="auto" id="a">ヴァルドの死亡にファン騒然</div><div dir="auto" id="b">新作アニメ発表</div>
      <div id="c"><div>ヴァル</div><div>ドーナツ</div></div><p id="d">#<a href="/hashtag/x">ヴァ・ルド</a> の話</p><input value="ヴァルド"><nav id="e"><div>ヴァルド</div></nav></div>`),
  });
  const $ = (s) => h.w.document.querySelector(s);
  assert.ok(await wait(() => $('#a').dataset.sfStray), '語のある行を隠す');
  assert.equal($('#b').dataset.sfStray, undefined);
  assert.equal($('#c').querySelector('[data-sf-stray]'), null, 'となりの行とまたいだ並びは数えない');
  assert.equal($('#d').dataset.sfStray, 'hide', 'リンクだけでなく、その文ごと隠す');
  assert.equal($('#e').querySelector('[data-sf-stray]'), null, 'メニューは見ない');
  assert.ok(!$('#a').querySelector('.sf-stray').textContent.includes('ヴァルド'), '語そのものは出さない');
  $('#a').querySelector('.sf-stray').click();
  assert.equal($('#a').dataset.sfStray, undefined);
  $('#n').insertAdjacentHTML('beforeend', '<div dir="auto" id="a2">ヴァルドの死亡にファン騒然</div><div dir="auto" id="f">ヴァルド続報</div>');
  assert.ok(await wait(() => $('#f').dataset.sfStray));
  assert.equal($('#a2').dataset.sfStray, undefined, '開いた文は、描き直されても隠さない');
  $('#f').firstChild.data = '晴れ';
  assert.ok(await wait(() => !$('#f').dataset.sfStray), '別の文に変わったら出す');
  await h.set({ settings: { level: 0, levelChosen: true } });
  assert.ok(await wait(() => !h.w.document.querySelector('[data-sf-stray], .sf-stray')), 'オフにすると元に戻る');
});

test('投稿の外: 投稿と同じ行にある文字も隠す（投稿だけの行は見張りを省くので、となりの文字を見落とさないこと）', async () => {
  const h = await open({ html: html('ホーム / X', post('1', 'neko', '晴れ')) });
  const d = h.w.document;
  const row = (extra, id) => `<div data-testid="cellInnerDiv"><div>${extra}<div>${post(id, 'inu', '雨')}</div></div></div>`;
  d.querySelector('main').insertAdjacentHTML('beforeend', row('<div dir="auto" id="near">ヴァルドの話題</div>', '2') + row('', '3'));
  assert.ok(await wait(() => d.getElementById('near').dataset.sfStray === 'hide'));
  assert.ok(await wait(() => d.querySelectorAll('article[data-sf-action="show"]').length === 3));
  assert.equal(d.querySelectorAll('.sf-stray').length, 1);
});

test('投稿の外: 設定・メッセージの画面には手を付けない', async () => {
  for (const url of ['https://x.com/settings/muted_keywords', 'https://x.com/messages/1-2', 'https://x.com/i/chat/1']) {
    const h = await open({ url, html: html('X', `<div dir="auto" id="a">ヴァルド</div>${post('1', 'neko', 'ヴァルドの話')}`) });
    assert.ok(await wait(() => h.w.document.querySelector('[data-sf-done]')), url);
    await sleep(100);
    assert.equal(h.w.document.querySelector('[data-sf-stray]'), null, url);
  }
});

test('題名: 隠した投稿の本文をタブに出さない。通知の数は残し、「表示する」で元に戻す', async () => {
  const title = '(3) Xユーザーのひかるさん: 「ヴァルドが裏切ってた」 / X';
  const h = await open({ url: 'https://x.com/hikaru/status/1001', html: html(title, post('1001', 'hikaru', 'ヴァルドが裏切ってた')) });
  const doc = h.w.document;
  assert.ok(await wait(() => doc.title === '(3) ネタバレの可能性があります / X'), doc.title);
  doc.title = title.replace('(3)', '(4)'); // X が通知の数を書き直した
  assert.ok(await wait(() => doc.title === '(4) ネタバレの可能性があります / X'), doc.title);
  [...doc.querySelectorAll('.sf-ph button')].find((b) => b.textContent === '表示する').click();
  assert.ok(await wait(() => doc.title === title.replace('(3)', '(4)')), doc.title);
});

test('題名: ふつうの投稿とほかのページの題名は変えない', async () => {
  const h = await open({ url: 'https://x.com/hikaru/status/1002', html: html('Xユーザーのひかるさん: 「晴れ」 / X', post('1002', 'hikaru', '晴れ')) });
  assert.ok(await wait(() => h.w.document.querySelector('[data-sf-done]')));
  assert.equal(h.w.document.title, 'Xユーザーのひかるさん: 「晴れ」 / X');
});

test('画像の一覧と拡大表示: 登録した FF14 勢の画像を隠し、開くと両方出す', async () => {
  const tile = (h, id) => `<li><a href="/${h}/status/${id}/photo/1"><img src="https://pbs.twimg.com/media/${id}.jpg" alt="画像"></a></li>`;
  const h = await open({ url: 'https://x.com/hikaru/media', html: html('ひかるさんのメディア / X', `<ul>${tile('hikaru', 1)}${tile('hikaru', 2)}${tile('neko', 3)}</ul>`) });
  await h.set({ manualAuthors: { hikaru: true } });
  const doc = h.w.document;
  const shots = () => [...doc.querySelectorAll('li > a')].map((a) => a.dataset.sfShot || '-').join();
  assert.ok(await wait(() => shots() === 'hide,hide,-'), shots());
  h.w.history.pushState({}, '', '/hikaru/status/1/photo/1');
  doc.body.insertAdjacentHTML('beforeend', '<div role="dialog"><img src="https://pbs.twimg.com/media/1.jpg"></div>');
  assert.ok(await wait(() => doc.querySelector('.sf-viewer-card') && doc.querySelector('style[data-sf="viewer"]')), '拡大表示も隠して案内を出す');
  [...doc.querySelectorAll('.sf-viewer-card button')].find((b) => b.textContent === '表示する').click();
  assert.equal(doc.querySelector('.sf-viewer-card'), null);
  assert.equal(doc.querySelector('style[data-sf="viewer"]'), null);
  assert.equal(shots(), '-,hide,-', '開いた投稿の画像だけ出す');
});

test('拡大表示: 投稿の文がまだ画面にないうちに開いた画像は、文にネタバレ語があったら、もう一度隠して聞く', async () => {
  const h = await open({ url: 'https://x.com/hikaru/media', html: html('ひかる / X', '<ul><li>いちらん</li></ul>'), saved: { manualAuthors: { hikaru: true } } });
  const doc = h.w.document;
  const press = (root, label) => [...doc.querySelectorAll(`${root} button`)].find((b) => b.textContent === label).click();
  for (const [id, label] of [['1', '表示する'], ['2', '5 秒だけ見る']]) {
    h.w.history.pushState({}, '', `/hikaru/status/${id}/photo/1`);
    doc.querySelector('ul').append(doc.createElement('li'));
    assert.ok(await wait(() => doc.querySelector('.sf-viewer-card')), `${label}: 投稿者を理由に隠れている`);
    press('.sf-viewer-card', label);
    assert.equal(doc.querySelector('.sf-viewer-card'), null);
    doc.querySelector('main').insertAdjacentHTML('beforeend', post(id, 'hikaru', 'ヴァルドが裏切ってた')); // 横の欄に、投稿が描かれた
    assert.ok(await wait(() => doc.querySelector('.sf-viewer-card') && doc.querySelector('style[data-sf="viewer"]'), 2000), `${label}: 画像も隠し直す`);
    const art = [...doc.querySelectorAll('article')].at(-1);
    assert.deepEqual([art.dataset.sfAction, art.querySelector('.sf-ph-reason').textContent], ['hide', 'ネタバレ語が入っています']);
    press('.sf-viewer-card', '表示する'); // 理由を見て開いたら、もう聞かない
    await sleep(100);
    assert.deepEqual([art.dataset.sfAction, doc.querySelector('.sf-viewer-card')], ['show', null]);
  }
});

test('リポストした人を FF14 勢に登録すると、もう出ている投稿もすぐ隠す', async () => {
  const h = await open({
    html: html('ホーム / X', post('1', 'neko', '猫').replace('<div data-testid="User-Name">', '<a href="/ff_fan"><span data-testid="socialContext">ふぁん さんがリポストしました</span></a><div data-testid="User-Name">') + post('2', 'inu', '犬')),
  });
  const state = () => [...h.w.document.querySelectorAll('article')].map((a) => a.dataset.sfAction).join();
  assert.ok(await wait(() => state() === 'show,show'), state());
  await h.set({ manualAuthors: { ff_fan: true } });
  assert.ok(await wait(() => state() === 'hide,show'), state());
});

test('投稿の外の見張りが失敗しても、投稿の判定は止まらない（投稿が消えたままにならない）', async () => {
  const h = await open({ html: html('ホーム / X', post('1', 'neko', '晴れ')) });
  const real = h.w.SF.matchWords;
  h.w.SF.matchWords = (t, ...a) => {
    if (t.includes('BOOM')) throw new Error('だめ');
    return real(t, ...a);
  };
  h.w.document.querySelector('main').insertAdjacentHTML('beforeend', `<div dir="auto">BOOM</div>${post('2', 'inu', '雨')}`);
  assert.ok(await wait(() => h.w.document.querySelectorAll('article[data-sf-action="show"]').length === 2));
});

test('更新: 動いている版があれば二重に始めない。止まった版は片付けて、新しい版に交代する', async () => {
  const h = await open({ html: html('ホーム / X', `<div id="tl">${post('1', 'neko', 'ヴァルドの話')}</div><div dir="auto" id="a">ヴァルド速報</div>`) });
  const doc = h.w.document;
  const now = () => `${doc.querySelectorAll('.sf-ph').length},${doc.querySelectorAll('.sf-stray').length},${doc.querySelectorAll('.sf-menu-btn').length}`;
  const add = (id) => doc.querySelector('#tl').insertAdjacentHTML('beforeend', post(id, 'inu', 'ヴァルドふたたび'));
  assert.ok(await wait(() => now().startsWith('1,1')), now());
  h.inject(); // 同じ版がもう一度入った
  add('2');
  assert.ok(await wait(() => now().startsWith('2,1')), now());
  await sleep(200);
  assert.ok(now().startsWith('2,1'), `二重に隠さない: ${now()}`);
  h.w.chrome.runtime.id = undefined; // 拡張機能が更新され、前の版は chrome.* が使えなくなった
  h.inject();
  h.w.chrome.runtime.id = 'test';
  assert.ok(await wait(() => now().startsWith('2,1')), now());
  add('3');
  assert.ok(await wait(() => now().startsWith('3,1')), now());
  await h.set({ settings: { level: 0, levelChosen: true } });
  assert.ok(await wait(() => !doc.querySelector('.sf-ph, .sf-stray, [data-sf-action="hide"]')), '新しい版がオフを受け取る');
});
