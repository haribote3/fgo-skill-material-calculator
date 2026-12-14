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

export function servantSearchDirectory(entries: Iterable<Pick<NamedEntry, 'id' | 'name' | 'classLabel'>>) {
  const names = new Map<string, number>(), classes = new Map<string, number>();
  const rows = [...entries].map(({id, name, classLabel}) => {
    const official = normalizeServantQuery(name);
    const classKey = `${official}\0${classLabel ?? ''}`;
    names.set(official, (names.get(official) ?? 0) + 1);
    classes.set(classKey, (classes.get(classKey) ?? 0) + 1);
    return {id, name, classLabel, official, classKey, aliases: (aliasesById[id] ?? []).map(normalizeServantQuery)};
  });
  const directory = new Map(rows.map(row => {
    const {id, name, official, classLabel, classKey} = row;
    const duplicate = names.get(official)! > 1;
    const label = duplicate && classLabel ? `${classLabel} ${name}` : name;
    const needsNumber = duplicate && (!classLabel || classes.get(classKey)! > 1);
    const display = needsNumber ? `${label}（No.${id}）` : label;
    return [id, {id, name, label: display, official, normalizedLabel: normalizeServantQuery(display), aliases: row.aliases}];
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
