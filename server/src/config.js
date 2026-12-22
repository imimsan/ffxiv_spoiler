// 遠隔設定の検証（仕様 2.15）。拡張機能側の sanitizeConfig（extension/src/shared/remote-config.js）と同じ考え方で、
// 型と範囲を確かめ、知らない項目は捨てる。正規表現は受け付けない。
const SELECTOR_KEYS = ['article', 'text', 'user', 'media', 'card', 'trends', 'suggest', 'homeTabs', 'compose', 'recommend'];

function str(v, max) {
  return typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined;
}

function int(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max ? v : undefined;
}

/** 管理者が送った設定を検証する。戻り値: { config, errors } */
export function validateConfig(input) {
  const errors = [];
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { config: {}, errors: ['not_object'] };
  const take = (key, value) => {
    if (!(key in input)) return;
    if (value === undefined) errors.push(key);
    else out[key] = value;
  };
  take('checkSeconds', int(input.checkSeconds, 30, 3600));
  take('idleSyncMinutes', int(input.idleSyncMinutes, 1, 1440));
  take('defaultLevel', int(input.defaultLevel, 0, 5));
  take('autoAuthorAction', ['blurMedia', 'none'].includes(input.autoAuthorAction) ? input.autoAuthorAction : undefined);
  take('autoRelatedPosts', int(input.autoRelatedPosts, 1, 100));
  take(
    'worlds',
    Array.isArray(input.worlds) && input.worlds.length <= 200 && input.worlds.every((w) => /^[a-z]{2,20}$/.test(w))
      ? input.worlds
      : undefined
  );
  if ('selectors' in input) {
    const s = input.selectors;
    if (!s || typeof s !== 'object') errors.push('selectors');
    else {
      const sel = {};
      for (const k of Object.keys(s)) {
        if (!SELECTOR_KEYS.includes(k)) continue;
        const v = str(s[k], 500);
        if (v === undefined) errors.push('selectors.' + k);
        else sel[k] = v;
      }
      out.selectors = sel;
    }
  }
  // 全員に配る人数（仕様 2.18）。数 1 つなら全種類に同じ値、種類ごとなら { spoiler, related, author, post }
  if ('addThreshold' in input) {
    const a = input.addThreshold;
    if (int(a, 1, 100) !== undefined) out.addThreshold = a;
    else if (a && typeof a === 'object' && !Array.isArray(a)) {
      const t = {};
      for (const [k, v] of Object.entries(a)) {
        if (!['spoiler', 'related', 'author', 'post'].includes(k) || int(v, 1, 100) === undefined) errors.push('addThreshold.' + k);
        else t[k] = v;
      }
      if (!Object.keys(t).length) errors.push('addThreshold');
      out.addThreshold = t;
    } else errors.push('addThreshold');
  }
  take('removeThreshold', int(input.removeThreshold, 1, 1000));
  // 「ネタバレが見えた」投稿を外す条件: 「隠す必要なかった」が「見えた」の何倍か（小数可）と、最低の人数
  take(
    'postRemoveRatio',
    typeof input.postRemoveRatio === 'number' && Number.isFinite(input.postRemoveRatio) && input.postRemoveRatio >= 0.5 && input.postRemoveRatio <= 100
      ? input.postRemoveRatio
      : undefined
  );
  take('postRemoveMin', int(input.postRemoveMin, 1, 1000));
  take('endDate', str(input.endDate, 40) && !Number.isNaN(Date.parse(input.endDate)) ? input.endDate : undefined);
  take('releaseDate', str(input.releaseDate, 40) && !Number.isNaN(Date.parse(input.releaseDate)) ? input.releaseDate : undefined);
  take(
    'reviewDays',
    Array.isArray(input.reviewDays) && input.reviewDays.length <= 10 && input.reviewDays.every((n) => int(n, 1, 365) !== undefined)
      ? input.reviewDays
      : undefined
  );
  take('disabled', typeof input.disabled === 'boolean' ? input.disabled : undefined);
  take('disabledMessage', typeof input.disabledMessage === 'string' && input.disabledMessage.length <= 200 ? input.disabledMessage : undefined);
  return { config: out, errors };
}
