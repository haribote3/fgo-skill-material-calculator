import type {NamedEntry} from './workflow-data.js';

// JP collection numbers from the bundled Atlas Academy catalog.
const aliasesById: Readonly<Record<string, readonly string[]>> = {
  '2': ['青王', '剣アルトリア'],
  '3': ['黒王', '剣オルタ'],
  '4': ['セイバーリリィ'],
  '9': ['剣ジル'],
  '12': ['弓ギル'],
  '32': ['術ジル'],
  '38': ['キャスニキ', '術ニキ', 'クーフーリン(術)'],
  '48': ['狂スロ', 'バサスロ'],
  '61': ['ハロエリ'],
  '66': ['アンメア'],
  '78': ['槍オルタ', '黒乳上', 'ランサーオルタ'],
  '90': ['ネロブライド'],
  '91': ['両儀式(剣)'],
  '92': ['両儀式(殺)'],
  '98': ['クーフーリンオルタ'],
  '102': ['李書文(槍)'],
  '106': ['邪ンヌ'],
  '109': ['エミヤアサシン'],
  '115': ['坂田金時(騎)'],
  '119': ['白乳上', '槍王', '槍アルトリア'],
  '121': ['剣スロ'],
  '126': ['ベディ'],
  '128': ['水着玉藻', '槍玉藻'],
  '129': ['水着アルトリア', '弓王', '水着アルトリア弓', '弓アルトリア'],
  '130': ['水着マリー'],
  '131': ['水着アンメア', 'アンメア'],
  '132': ['水着モードレッド', 'サモさん'],
  '133': ['水着スカサハ'],
  '134': ['水着清姫', '槍きよひー'],
  '135': ['水着マルタ'],
  '136': ['イリヤ'],
  '138': ['ブレエリ'],
  '145': ['術ギル', 'キャスギル'],
  '154': ['キングハサン', '初代様'],
  '172': ['レジライ'],
  '175': ['水着ネロ', '術ネロ'],
  '176': ['水着フラン'],
  '177': ['水着ニトクリス', '水着ニト', 'ニトクリス殺'],
  '178': ['水着信長', '水着ノッブ'],
  '179': ['水着アルトリア', '水着アルトリアオルタ', 'メイドオルタ', 'メイド王'],
  '180': ['水着エレナ'],
  '181': ['水着頼光', '槍頼光'],
  '182': ['水着イシュタル'],
  '183': ['パール'],
  '194': ['ミドキャス'],
  '215': ['スカディ', '術スカディ'],
  '216': ['水着ジャンヌ', '弓ジャンヌ'],
  '217': ['水着茨木'],
  '218': ['水着牛若丸', '水着牛若'],
  '219': ['水着ジャンヌ', '水着ジャンヌオルタ', '水着邪ンヌ'],
  '220': ['水着BB'],
  '221': ['水着メイヴ'],
  '222': ['水着ヒロインXX', 'ヒロインXX'],
  '223': ['剣ディル'],
  '225': ['酒呑童子(術)'],
  '235': ['李書文(殺)'],
  '241': ['ライネス'],
  '244': ['ジナコ'],
  '247': ['神ジュナ', 'オルジュナ', 'ジュナオ'],
  '253': ['ダヴィンチ(騎)'],
  '261': ['水着武蔵', '狂武蔵'],
  '262': ['水着刑部姫', '水着おっきー'],
  '263': ['水着カーミラ'],
  '264': ['水着北斎', '剣北斎'],
  '265': ['水着アルトリア', 'バニ上', 'バニーアルトリア', '水着獅子王'],
  '266': ['水着メルト', 'ラムダリリス', 'ラムダ'],
  '267': ['水着沖田', '水着沖田さん', '沖田J'],
  '268': ['Sイシュタル', 'スペイシュ'],
  '270': ['剣トルフォ'],
  '280': ['神祖ロムルス'],
  '284': ['キャストリア', 'アルキャス'],
  '285': ['水着キアラ'],
  '286': ['水着イリヤ', 'イリヤ'],
  '287': ['水着ブリュンヒルデ'],
  '288': ['水着虞美人', '水着ぐっちゃん', '槍ぐっちゃん'],
  '289': ['水着アビゲイル', '水着アビー'],
  '290': ['水着巴御前', '水着巴'],
  '291': ['水着紫式部'],
  '297': ['リンボ'],
  '305': ['カレン'],
  '310': ['バゲ子'],
  '311': ['バーヴァン・シー', 'トリ子'],
  '312': ['メリュ子'],
  '314': ['コヤン', '光コヤン'],
  '317': ['水着沖田', '水着沖田オルタ', '水着まじんさん'],
  '318': ['水着アナスタシア'],
  '319': ['水着コルデー'],
  '320': ['水着ダヴィンチ'],
  '321': ['水着カーマ'],
  '322': ['水着カイニス'],
  '323': ['水着清少納言', '水着なぎこ'],
  '326': ['シンエリ'],
  '334': ['コヤン', '闇コヤン'],
  '336': ['バゼット'],
  '346': ['モリアーティ(裁)'],
  '351': ['アルク', 'アルクェイド'],
  '353': ['プーリン', '水着マーリン'],
  '354': ['水着ガレス'],
  '355': ['水着伊吹', '狂伊吹', '水伊吹'],
  '356': ['水着エリセ'],
  '357': ['スカディ', '水着スカディ', '水スカ', 'スカディ裁'],
  '358': ['水着武則天', '水着ふーやーちゃん'],
  '359': ['水着ワルキューレ'],
  '360': ['水着ワルキューレ'],
  '361': ['水着ワルキューレ'],
  '369': ['ラスプーチン'],
  '370': ['ニトクリスオルタ'],
  '384': ['メドゥーサ(剣)'],
  '385': ['水着モルガン', '水着トネリコ'],
  '386': ['水着キャストリア', '水着アルトリア', '水着アルキャス', 'バサトリア', '狂キャストリア', '水キャス'],
  '387': ['水着鈴鹿', '鈴鹿御前サマパケ'],
  '388': ['水着クロエ'],
  '390': ['水着メリュジーヌ', '水着メリュ', 'メリュ子', '水メリュ'],
  '391': ['水着バーゲスト', '水着バゲ子', 'バゲ子'],
  '392': ['水着バーヴァン・シー', '水着トリ子', '水着トリスタン', 'バーヴァン・シー', 'トリ子'],
  '399': ['雑賀孫一弓'],
  '416': ['ひびちか'],
  '417': ['水着エレシュキガル', '水着エレちゃん', 'スペエレ', 'スペースエレシュキガル'],
  '419': ['水着ニキチッチ'],
  '420': ['水着徐福'],
  '422': ['水着テノチ', '水着テノチティトラン', '水着トラロック'],
  '423': ['水着ヒロインXXオルタ', 'XXオルタ'],
  '445': ['水着パッションリップ', '水着リップ'],
  '446': ['水着クリームヒルト'],
  '447': ['水着呼延灼'],
  '448': ['水着両儀式', '水着式'],
  '450': ['水着ティアマト'],
  '451': ['水着クレーン', '水着ミスクレーン'],
  '475': ['水着紅閻魔'],
  '477': ['水着ビショーネ'],
  '478': ['水着リリス'],
  '480': ['水着小野小町'],
  '484': ['水着卑弥呼', '水着壱与'],
  '485': ['水着雑賀孫一', '水着孫一', '雑賀孫一騎'],
  '486': ['水着松永久秀', '水着松永'],
  '487': ['水着利休', '水着千利休'],
};

export function normalizeServantQuery(value: string) {
  return value.replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFKC').trim().toLowerCase()
    .replace(/[ァ-ヶヽヾ]/g, kana => String.fromCharCode(kana.charCodeAt(0) - 0x60));
}

function collectionNumber(query: string) {
  return query.match(/^(?:(?:no\.?|図鑑番号)\s*)?([1-9]\d*)(?=\s|$)/)?.[1];
}

export const unknownServantClass = 'クラス不明';
type SearchEntry = Pick<NamedEntry, 'id' | 'name' | 'classLabel'>;

export function servantSearchDirectory(entries: Iterable<SearchEntry>, fallback: Iterable<SearchEntry> = []) {
  const master = new Map([...entries].map(entry => [entry.id, entry]));
  for (const entry of fallback) {
    const current = master.get(entry.id);
    if (!current) master.set(entry.id, entry);
    else if (!current.classLabel && entry.classLabel) master.set(entry.id, {...current, classLabel: entry.classLabel});
  }
  const counts = new Map<string, number>();
  const rows = [...master.values()].map(({id, name, classLabel = unknownServantClass}) => {
    const official = normalizeServantQuery(name);
    const key = `${classLabel} ${official}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return {id, name, classLabel, official, key, aliases: (aliasesById[id] ?? []).map(normalizeServantQuery)};
  });
  const directory = new Map(rows.map(({id, name, official, classLabel, key, aliases}) => {
    const label = `${classLabel} ${name}${counts.get(key)! > 1 ? `（No.${id}）` : ''}`;
    return [id, {id, name, classLabel, label, official, normalizedLabel: normalizeServantQuery(label), aliases}];
  }));
  const matches = (id: string, query: string) => {
    if (!query) return true;
    const number = collectionNumber(query);
    if (number) return id.startsWith(number);
    const entry = directory.get(id);
    return !!entry && (entry.official.includes(query) || entry.normalizedLabel.includes(query) ||
      entry.aliases.some(alias => alias === query || (query.length >= 2 && alias.startsWith(query))));
  };
  return {
    entry: (id: string) => directory.get(id),
    matches,
    choices(query: string) {
      return [...directory.values()].filter(({id}) => matches(id, query));
    },
    resolve(query: string) {
      const number = collectionNumber(query);
      if (number) return number;
      const exact = [...directory.values()].filter(entry =>
        entry.official === query || entry.normalizedLabel === query || entry.aliases.includes(query));
      return exact.length === 1 ? exact[0].id : '';
    },
  };
}
