interface Texts { newer: string; folder: string; page: string }
const TEXTS: Record<string, Texts> = {
  en: {
    newer: "This data was saved by a newer version. Please update the program. Nothing was changed.",
    folder: "Could not open the data folder. Nothing was changed.",
    page: "The window of the program broke twice in a row. The saved data is safe. Press OK to try again.",
  },
  ru: {
    newer: "Эти данные сохранены более новой версией. Обновите программу. Ничего не изменено.",
    folder: "Не удалось открыть папку с данными. Ничего не изменено.",
    page: "Окно программы сломалось два раза подряд. Сохранённые данные целы. Нажмите OK, чтобы попробовать ещё раз.",
  },
  uk: {
    newer: "Ці дані збережено новішою версією. Оновіть програму. Нічого не змінено.",
    folder: "Не вдалося відкрити папку з даними. Нічого не змінено.",
    page: "Вікно програми зламалося двічі поспіль. Збережені дані цілі. Натисніть OK, щоб спробувати ще раз.",
  },
  ro: {
    newer: "Aceste date au fost salvate de o versiune mai nouă. Actualizează programul. Nu s-a schimbat nimic.",
    folder: "Dosarul cu date nu a putut fi deschis. Nu s-a schimbat nimic.",
    page: "Fereastra programului s-a stricat de două ori la rând. Datele salvate sunt în siguranță. Apasă OK pentru a încerca din nou.",
  },
};

/** For messages shown before the settings can be read: the language of Windows is used. */
export const startTexts = (locale: string): Texts => TEXTS[locale.slice(0, 2).toLowerCase()] ?? TEXTS.en!;
