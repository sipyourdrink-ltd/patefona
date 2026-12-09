// Complete English localization tables for catalogue metadata (31 playlists, 88 authors, 123 book titles, chapter labels).
// Keeps data/catalog.json & data/radio-credits.json read-only while giving English readers 100% localized Shelf, On-Air, and Credits views.

import type { Lang } from "./usePreferences";

interface CreditFixup {
  artist: string;
  licence_url: string;
  work_year: number;
  music: string;
}

export const CREDIT_FIXUPS: Readonly<Partial<Record<string, Readonly<CreditFixup>>>> = {
  c6578d3e4cd: {
    artist: "Rosa Ponselle",
    licence_url: "https://creativecommons.org/publicdomain/zero/1.0/",
    work_year: 1919,
    music: "Дж. Пуччини, «Мадам Баттерфляй» — «Un bel dì vedremo» — Роза Понсель, 1919",
  },
};

export const DECADES_DIR = [
  { ru: "1920-е", en: "1920s", q: "1920s" },
  { ru: "1930-е", en: "1930s", q: "1930s" },
  { ru: "1940-е", en: "1940s", q: "1940s" },
  { ru: "1950-е", en: "1950s", q: "1950s" },
  { ru: "1960-е", en: "1960s", q: "1960s" },
  { ru: "1970-е", en: "1970s", q: "1970s" },
  { ru: "1980-е", en: "1980s", q: "1980s" },
  { ru: "1990-е", en: "1990s", q: "1990s" },
] as const;

export const CONDUCTORS_DIR = [
  { ru: "Леонард Бернстайн", en: "Leonard Bernstein", q: "Leonard Bernstein" },
  { ru: "И. С. Бах", en: "J. S. Bach", q: "J. S. Bach" },
  { ru: "Л. ван Бетховен", en: "L. van Beethoven", q: "L. van Beethoven" },
  { ru: "В. А. Моцарт", en: "W. A. Mozart", q: "W. A. Mozart" },
  { ru: "Г. Малер", en: "G. Mahler", q: "G. Mahler" },
  { ru: "The Beatles", en: "The Beatles", q: "The Beatles" },
  { ru: "Дюк Эллингтон", en: "Duke Ellington", q: "Duke Ellington" },
  { ru: "Майлз Дэвис", en: "Miles Davis", q: "Miles Davis" },
] as const;

interface PlaylistLabels {
  name: string;
  about: string;
  authors: string;
}

interface CatalogPlaylist extends Omit<PlaylistLabels, "authors"> {
  key: string;
  authors?: string | null;
}

export const PLAYLISTS_EN: Readonly<Record<string, PlaylistLabels>> = {
  OST1: { name: "The Twelve Chairs: The Ice Has Broken", about: "“The Twelve Chairs”", authors: "Ilf & Petrov" },
  OST2: { name: "The Little Golden Calf: Saw Away, Shura", about: "“The Little Golden Calf”", authors: "Ilf & Petrov" },
  OST3: { name: "America & Kolokolamsk", about: "“Little Golden America”, “A Bright Personality”, “Tonya”, “Kolokolamsk”", authors: "Ilf & Petrov" },
  OST4: { name: "Viy, Švejk & Kharms", about: "Gogol, Hašek, Kharms", authors: "Gogol, Hašek, Kharms" },
  OST5: { name: "Orwell, Vonnegut & Co.", about: "Orwell, Heller, Vonnegut, Burgess, Asimov, Sheckley, Lem, Dovlatov, Genis", authors: "" },
  OST6: { name: "Venichka, Sharikov & Others", about: "Yerofeyev, Bulgakov, Platonov, Sorokin, Erdman", authors: "" },
  OST7: { name: "Bach, The Beatles & The Bass Saxophone", about: "Saramago, Pynchon, Cortázar, Škvorecký, Toole, Keret, Kafka", authors: "" },
  OST8: { name: "Wind-Up Bird Without Brakes", about: "Murakami (“Hard-Boiled Wonderland”, “The Wind-Up Bird Chronicle”, “Absolutely on Music”)", authors: "Murakami" },
  OST9: { name: "Norwegian Wood & Whisky", about: "Murakami: early novels, “Norwegian Wood”, “Dance Dance Dance”", authors: "Murakami" },
  OST10: { name: "Janáček in a Taxi", about: "Murakami: “Kafka on the Shore”, “1Q84”, “Killing Commendatore” & late works", authors: "Murakami" },
  OST11: { name: "Night Highway", about: "Fitzgerald, Kerouac, Thompson, Salinger, Baldwin: jazz, bebop & car radios", authors: "Baldwin, Kerouac, Morrison, Salinger, Thompson, Fitzgerald, Ellison" },
  OST12: { name: "Songs from the Shelf", about: "Hornby, Adams, Ishiguro, Seth, Chbosky: books that build their own playlist", authors: "Adams, Ishiguro, Seth, Saunders, Hornby, Chbosky" },
  OST13: { name: "The Magic Mountain", about: "Joyce, Proust, Mann, Süskind, Kundera, Hesse, Hašek: old Europe listening", authors: "Vian, Hašek, Hesse, Hoffmann, Joyce, Süskind, Kafka, Kundera, Mann, Proust" },
  OST14: { name: "Gravity's Rainbow", about: "Pynchon, Cortázar, Saramago, Burgess, Rushdie, Tartt: long novels and long-playing records", authors: "Aksyonov, Burgess, Cortázar, Pynchon, Rushdie, Saramago, Tartt" },
  OST15: { name: "Electric Sheep & Newts", about: "Dick, Lem, Bradbury, Orwell, Vonnegut, Pratchett, Keret, O'Brien: sci-fi and the absurd", authors: "Adams, Asimov, Bradbury, Vonnegut, Dick, Keret, Lem, O'Brien, Orwell, Pratchett, Saunders, Stephenson, Čapek, Sheckley" },
  OST16: { name: "The Master & The Turbins", about: "Bulgakov & Gogol: Satan's ball, cadet songs, the village fair", authors: "Bulgakov, Gogol, Saltykov-Shchedrin" },
  OST17: { name: "Rothschild's Violin", about: "Chekhov, Leskov, Zoshchenko, Saltykov-Shchedrin: cinema pianists, brass bands & provincial fiddles", authors: "Bulgakov, Zoshchenko, Iskander, Leskov, Pushkin, Saltykov-Shchedrin, Strugatsky, Sukhovo-Kobylin, Chekhov" },
  OST18: { name: "Red Cavalry & Zhivago", about: "Babel, Kataev, Pasternak, Aksyonov, Zamyatin: a century that sang", authors: "Aksyonov, Babel, Zamyatin, Kataev, Nabokov, Olesha, Pasternak, Pynchon, Trifonov" },
  OST19: { name: "Onegin & Gambrinus", about: "Pushkin, Turgenev, Tolstoy, Kuprin, Bunin, Mandelstam: romances, operas & taverns", authors: "A. Tolstoy, Bunin, Goncharov, Gorky, Dostoevsky, Kuprin, Lermontov, Mandelstam, Pushkin, Saltykov-Shchedrin, Tolstoy, Turgenev, Shmelyov, Sholokhov" },
  OST20: { name: "Late Evening", about: "Shukshin, Gorin, Brodsky, Dovlatov & others: the second half of the century", authors: "Brodsky, Genis, Gorin, Dovlatov, Yerofeyev, Limonov, Pelevin, Platonov, Radzinsky, Sorokin, Shukshin, Erdman" },
  MIX1: { name: "Out of Step", about: "War and the army as theatre of the absurd", authors: "Hašek, Heller, Vonnegut, Škvorecký, Kharms, Ilf & Petrov" },
  MIX2: { name: "Proud to Be an Idiot", about: "Holy fools, simpletons and saintly drinkers", authors: "Hašek, Yerofeyev, Kharms, Gogol, Toole, Cortázar, Ilf & Petrov" },
  MIX3: { name: "Songs Under Surveillance", about: "Dystopia: music as an instrument of state power", authors: "Orwell, Burgess, Platonov, Sorokin, Kafka, Vonnegut, Asimov" },
  MIX4: { name: "NEP Gramophone", about: "1920s satire: con men, has-beens and the new rich", authors: "Ilf & Petrov, Bulgakov, Erdman" },
  MIX5: { name: "Jazz on Bones", about: "Forbidden jazz, X-ray pressings and exile", authors: "Dovlatov, Genis, Škvorecký, Cortázar, Ilf & Petrov" },
  MIX6: { name: "Classics in the Kommunalka", about: "High art in cramped rooms", authors: "Yerofeyev, Kharms, Bulgakov, Burgess, Saramago, Pynchon, Ilf & Petrov, Lem, Murakami" },
  MIX7: { name: "Keep Away", about: "Folklore spirits, mortality and the uncanny", authors: "Gogol, Saramago, Kafka, Sorokin, Lem, Asimov, Ilf & Petrov, Bulgakov, Murakami" },
  MIX8: { name: "How to Sing: Instructions", about: "Absurdist miniatures", authors: "Kharms, Cortázar, Keret, Pynchon, Vonnegut, Sheckley" },
  MIX9: { name: "Earth, Come In", about: "Science fiction and satire", authors: "Asimov, Sheckley, Lem, Vonnegut, Bulgakov" },
  MIX10: { name: "End of the Line", about: "On the road: commuter trains, highways, troop cars", authors: "Yerofeyev, Ilf & Petrov (“Little Golden America”), Hašek" },
  MIX11: { name: "Dance on the Brink", about: "Delirium, obsession, fatal momentum and finale", authors: "Gogol, Bulgakov, Ilf & Petrov, Murakami, Burgess, Lem" },
};

export const AUTHORS_EN: Readonly<Record<string, string>> = {
  "А. Толстой": "Aleksey Tolstoy",
  "Адамс": "Douglas Adams",
  "Азимов": "Isaac Asimov",
  "Азимов · Шекли · Лем": "Asimov · Sheckley · Lem",
  "Аксёнов": "Vasily Aksyonov",
  "Бабель": "Isaac Babel",
  "Болдуин": "James Baldwin",
  "Бродский": "Joseph Brodsky",
  "Брэдбери": "Ray Bradbury",
  "Булгаков": "Mikhail Bulgakov",
  "Бунин": "Ivan Bunin",
  "Бёрджесс": "Anthony Burgess",
  "Виан": "Boris Vian",
  "Воннегут": "Kurt Vonnegut",
  "Гашек": "Jaroslav Hašek",
  "Генис": "Alexander Genis",
  "Гессе": "Hermann Hesse",
  "Гоголь": "Nikolai Gogol",
  "Гончаров": "Ivan Goncharov",
  "Горин": "Grigory Gorin",
  "Горький": "Maxim Gorky",
  "Гофман": "E. T. A. Hoffmann",
  "Джойс": "James Joyce",
  "Дик": "Philip K. Dick",
  "Довлатов": "Sergei Dovlatov",
  "Довлатов и Генис": "Dovlatov & Genis",
  "Достоевский": "Fyodor Dostoevsky",
  "Ерофеев": "Venedikt Yerofeyev",
  "Замятин": "Yevgeny Zamyatin",
  "Зощенко": "Mikhail Zoshchenko",
  "Зюскинд": "Patrick Süskind",
  "Ильф и Петров": "Ilf & Petrov",
  "Исигуро": "Kazuo Ishiguro",
  "Искандер": "Fazil Iskander",
  "Катаев": "Valentin Kataev",
  "Кафка": "Franz Kafka",
  "Керет": "Etgar Keret",
  "Керуак": "Jack Kerouac",
  "Кортасар": "Julio Cortázar",
  "Кундера": "Milan Kundera",
  "Куприн": "Alexander Kuprin",
  "Лем": "Stanisław Lem",
  "Лермонтов": "Mikhail Lermontov",
  "Лесков": "Nikolai Leskov",
  "Лимонов": "Eduard Limonov",
  "Мандельштам": "Osip Mandelstam",
  "Манн": "Thomas Mann",
  "Моррисон": "Toni Morrison",
  "Мураками": "Haruki Murakami",
  "Набоков": "Vladimir Nabokov",
  "О'Брайен": "Flann O'Brien",
  "Олеша": "Yury Olesha",
  "Оруэлл": "George Orwell",
  "Пастернак": "Boris Pasternak",
  "Пелевин": "Victor Pelevin",
  "Пинчон": "Thomas Pynchon",
  "Платонов": "Andrei Platonov",
  "Платонов · Сорокин · Кафка · Эрдман": "Platonov · Sorokin · Kafka · Erdman",
  "Пратчетт": "Terry Pratchett",
  "Пруст": "Marcel Proust",
  "Пушкин": "Alexander Pushkin",
  "Радзинский": "Edvard Radzinsky",
  "Рушди": "Salman Rushdie",
  "Салтыков-Щедрин": "Mikhail Saltykov-Shchedrin",
  "Сарамаго": "José Saramago",
  "Сарамаго · Пинчон · Кортасар": "Saramago · Pynchon · Cortázar",
  "Сет": "Vikram Seth",
  "Сондерс": "George Saunders",
  "Сорокин": "Vladimir Sorokin",
  "Стивенсон": "Neal Stephenson",
  "Стругацкие": "Arkady & Boris Strugatsky",
  "Сухово-Кобылин": "Alexander Sukhovo-Kobylin",
  "Сэлинджер": "J. D. Salinger",
  "Тартт": "Donna Tartt",
  "Толстой": "Leo Tolstoy",
  "Томпсон": "Hunter S. Thompson",
  "Трифонов": "Yury Trifonov",
  "Тул": "John Kennedy Toole",
  "Тул · Сондерс · Керет": "Toole · Saunders · Keret",
  "Тургенев": "Ivan Turgenev",
  "Фицджеральд": "F. Scott Fitzgerald",
  "Хармс": "Daniil Kharms",
  "Хеллер": "Joseph Heller",
  "Хорнби": "Nick Hornby",
  "Чапек": "Karel Čapek",
  "Чбоски": "Stephen Chbosky",
  "Чехов": "Anton Chekhov",
  "Шекли": "Robert Sheckley",
  "Шкворецкий": "Josef Škvorecký",
  "Шмелёв": "Ivan Shmelyov",
  "Шолохов": "Mikhail Sholokhov",
  "Шукшин": "Vasily Shukshin",
  "Эллисон": "Ralph Ellison",
  "Эрдман": "Nikolai Erdman",
};

export const BOOKS_EN: Readonly<Record<string, string>> = {
  "«104 страницы про любовь»": "“104 Pages About Love”",
  "«Generation „П“»": "“Homo Zapiens (Generation ‘P’)”",
  "«1984» (1949), «Скотный двор»": "“Nineteen Eighty-Four” (1949), “Animal Farm”",
  "«Автостопом по галактике» (радиопостановка Би-би-си)": "“The Hitchhiker's Guide to the Galaxy” (BBC radio series)",
  "«Алмазный мой венец»": "“My Diamond Crown”",
  "«Бас-саксофон» (1967), «Трусы»": "“The Bass Saxophone” (1967), “The Cowards”",
  "«Бег»": "“Flight”",
  "«Белая гвардия»": "“The White Guard”",
  "«Белеет парус одинокий»": "“A White Sail Gleams”",
  "«Беседы о музыке с Сэйдзи Одзавой»": "“Absolutely on Music” (with Seiji Ozawa)",
  "«Бесцветный Цукуру Тадзаки и годы его странствий»": "“Colorless Tsukuru Tazaki and His Years of Pilgrimage”",
  "«Бесы»": "“Demons”",
  "«Блюз Сонни»": "“Sonny's Blues”",
  "«Борис Годунов»": "“Boris Godunov”",
  "«Братья Карамазовы»": "“The Brothers Karamazov”",
  "«В сторону Свана»": "“Swann's Way”",
  "«Вальпургиева ночь, или Шаги Командора»": "“Walpurgis Night, or The Steps of the Commander”",
  "«Великий Гэтсби»": "“The Great Gatsby”",
  "«Вий»": "“Viy”",
  "«Вишнёвый сад»": "“The Cherry Orchard”",
  "«Война и мир»": "“War and Peace”",
  "«Война с саламандрами»": "“War with the Newts”",
  "«Волшебная гора»": "“The Magic Mountain”",
  "«Воспоминание о монастыре»": "“Baltasar and Blimunda”",
  "«Выкрикивается лот 49»": "“The Crying of Lot 49”",
  "«Гамбринус»": "“Gambrinus”",
  "«Голубое сало»": "“Blue Lard”",
  "«Господин из Сан-Франциско»": "“The Gentleman from San Francisco”",
  "«Град обреченный»": "“The Doomed City”",
  "«Гранатовый браслет»": "“The Garnet Bracelet”",
  "«Дама с собачкой»": "“The Lady with the Dog”",
  "«Двенадцать стульев»": "“The Twelve Chairs”",
  "«Дело»": "“The Case”",
  "«Дни Турбиных»": "“The Days of the Turbins”",
  "«Довлатов и окрестности»": "“Dovlatov and Surroundings”",
  "«Доктор Живаго»": "“Doctor Zhivago”",
  "«Доктор Фаустус»": "“Doctor Faustus”",
  "«Дом на набережной»": "“The House on the Embankment”",
  "«Дублинцы»": "“Dubliners”",
  "«Евгений Онегин»": "“Eugene Onegin”",
  "«Заводной апельсин» (1962) и не только": "“A Clockwork Orange” (1962) & other works",
  "«Запечатленный ангел»": "“The Sealed Angel”",
  "«Записки психопата»": "“Notes of a Psychopath”",
  "«Заповедник»": "“Pushkin Hills”",
  "«Земля под её ногами»": "“The Ground Beneath Her Feet”",
  "«Зойкина квартира»": "“Zoyka's Apartment”",
  "«Золотой телёнок»": "“The Little Golden Calf”",
  "«Ионыч»": "“Ionych”",
  "«История одного города»": "“The History of a Town”",
  "«К югу от границы, на запад от солнца»": "“South of the Border, West of the Sun”",
  "«Калина красная»": "“The Red Snowball Tree”",
  "«Каменный гость»": "“The Stone Guest”",
  "«Камера обскура»": "“Laughter in the Dark”",
  "«Капитанская дочка»": "“The Captain's Daughter”",
  "«Конармия»": "“Red Cavalry”",
  "«Контрабас»": "“The Double Bass”",
  "«Крейцерова соната»": "“The Kreutzer Sonata”",
  "«Левша»": "“The Tale of Cross-eyed Lefty”",
  "«Леди Макбет Мценского уезда»": "“Lady Macbeth of the Mtsensk District”",
  "«Лето Господне»": "“The Year of the Lord”",
  "«Майская ночь, или Утопленница»": "“May Night, or the Drowned Maiden”",
  "«Марсианские хроники»": "“The Martian Chronicles”",
  "«Маскарад»": "“Masquerade”",
  "«Мастер и Маргарита»": "“The Master and Margarita”",
  "«Мастер и Маргарита» (1928–1940)": "“The Master and Margarita” (1928–1940)",
  "«Машенька»": "“Mary”",
  "«Митина любовь»": "“Mitya's Love”",
  "«Монтёр»": "“The Stagehand”",
  "«Москва – Петушки»": "“Moscow to the End of the Line”",
  "«Москва — Петушки»": "“Moscow to the End of the Line”",
  "«Моцарт и Сальери»": "“Mozart and Salieri”",
  "«Мы»": "“We”",
  "«Мёртвые души»": "“Dead Souls”",
  "«На дне»": "“The Lower Depths”",
  "«Набережная неисцелимых»": "“Watermark”",
  "«Накануне»": "“On the Eve”",
  "«Невидимка»": "“Invisible Man”",
  "«Невыносимая лёгкость бытия»": "“The Unbearable Lightness of Being”",
  "«Ни дня без строчки»": "“No Day Without a Line”",
  "«Ноктюрны: пять историй о музыке и сумерках»": "“Nocturnes: Five Stories of Music and Nightfall”",
  "«Норвежский лес»": "“Norwegian Wood”",
  "«Ночь перед Рождеством»": "“Christmas Eve”",
  "«Обломов»": "“Oblomov”",
  "«Обмен»": "“The Exchange”",
  "«Одесские рассказы»": "“Odessa Stories”",
  "«Одноэтажная Америка»": "“Little Golden America”",
  "«Ожог»": "“The Burn”",
  "«Омон Ра»": "“Omon Ra”",
  "«Остров Крым»": "“The Island of Crimea”",
  "«Отцы и дети»": "“Fathers and Sons”",
  "«Очарованный странник»": "“The Enchanted Wanderer”",
  "«Певцы»": "“The Singers”",
  "«Пикник на обочине»": "“Roadside Picnic”",
  "«Полторы комнаты»": "“In a Room and a Half”",
  "«Понедельник начинается в субботу»": "“Monday Starts on Saturday”",
  "«Похождения бравого солдата Швейка» (1921–1923)": "“The Good Soldier Švejk” (1921–1923)",
  "«Преступление и наказание»": "“Crime and Punishment”",
  "«Равная музыка»": "“An Equal Music”",
  "«Ремесло»": "“The Craft”",
  "«Роковая музыка»": "“Soul Music”",
  "«Роман с контрабасом»": "“Romance with a Double-Bass”",
  "«Руслан и Людмила»": "“Ruslan and Lyudmila”",
  "«Рыцарь Глюк»": "“Ritter Gluck”",
  "«С луны свалился»": "“Fell from the Moon”",
  "«Самоубийца»": "“The Suicide”",
  "«Сандро из Чегема»": "“Sandro of Chegem”",
  "«Свадьба Кречинского»": "“Krechinsky's Wedding”",
  "«Семейное счастье»": "“Family Happiness”",
  "«Скрипка Ротшильда»": "“Rothschild's Violin”",
  "«Смерть Тарелкина»": "“Tarelkin's Death”",
  "«Смерть чиновника»": "“The Death of a Government Clerk”",
  "«Собачье сердце» (1925), «Роковые яйца»": "“Heart of a Dog” (1925), “The Fatal Eggs”",
  "«Сокровенный человек»": "“The Innermost Man”",
  "«Соло на ундервуде»": "“Solo on an Underwood”",
  "«Сорочинская ярмарка»": "“The Fair at Sorochyntsi”",
  "«Спутник, моя любовь»": "“Sputnik Sweetheart”",
  "«Степной волк»": "“Steppenwolf”",
  "«Страна Чудес без тормозов…» (1985), «Хроники Заводной Птицы»": "“Hard-Boiled Wonderland…” (1985), “The Wind-Up Bird Chronicle”",
  "«Таинственная страсть»": "“Mysterious Passion”",
  "«Тайная история»": "“The Secret History”",
  "«Тапер»": "“The Tapper (Silent-Film Pianist)”",
  "«Тапёр»": "“The Tapper (Silent-Film Pianist)”",
  "«Театральный роман»": "“Black Snow (A Theatrical Novel)”",
  "«Тихий Дон»": "“And Quiet Flows the Don”",
  "«Тот самый Мюнхгаузен»": "“The Very Same Münchhausen”",
  "«Три сестры»": "“Three Sisters”",
  "«Тридцатая любовь Марины»": "“Marina's Thirtieth Love”",
  "«Убийство Командора»": "“Killing Commendatore”",
  "«Уловка-22»": "“Catch-22”",
  "«Формула любви»": "“Formula of Love”",
  "«Фро»": "“Fro”",
  "«Хождение по мукам»": "“The Road to Calvary”",
  "«Хорошо быть тихоней»": "“The Perks of Being a Wallflower”",
  "«Чапаев и Пустота»": "“Buddha's Little Finger (Chapayev and Void)”",
  "«Чевенгур»": "“Chevengur”",
  "«Шум времени»": "“The Noise of Time”",
  "«Шумел камыш»": "“The Reeds Were Rustling”",
  "«Это я — Эдичка»": "“It's Me, Eddie”",
  "«Ювенильное море»": "“The Juvenile Sea”",
  "«Яма»": "“The Pit”",
  "малая проза": "short prose",
};

const CYR_RE = /[А-Яа-яЁё]/;

function getTranslation<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

export function hasCyrillic(str: unknown): boolean {
  return CYR_RE.test(String(str || ""));
}

export function localizeAuthor(raw: unknown, lang: Lang): string {
  const clean = String(raw || "").replace(/[\s·]+$/, "").trim();
  if (lang !== "en" || !clean) return clean;
  const translation = getTranslation(AUTHORS_EN, clean);
  if (translation) return translation;
  return clean.split(/\s*(?:·|,| и )\s*/)
    .map((part) => part.trim())
    .map((part) => getTranslation(AUTHORS_EN, part) || part)
    .join(" · ");
}

export function localizeBook(raw: unknown, enBook: string | null | undefined, lang: Lang): string {
  const clean = String(raw || "").trim();
  if (lang !== "en") return clean;
  let out = enBook || getTranslation(BOOKS_EN, clean) || clean;
  for (const [k, v] of Object.entries(BOOKS_EN)) {
    if (out.includes(k)) out = out.split(k).join(v);
  }
  for (const [k, v] of Object.entries(AUTHORS_EN)) {
    if (out.includes(k)) out = out.split(k).join(v);
  }
  out = out
    .replace(/фильм М\.\s*Рэдфорда/gi, "film by M. Radford")
    .replace(/фильм Ф\.\s*Трюффо/gi, "film by F. Truffaut")
    .replace(/фильм «Бегущий по лезвию»/gi, "film “Blade Runner”")
    .replace(/(^|[^А-Яа-яЁё])фильм([^А-Яа-яЁё]|$)/gi, "$1film$2")
    .replace(/(^|[^А-Яа-яЁё])альбом([^А-Яа-яЁё]|$)/gi, "$1album$2")
    .replace(/(^|[^А-Яа-яЁё])и др\./gi, "$1et al.")
    .replace(/«([^»]+)»/g, "“$1”");
  // Close unclosed parenthesis from truncated sheet cells
  if ((out.match(/\(/g) || []).length > (out.match(/\)/g) || []).length) out += ")";
  return out;
}

export function localizePlaylist(p: CatalogPlaylist, lang: Lang): PlaylistLabels {
  if (lang !== "en") return { name: p.name, about: p.about, authors: p.authors || "" };
  const hit = getTranslation(PLAYLISTS_EN, p.key);
  if (!hit) return { name: p.name, about: p.about, authors: localizeAuthor(p.authors, "en") };
  return {
    name: hit.name || p.name,
    about: hit.about || p.about,
    authors: hit.authors || localizeAuthor(p.authors, "en"),
  };
}

const CHAPTER_RULES: readonly (readonly [RegExp, string])[] = [
  [/рассказ целиком/gi, "whole story"],
  [/повесть целиком/gi, "whole novella"],
  [/роман целиком/gi, "whole novel"],
  [/пьеса целиком/gi, "whole play"],
  [/глава не уточнена/gi, "chapter unspecified"],
  [/(^|[^А-Яа-яЁё])пролог([^А-Яа-яЁё]|$)/gi, "$1Prologue$2"],
  [/(^|[^А-Яа-яЁё])эпилог([^А-Яа-яЁё]|$)/gi, "$1Epilogue$2"],
  [/(^|[^А-Яа-яЁё])финал([^А-Яа-яЁё]|$)/gi, "$1finale$2"],
  [/(^|[^А-Яа-яЁё])начало([^А-Яа-яЁё]|$)/gi, "$1opening$2"],
  [/(^|[^А-Яа-яЁё])экранизация([^А-Яа-яЁё]|$)/gi, "$1screen adaptation$2"],
  [/(^|[^А-Яа-яЁё])фильм([^А-Яа-яЁё]|$)/gi, "$1film$2"],
  [/(^|[^А-Яа-яЁё])сериал([^А-Яа-яЁё]|$)/gi, "$1series$2"],
  [/(^|[^А-Яа-яЁё])сценарий([^А-Яа-яЁё]|$)/gi, "$1screenplay$2"],
  [/Акт первый/gi, "Act I"],
  [/Акт второй/gi, "Act II"],
  [/Акт третий/gi, "Act III"],
  [/Акт четвёртый/gi, "Act IV"],
  [/Акт пятый/gi, "Act V"],
  [/(^|[^А-Яа-яЁё])Акт\s+/gi, "$1Act "],
  [/(^|[^А-Яа-яЁё])карт\.\s*/gi, "$1Sc. "],
  [/(^|[^А-Яа-яЁё])действ\.\s*/gi, "$1Act "],
  [/(^|[^А-Яа-яЁё])явл\.\s*/gi, "$1Sc. "],
  [/(^|[^А-Яа-яЁё])кн\.\s*/gi, "$1Bk. "],
  [/(^|[^А-Яа-яЁё])ч\.\s*/gi, "$1Pt. "],
  [/(^|[^А-Яа-яЁё])гл\.\s*/gi, "$1Ch. "],
  [/(^|[^А-Яа-яЁё])глава\s+/gi, "$1Ch. "],
  [/(^|[^А-Яа-яЁё])стр\.\s*/gi, "$1p. "],
  [/(^|[\s(;])с\.\s*(\d)/g, "$1p. $2"],
];

export function localizeChapter(raw: unknown, lang: Lang): string {
  const s = String(raw || "").trim();
  if (lang !== "en" || !s) return s;
  let out = s;
  for (const [re, rep] of CHAPTER_RULES) out = out.replace(re, rep);
  out = out.replace(/\.$/, (m) => (/^Ch\.\s+[IVXLCDM0-9]+\.$/.test(out) ? "" : m));
  return out;
}
