import { store } from "../gfx/choice";

/** Everything the page says, in English and in Turkish. What stands in index.html is here too, so that it can be put into the other language. */
const en = {
  loading: (percent: number) => `Loading the mountain, ${percent}%`,
  building: "Building the mountain",
  failed: (why: string) => why,
  title: "2,300 metres to the meadow",
  play: "Play",
  pause: "Pause",
  paused: "Paused. P to go on",
  pausedTouch: "Paused. Tap to go on",
  soundOn: "Sound on",
  soundOff: "Sound off",
  modes: { Film: "Film", Chase: "Chase", Helmet: "Helmet", Orbit: "Orbit" },
  camera: (mode: string) => `Camera: ${mode}`,
  levels: { low: "low", medium: "medium", high: "high" },
  now: (level: string) => `, now ${level}`,
  reopenAuto: "Opening again with the picture this computer can keep up with",
  reopen: (level: string) => `Opening again with the ${level} picture`,
  late: (level: string) => `That ran late. Next time the picture will be ${level}`,
  change: "Change it now",
  reset: "The graphics card was reset. Reload the page to go on.",
  /** in a frame, while the keys still go to the page around it */
  keysHere: "Click the picture to use the keyboard",
  hint: {
    jump: "Space to jump",
    fall: "Falling. The suit fills in a few seconds",
    open: ["Space now, open the parachute", "Open the parachute now"],
    fly: ["A and D turn, W dives, S pulls up", "Drag to steer: up dives, down pulls up"],
    high: "Space opens the parachute",
    flare: ["Hold S to flare", "Pull down to flare"],
    canopy: ["A and D steer, W speeds up, S brakes", "Drag to steer: up speeds up, down brakes"],
  },
  next: { jump: "Jump", open: "Open" },
  end: {
    tree: "You hit a tree",
    rock: "You hit the mountain",
    after: (kmh: number, seconds: string) => `At ${kmh} km/h, after ${seconds} seconds in the air`,
    low: "Opened too low",
    lowWhy: "The parachute needs about four seconds",
    hard: "Hard landing",
    hardWhy: (speed: string, thumb: boolean) => `Down at ${speed} m/s. ${thumb ? "Pull down" : "Hold S"} just above the grass`,
    perfect: "Perfect landing",
    landed: "Landed",
    landedHow: (speed: string, close: string) => `Down at ${speed} m/s, ${close} m off the rock at the closest`,
  },
  /** what stands in index.html, by the names its data-t attributes give */
  page: {
    fly: "Fly it yourself",
    watch: "Watch the film",
    noKeys: "Hold the phone sideways. Drag anywhere to steer: up dives, down pulls up",
    cameraName: "Camera while flying",
    helmet: "Helmet",
    chase: "Chase",
    free: "Free, drag to look",
    picture: "Picture",
    auto: "Auto",
    low: "Low",
    medium: "Medium",
    high: "High",
    reload: "Changing it opens the page again",
    space: "Space",
    keyJump: "jump, then open the parachute",
    keyFly: "fly",
    keyCamera: "camera",
    keyAgain: "again",
    ground: "Real ground: © swisstopo, Copernicus.",
    credits: "Credits",
    code: "Code",
    altitude: "m altitude",
    kmh: "km/h",
    toRock: "m to the rock",
    g: "g",
    thumbJump: "Jump",
    menu: "Menu",
    eye: "Camera",
    again: "Fly again",
    data: "Data",
    timeline: "Timeline",
    view: "The flight",
    /** the button names the other language, in that language */
    other: "Türkçe",
    full: "Full screen",
    leaveFull: "Leave full screen",
  },
};
/** Pairs are for the keyboard and for the thumb. */
export type Words = typeof en;

const comma = (x: string) => x.replace(".", ",");
const tr: Words = {
  loading: (percent) => `Dağ yükleniyor, %${percent}`,
  building: "Dağ hazırlanıyor",
  failed: (why) => `Oyun açılamadı. Sayfayı yenileyip tekrar dene. (${why})`,
  title: "Çayıra 2.300 metre",
  play: "Oynat",
  pause: "Duraklat",
  paused: "Duraklatıldı. Devam etmek için P",
  pausedTouch: "Duraklatıldı. Devam etmek için dokun",
  soundOn: "Ses açık",
  soundOff: "Ses kapalı",
  modes: { Film: "Film", Chase: "Takip", Helmet: "Kask", Orbit: "Çevre" },
  camera: (mode) => `Kamera: ${mode}`,
  levels: { low: "düşük", medium: "orta", high: "yüksek" },
  now: (level) => `, şu an ${level}`,
  reopenAuto: "Sayfa, bu bilgisayarın kaldırabileceği görüntüyle yeniden açılıyor",
  reopen: (level) => `Sayfa ${level} görüntüyle yeniden açılıyor`,
  late: (level) => `Görüntü takıldı. Bir dahaki sefere ${level} açılacak`,
  change: "Şimdi değiştir",
  reset: "Ekran kartı sıfırlandı. Devam etmek için sayfayı yenile.",
  keysHere: "Klavyeyle uçmak için görüntüye tıkla",
  hint: {
    jump: "Atlamak için Boşluk",
    fall: "Düşüyorsun. Tulum birkaç saniyede dolar",
    open: ["Şimdi Boşluk: paraşütü aç", "Paraşütü şimdi aç"],
    fly: ["A ve D döner, W dalar, S toparlar", "Sürükleyerek uç: yukarı dalar, aşağı toparlar"],
    high: "Boşluk paraşütü açar",
    flare: ["Yumuşak iniş için S'yi basılı tut", "Yumuşak iniş için aşağı çek"],
    canopy: ["A ve D döner, W hızlandırır, S frenler", "Sürükle: yukarı hızlandırır, aşağı frenler"],
  },
  next: { jump: "Atla", open: "Aç" },
  end: {
    tree: "Ağaca çarptın",
    rock: "Dağa çarptın",
    after: (kmh, seconds) => `Havada ${seconds} saniye kaldın, hızın ${kmh} km/sa idi`,
    low: "Paraşütü geç açtın",
    lowWhy: "Paraşütün açılması dört saniye kadar sürer",
    hard: "Sert iniş",
    hardWhy: (speed, thumb) => `Yere ${comma(speed)} m/s hızla indin. Çimin hemen üstünde ${thumb ? "aşağı çek" : "S'yi basılı tut"}`,
    perfect: "Kusursuz iniş",
    landed: "İndin",
    landedHow: (speed, close) => `İniş hızın ${comma(speed)} m/s, kayaya en çok ${close} m yaklaştın`,
  },
  page: {
    fly: "Kendin uç",
    watch: "Filmi izle",
    noKeys: "Telefonu yan tut. Ekranda istediğin yerden sürükle: yukarı dalar, aşağı toparlar",
    cameraName: "Uçuş kamerası",
    helmet: "Kask",
    chase: "Takip",
    free: "Serbest, sürükle bak",
    picture: "Görüntü",
    auto: "Otomatik",
    low: "Düşük",
    medium: "Orta",
    high: "Yüksek",
    reload: "Değiştirince sayfa yeniden açılır",
    space: "Boşluk",
    keyJump: "atla, sonra paraşütü aç",
    keyFly: "uç",
    keyCamera: "kamera",
    keyAgain: "baştan",
    ground: "Gerçek arazi: © swisstopo, Copernicus.",
    credits: "Kaynaklar",
    code: "Kod",
    altitude: "m rakım",
    kmh: "km/sa",
    toRock: "m kayaya",
    g: "g",
    thumbJump: "Atla",
    menu: "Menü",
    eye: "Kamera",
    again: "Tekrar uç",
    data: "Veriler",
    timeline: "Zaman çizgisi",
    view: "Uçuş görüntüsü",
    other: "English",
    full: "Tam ekran",
    leaveFull: "Tam ekrandan çık",
  },
};

export const WORDS = { en, tr };
export type Lang = keyof typeof WORDS;
const isLang = (x: unknown): x is Lang => x === "en" || x === "tr";

/** The address first, then what was chosen here before, then the browser's own languages, then English. */
export const langFrom = (asked: string | null, kept: string | null, browser: readonly string[]): Lang => {
  if (isLang(asked)) return asked;
  if (isLang(kept)) return kept;
  return browser.map((l) => l.slice(0, 2).toLowerCase()).find(isLang) ?? "en";
};

/** Settled once, as the level is: changing it opens the page again. Without a page (in tests) it is English. */
export const lang: Lang = typeof document === "undefined" ? "en" : langFrom(new URLSearchParams(location.search).get("lang"), store.get("lang"), navigator.languages);
export const T: Words = WORDS[lang];

/** A number as the language writes it. */
export const num = (x: number, digits: number) => (lang === "tr" ? comma(x.toFixed(digits)) : x.toFixed(digits));
