import type {NamedEntry} from './workflow-data.js';

// JP collection numbers from the bundled Atlas Academy catalog.
const aliasesById: Readonly<Record<string, readonly string[]>> = {
  '215': ['スカディ', '術スカディ'],
  '284': ['キャストリア', 'アルキャス'],
  '314': ['コヤン', '光コヤン'],
  '334': ['コヤン', '闇コヤン'],
  '357': ['スカディ', '水着スカディ'],
  '386': ['水着キャストリア'],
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
