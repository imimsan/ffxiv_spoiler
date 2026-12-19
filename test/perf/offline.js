// 試験用の拡張機能を、本番のサーバーにつながらない形で用意する。
// 試験で登録した語や FF14 勢が本番のサーバーに届き、利用者全員に配られてしまうのを防ぐ（2026-12 に実際に起きた）。
//  - 拡張機能を一時フォルダに写し、送り先（API_BASE）を、どこにもつながらない手元の番号に書き換える
//  - Chromium も、どこにもつながらない代理（プロキシ）を通すので、書き換えを漏らしても外には出ない
//    （x.com の見本はページの通信の差し替えで返すので、代理を通らない）
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEAD = 'http://127.0.0.1:9';

function offlineCopy(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sfext-'));
  fs.cpSync(src, dir, { recursive: true });
  const cfg = path.join(dir, 'src/shared/config.js');
  const before = fs.readFileSync(cfg, 'utf8');
  const after = before.replace(/API_BASE:\s*'[^']*'/, `API_BASE: '${DEAD}'`);
  if (after === before || !after.includes(`API_BASE: '${DEAD}'`)) throw new Error('API_BASE を書き換えられませんでした（試験を止めます）');
  fs.writeFileSync(cfg, after);
  return dir;
}

// Chromium に渡す。どこにもつながらない代理を通す
const OFFLINE_ARGS = [`--proxy-server=${DEAD}`, '--proxy-bypass-list=<-loopback>'];

module.exports = { offlineCopy, OFFLINE_ARGS, DEAD };
