import { tmdbFetch } from "./api";
import { getSupabase, getSupabaseAuthHeaders } from "./supabase";

const ANILIST_API = "https://graphql.anilist.co";
const ANILIST_TAGS_CACHE_KEY = "streambert_anilistAdultTagsCache_v1";
const ANILIST_TAGS_CACHE_TTL = 1000 * 60 * 60 * 24 * 14; // 14 days
export const HENTAI_CATEGORY_LABELS_STORAGE_KEY =
  "streambert_hentaiCategoryLabels_v1";
const SUPABASE_CATEGORY_LABELS_CONFIG_KEY = "hentai_category_labels";
export const SUPABASE_CATEGORY_LABELS_SUB_KEY =
  "__config_hentai_category_labels__";

const ANILIST_ADULT_TAGS_QUERY = `
query ($search: String, $isAdult: Boolean) {
  Media(search: $search, type: ANIME, isAdult: $isAdult, sort: SEARCH_MATCH) {
    id
    isAdult
    title { romaji english native }
    genres
    description(asHtml: false)
    tags {
      name
      rank
      isAdult
    }
  }
}`;

/**
 * Consenting-adult 18+ Hentai category catalog with official AniList tag,
 * TMDB genre ID, and multilingual keyword mappings for automatic classification.
 */
export const HENTAI_CATEGORIES_CATALOG = [
  // ── Flagship Categories (shown in top navigation bar) ──
  {
    id: "hentai_uncensored",
    enLabel: "UNCENSORED",
    label: "Цензургүй",
    shortLabel: "Цензургүй",
    emoji: "🔞",
    subtitle: "Цензургүй, бүрэн хувилбар",
    monogram: "18+",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.16)",
    featuredInNav: true,
    anilistTags: ["Uncensored"],
    tmdbGenreIds: [],
    keywords: [
      "uncensored",
      "decensored",
      "un-censored",
      "no mosaic",
      "цензургүй",
      "бүрэн хувилбар",
    ],
  },
  {
    id: "hentai_vanilla",
    enLabel: "VANILLA",
    label: "Романтик · Зөөлөн",
    shortLabel: "Романтик",
    emoji: "💘",
    subtitle: "Зөөлөн, хайр дурлал & дотно харилцаа",
    monogram: "РОМ",
    accent: "#fb7185",
    accentBg: "rgba(251, 113, 133, 0.16)",
    featuredInNav: true,
    anilistTags: ["Pure Love", "Vanilla", "Romance"],
    tmdbGenreIds: [10749],
    keywords: [
      "vanilla",
      "wholesome",
      "pure love",
      "romance",
      "romantic",
      "loving",
      "ванилла",
      "хайр дурлал",
      "романтик",
    ],
  },
  {
    id: "hentai_fantasy",
    enLabel: "FANTASY",
    label: "Уран зөгнөл",
    shortLabel: "Уран зөгнөл",
    emoji: "✨",
    subtitle: "Исекай, ид шид & домгийн ертөнц",
    monogram: "ЗӨГ",
    accent: "#a78bfa",
    accentBg: "rgba(167, 139, 250, 0.16)",
    featuredInNav: true,
    anilistTags: [
      "Fantasy",
      "Isekai",
      "Reverse Isekai",
      "Magic",
      "Urban Fantasy",
      "Elf",
      "Witch",
      "Alchemy",
    ],
    tmdbGenreIds: [14, 10765],
    keywords: [
      "fantasy",
      "isekai",
      "magic",
      "rpg",
      "dungeon",
      "elf",
      "knight",
      "demon lord",
      "уран зөгнөл",
      "исекай",
      "ид шид",
    ],
  },
  {
    id: "hentai_harem",
    enLabel: "HAREM",
    label: "Гарем · Олон бүсгүй",
    shortLabel: "Гарем",
    emoji: "👑",
    subtitle: "Олон бүсгүйтэй цувралууд",
    monogram: "ГАР",
    accent: "#e879f9",
    accentBg: "rgba(232, 121, 249, 0.16)",
    featuredInNav: true,
    anilistTags: ["Female Harem", "Male Harem", "Mixed Gender Harem", "Harem"],
    tmdbGenreIds: [],
    keywords: ["harem", "гарем", "олон охин", "олон бүсгүй"],
  },
  {
    id: "hentai_milf",
    enLabel: "MILF",
    label: "Эгчмэд бүсгүй",
    shortLabel: "Эгчмэд",
    emoji: "💋",
    subtitle: "Нас бие гүйцсэн бүсгүйчүүд",
    monogram: "ЭГЧ",
    accent: "#fbbf24",
    accentBg: "rgba(245, 158, 11, 0.16)",
    featuredInNav: true,
    anilistTags: ["MILF"],
    tmdbGenreIds: [],
    keywords: [
      "milf",
      "jukujo",
      "mature woman",
      "housewife",
      "hitozuma",
      "married woman",
      "эгчмэд",
    ],
  },
  {
    id: "hentai_ntr",
    enLabel: "NTR",
    label: "Урвалт · Хориотой",
    shortLabel: "Урвалт",
    emoji: "🔥",
    subtitle: "Ээдрээтэй & хориотой харилцаа",
    monogram: "УРВ",
    accent: "#ef4444",
    accentBg: "rgba(239, 68, 68, 0.16)",
    featuredInNav: true,
    anilistTags: ["Netorare", "Netorase", "Netori"],
    tmdbGenreIds: [],
    keywords: ["ntr", "netorare", "netorase", "netori", "cuckold", "урвалт", "хориотой"],
  },
  {
    id: "hentai_3d",
    enLabel: "3D",
    label: "3D анимэйшн",
    shortLabel: "3D",
    emoji: "🧊",
    subtitle: "3D компьютер график & анимэйшн",
    monogram: "3D",
    accent: "#2dd4bf",
    accentBg: "rgba(45, 212, 191, 0.15)",
    featuredInNav: true,
    anilistTags: ["Full CGI", "CGI"],
    tmdbGenreIds: [],
    keywords: ["3d", "3dcg", "full cgi", "cgi", "sfm", "blender", "3д"],
  },
  {
    id: "hentai_yuri",
    enLabel: "YURI",
    label: "Юри · Бүсгүйчүүд",
    shortLabel: "Юри",
    emoji: "🌸",
    subtitle: "Бүсгүйчүүд хоорондын романтик харилцаа",
    monogram: "ЮРИ",
    accent: "#f472b6",
    accentBg: "rgba(244, 114, 182, 0.16)",
    featuredInNav: true,
    anilistTags: ["Yuri", "Girls' Love", "Scissoring"],
    tmdbGenreIds: [],
    keywords: ["yuri", "girls love", "lesbian", "shoujo ai", "юри"],
  },

  // ── Extended Categories (full catalog grid + auto-classification) ──
  {
    id: "hentai_big_boobs",
    enLabel: "BIG BOOBS",
    label: "Том цээжтэй",
    shortLabel: "Том цээжтэй",
    emoji: "🍒",
    subtitle: "Муруй галбиртай бүсгүйчүүд",
    monogram: "ТОМ",
    accent: "#fb923c",
    accentBg: "rgba(251, 146, 60, 0.16)",
    anilistTags: ["Large Breasts"],
    tmdbGenreIds: [],
    keywords: [
      "big boobs",
      "large breasts",
      "big breasts",
      "oppai",
      "kyonyuu",
      "bakunyuu",
      "busty",
      "том хөх",
      "том цээж",
    ],
  },
  {
    id: "hentai_creampie",
    enLabel: "CREAMPIE",
    label: "Дотоод төгсгөл",
    shortLabel: "Дотоод төгсгөл",
    emoji: "💦",
    subtitle: "Дотно харилцааны дотоод төгсгөл сэдэвт",
    monogram: "ДОТ",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.15)",
    anilistTags: ["Nakadashi"],
    tmdbGenreIds: [],
    keywords: ["creampie", "nakadashi", "дотоод төгсгөл"],
  },
  {
    id: "hentai_blowjob",
    enLabel: "BLOW JOB",
    label: "Амны таашаал",
    shortLabel: "Амны",
    emoji: "👄",
    subtitle: "Амны харилцаа түлхүү орсон бүтээлүүд",
    monogram: "АМН",
    accent: "#ec4899",
    accentBg: "rgba(236, 72, 153, 0.15)",
    anilistTags: ["Fellatio", "Deepthroat", "Irrumatio", "Sixty-nine"],
    tmdbGenreIds: [],
    keywords: ["blowjob", "blow job", "fellatio", "deepthroat", "oral", "амны"],
  },
  {
    id: "hentai_boobjob",
    enLabel: "BOOB JOB",
    label: "Цээжний таашаал",
    shortLabel: "Цээжний",
    emoji: "🎀",
    subtitle: "Цээжний харилцаа түлхүү орсон сэдэвт",
    monogram: "ЦЭЭ",
    accent: "#f472b6",
    accentBg: "rgba(244, 114, 182, 0.15)",
    anilistTags: ["Boobjob"],
    tmdbGenreIds: [],
    keywords: ["boobjob", "boob job", "paizuri", "titjob", "цээжний"],
  },
  {
    id: "hentai_handjob",
    enLabel: "HAND JOB",
    label: "Гарын таашаал",
    shortLabel: "Гарын",
    emoji: "✋",
    subtitle: "Гарын харилцаа түлхүү орсон хэсэгтэй",
    monogram: "ГАР",
    accent: "#fb7185",
    accentBg: "rgba(251, 113, 133, 0.15)",
    anilistTags: ["Handjob"],
    tmdbGenreIds: [],
    keywords: ["handjob", "hand job", "tekoki", "гарын"],
  },
  {
    id: "hentai_footjob",
    enLabel: "FOOT JOB",
    label: "Хөлийн таашаал",
    shortLabel: "Хөлийн",
    emoji: "🦶",
    subtitle: "Хөлийн харилцаа түлхүү орсон сэдэвт",
    monogram: "ХӨЛ",
    accent: "#f59e0b",
    accentBg: "rgba(245, 158, 11, 0.15)",
    anilistTags: ["Ashikoki", "Feet"],
    tmdbGenreIds: [],
    keywords: ["footjob", "foot job", "ashikoki", "хөлийн"],
  },
  {
    id: "hentai_facial",
    enLabel: "FACIAL",
    label: "Нүүрний төгсгөл",
    shortLabel: "Нүүрний",
    emoji: "✨",
    subtitle: "Нүүрний төгсгөл бүхий хэсгүүдтэй",
    monogram: "НҮҮ",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.15)",
    anilistTags: ["Facial"],
    tmdbGenreIds: [],
    keywords: ["facial", "bukkake", "gokkun", "нүүрний"],
  },
  {
    id: "hentai_anal",
    enLabel: "ANAL",
    label: "Арын харилцаа",
    shortLabel: "Арын",
    emoji: "🍑",
    subtitle: "Арын харилцаа сэдэвт бүтээлүүд",
    monogram: "АРЫ",
    accent: "#e11d48",
    accentBg: "rgba(225, 29, 72, 0.15)",
    anilistTags: ["Anal Sex", "Double Penetration"],
    tmdbGenreIds: [],
    keywords: ["anal", "anal sex", "анал", "арын"],
  },
  {
    id: "hentai_ahegao",
    enLabel: "AHEGAO",
    label: "Мансуурал · Илэрхийлэл",
    shortLabel: "Мансуурал",
    emoji: "😵",
    subtitle: "Хүчтэй сэтгэл хөдлөл, царайны илэрхийлэлтэй",
    monogram: "МАН",
    accent: "#d946ef",
    accentBg: "rgba(217, 70, 239, 0.16)",
    anilistTags: ["Ahegao"],
    tmdbGenreIds: [],
    keywords: ["ahegao", "ахегао", "мансуурал"],
  },
  {
    id: "hentai_bdsm",
    enLabel: "BDSM",
    label: "Ноёрхол · Захиргаа",
    shortLabel: "Ноёрхол",
    emoji: "⛓️",
    subtitle: "Ноёрхол & захирагдах сэдэвт бүтээлүүд",
    monogram: "НОЁ",
    accent: "#dc2626",
    accentBg: "rgba(220, 38, 38, 0.16)",
    anilistTags: ["Sadism", "Masochism", "Femdom", "Pet Play", "Human Pet"],
    tmdbGenreIds: [],
    keywords: ["bdsm", "femdom", "dominatrix", "sadism", "masochism", "ноёрхол"],
  },
  {
    id: "hentai_bondage",
    enLabel: "BONDAGE",
    label: "Хүлээс · Уяа",
    shortLabel: "Хүлээс",
    emoji: "🪢",
    subtitle: "Уяа, хүлээстэй сэдэвт хэв маяг",
    monogram: "ХҮЛ",
    accent: "#b91c1c",
    accentBg: "rgba(185, 28, 28, 0.16)",
    anilistTags: ["Bondage"],
    tmdbGenreIds: [],
    keywords: ["bondage", "shibari", "бондаж", "хүлээс"],
  },
  {
    id: "hentai_censored",
    enLabel: "CENSORED",
    label: "Цензуртэй",
    shortLabel: "Цензуртэй",
    emoji: "🎞️",
    subtitle: "Япон эх цензуртэй хувилбар",
    monogram: "ЦЕН",
    accent: "#94a3b8",
    accentBg: "rgba(148, 163, 184, 0.15)",
    anilistTags: ["Censored"],
    tmdbGenreIds: [],
    keywords: ["censored", "mosaic", "цензуртэй"],
  },
  {
    id: "hentai_hd",
    enLabel: "HD",
    label: "Өндөр чанар",
    shortLabel: "Өндөр чанар",
    emoji: "💎",
    subtitle: "Өндөр нягтралтай 1080p / Blu-ray",
    monogram: "HD",
    accent: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.16)",
    anilistTags: [],
    tmdbGenreIds: [],
    keywords: ["1080p", "2160p", "4k", "blu-ray", "bluray", "bdrip", "full hd", "өндөр чанар"],
  },
  {
    id: "hentai_comedy",
    enLabel: "COMEDY",
    label: "Инээдэм",
    shortLabel: "Инээдэм",
    emoji: "😂",
    subtitle: "Хөгжилтэй & хошин аястай",
    monogram: "ИНЭ",
    accent: "#facc15",
    accentBg: "rgba(250, 204, 21, 0.15)",
    anilistTags: ["Comedy", "Surreal Comedy"],
    tmdbGenreIds: [35],
    keywords: ["comedy", "funny", "parody", "инээдэм", "хошин"],
  },
  {
    id: "hentai_plot",
    enLabel: "PLOT",
    label: "Зохиолтой",
    shortLabel: "Зохиолтой",
    emoji: "📖",
    subtitle: "Хүчтэй үйл явдал, өрнөлтэй зохиол",
    monogram: "ЗОХ",
    accent: "#60a5fa",
    accentBg: "rgba(96, 165, 250, 0.16)",
    anilistTags: ["Drama", "Mystery", "Psychological", "Thriller"],
    tmdbGenreIds: [18, 9648],
    keywords: ["plot", "story driven", "drama", "зохиолтой", "сюжет"],
  },
  {
    id: "hentai_horror",
    enLabel: "HORROR",
    label: "Аймшгийн",
    shortLabel: "Аймшгийн",
    emoji: "👻",
    subtitle: "Харанхуй & аймшгийн уур амьсгал",
    monogram: "АЙМ",
    accent: "#991b1b",
    accentBg: "rgba(153, 27, 27, 0.18)",
    anilistTags: ["Horror", "Body Horror", "Cosmic Horror", "Eco-Horror"],
    tmdbGenreIds: [27],
    keywords: ["horror", "ghost", "haunted", "аймшгийн", "сүнс"],
  },
  {
    id: "hentai_softcore",
    enLabel: "SOFTCORE",
    label: "Зөөлөн · Хөнгөн",
    shortLabel: "Зөөлөн",
    emoji: "🫧",
    subtitle: "Хөнгөн эротик & романтик хэв маяг",
    monogram: "ЗӨӨ",
    accent: "#34d399",
    accentBg: "rgba(52, 211, 153, 0.15)",
    anilistTags: ["Ecchi"],
    tmdbGenreIds: [],
    keywords: ["softcore", "ecchi", "borderline", "fanservice", "зөөлөн", "хөнгөн"],
  },
  {
    id: "hentai_cosplay",
    enLabel: "COSPLAY",
    label: "Хувиргалт · Дүр",
    shortLabel: "Хувиргалт",
    emoji: "🎭",
    subtitle: "Дүрийн хувцас & хувиргалттай сэдэв",
    monogram: "ХУВ",
    accent: "#c084fc",
    accentBg: "rgba(192, 132, 252, 0.16)",
    anilistTags: ["Cosplay", "Shrine Maiden"],
    tmdbGenreIds: [],
    keywords: ["cosplay", "bunny girl", "miko", "косплей", "хувиргалт"],
  },
  {
    id: "hentai_maid",
    enLabel: "MAID",
    label: "Гэрийн үйлчлэгч",
    shortLabel: "Үйлчлэгч",
    emoji: "🪶",
    subtitle: "Гэрийн үйлчлэгчийн дүрүүдтэй",
    monogram: "ҮЙЛ",
    accent: "#818cf8",
    accentBg: "rgba(129, 140, 248, 0.16)",
    anilistTags: ["Maids"],
    tmdbGenreIds: [],
    keywords: ["maid", "maids", "meido", "үйлчлэгч"],
  },
  {
    id: "hentai_nurse",
    enLabel: "NURSE",
    label: "Сувилагч",
    shortLabel: "Сувилагч",
    emoji: "🩺",
    subtitle: "Эмнэлэг & сувилагчийн дүрүүд",
    monogram: "СУВ",
    accent: "#22d3ee",
    accentBg: "rgba(34, 211, 238, 0.15)",
    anilistTags: ["Nurse"],
    tmdbGenreIds: [],
    keywords: ["nurse", "hospital", "clinic", "kangofu", "сувилагч", "эмнэлэг"],
  },
  {
    id: "hentai_teacher",
    enLabel: "TEACHER",
    label: "Багш",
    shortLabel: "Багш",
    emoji: "📚",
    subtitle: "Багш & насанд хүрэгчдийн дүрүүд",
    monogram: "БАГ",
    accent: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.15)",
    anilistTags: ["Teacher"],
    tmdbGenreIds: [],
    keywords: ["teacher", "sensei", "professor", "tutor", "багш"],
  },
  {
    id: "hentai_swimsuit",
    enLabel: "SWIMSUIT",
    label: "Усны хувцас",
    shortLabel: "Усны хувцас",
    emoji: "👙",
    subtitle: "Далайн эрэг, усан сан & усны хувцастай",
    monogram: "УСН",
    accent: "#0ea5e9",
    accentBg: "rgba(14, 165, 233, 0.16)",
    anilistTags: ["Swimming"],
    tmdbGenreIds: [],
    keywords: [
      "swimsuit",
      "bikini",
      "beach",
      "mizugi",
      "poolside",
      "усны хувцас",
      "бикини",
    ],
  },
  {
    id: "hentai_glasses",
    enLabel: "GLASSES",
    label: "Нүдний шилтэй",
    shortLabel: "Шилтэй",
    emoji: "👓",
    subtitle: "Нүдний шилтэй дүрүүд",
    monogram: "ШИЛ",
    accent: "#94a3b8",
    accentBg: "rgba(148, 163, 184, 0.16)",
    anilistTags: ["Glasses"],
    tmdbGenreIds: [],
    keywords: ["glasses", "megane", "librarian", "нүдний шил", "шилтэй"],
  },
  {
    id: "hentai_dark_skin",
    enLabel: "DARK SKIN",
    label: "Бор арьст",
    shortLabel: "Бор арьст",
    emoji: "☀️",
    subtitle: "Бор арьст & наранд борлосон дүрүүд",
    monogram: "БОР",
    accent: "#d97706",
    accentBg: "rgba(217, 119, 6, 0.16)",
    anilistTags: ["Tanned Skin", "Gyaru"],
    tmdbGenreIds: [],
    keywords: ["dark skin", "tanned", "gyaru", "kurogal", "бор арьс"],
  },
  {
    id: "hentai_nekomimi",
    enLabel: "NEKOMIMI",
    label: "Мууран чихт",
    shortLabel: "Мууран чихт",
    emoji: "🐱",
    subtitle: "Мууран чихт & амьтны чихтэй дүрүүд",
    monogram: "МУУ",
    accent: "#f472b6",
    accentBg: "rgba(244, 114, 182, 0.16)",
    anilistTags: ["Nekomimi", "Kemonomimi"],
    tmdbGenreIds: [],
    keywords: ["nekomimi", "kemonomimi", "catgirl", "cat girl", "fox girl", "мууран чих"],
  },
  {
    id: "hentai_monster",
    enLabel: "MONSTER",
    label: "Мангас · Чөтгөр",
    shortLabel: "Мангас",
    emoji: "👹",
    subtitle: "Чөтгөр, вампир & домгийн мангас дүрүүд",
    monogram: "МАН",
    accent: "#7c3aed",
    accentBg: "rgba(124, 58, 237, 0.16)",
    anilistTags: [
      "Monster Girl",
      "Monster Boy",
      "Vampire",
      "Youkai",
      "Werewolf",
      "Aliens",
      "Zombie",
    ],
    tmdbGenreIds: [],
    keywords: [
      "monster",
      "succubus",
      "demon",
      "vampire",
      "goblin",
      "orc",
      "oni",
      "мангас",
      "чөтгөр",
    ],
  },
  {
    id: "hentai_tentacle",
    enLabel: "TENTACLE",
    label: "Тэмтрүүл",
    shortLabel: "Тэмтрүүл",
    emoji: "🐙",
    subtitle: "Тэмтрүүлт мангас & уран зөгнөлт сэдэв",
    monogram: "ТЭМ",
    accent: "#9333ea",
    accentBg: "rgba(147, 51, 234, 0.16)",
    anilistTags: ["Tentacles"],
    tmdbGenreIds: [],
    keywords: ["tentacle", "tentacles", "shokushu", "тентакл", "тэмтрүүл"],
  },
  {
    id: "hentai_tsundere",
    enLabel: "TSUNDERE",
    label: "Хүйтэн аашт",
    shortLabel: "Хүйтэн аашт",
    emoji: "😤",
    subtitle: "Гаднаа ширүүн, дотроо зөөлөн дүрүүд",
    monogram: "ААШ",
    accent: "#fb7185",
    accentBg: "rgba(251, 113, 133, 0.16)",
    anilistTags: ["Tsundere"],
    tmdbGenreIds: [],
    keywords: ["tsundere", "цүндэрэ", "хүйтэн аашт"],
  },
  {
    id: "hentai_futanari",
    enLabel: "FUTANARI",
    label: "Хос хүйст",
    shortLabel: "Хос хүйст",
    emoji: "⚧️",
    subtitle: "Хос хүйсийн шинжтэй уран зөгнөлт дүрүүд",
    monogram: "ХОС",
    accent: "#a855f7",
    accentBg: "rgba(168, 85, 247, 0.16)",
    anilistTags: ["Futanari"],
    tmdbGenreIds: [],
    keywords: ["futanari", "futa", "футанари", "хос хүйст"],
  },
  {
    id: "hentai_trap",
    enLabel: "TRAP",
    label: "Хувцас солилт",
    shortLabel: "Хувцас солилт",
    emoji: "🎀",
    subtitle: "Эмэгтэйлэг хувцасласан эрэгтэй дүрүүд",
    monogram: "СОЛ",
    accent: "#ec4899",
    accentBg: "rgba(236, 72, 153, 0.15)",
    anilistTags: ["Crossdressing", "Femboy"],
    tmdbGenreIds: [],
    keywords: ["trap", "crossdress", "crossdressing", "femboy", "otokonoko", "хувцас солилт"],
  },
  {
    id: "hentai_yaoi",
    enLabel: "YAOI",
    label: "Эрэгтэй хосын",
    shortLabel: "Эрэгтэй хосын",
    emoji: "💙",
    subtitle: "Эрэгтэй хосуудын харилцаа",
    monogram: "ЭРХ",
    accent: "#3b82f6",
    accentBg: "rgba(59, 130, 246, 0.16)",
    anilistTags: ["Boys' Love"],
    tmdbGenreIds: [],
    keywords: ["yaoi", "boys love", "bara", "яой", "эрэгтэй хосын"],
  },
  {
    id: "hentai_threesome",
    enLabel: "THREESOME",
    label: "Гурвалсан",
    shortLabel: "Гурвалсан",
    emoji: "🔺",
    subtitle: "Гурван оролцогчтой харилцаа",
    monogram: "3P",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.15)",
    anilistTags: ["Threesome"],
    tmdbGenreIds: [],
    keywords: ["threesome", "3p", "ffm", "mmf", "гурвалсан"],
  },
  {
    id: "hentai_orgy",
    enLabel: "ORGY",
    label: "Бүлэг · Олуулаа",
    shortLabel: "Олуулаа",
    emoji: "🎉",
    subtitle: "Олон оролцогчтой бүлэг хэсэг",
    monogram: "ОЛУ",
    accent: "#e11d48",
    accentBg: "rgba(225, 29, 72, 0.15)",
    anilistTags: ["Group Sex", "Swapping"],
    tmdbGenreIds: [],
    keywords: ["orgy", "group sex", "swapping", "rankou", "олуулаа", "бүлэг"],
  },
  {
    id: "hentai_gangbang",
    enLabel: "GANGBANG",
    label: "Олон эрийн",
    shortLabel: "Олон эрийн",
    emoji: "🔥",
    subtitle: "Олон эрэгтэй оролцсон сэдэв",
    monogram: "ОЛЭ",
    accent: "#be123c",
    accentBg: "rgba(190, 18, 60, 0.16)",
    anilistTags: ["Gangbang"],
    tmdbGenreIds: [],
    keywords: ["gangbang", "gang bang", "олон эрийн"],
  },
  {
    id: "hentai_pov",
    enLabel: "POV",
    label: "Нэгдүгээр бие",
    shortLabel: "Нэгдүгээр бие",
    emoji: "👁️",
    subtitle: "Өөрийн нүдээр харж буй мэт өнцөг",
    monogram: "1Б",
    accent: "#14b8a6",
    accentBg: "rgba(20, 184, 166, 0.15)",
    anilistTags: ["POV"],
    tmdbGenreIds: [],
    keywords: ["pov", "first person", "point of view", "нэгдүгээр бие"],
  },
  {
    id: "hentai_filmed",
    enLabel: "FILMED",
    label: "Камерт бичигдсэн",
    shortLabel: "Бичлэгтэй",
    emoji: "📹",
    subtitle: "Камер & бичлэг хийгдсэн сэдэвт",
    monogram: "БИЧ",
    accent: "#ef4444",
    accentBg: "rgba(239, 68, 68, 0.15)",
    anilistTags: ["Voyeur"],
    tmdbGenreIds: [],
    keywords: ["filmed", "voyeur", "camera", "recording", "livestream", "бичлэгтэй"],
  },
  {
    id: "hentai_public",
    enLabel: "PUBLIC SEX",
    label: "Олон нийтийн газар",
    shortLabel: "Гадаа орчин",
    emoji: "🌆",
    subtitle: "Гадаа болон олон нийтийн орчинд",
    monogram: "ГАД",
    accent: "#f97316",
    accentBg: "rgba(249, 115, 22, 0.15)",
    anilistTags: ["Public Sex", "Exhibitionism"],
    tmdbGenreIds: [],
    keywords: ["public sex", "exhibitionism", "outdoor", "train", "roshutsu", "гадаа", "олон нийтийн"],
  },
  {
    id: "hentai_masturbation",
    enLabel: "MASTURBATION",
    label: "Ганцаарчилсан",
    shortLabel: "Ганцаарчилсан",
    emoji: "💫",
    subtitle: "Соло & өөрийгөө таашаах хэсэгтэй",
    monogram: "ГАН",
    accent: "#ec4899",
    accentBg: "rgba(236, 72, 153, 0.15)",
    anilistTags: ["Masturbation", "Fingering", "Squirting"],
    tmdbGenreIds: [],
    keywords: ["masturbation", "solo", "fingering", "onani", "ганцаарчилсан"],
  },
  {
    id: "hentai_toys",
    enLabel: "TOYS",
    label: "Хэрэгсэлтэй",
    shortLabel: "Хэрэгсэлтэй",
    emoji: "🎀",
    subtitle: "Насанд хүрэгчдийн хэрэгсэлтэй сэдэв",
    monogram: "ХЭР",
    accent: "#d946ef",
    accentBg: "rgba(217, 70, 239, 0.15)",
    anilistTags: ["Sex Toys", "Strap-on"],
    tmdbGenreIds: [],
    keywords: ["sex toys", "vibrator", "dildo", "strap-on", "toys", "хэрэгсэлтэй"],
  },
  {
    id: "hentai_lactation",
    enLabel: "LACTATION",
    label: "Хөхний сүүт",
    shortLabel: "Сүүт",
    emoji: "🥛",
    subtitle: "Хөхний сүүний сэдэвт бүтээлүүд",
    monogram: "СҮҮ",
    accent: "#e2e8f0",
    accentBg: "rgba(226, 232, 240, 0.15)",
    anilistTags: ["Lactation"],
    tmdbGenreIds: [],
    keywords: ["lactation", "breast milk", "bonyuu", "сүүт"],
  },
  {
    id: "hentai_pregnant",
    enLabel: "PREGNANT",
    label: "Жирэмсэн",
    shortLabel: "Жирэмсэн",
    emoji: "🤰",
    subtitle: "Жирэмсэн дүртэй сэдэв",
    monogram: "ЖИР",
    accent: "#f59e0b",
    accentBg: "rgba(245, 158, 11, 0.15)",
    anilistTags: ["Pregnant", "Male Pregnancy"],
    tmdbGenreIds: [],
    keywords: ["pregnant", "pregnancy", "ninshin", "жирэмсэн"],
  },
  {
    id: "hentai_inflation",
    enLabel: "INFLATION",
    label: "Томролт · Хэтрүүлэг",
    shortLabel: "Томролт",
    emoji: "🎈",
    subtitle: "Уран зөгнөлт томролтын хэв маяг",
    monogram: "ТОМ",
    accent: "#a78bfa",
    accentBg: "rgba(167, 139, 250, 0.15)",
    anilistTags: ["Cumflation"],
    tmdbGenreIds: [],
    keywords: ["inflation", "cumflation", "stomach bulge", "томролт"],
  },
  {
    id: "hentai_rimjob",
    enLabel: "RIMJOB",
    label: "Арын энхрийлэл",
    shortLabel: "Арын энхрийлэл",
    emoji: "👅",
    subtitle: "Арын амны энхрийлэл бүхий хэсэгтэй",
    monogram: "ЭНХ",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.15)",
    anilistTags: ["Rimjob"],
    tmdbGenreIds: [],
    keywords: ["rimjob", "rim job", "anilingus", "арын энхрийлэл"],
  },
  {
    id: "hentai_virgin",
    enLabel: "VIRGIN",
    label: "Анхны туршлага",
    shortLabel: "Анхны",
    emoji: "🌷",
    subtitle: "Анхны туршлага сэдэвт бүтээлүүд",
    monogram: "АНХ",
    accent: "#fb7185",
    accentBg: "rgba(251, 113, 133, 0.15)",
    anilistTags: ["Virginity", "Defloration"],
    tmdbGenreIds: [],
    keywords: ["virgin", "virginity", "defloration", "shojo", "анхны"],
  },
  {
    id: "hentai_xray",
    enLabel: "X-RAY",
    label: "Дотоод харагдац",
    shortLabel: "Дотоод зураглал",
    emoji: "🩻",
    subtitle: "Дотоод харагдацтай дүрслэл",
    monogram: "ЗУР",
    accent: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.15)",
    anilistTags: ["Cervix Penetration"],
    tmdbGenreIds: [],
    keywords: ["x-ray", "xray", "cross-section", "internal view", "дотоод харагдац"],
  },
];

// Immutable snapshot of built-in default Mongolian translations for every category
export const DEFAULT_HENTAI_CATEGORY_LABELS = Object.freeze(
  Object.fromEntries(
    HENTAI_CATEGORIES_CATALOG.map((cat) => [
      cat.id,
      Object.freeze({
        label: cat.label,
        shortLabel: cat.shortLabel,
        subtitle: cat.subtitle,
      }),
    ]),
  ),
);

let _customCategoryLabelOverrides = {};
let _categoryLabelsRemoteSynced = false;

export function hasRemoteCategoryLabelsSynced() {
  return _categoryLabelsRemoteSynced;
}

function sanitizeCategoryLabelOverrides(raw) {
  const clean = {};
  if (!raw || typeof raw !== "object") return clean;
  for (const [catId, entry] of Object.entries(raw)) {
    const def = DEFAULT_HENTAI_CATEGORY_LABELS[catId];
    if (!def || !entry || typeof entry !== "object") continue;
    const label =
      typeof entry.label === "string" ? entry.label.trim() : "";
    const shortLabel =
      typeof entry.shortLabel === "string" ? entry.shortLabel.trim() : "";
    const subtitle =
      typeof entry.subtitle === "string" ? entry.subtitle.trim() : "";
    const patch = {};
    if (label && label !== def.label) patch.label = label;
    if (shortLabel && shortLabel !== def.shortLabel) patch.shortLabel = shortLabel;
    if (subtitle && subtitle !== def.subtitle) patch.subtitle = subtitle;
    if (Object.keys(patch).length > 0) {
      clean[catId] = patch;
    }
  }
  return clean;
}

export function getDefaultHentaiCategoryLabels() {
  return DEFAULT_HENTAI_CATEGORY_LABELS;
}

export function getHentaiCategoryLabelOverrides() {
  return { ..._customCategoryLabelOverrides };
}

export function applyHentaiCategoryLabelOverrides(
  overrides = {},
  { persistLocal = true, emit = true } = {},
) {
  const clean = sanitizeCategoryLabelOverrides(overrides);
  _customCategoryLabelOverrides = clean;

  for (const cat of HENTAI_CATEGORIES_CATALOG) {
    const def = DEFAULT_HENTAI_CATEGORY_LABELS[cat.id];
    const custom = clean[cat.id];
    cat.label = custom?.label || def.label;
    cat.shortLabel = custom?.shortLabel || custom?.label || def.shortLabel;
    cat.subtitle = custom?.subtitle || def.subtitle;
  }

  if (persistLocal) {
    try {
      if (typeof localStorage !== "undefined") {
        if (Object.keys(clean).length > 0) {
          localStorage.setItem(
            HENTAI_CATEGORY_LABELS_STORAGE_KEY,
            JSON.stringify(clean),
          );
        } else {
          localStorage.removeItem(HENTAI_CATEGORY_LABELS_STORAGE_KEY);
        }
      }
    } catch {}
  }

  if (emit && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("streambert:hentai-categories-changed", {
        detail: clean,
      }),
    );
  }

  return clean;
}

export async function saveHentaiCategoryLabelOverrides(overrides = {}) {
  const clean = applyHentaiCategoryLabelOverrides(overrides, {
    persistLocal: true,
    emit: true,
  });

  let synced = false;
  let errorMsg = null;
  try {
    const sb = getSupabase();
    if (sb) {
      // 1. Primary: store in streambert_subtitles under __config_hentai_category_labels__
      // (already exists on all deployments & excluded from subtitle manifests via __config_% prefix)
      const { error: subErr } = await sb.from("streambert_subtitles").upsert(
        {
          sub_key: SUPABASE_CATEGORY_LABELS_SUB_KEY,
          file_name: `${SUPABASE_CATEGORY_LABELS_SUB_KEY}.json`,
          title: "Hentai Category Labels Config",
          srt_content: JSON.stringify(clean),
          srt_url: "",
          updated_at: Date.now(),
        },
        { onConflict: "sub_key" },
      );
      if (!subErr) {
        synced = true;
        _categoryLabelsRemoteSynced = true;
      } else {
        errorMsg = subErr.message || String(subErr);
      }
    }
  } catch (err) {
    errorMsg = err?.message || String(err);
  }

  // 2. Fallback: server API route (/api/config/category-labels) using SUPABASE_SERVICE_ROLE_KEY
  if (!synced && typeof fetch === "function" && typeof window !== "undefined") {
    try {
      const headers = await getSupabaseAuthHeaders({
        "Content-Type": "application/json",
      });
      if (headers.Authorization) {
        const res = await fetch("/api/config/category-labels", {
          method: "POST",
          headers,
          body: JSON.stringify({ overrides: clean }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (data?.ok) {
            synced = true;
            _categoryLabelsRemoteSynced = true;
            errorMsg = null;
          }
        } else {
          const errData = await res.json().catch(() => null);
          const apiErr =
            errData?.error?.message ||
            (typeof errData?.error === "string" ? errData.error : null);
          if (apiErr) errorMsg = apiErr;
        }
      }
    } catch {}
  }

  // 3. Secondary fallback: streambert_app_config (for deployments that ran migration 001)
  if (!synced) {
    try {
      const sb = getSupabase();
      if (sb) {
        const { error: cfgErr } = await sb.from("streambert_app_config").upsert(
          {
            config_key: SUPABASE_CATEGORY_LABELS_CONFIG_KEY,
            config_value: clean,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "config_key" },
        );
        if (!cfgErr) {
          synced = true;
          _categoryLabelsRemoteSynced = true;
          errorMsg = null;
        }
      }
    } catch {}
  }

  return { ok: true, overrides: clean, synced, error: errorMsg };
}

export async function syncHentaiCategoryLabelsFromSupabase() {
  try {
    const sb = getSupabase();
    if (sb) {
      // Primary: read from streambert_subtitles (__config_hentai_category_labels__)
      const { data: subRow, error: subErr } = await sb
        .from("streambert_subtitles")
        .select("srt_content")
        .eq("sub_key", SUPABASE_CATEGORY_LABELS_SUB_KEY)
        .maybeSingle();

      if (!subErr && subRow && typeof subRow.srt_content === "string") {
        try {
          const parsed = JSON.parse(subRow.srt_content);
          if (parsed && typeof parsed === "object") {
            _categoryLabelsRemoteSynced = true;
            return applyHentaiCategoryLabelOverrides(parsed, {
              persistLocal: true,
              emit: true,
            });
          }
        } catch {}
      }

      // Secondary fallback only if streambert_subtitles query errored
      if (subErr) {
        if (typeof fetch === "function" && typeof window !== "undefined") {
          try {
            const res = await fetch("/api/config/category-labels");
            if (res.ok) {
              const payload = await res.json().catch(() => null);
              if (
                payload?.ok &&
                payload.found &&
                payload.overrides &&
                typeof payload.overrides === "object"
              ) {
                _categoryLabelsRemoteSynced = true;
                return applyHentaiCategoryLabelOverrides(payload.overrides, {
                  persistLocal: true,
                  emit: true,
                });
              }
            }
          } catch {}
        }

        const { data, error } = await sb
          .from("streambert_app_config")
          .select("config_value")
          .eq("config_key", SUPABASE_CATEGORY_LABELS_CONFIG_KEY)
          .maybeSingle();
        if (!error && data?.config_value && typeof data.config_value === "object") {
          _categoryLabelsRemoteSynced = true;
          return applyHentaiCategoryLabelOverrides(data.config_value, {
            persistLocal: true,
            emit: true,
          });
        }
      }
    }
  } catch {}
  return getHentaiCategoryLabelOverrides();
}

export async function resetHentaiCategoryLabelOverrides(catId = null) {
  if (!catId) {
    return saveHentaiCategoryLabelOverrides({});
  }
  const next = { ..._customCategoryLabelOverrides };
  delete next[catId];
  return saveHentaiCategoryLabelOverrides(next);
}

// Hydrate any locally saved admin overrides immediately on startup
try {
  if (typeof localStorage !== "undefined") {
    const rawSaved = localStorage.getItem(HENTAI_CATEGORY_LABELS_STORAGE_KEY);
    if (rawSaved) {
      applyHentaiCategoryLabelOverrides(JSON.parse(rawSaved), {
        persistLocal: false,
        emit: false,
      });
    }
  }
} catch {}

// Fast lookup maps built once
const _anilistTagToCatIds = new Map();
const _tmdbGenreIdToCatIds = new Map();
const _keywordMatchers = [];

const HARDCORE_NON_VANILLA_IDS = new Set([
  "hentai_ntr",
  "hentai_horror",
  "hentai_bdsm",
  "hentai_bondage",
  "hentai_tentacle",
  "hentai_gangbang",
]);

const SOFT_ROMANCE_KEYWORDS = new Set([
  "romance",
  "romantic",
  "loving",
  "хайр дурлал",
  "романтик",
]);

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

for (const cat of HENTAI_CATEGORIES_CATALOG) {
  for (const tag of cat.anilistTags || []) {
    const key = tag.trim().toLowerCase();
    if (!key) continue;
    if (!_anilistTagToCatIds.has(key)) _anilistTagToCatIds.set(key, []);
    _anilistTagToCatIds.get(key).push(cat.id);
  }
  for (const gid of cat.tmdbGenreIds || []) {
    if (!_tmdbGenreIdToCatIds.has(gid)) _tmdbGenreIdToCatIds.set(gid, []);
    _tmdbGenreIdToCatIds.get(gid).push(cat.id);
  }
  for (const kw of cat.keywords || []) {
    const clean = String(kw || "").trim().toLowerCase();
    if (!clean) continue;
    const isAsciiWord = /^[a-z0-9\s\-+]+$/.test(clean);
    const regex = isAsciiWord
      ? new RegExp(`(?:^|[^a-z0-9])${escapeRegex(clean)}(?:$|[^a-z0-9])`, "i")
      : new RegExp(escapeRegex(clean), "i");
    _keywordMatchers.push({ catId: cat.id, keyword: clean, regex });
  }
}

/**
 * Pure deterministic auto-classifier combining AniList tags/genres, TMDB genres/keywords,
 * and title/overview/URL cues into matching Hentai category IDs.
 */
export function classifyHentaiCategoriesFromSignals({
  item = {},
  tmdbDetails = null,
  tmdbKeywords = [],
  anilistMedia = null,
  existingCategories = [],
  minAnilistRank = 40,
} = {}) {
  const detected = new Set();
  const sources = {
    anilist: false,
    tmdb: false,
    heuristic: false,
  };

  let sawRomanceSignal = false;

  // 1. AniList official genres & adult tags (highest accuracy)
  if (anilistMedia) {
    const aniGenres = Array.isArray(anilistMedia.genres)
      ? anilistMedia.genres
      : [];
    const aniTags = Array.isArray(anilistMedia.tags) ? anilistMedia.tags : [];

    for (const g of aniGenres) {
      const key = String(g || "").trim().toLowerCase();
      if (key === "romance") {
        sawRomanceSignal = true;
        continue;
      }
      const mapped = _anilistTagToCatIds.get(key);
      if (mapped) {
        mapped.forEach((id) => detected.add(id));
        sources.anilist = true;
      }
    }

    for (const t of aniTags) {
      const rank = Number(t?.rank ?? 100);
      if (rank < minAnilistRank) continue;
      const key = String(t?.name || "").trim().toLowerCase();
      if (!key) continue;
      const mapped = _anilistTagToCatIds.get(key);
      if (mapped) {
        mapped.forEach((id) => detected.add(id));
        sources.anilist = true;
      }
    }

    // Softcore detection: tagged Ecchi without Hentai genre
    const lowerGenres = aniGenres.map((g) => String(g || "").toLowerCase());
    if (lowerGenres.includes("ecchi") && !lowerGenres.includes("hentai")) {
      detected.add("hentai_softcore");
      sources.anilist = true;
    }
  }

  // 2. TMDB genre IDs & official keywords
  const genreIds = new Set();
  const collectGenreIds = (src) => {
    if (!src) return;
    if (Array.isArray(src.genre_ids)) {
      src.genre_ids.forEach((id) => genreIds.add(Number(id)));
    }
    if (Array.isArray(src.genres)) {
      src.genres.forEach((g) => {
        if (typeof g === "number") genreIds.add(g);
        else if (g && typeof g === "object" && g.id) genreIds.add(Number(g.id));
      });
    }
  };
  collectGenreIds(item);
  collectGenreIds(tmdbDetails);

  for (const gid of genreIds) {
    if (gid === 10749) {
      sawRomanceSignal = true;
      continue;
    }
    const mapped = _tmdbGenreIdToCatIds.get(gid);
    if (mapped) {
      mapped.forEach((id) => detected.add(id));
      sources.tmdb = true;
    }
  }

  const rawKeywords = [];
  if (Array.isArray(tmdbKeywords)) {
    for (const kw of tmdbKeywords) {
      const name = typeof kw === "string" ? kw : kw?.name;
      if (name) rawKeywords.push(String(name));
    }
  }
  const detailKws =
    tmdbDetails?.keywords?.keywords || tmdbDetails?.keywords?.results || [];
  if (Array.isArray(detailKws)) {
    for (const kw of detailKws) {
      const name = typeof kw === "string" ? kw : kw?.name;
      if (name) rawKeywords.push(String(name));
    }
  }

  if (rawKeywords.length > 0) {
    const kwJoined = rawKeywords.join(" | ");
    for (const m of _keywordMatchers) {
      if (m.regex.test(kwJoined)) {
        if (m.catId === "hentai_vanilla" && SOFT_ROMANCE_KEYWORDS.has(m.keyword)) {
          sawRomanceSignal = true;
          continue;
        }
        detected.add(m.catId);
        sources.tmdb = true;
      }
    }
  }

  // 3. Heuristic text signals (title, original title, overview, AniList description, video URL)
  const textParts = [
    item?.title,
    item?.name,
    item?.originalTitle,
    item?.original_title,
    item?.original_name,
    item?.overview,
    item?.customTitle,
    item?.customOverview,
    item?.customVideoUrl,
    tmdbDetails?.title,
    tmdbDetails?.name,
    tmdbDetails?.original_title,
    tmdbDetails?.original_name,
    tmdbDetails?.overview,
    anilistMedia?.description,
  ]
    .filter(Boolean)
    .map((s) => String(s));

  const combinedText = textParts.join(" \n ");
  if (combinedText.trim()) {
    for (const m of _keywordMatchers) {
      // Avoid noisy short keyword false positives on generic URL domains
      if (m.catId === "hentai_3d" && !/\b(3d|3dcg|cgi|sfm|blender|3д)\b/i.test(combinedText)) {
        continue;
      }
      if (m.regex.test(combinedText)) {
        if (m.catId === "hentai_vanilla" && SOFT_ROMANCE_KEYWORDS.has(m.keyword)) {
          sawRomanceSignal = true;
          continue;
        }
        detected.add(m.catId);
        sources.heuristic = true;
      }
    }
  }

  // 4. Smart Vanilla rule: Romance genre without dark/hardcore tags -> Vanilla
  if (
    sawRomanceSignal &&
    !Array.from(detected).some((id) => HARDCORE_NON_VANILLA_IDS.has(id))
  ) {
    detected.add("hentai_vanilla");
  }

  // 5. Merge cleanly with existing categories (always ensuring "hentai" is present)
  const finalSet = new Set(["hentai"]);
  for (const c of existingCategories || []) {
    if (!c) continue;
    if (c === "hentai_romance") {
      finalSet.add("hentai_vanilla");
      continue;
    }
    finalSet.add(c);
  }
  for (const id of detected) {
    finalSet.add(id);
  }

  return {
    categories: Array.from(finalSet),
    detectedGenres: Array.from(detected),
    sources,
  };
}

// ── AniList Adult Tags Cache & Fetcher ────────────────────────────────────────
let _tagsCache = null;

function readTagsCache() {
  if (_tagsCache) return _tagsCache;
  try {
    const raw = localStorage.getItem(ANILIST_TAGS_CACHE_KEY);
    _tagsCache = raw ? JSON.parse(raw) : {};
  } catch {
    _tagsCache = {};
  }
  return _tagsCache;
}

function writeTagsCache(cache) {
  _tagsCache = cache;
  try {
    localStorage.setItem(ANILIST_TAGS_CACHE_KEY, JSON.stringify(cache));
  } catch {}
}

function normalizeTitleForCompare(str = "") {
  return String(str || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function isReasonableTitleMatch(queryTitle, media) {
  if (!media?.title) return false;
  const qNorm = normalizeTitleForCompare(queryTitle);
  if (!qNorm) return false;
  const candidates = [
    media.title.romaji,
    media.title.english,
    media.title.native,
  ]
    .filter(Boolean)
    .map(normalizeTitleForCompare);

  if (candidates.some((c) => c === qNorm || c.includes(qNorm) || qNorm.includes(c))) {
    return true;
  }

  const qWords = qNorm.split(" ").filter((w) => w.length >= 3);
  if (qWords.length === 0) return false;
  return candidates.some((c) => {
    const matches = qWords.filter((w) => c.includes(w)).length;
    return matches >= Math.max(1, Math.ceil(qWords.length * 0.5));
  });
}

function isPurelyCyrillic(str = "") {
  const s = String(str || "").trim();
  return (
    Boolean(s) &&
    /^[\u0400-\u04FF\s\d.,!?'"():;\-–—]+$/.test(s) &&
    /[А-Яа-яӨөҮүЁё]/.test(s)
  );
}

async function queryAnilistOnce(search, isAdult) {
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
  try {
    const res = await fetch(ANILIST_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      ...(controller ? { signal: controller.signal } : {}),
      body: JSON.stringify({
        query: ANILIST_ADULT_TAGS_QUERY,
        variables: { search, isAdult },
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data?.Media || null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fetch official AniList adult anime genres & ranked tags by searching title candidates.
 */
export async function fetchAnilistAdultMedia(titleCandidates = []) {
  const uniqueTitles = [];
  const seen = new Set();
  for (const raw of titleCandidates) {
    const clean = String(raw || "").trim();
    if (!clean || isPurelyCyrillic(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueTitles.push(clean);
  }
  if (uniqueTitles.length === 0) return null;

  const cache = readTagsCache();
  const now = Date.now();
  for (const t of uniqueTitles) {
    const ck = t.toLowerCase();
    const hit = cache[ck];
    if (hit && now - hit.ts < ANILIST_TAGS_CACHE_TTL) {
      if (hit.data) return hit.data;
    }
  }

  for (const title of uniqueTitles.slice(0, 3)) {
    const adultMedia = await queryAnilistOnce(title, true);
    if (adultMedia && isReasonableTitleMatch(title, adultMedia)) {
      cache[title.toLowerCase()] = { data: adultMedia, ts: now };
      writeTagsCache(cache);
      return adultMedia;
    }
  }

  // Fallback for Ecchi / Softcore anime that AniList doesn't mark isAdult=true
  const firstTitle = uniqueTitles[0];
  const generalMedia = await queryAnilistOnce(firstTitle, false);
  if (generalMedia && isReasonableTitleMatch(firstTitle, generalMedia)) {
    cache[firstTitle.toLowerCase()] = { data: generalMedia, ts: now };
    writeTagsCache(cache);
    return generalMedia;
  }

  cache[firstTitle.toLowerCase()] = { data: null, ts: now };
  writeTagsCache(cache);
  return null;
}

/**
 * Fetch TMDB full details + official keywords in one request (skipped for manual custom IDs).
 */
export async function fetchTmdbDetailsWithKeywords(item, apiKey) {
  const id = Number(item?.id);
  if (!apiKey || !Number.isFinite(id) || id <= 0 || id >= 900000000) {
    return null;
  }
  const mt =
    item.media_type === "tv" || (!item.media_type && item.first_air_date)
      ? "tv"
      : "movie";
  try {
    return await tmdbFetch(`/${mt}/${id}?append_to_response=keywords`, apiKey);
  } catch {
    return null;
  }
}

/**
 * Full async auto-classification pipeline:
 * fetches TMDB details/keywords + AniList official adult tags + heuristic cues.
 */
export async function autoClassifyHentaiMetadata(
  item,
  { apiKey = "", existingCategories = null } = {},
) {
  const tmdbDetails = await fetchTmdbDetailsWithKeywords(item, apiKey);

  const titleCandidates = [
    tmdbDetails?.original_name,
    tmdbDetails?.original_title,
    tmdbDetails?.name,
    tmdbDetails?.title,
    item?.originalTitle,
    item?.original_name,
    item?.original_title,
    item?.name,
    item?.title,
  ];

  const anilistMedia = await fetchAnilistAdultMedia(titleCandidates);

  const baseCategories = Array.isArray(existingCategories)
    ? existingCategories
    : Array.isArray(item?.categories)
      ? item.categories
      : ["hentai"];

  const result = classifyHentaiCategoriesFromSignals({
    item,
    tmdbDetails,
    anilistMedia,
    existingCategories: baseCategories,
  });

  return {
    ...result,
    tmdbDetails,
    anilistMedia,
  };
}
