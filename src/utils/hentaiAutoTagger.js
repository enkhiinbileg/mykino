import { tmdbFetch } from "./api";

const ANILIST_API = "https://graphql.anilist.co";
const ANILIST_TAGS_CACHE_KEY = "streambert_anilistAdultTagsCache_v1";
const ANILIST_TAGS_CACHE_TTL = 1000 * 60 * 60 * 24 * 14; // 14 days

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
    monogram: "UNC",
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
    label: "Ванилла · Романтик",
    shortLabel: "Ванилла",
    emoji: "💘",
    subtitle: "Зөөлөн, романтик & дотно харилцаа",
    monogram: "VAN",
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
    monogram: "FAN",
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
    label: "Гарем",
    shortLabel: "Гарем",
    emoji: "👑",
    subtitle: "Олон охинтой цувралууд",
    monogram: "HRM",
    accent: "#e879f9",
    accentBg: "rgba(232, 121, 249, 0.16)",
    featuredInNav: true,
    anilistTags: ["Female Harem", "Male Harem", "Mixed Gender Harem", "Harem"],
    tmdbGenreIds: [],
    keywords: ["harem", "гарем", "олон охин"],
  },
  {
    id: "hentai_milf",
    enLabel: "MILF",
    label: "Эгчмэд / MILF",
    shortLabel: "MILF",
    emoji: "💋",
    subtitle: "Нас бие гүйцсэн бүсгүйчүүд",
    monogram: "MLF",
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
    label: "NTR",
    shortLabel: "NTR",
    emoji: "🔥",
    subtitle: "Ээдрээтэй & хориотой харилцаа",
    monogram: "NTR",
    accent: "#ef4444",
    accentBg: "rgba(239, 68, 68, 0.16)",
    featuredInNav: true,
    anilistTags: ["Netorare", "Netorase", "Netori"],
    tmdbGenreIds: [],
    keywords: ["ntr", "netorare", "netorase", "netori", "cuckold", "урвалт"],
  },
  {
    id: "hentai_3d",
    enLabel: "3D",
    label: "3D / CG",
    shortLabel: "3D",
    emoji: "🧊",
    subtitle: "3D компьютер анимэйшн & CG",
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
    label: "Юри",
    shortLabel: "Юри",
    emoji: "🌸",
    subtitle: "Охид хоорондын романтик харилцаа",
    monogram: "YUR",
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
    label: "Том хөхтэй (Oppai)",
    shortLabel: "Big Boobs",
    emoji: "🍒",
    subtitle: "Oppai & муруй галбиртай дүрүүд",
    monogram: "BB",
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
    ],
  },
  {
    id: "hentai_creampie",
    enLabel: "CREAMPIE",
    label: "Creampie",
    shortLabel: "Creampie",
    emoji: "💦",
    subtitle: "Nakadashi / Creampie сэдэвт",
    monogram: "CRM",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.15)",
    anilistTags: ["Nakadashi"],
    tmdbGenreIds: [],
    keywords: ["creampie", "nakadashi"],
  },
  {
    id: "hentai_blowjob",
    enLabel: "BLOW JOB",
    label: "Blow Job",
    shortLabel: "Blow Job",
    emoji: "👄",
    subtitle: "Орал / Fellatio хэсгүүдтэй",
    monogram: "BJ",
    accent: "#ec4899",
    accentBg: "rgba(236, 72, 153, 0.15)",
    anilistTags: ["Fellatio", "Deepthroat", "Irrumatio", "Sixty-nine"],
    tmdbGenreIds: [],
    keywords: ["blowjob", "blow job", "fellatio", "deepthroat", "oral"],
  },
  {
    id: "hentai_boobjob",
    enLabel: "BOOB JOB",
    label: "Boob Job (Paizuri)",
    shortLabel: "Boob Job",
    emoji: "🎀",
    subtitle: "Paizuri / Boob Job сэдэвт",
    monogram: "PZ",
    accent: "#f472b6",
    accentBg: "rgba(244, 114, 182, 0.15)",
    anilistTags: ["Boobjob"],
    tmdbGenreIds: [],
    keywords: ["boobjob", "boob job", "paizuri", "titjob"],
  },
  {
    id: "hentai_handjob",
    enLabel: "HAND JOB",
    label: "Hand Job",
    shortLabel: "Hand Job",
    emoji: "✋",
    subtitle: "Hand Job хэсгүүдтэй",
    monogram: "HJ",
    accent: "#fb7185",
    accentBg: "rgba(251, 113, 133, 0.15)",
    anilistTags: ["Handjob"],
    tmdbGenreIds: [],
    keywords: ["handjob", "hand job", "tekoki"],
  },
  {
    id: "hentai_footjob",
    enLabel: "FOOT JOB",
    label: "Foot Job",
    shortLabel: "Foot Job",
    emoji: "🦶",
    subtitle: "Ashikoki / Foot Job сэдэвт",
    monogram: "FJ",
    accent: "#f59e0b",
    accentBg: "rgba(245, 158, 11, 0.15)",
    anilistTags: ["Ashikoki", "Feet"],
    tmdbGenreIds: [],
    keywords: ["footjob", "foot job", "ashikoki"],
  },
  {
    id: "hentai_facial",
    enLabel: "FACIAL",
    label: "Facial",
    shortLabel: "Facial",
    emoji: "✨",
    subtitle: "Facial хэсгүүдтэй",
    monogram: "FAC",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.15)",
    anilistTags: ["Facial"],
    tmdbGenreIds: [],
    keywords: ["facial", "bukkake", "gokkun"],
  },
  {
    id: "hentai_anal",
    enLabel: "ANAL",
    label: "Anal",
    shortLabel: "Anal",
    emoji: "🍑",
    subtitle: "Анал сэдэвт бүтээлүүд",
    monogram: "ANL",
    accent: "#e11d48",
    accentBg: "rgba(225, 29, 72, 0.15)",
    anilistTags: ["Anal Sex", "Double Penetration"],
    tmdbGenreIds: [],
    keywords: ["anal", "anal sex", "анал"],
  },
  {
    id: "hentai_ahegao",
    enLabel: "AHEGAO",
    label: "Ahegao",
    shortLabel: "Ahegao",
    emoji: "😵",
    subtitle: "Ahegao илэрхийлэлтэй хэв маяг",
    monogram: "AHE",
    accent: "#d946ef",
    accentBg: "rgba(217, 70, 239, 0.16)",
    anilistTags: ["Ahegao"],
    tmdbGenreIds: [],
    keywords: ["ahegao", "ахегао"],
  },
  {
    id: "hentai_bdsm",
    enLabel: "BDSM",
    label: "BDSM",
    shortLabel: "BDSM",
    emoji: "⛓️",
    subtitle: "BDSM & ноёрхол сэдэвт",
    monogram: "BDS",
    accent: "#dc2626",
    accentBg: "rgba(220, 38, 38, 0.16)",
    anilistTags: ["Sadism", "Masochism", "Femdom", "Pet Play", "Human Pet"],
    tmdbGenreIds: [],
    keywords: ["bdsm", "femdom", "dominatrix", "sadism", "masochism"],
  },
  {
    id: "hentai_bondage",
    enLabel: "BONDAGE",
    label: "Бондаж (Bondage)",
    shortLabel: "Bondage",
    emoji: "🪢",
    subtitle: "Уяа, хүлээс & Bondage хэв маяг",
    monogram: "BND",
    accent: "#b91c1c",
    accentBg: "rgba(185, 28, 28, 0.16)",
    anilistTags: ["Bondage"],
    tmdbGenreIds: [],
    keywords: ["bondage", "shibari", "бондаж"],
  },
  {
    id: "hentai_censored",
    enLabel: "CENSORED",
    label: "Цензуртэй",
    shortLabel: "Цензуртэй",
    emoji: "🎞️",
    subtitle: "Япон эх цензуртэй хувилбар",
    monogram: "CEN",
    accent: "#94a3b8",
    accentBg: "rgba(148, 163, 184, 0.15)",
    anilistTags: ["Censored"],
    tmdbGenreIds: [],
    keywords: ["censored", "mosaic", "цензуртэй"],
  },
  {
    id: "hentai_hd",
    enLabel: "HD",
    label: "HD / Blu-ray",
    shortLabel: "HD",
    emoji: "💎",
    subtitle: "Өндөр нягтралтай 1080p / Blu-ray",
    monogram: "HD",
    accent: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.16)",
    anilistTags: [],
    tmdbGenreIds: [],
    keywords: ["1080p", "2160p", "4k", "blu-ray", "bluray", "bdrip", "full hd"],
  },
  {
    id: "hentai_comedy",
    enLabel: "COMEDY",
    label: "Инээдэм (Comedy)",
    shortLabel: "Инээдэм",
    emoji: "😂",
    subtitle: "Хөгжилтэй & хошин аястай",
    monogram: "COM",
    accent: "#facc15",
    accentBg: "rgba(250, 204, 21, 0.15)",
    anilistTags: ["Comedy", "Surreal Comedy"],
    tmdbGenreIds: [35],
    keywords: ["comedy", "funny", "parody", "инээдэм", "хошин"],
  },
  {
    id: "hentai_plot",
    enLabel: "PLOT",
    label: "Зохиолтой (Plot)",
    shortLabel: "Plot",
    emoji: "📖",
    subtitle: "Хүчтэй үйл явдал, өрнөлтэй зохиол",
    monogram: "PLT",
    accent: "#60a5fa",
    accentBg: "rgba(96, 165, 250, 0.16)",
    anilistTags: ["Drama", "Mystery", "Psychological", "Thriller"],
    tmdbGenreIds: [18, 9648],
    keywords: ["plot", "story driven", "drama", "зохиолтой", "сюжет"],
  },
  {
    id: "hentai_horror",
    enLabel: "HORROR",
    label: "Аймшгийн (Horror)",
    shortLabel: "Аймшгийн",
    emoji: "👻",
    subtitle: "Харанхуй & аймшгийн уур амьсгал",
    monogram: "HOR",
    accent: "#991b1b",
    accentBg: "rgba(153, 27, 27, 0.18)",
    anilistTags: ["Horror", "Body Horror", "Cosmic Horror", "Eco-Horror"],
    tmdbGenreIds: [27],
    keywords: ["horror", "ghost", "haunted", "аймшгийн", "сүнс"],
  },
  {
    id: "hentai_softcore",
    enLabel: "SOFTCORE",
    label: "Зөөлөн / Ecchi",
    shortLabel: "Softcore",
    emoji: "🫧",
    subtitle: "Хөнгөн эротик & Ecchi хэв маяг",
    monogram: "SFT",
    accent: "#34d399",
    accentBg: "rgba(52, 211, 153, 0.15)",
    anilistTags: ["Ecchi"],
    tmdbGenreIds: [],
    keywords: ["softcore", "ecchi", "borderline", "fanservice", "зөөлөн"],
  },
  {
    id: "hentai_cosplay",
    enLabel: "COSPLAY",
    label: "Косплей (Cosplay)",
    shortLabel: "Косплей",
    emoji: "🎭",
    subtitle: "Дүрийн хувцас & косплей сэдэвт",
    monogram: "COS",
    accent: "#c084fc",
    accentBg: "rgba(192, 132, 252, 0.16)",
    anilistTags: ["Cosplay", "Shrine Maiden"],
    tmdbGenreIds: [],
    keywords: ["cosplay", "bunny girl", "miko", "косплей"],
  },
  {
    id: "hentai_maid",
    enLabel: "MAID",
    label: "Үйлчлэгч (Maid)",
    shortLabel: "Maid",
    emoji: "🪶",
    subtitle: "Гэрийн үйлчлэгч & Maid дүрүүд",
    monogram: "MD",
    accent: "#818cf8",
    accentBg: "rgba(129, 140, 248, 0.16)",
    anilistTags: ["Maids"],
    tmdbGenreIds: [],
    keywords: ["maid", "maids", "meido", "үйлчлэгч"],
  },
  {
    id: "hentai_nurse",
    enLabel: "NURSE",
    label: "Сувилагч (Nurse)",
    shortLabel: "Nurse",
    emoji: "🩺",
    subtitle: "Эмнэлэг & сувилагчийн дүрүүд",
    monogram: "NRS",
    accent: "#22d3ee",
    accentBg: "rgba(34, 211, 238, 0.15)",
    anilistTags: ["Nurse"],
    tmdbGenreIds: [],
    keywords: ["nurse", "hospital", "clinic", "kangofu", "сувилагч", "эмнэлэг"],
  },
  {
    id: "hentai_teacher",
    enLabel: "TEACHER",
    label: "Багш (Teacher)",
    shortLabel: "Багш",
    emoji: "📚",
    subtitle: "Багш & насанд хүрэгчдийн дүрүүд",
    monogram: "TCH",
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
    shortLabel: "Swimsuit",
    emoji: "👙",
    subtitle: "Далайн эрэг, усан сан & бикини",
    monogram: "SWM",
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
    shortLabel: "Glasses",
    emoji: "👓",
    subtitle: "Нүдний шилтэй дүрүүд (Megane)",
    monogram: "GLS",
    accent: "#94a3b8",
    accentBg: "rgba(148, 163, 184, 0.16)",
    anilistTags: ["Glasses"],
    tmdbGenreIds: [],
    keywords: ["glasses", "megane", "librarian", "нүдний шил"],
  },
  {
    id: "hentai_dark_skin",
    enLabel: "DARK SKIN",
    label: "Бор арьст (Gyaru)",
    shortLabel: "Dark Skin",
    emoji: "☀️",
    subtitle: "Бор арьст & Gyaru дүрүүд",
    monogram: "DRK",
    accent: "#d97706",
    accentBg: "rgba(217, 119, 6, 0.16)",
    anilistTags: ["Tanned Skin", "Gyaru"],
    tmdbGenreIds: [],
    keywords: ["dark skin", "tanned", "gyaru", "kurogal", "бор арьс"],
  },
  {
    id: "hentai_nekomimi",
    enLabel: "NEKOMIMI",
    label: "Мууран чихт (Nekomimi)",
    shortLabel: "Nekomimi",
    emoji: "🐱",
    subtitle: "Мууран чихт & Kemonomimi дүрүүд",
    monogram: "NEK",
    accent: "#f472b6",
    accentBg: "rgba(244, 114, 182, 0.16)",
    anilistTags: ["Nekomimi", "Kemonomimi"],
    tmdbGenreIds: [],
    keywords: ["nekomimi", "kemonomimi", "catgirl", "cat girl", "fox girl", "мууран чих"],
  },
  {
    id: "hentai_monster",
    enLabel: "MONSTER",
    label: "Мангас (Monster)",
    shortLabel: "Monster",
    emoji: "👹",
    subtitle: "Чөтгөр, вампир & мангас дүрүүд",
    monogram: "MNS",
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
    ],
  },
  {
    id: "hentai_tentacle",
    enLabel: "TENTACLE",
    label: "Тентакл (Tentacle)",
    shortLabel: "Tentacle",
    emoji: "🐙",
    subtitle: "Тентакл & уран зөгнөлт мангас",
    monogram: "TNT",
    accent: "#9333ea",
    accentBg: "rgba(147, 51, 234, 0.16)",
    anilistTags: ["Tentacles"],
    tmdbGenreIds: [],
    keywords: ["tentacle", "tentacles", "shokushu", "тентакл"],
  },
  {
    id: "hentai_tsundere",
    enLabel: "TSUNDERE",
    label: "Цүндэрэ (Tsundere)",
    shortLabel: "Tsundere",
    emoji: "😤",
    subtitle: "Гаднаа ширүүн, дотроо зөөлөн дүрүүд",
    monogram: "TSN",
    accent: "#fb7185",
    accentBg: "rgba(251, 113, 133, 0.16)",
    anilistTags: ["Tsundere"],
    tmdbGenreIds: [],
    keywords: ["tsundere", "цүндэрэ"],
  },
  {
    id: "hentai_futanari",
    enLabel: "FUTANARI",
    label: "Футанари (Futanari)",
    shortLabel: "Futanari",
    emoji: "⚧️",
    subtitle: "Футанари төрлийн бүтээлүүд",
    monogram: "FUT",
    accent: "#a855f7",
    accentBg: "rgba(168, 85, 247, 0.16)",
    anilistTags: ["Futanari"],
    tmdbGenreIds: [],
    keywords: ["futanari", "futa", "футанари"],
  },
  {
    id: "hentai_trap",
    enLabel: "TRAP",
    label: "Trap / Crossdress",
    shortLabel: "Trap",
    emoji: "🎀",
    subtitle: "Crossdressing & Otokonoko дүрүүд",
    monogram: "TRP",
    accent: "#ec4899",
    accentBg: "rgba(236, 72, 153, 0.15)",
    anilistTags: ["Crossdressing", "Femboy"],
    tmdbGenreIds: [],
    keywords: ["trap", "crossdress", "crossdressing", "femboy", "otokonoko"],
  },
  {
    id: "hentai_yaoi",
    enLabel: "YAOI",
    label: "Яой (Yaoi)",
    shortLabel: "Яой",
    emoji: "💙",
    subtitle: "Boys' Love / Yaoi бүтээлүүд",
    monogram: "YAO",
    accent: "#3b82f6",
    accentBg: "rgba(59, 130, 246, 0.16)",
    anilistTags: ["Boys' Love"],
    tmdbGenreIds: [],
    keywords: ["yaoi", "boys love", "bara", "яой"],
  },
  {
    id: "hentai_threesome",
    enLabel: "THREESOME",
    label: "Гурвалсан (Threesome)",
    shortLabel: "Threesome",
    emoji: "🔺",
    subtitle: "Гурвалсан харилцаа (3P)",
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
    label: "Олуулаа (Orgy)",
    shortLabel: "Orgy",
    emoji: "🎉",
    subtitle: "Олон оролцогчтой бүлэг хэсэг",
    monogram: "ORG",
    accent: "#e11d48",
    accentBg: "rgba(225, 29, 72, 0.15)",
    anilistTags: ["Group Sex", "Swapping"],
    tmdbGenreIds: [],
    keywords: ["orgy", "group sex", "swapping", "rankou"],
  },
  {
    id: "hentai_gangbang",
    enLabel: "GANGBANG",
    label: "Gangbang",
    shortLabel: "Gangbang",
    emoji: "🔥",
    subtitle: "Олон оролцогчтой сэдэв",
    monogram: "GB",
    accent: "#be123c",
    accentBg: "rgba(190, 18, 60, 0.16)",
    anilistTags: ["Gangbang"],
    tmdbGenreIds: [],
    keywords: ["gangbang", "gang bang"],
  },
  {
    id: "hentai_pov",
    enLabel: "POV",
    label: "POV",
    shortLabel: "POV",
    emoji: "👁️",
    subtitle: "Нэгдүгээр биеийн өнцгөөс",
    monogram: "POV",
    accent: "#14b8a6",
    accentBg: "rgba(20, 184, 166, 0.15)",
    anilistTags: ["POV"],
    tmdbGenreIds: [],
    keywords: ["pov", "first person", "point of view"],
  },
  {
    id: "hentai_filmed",
    enLabel: "FILMED",
    label: "Бичлэгтэй (Filmed)",
    shortLabel: "Filmed",
    emoji: "📹",
    subtitle: "Камер & бичлэг хийгдсэн сэдэвт",
    monogram: "REC",
    accent: "#ef4444",
    accentBg: "rgba(239, 68, 68, 0.15)",
    anilistTags: ["Voyeur"],
    tmdbGenreIds: [],
    keywords: ["filmed", "voyeur", "camera", "recording", "livestream"],
  },
  {
    id: "hentai_public",
    enLabel: "PUBLIC SEX",
    label: "Олон нийтийн газар",
    shortLabel: "Public",
    emoji: "🌆",
    subtitle: "Гадаа болон олон нийтийн орчинд",
    monogram: "PUB",
    accent: "#f97316",
    accentBg: "rgba(249, 115, 22, 0.15)",
    anilistTags: ["Public Sex", "Exhibitionism"],
    tmdbGenreIds: [],
    keywords: ["public sex", "exhibitionism", "outdoor", "train", "roshutsu"],
  },
  {
    id: "hentai_masturbation",
    enLabel: "MASTURBATION",
    label: "Соло (Masturbation)",
    shortLabel: "Masturbation",
    emoji: "💫",
    subtitle: "Соло & өөрийгөө таашаах хэсэгтэй",
    monogram: "SOL",
    accent: "#ec4899",
    accentBg: "rgba(236, 72, 153, 0.15)",
    anilistTags: ["Masturbation", "Fingering", "Squirting"],
    tmdbGenreIds: [],
    keywords: ["masturbation", "solo", "fingering", "onani"],
  },
  {
    id: "hentai_toys",
    enLabel: "TOYS",
    label: "Тоглоом (Toys)",
    shortLabel: "Toys",
    emoji: "🎀",
    subtitle: "Насанд хүрэгчдийн хэрэгсэлтэй",
    monogram: "TOY",
    accent: "#d946ef",
    accentBg: "rgba(217, 70, 239, 0.15)",
    anilistTags: ["Sex Toys", "Strap-on"],
    tmdbGenreIds: [],
    keywords: ["sex toys", "vibrator", "dildo", "strap-on", "toys"],
  },
  {
    id: "hentai_lactation",
    enLabel: "LACTATION",
    label: "Lactation",
    shortLabel: "Lactation",
    emoji: "🥛",
    subtitle: "Lactation сэдэвт бүтээлүүд",
    monogram: "LAC",
    accent: "#e2e8f0",
    accentBg: "rgba(226, 232, 240, 0.15)",
    anilistTags: ["Lactation"],
    tmdbGenreIds: [],
    keywords: ["lactation", "breast milk", "bonyuu"],
  },
  {
    id: "hentai_pregnant",
    enLabel: "PREGNANT",
    label: "Жирэмсэн (Pregnant)",
    shortLabel: "Pregnant",
    emoji: "🤰",
    subtitle: "Жирэмсэн дүртэй сэдэв",
    monogram: "PRG",
    accent: "#f59e0b",
    accentBg: "rgba(245, 158, 11, 0.15)",
    anilistTags: ["Pregnant", "Male Pregnancy"],
    tmdbGenreIds: [],
    keywords: ["pregnant", "pregnancy", "ninshin", "жирэмсэн"],
  },
  {
    id: "hentai_inflation",
    enLabel: "INFLATION",
    label: "Inflation",
    shortLabel: "Inflation",
    emoji: "🎈",
    subtitle: "Inflation / Hyper сэдэвт",
    monogram: "INF",
    accent: "#a78bfa",
    accentBg: "rgba(167, 139, 250, 0.15)",
    anilistTags: ["Cumflation"],
    tmdbGenreIds: [],
    keywords: ["inflation", "cumflation", "stomach bulge"],
  },
  {
    id: "hentai_rimjob",
    enLabel: "RIMJOB",
    label: "Rimjob",
    shortLabel: "Rimjob",
    emoji: "👅",
    subtitle: "Rimjob хэсгүүдтэй",
    monogram: "RIM",
    accent: "#f43f5e",
    accentBg: "rgba(244, 63, 94, 0.15)",
    anilistTags: ["Rimjob"],
    tmdbGenreIds: [],
    keywords: ["rimjob", "rim job", "anilingus"],
  },
  {
    id: "hentai_virgin",
    enLabel: "VIRGIN",
    label: "Анхны (Virgin)",
    shortLabel: "Virgin",
    emoji: "🌷",
    subtitle: "Анхны туршлага сэдэвт",
    monogram: "VRG",
    accent: "#fb7185",
    accentBg: "rgba(251, 113, 133, 0.15)",
    anilistTags: ["Virginity", "Defloration"],
    tmdbGenreIds: [],
    keywords: ["virgin", "virginity", "defloration", "shojo", "анхны"],
  },
  {
    id: "hentai_xray",
    enLabel: "X-RAY",
    label: "X-Ray",
    shortLabel: "X-Ray",
    emoji: "🩻",
    subtitle: "X-Ray харагдацтай хэв маяг",
    monogram: "XR",
    accent: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.15)",
    anilistTags: ["Cervix Penetration"],
    tmdbGenreIds: [],
    keywords: ["x-ray", "xray", "cross-section", "internal view"],
  },
];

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
