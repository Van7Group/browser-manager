import { currentLang, LANGS } from "../i18n/i18n.ts";

/** 64 plain words. The same place means the same thing in every language. */
const WORDS = [
  "boat shore lamp apple bridge cloud door window table chair book bread cheese honey milk water river lake sea mountain forest field garden flower tree leaf stone sand snow rain wind sun moon star fire house roof wall road car train plane bicycle wheel key clock mirror candle spoon plate cup bottle bag hat coat shoe dog cat horse bird fish bear fox bee",
  "лодка берег лампа яблоко мост облако дверь окно стол стул книга хлеб сыр мёд молоко вода река озеро море гора лес поле сад цветок дерево лист камень песок снег дождь ветер солнце луна звезда огонь дом крыша стена дорога машина поезд самолёт велосипед колесо ключ часы зеркало свеча ложка тарелка чашка бутылка сумка шляпа пальто ботинок собака кошка лошадь птица рыба медведь лиса пчела",
  "човен берег лампа яблуко міст хмара двері вікно стіл стілець книга хліб сир мед молоко вода річка озеро море гора ліс поле сад квітка дерево листок камінь пісок сніг дощ вітер сонце місяць зірка вогонь дім дах стіна дорога машина потяг літак велосипед колесо ключ годинник дзеркало свічка ложка тарілка чашка пляшка сумка капелюх пальто черевик собака кішка кінь птах риба ведмідь лисиця бджола",
  "barcă mal lampă măr pod nor ușă fereastră masă scaun carte pâine brânză miere lapte apă râu lac mare munte pădure câmp grădină floare copac frunză piatră nisip zăpadă ploaie vânt soare lună stea foc casă acoperiș perete drum mașină tren avion bicicletă roată cheie ceas oglindă lumânare lingură farfurie ceașcă sticlă geantă pălărie palton pantof câine pisică cal pasăre pește urs vulpe albină",
].map((line) => line.split(" "));

export const words = (numbers: number[], lang = currentLang()) => numbers.map((n) => WORDS[LANGS.indexOf(lang)]![n]!).join(", ");
export const allWords = WORDS;
