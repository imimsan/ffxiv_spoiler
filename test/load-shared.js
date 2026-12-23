// 拡張機能の共有スクリプト（globalThis.SF に生える）を Node で読み込む
require('../extension/src/shared/normalize.js');
require('../extension/src/shared/obfuscate.js');
require('../extension/src/shared/brand.js');
require('../extension/src/shared/config.js');
require('../extension/src/shared/remote-config.js');
require('../extension/src/shared/care.js');
require('../extension/src/shared/judge.js');
require('../extension/src/data/initial-lists.js');
module.exports = globalThis.SF;
