// Общие словари и форматирование.

export const MEMBERS = ['egor', 'katya'];
export const NAMES = { egor: 'Егор', katya: 'Катя' };
export const NAMES_DAT = { egor: 'Егору', katya: 'Кате' };
export const NAMES_GEN = { egor: 'Егора', katya: 'Кати' };
export const NAMES_INS = { egor: 'Егором', katya: 'Катей' };
export const other = (m) => (m === 'egor' ? 'katya' : 'egor');

export const WATCH_STATES = {
  none: 'Не смотрели',
  together: 'Смотрели вместе',
  egor: 'Смотрел Егор',
  katya: 'Смотрела Катя',
};
export const stateMembers = (s) => (s === 'together' ? ['egor', 'katya'] : s === 'egor' || s === 'katya' ? [s] : []);
export function unionState(a, b) {
  const set = new Set([...stateMembers(a), ...stateMembers(b)]);
  if (set.size === 2) return 'together';
  if (set.size === 1) return [...set][0];
  return 'none';
}
export const SUGGESTED = { egor: 'Егор', katya: 'Катя', both: 'Оба' };

// ── Жанры (тот же порядок кодов, что в build-catalog.mjs) ────────────
export const GENRE_CODES = ['dra', 'com', 'thr', 'cri', 'mys', 'sci', 'fan', 'hor', 'act', 'adv', 'ani',
  'doc', 'rom', 'fam', 'his', 'bio', 'war', 'mus', 'spo', 'wes', 'kid', 'rea'];
export const GENRES = {
  dra: { label: 'Драма', acc: 'драмы', dat: 'драмам' },
  com: { label: 'Комедия', acc: 'комедии', dat: 'комедиям' },
  thr: { label: 'Триллер', acc: 'триллеры', dat: 'триллерам' },
  cri: { label: 'Криминал', acc: 'криминальное кино', dat: 'криминальному кино' },
  mys: { label: 'Детектив', acc: 'детективы', dat: 'детективам' },
  sci: { label: 'Фантастика', acc: 'фантастику', dat: 'фантастике' },
  fan: { label: 'Фэнтези', acc: 'фэнтези', dat: 'фэнтези' },
  hor: { label: 'Ужасы', acc: 'ужасы', dat: 'ужасам' },
  act: { label: 'Боевик', acc: 'боевики', dat: 'боевикам' },
  adv: { label: 'Приключения', acc: 'приключенческое кино', dat: 'приключенческому кино' },
  ani: { label: 'Анимация', acc: 'анимацию', dat: 'анимации' },
  doc: { label: 'Документальное', acc: 'документальное кино', dat: 'документальному кино' },
  rom: { label: 'Мелодрама', acc: 'мелодрамы', dat: 'мелодрамам' },
  fam: { label: 'Семейное', acc: 'семейное кино', dat: 'семейному кино' },
  his: { label: 'Историческое', acc: 'исторические фильмы', dat: 'историческим фильмам' },
  bio: { label: 'Биография', acc: 'биографические фильмы', dat: 'биографическим фильмам' },
  war: { label: 'Военное', acc: 'военное кино', dat: 'военному кино' },
  mus: { label: 'Музыкальное', acc: 'музыкальные фильмы', dat: 'музыкальным фильмам' },
  spo: { label: 'Спорт', acc: 'спортивное кино', dat: 'спортивному кино' },
  wes: { label: 'Вестерн', acc: 'вестерны', dat: 'вестернам' },
  kid: { label: 'Детское', acc: 'детское кино', dat: 'детскому кино' },
  rea: { label: 'Реалити', acc: 'реалити-шоу', dat: 'реалити-шоу' },
};
export const genreLabel = (c) => GENRES[c]?.label || c;

// Жанры TMDB → наши коды
const TMDB_GENRES = {
  28: ['act'], 12: ['adv'], 16: ['ani'], 35: ['com'], 80: ['cri'], 99: ['doc'], 18: ['dra'],
  10751: ['fam'], 14: ['fan'], 36: ['his'], 27: ['hor'], 10402: ['mus'], 9648: ['mys'],
  10749: ['rom'], 878: ['sci'], 53: ['thr'], 10752: ['war'], 37: ['wes'],
  10759: ['act', 'adv'], 10762: ['kid'], 10764: ['rea'], 10765: ['sci', 'fan'], 10766: ['dra'], 10768: ['war'],
};
export function genresFromTmdb(list) {
  const set = new Set();
  for (const g of list || []) for (const c of TMDB_GENRES[typeof g === 'object' ? g.id : g] || []) set.add(c);
  return GENRE_CODES.filter((c) => set.has(c));
}

// ── Страны и языки ───────────────────────────────────────────────────
let regionNames, languageNames;
try { regionNames = new Intl.DisplayNames(['ru'], { type: 'region' }); } catch { regionNames = null; }
try { languageNames = new Intl.DisplayNames(['ru'], { type: 'language' }); } catch { languageNames = null; }
const COUNTRY_FIX = { SU: 'СССР', XC: 'Чехословакия', YU: 'Югославия', DD: 'ГДР', KR: 'Южная Корея', US: 'США', GB: 'Великобритания' };
export function countryName(code) {
  if (!code) return '';
  if (COUNTRY_FIX[code]) return COUNTRY_FIX[code];
  try { return regionNames?.of(code) || code; } catch { return code; }
}
export function languageName(code) {
  if (!code) return '';
  try { return languageNames?.of(code) || code; } catch { return code; }
}
const COUNTRY_ADJ = {
  US: 'американское', GB: 'британское', FR: 'французское', DE: 'немецкое', IT: 'итальянское',
  ES: 'испанское', KR: 'корейское', JP: 'японское', CN: 'китайское', HK: 'гонконгское', TW: 'тайваньское',
  IN: 'индийское', RU: 'российское', SU: 'советское', SE: 'шведское', DK: 'датское', NO: 'норвежское',
  FI: 'финское', PL: 'польское', MX: 'мексиканское', AR: 'аргентинское', BR: 'бразильское',
  CA: 'канадское', AU: 'австралийское', IE: 'ирландское', BE: 'бельгийское', NL: 'нидерландское',
  TR: 'турецкое', IR: 'иранское', TH: 'тайское', NZ: 'новозеландское', AT: 'австрийское',
  CH: 'швейцарское', CZ: 'чешское', HU: 'венгерское', RO: 'румынское', IS: 'исландское',
  IL: 'израильское', GR: 'греческое', PT: 'португальское', UA: 'украинское', KZ: 'казахстанское',
  BY: 'белорусское', GE: 'грузинское', CL: 'чилийское', CO: 'колумбийское', ZA: 'южноафриканское',
};
export const countryAdj = (c) => (COUNTRY_ADJ[c] ? `${COUNTRY_ADJ[c]} кино` : `кино из страны «${countryName(c)}»`);
export const COUNTRY_GROUPS = {
  asia: ['KR', 'JP', 'CN', 'HK', 'TW', 'TH', 'IN', 'ID', 'PH', 'VN', 'MY', 'SG'],
  europe: ['FR', 'DE', 'IT', 'ES', 'GB', 'SE', 'DK', 'NO', 'FI', 'PL', 'BE', 'NL', 'AT', 'CH', 'CZ', 'HU', 'RO', 'IE', 'PT', 'GR', 'IS'],
  russia: ['RU', 'SU'],
};

// ── Ключевые слова TMDB, которые мы умеем назвать по-русски ──────────
export const KEYWORD_RU = {
  'twist ending': 'неожиданная развязка', 'plot twist': 'неожиданный поворот', 'psychological thriller': 'психологический триллер',
  'psychological drama': 'психологическая драма', 'neo-noir': 'неонуар', 'film noir': 'нуар', 'dark comedy': 'чёрная комедия',
  'black comedy': 'чёрная комедия', satire: 'сатира', 'coming of age': 'взросление', 'based on novel or book': 'экранизация книги',
  'based on true story': 'реальные события', 'based on a true story': 'реальные события', biography: 'жизнь реального человека',
  'serial killer': 'серийный убийца', investigation: 'расследование', detective: 'сыщик', 'police detective': 'полицейский детектив',
  whodunit: 'загадка «кто убийца»', murder: 'убийство', heist: 'ограбление', revenge: 'месть', conspiracy: 'заговор',
  'small town': 'маленький город', 'road trip': 'путешествие', 'road movie': 'роуд-муви', friendship: 'дружба',
  'family relationships': 'семейные отношения', 'father son relationship': 'отец и сын', 'mother daughter relationship': 'мать и дочь',
  'father daughter relationship': 'отец и дочь', marriage: 'брак', divorce: 'развод', grief: 'горе и утрата', loneliness: 'одиночество',
  isolation: 'изоляция', 'midlife crisis': 'кризис среднего возраста', 'love triangle': 'любовный треугольник', romance: 'романтика',
  'first love': 'первая любовь', 'forbidden love': 'запретная любовь', dystopia: 'антиутопия', utopia: 'утопия',
  'post-apocalyptic future': 'постапокалипсис', 'time travel': 'путешествия во времени', 'time loop': 'временная петля',
  'artificial intelligence (a.i.)': 'искусственный интеллект', robot: 'роботы', alien: 'пришельцы', space: 'космос',
  'space travel': 'космические путешествия', 'parallel world': 'параллельный мир', 'virtual reality': 'виртуальная реальность',
  cyberpunk: 'киберпанк', steampunk: 'стимпанк', 'nonlinear timeline': 'нелинейный сюжет', 'multiple storylines': 'несколько сюжетных линий',
  'ensemble cast': 'ансамбль героев', 'unreliable narrator': 'ненадёжный рассказчик', surrealism: 'сюрреализм', absurdism: 'абсурд',
  'slow burn': 'медленное напряжение', 'mind-bending': 'головоломка', 'mind bending': 'головоломка', paranoia: 'паранойя',
  'mental illness': 'психическое расстройство', amnesia: 'потеря памяти', dream: 'сны', obsession: 'одержимость', madness: 'безумие',
  survival: 'выживание', 'disaster': 'катастрофа', war: 'война', 'world war ii': 'Вторая мировая', 'world war i': 'Первая мировая',
  'cold war': 'холодная война', 'soviet union': 'СССР', '1990s': '90-е', '1980s': '80-е', '1970s': '70-е', '1960s': '60-е',
  gangster: 'гангстеры', mafia: 'мафия', 'organized crime': 'организованная преступность', 'drug dealer': 'наркоторговля',
  hitman: 'наёмный убийца', corruption: 'коррупция', prison: 'тюрьма', 'prison escape': 'побег из тюрьмы', lawyer: 'адвокаты',
  courtroom: 'судебная драма', journalist: 'журналистика', politics: 'политика', 'political thriller': 'политический триллер',
  spy: 'шпионы', espionage: 'шпионаж', 'cia': 'спецслужбы', 'secret agent': 'секретный агент', terrorism: 'терроризм',
  'martial arts': 'боевые искусства', samurai: 'самураи', 'kung fu': 'кунг-фу', 'car chase': 'погони', 'one man army': 'герой-одиночка',
  supernatural: 'сверхъестественное', ghost: 'призраки', 'haunted house': 'дом с призраками', demon: 'демоны', witch: 'ведьмы',
  vampire: 'вампиры', zombie: 'зомби', 'monster': 'монстры', cult: 'секта', 'folk horror': 'фолк-хоррор', 'body horror': 'боди-хоррор',
  'found footage': 'найденная плёнка', slasher: 'слэшер', 'creature feature': 'чудовища', gore: 'жестокость',
  magic: 'магия', 'fairy tale': 'сказка', dragon: 'драконы', 'chosen one': 'избранный', 'sword and sorcery': 'меч и магия',
  'high school': 'школа', school: 'школа', 'college': 'студенчество', teenager: 'подростки', 'teenage girl': 'подростки',
  childhood: 'детство', 'boarding school': 'закрытая школа', 'music': 'музыка', jazz: 'джаз', musician: 'музыканты',
  'rock band': 'рок-группа', dancing: 'танцы', 'sports': 'спорт', boxing: 'бокс', football: 'футбол', 'chess': 'шахматы',
  cooking: 'кулинария', 'food': 'еда', art: 'искусство', painter: 'художники', 'writer': 'писатели', 'filmmaking': 'кино о кино',
  hollywood: 'Голливуд', 'show business': 'шоу-бизнес', 'workplace comedy': 'офисная комедия', mockumentary: 'мокьюментари',
  sitcom: 'ситком', anthology: 'антология', 'period drama': 'костюмная драма', 'historical drama': 'историческая драма',
  'british period drama': 'британская костюмная драма', 'class differences': 'социальное неравенство', poverty: 'бедность',
  'social commentary': 'социальный комментарий', 'existentialism': 'экзистенциализм', philosophy: 'философия', religion: 'вера',
  'nature': 'природа', animals: 'животные', ocean: 'океан', island: 'остров', desert: 'пустыня', mountain: 'горы', snow: 'снег',
  winter: 'зима', 'summer': 'лето', christmas: 'Рождество', 'new york city': 'Нью-Йорк', 'paris, france': 'Париж',
  'london, england': 'Лондон', 'tokyo, japan': 'Токио', 'moscow, russia': 'Москва', 'saint petersburg, russia': 'Петербург',
  'los angeles, california': 'Лос-Анджелес', 'feel-good': 'светлое настроение', 'whimsical': 'причудливость', 'quirky': 'эксцентричность',
  'heartwarming': 'тёплая история', 'tragedy': 'трагедия', 'melancholy': 'меланхолия', 'nostalgic': 'ностальгия',
  'antihero': 'антигерой', 'femme fatale': 'роковая женщина', 'strong female lead': 'сильная героиня', 'female protagonist': 'главная героиня',
  'lgbt': 'ЛГБТ-сюжет', 'kidnapping': 'похищение', 'missing child': 'пропавший ребёнок', 'missing person': 'исчезновение',
  'hostage': 'заложники', 'escape': 'побег', 'treasure hunt': 'поиски сокровищ', 'adventure': 'приключения', 'pirate': 'пираты',
  'superhero': 'супергерои', 'based on comic': 'по комиксам', 'based on video game': 'по видеоигре', 'video game': 'видеоигры',
  'cyber thriller': 'кибертриллер', 'hacker': 'хакеры', 'computer': 'технологии', 'social media': 'соцсети',
  'black and white': 'чёрно-белое', 'minimalism': 'минимализм', 'single location': 'одна локация', 'real time': 'в реальном времени',
  'one-shot': 'одним кадром', 'rivalry': 'соперничество', 'magician': 'фокусники', 'obsessive love': 'одержимая любовь',
  'jealousy': 'ревность', 'infidelity': 'измена', 'betrayal': 'предательство', 'redemption': 'искупление', 'sacrifice': 'жертва',
  'power': 'власть', 'greed': 'жадность', 'money': 'деньги', 'wealth': 'богатство', 'media mogul': 'медиамагнаты',
  'depression': 'депрессия', 'addiction': 'зависимость', 'alcoholism': 'алкоголизм', 'drugs': 'наркотики',
  'mentor': 'наставник', 'father figure': 'наставник', 'sisters': 'сёстры', 'brothers': 'братья', 'siblings': 'брат и сестра',
  'friendship between men': 'мужская дружба', 'buddy cop': 'напарники', 'buddy comedy': 'комедия о напарниках',
  'spirit': 'духи', 'linguistics': 'язык и общение', 'first contact': 'первый контакт', 'black hole': 'чёрные дыры',
  'oil': 'нефть', 'bowling': 'боулинг', 'hotel': 'отель', 'europe': 'Европа', 'cyborg': 'киборги', 'mutation': 'мутации',
  'asylum': 'психиатрическая клиника', 'curse': 'проклятие', 'nuclear disaster': 'ядерная катастрофа', 'texas': 'Техас',
  'new mexico': 'Нью-Мексико', 'lighthouse': 'маяк', 'sweden': 'Швеция', 'bathhouse': 'купальни', 'forest': 'лес',
  'pelican': 'птицы', 'embassy': 'посольство', 'music school': 'музыкальная школа', 'dark': 'мрачная атмосфера',
};
export const keywordRu = (name) => KEYWORD_RU[(name || '').toLowerCase()] || null;

// ── Форматирование ───────────────────────────────────────────────────
export function plural(n, forms) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}
export const pl = (n, forms) => `${fmtInt(n)} ${plural(n, forms)}`;
export const fmtInt = (n) => new Intl.NumberFormat('ru-RU').format(Math.round(n || 0));
export function fmtScore(v, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  return String(r);
}
export const fmtImdb = (r) => (r ? r.toFixed(1) : '—');
export function fmtVotes(v) {
  if (!v) return '';
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace('.', ',')} млн`;
  if (v >= 1e3) return `${Math.round(v / 1e3)} тыс.`;
  return String(v);
}
export function fmtRuntime(min) {
  if (!min) return '';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} ч${m ? ` ${m} мин` : ''}` : `${m} мин`;
}
const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const dateShort = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const monthFmt = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fmtDate = (d) => (d ? dateFmt.format(new Date(d)) : '');
export const fmtDateShort = (d) => (d ? dateShort.format(new Date(d)) : '');
export const fmtDateTime = (d) => (d ? timeFmt.format(new Date(d)) : '');
export function fmtMonth(d) {
  const s = monthFmt.format(new Date(d)).replace(' г.', '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function normalize(s) {
  return (s || '').toLowerCase().replace(/ё/g, 'е').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function avg(list) {
  const xs = list.filter((x) => x !== null && x !== undefined && !Number.isNaN(x));
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Детерминированный генератор для «сеанса дня» и случайного выбора.
export function seeded(seed) {
  let s = 0;
  for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
export const todayKey = () => new Date().toISOString().slice(0, 10);

export function download(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
