"""Build the curated Child-Friendly Channel ('Patefona · Kids' / «Детская шкатулка», 0+).

Generates:
- `app/radio/data/catalog-kids.json`: strict positive curation gate (`rights_scope == "world"`, 100% instrumental,
  `42 <= dur <= 420`, `lra <= 11.5`, `cpm <= 120`, deduplicated per movement) admitting only gentle, bright,
  parent-approved children's & music-box repertoire (*Kinderszenen*, *Carnival of the Animals*, *Ma Mère l'Oye*,
  *The Fairy Queen* dances, *Water Music* chamber dances, *Songs Without Words*, *Four Seasons* pastoral movements,
  Bach *Cello Suite No. 1* / *Goldberg Aria* / major *WTC* preludes, marimba/bells/lullabies), with every `title`,
  `music`, `artist`, and `kids_display` human-normalized (zero `.ogg`/`.flac`/`.mp3`, zero `IMSLP`/`PMLP` codes,
  zero `ассоциация / association` tags, full CC attribution preserved).
- `app/radio/station-kids.json`: `-18.0 LUFS` gentle bus, soft sine-chime jingles `none.json`, quiet time bells,
  and 3 age-calibrated dayparts (`morning_tales` 07-13, `music_box` 13-20, `bedtime` 20-07).

As-run and seal: the kids schedule (`radio/data/schedule-kids`, built by the same `rotator/rotator.py`) follows the
same rules as EU and World. Playout logs `asrun-kids-{YYYY-MM-DD}.jsonl`; a day is sealed only once it has ended, and
the seal fails closed when the as-run starts after the day did (logger attached mid-day) instead of signing the tail.
A missing head is rebuilt from aircheck (`/radio-kids.mp3`) before sealing.
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

RADIO = Path(__file__).resolve().parent
CATALOG_IN = RADIO / "data/catalog.json"
CATALOG_OUT = RADIO / "data/catalog-kids.json"
STATION_OUT = RADIO / "station-kids.json"

AUDIO_EXT_RE = re.compile(r"\.(?:ogg|oga|flac|mp3|wav|opus|m4a)\s*$", re.I)
RAW_PREFIX_RE = re.compile(
    r"^(?:IMSLP\d+-PMLP\d+-|PMLP\d+-S\d+-\d+-|ICBSA\s+|\d{8}\s+|\d{1,2}\s+-\s+)",
    re.I,
)

# Strict positive repertoire patterns: a track passes ONLY if it matches a genuine children's / music-box / lullaby
# / luminous miniature work (never by broad composer surname alone).
KIDS_POSITIVE_RE = re.compile(
    r"("
    r"album\s+for\s+the\s+young|album\s+f[uü]r\s+die\s+jugend|детский\s+альбом|"
    r"kinderszenen|scenes\s+from\s+childhood|tr[aä]umerei|tale\s+of\s+distant\s+lands|"
    r"children'?s\s+corner|doctor\s+gradus|little\s+shepherd|snow\s+is\s+dancing|serenade\s+for\s+the\s+doll|"
    r"ma\s+m[eè]re\s+l'?oye|mother\s+goose|belle\s+au\s+bois\s+dormant|sleeping\s+beauty|спящая\s+красавица|"
    r"nutcracker|щелкунчик|sugar\s+plum|фея\s+драже|reed\s*flutes|waltz\s+of\s+the\s+flowers|вальс\s+цветов|"
    r"carnival\s+of\s+the\s+animals|карнавал\s+животных|\ble\s+cygne\b|\bthe\s+swan\b|\baquarium\b|\bvoli[eè]re\b|\bkangourous\b|\bfossiles\b|\bl'?[eé]l[eé]phant\b|"
    r"thefairyqueen.*(?:prelude|overture|aire|hornpipe|jig|fairiesdance|danceofthehaymakers|monkeysdance|symphonywhiletheswans)|"
    r"ballet\s+des\s+poussins|flight\s+of\s+the\s+bumblebee|\bbumblebee\b|l'?abeille|"
    r"wiegenlied|lullaby|berceuse|cradle\s+song|slumber|колыбельн|sing,\s*smile,\s*slumber|"
    r"music\s*box|musical\s+box|musical\s+snuffbox|табакерк|celesta|glockenspiel|"
    r"dream\s+flowers|melody\s+of\s+love|danube\s+waves\s+waltz|"
    r"clair\s+de\s+lune|r[eê]verie|arabesque|gymnop[eé]die|gnossienne|jeux\s+d'?eau|"
    r"tombeau\s+de\s+couperin.*(?:pr[eé]lude|forlane|menuet)|"
    r"barcarolle|sicilienne|siciliano|salut\s+d'?amour|souvenir.*m[eé]lodie|melody\s+in\s+f|humoresque|"
    r"songs?\s+without\s+words|lieder\s+ohne\s+worte|venetian\s+boat\s+song|spring\s+song|"
    r"water\s+music.*(?:menuet|minuet|bourr[eé]e|sarabande|alla\s+hornpipe|lentement|rigaudon)|"
    r"\bminuet\b|\bmenuet\b|\bmenuetto\b|\bgavotte\b|\bpastorale?\b|ranz\s+des\s+vaches|"
    r"\bnocturne\b|\bnotturno\b|\bconsolation\b|\bromance\b|\bserenade\b|"
    r"bwv\s*1007.*cellosuite1\s*0[156]|bwv\s*1007.*(?:pr[eé]lude|menuet|gigue)|"
    r"goldberg\s+variations.*(?:aria|variatio\s+[1-8]\b)|bwv\s*988.*(?:aria|variation\s+[1-8]\b)|"
    r"aria\s+variata|bvw?\s*989|"
    r"well[- ]tempered\s+clavier.*(?:\bprelude\b.*major|0[26]epre)|"
    r"brandenburg\s+concerto\s*6.*adagio|bwv\s*1055.*larghetto|bwv\s*972.*larghetto|"
    r"suite\s+vol\.?\s*1\s+no\.?\s*2\s+in\s+f\s+major.*(?:adagio|allegro)|concerto\s+for\s+organ.*largo\s+e\s+piano|"
    r"k\.?\s*545|k\.?\s*331|ah\s*vous\s*dirai|kleine\s+nachtmusik|grand\s+partita.*adagio|"
    r"hob\.?\s*xvi[:\s]*23\s*mvt\s*1|hob\.?\s*viie-1.*andante|hob\.?\s*i-104.*menuetto|"
    r"string\s+symphony\s+no\.?\s*1\s+in\s+c\s+major.*andante|"
    r"sonata\s+no\.?\s*13\s+in\s+a\s+major,\s*d\.?\s*664.*andante|sonata\s+no\.?\s*8\s+in\s+e[- ]flat\s+major.*menuetto|"
    r"four\s+seasons.*spring.*mvt\s*1|four\s+seasons.*autumn.*adagio|vivaldi\s+winter\s+mvt\s*2\s+largo|"
    r"concerto\s+for\s+oboe.*in\s+c\s+major.*andante|vivaldi.*cello\s+concerto\s+gmaj.*largo|"
    r"symphony\s+no\.?\s*3\s+in\s+d\s+major.*alla\s+tedesca|"
    r"chopin.*waltz.*in\s+(?:a-flat|g-flat|e-flat)\s+major|chopin.*mazurka\s+in\s+(?:b-flat|g)\s+major|souvenir\s+de\s+paganini|"
    r"o\s+mio\s+babbino\s+caro.*solo\s+orchestrale|rachmaninoff\s+preludia\s+a-dur|gershwin\s+prelude\s+no\s*2"
    r")",
    re.I,
)

# Strict hard exclusions: minor-key dramatic works, Zarathustra, Richard Strauss, fast/stormy movements, fugues,
# études, requiems, marches, brass bands, operas/vocals, wax cylinders, ragtime/fox-trots, scary/lament movements.
KIDS_HARD_BAN_RE = re.compile(
    r"("
    r"\bin\s+[a-g](?:#|-sharp|-flat|b|s|es)?\s*minor\b|\b[a-g]-moll\b|\bmoll\b|\bcmin\b|\bминор|\bmineur\b|"
    r"zarathustra|richard\s+strauss|sonate\s+op\s*5|"
    r"\bscherzo\b|allegro\s+vivace|molto\s+allegro|allegro\s+molto|allegro\s+assai|allegro\s+con\s+fuoco|"
    r"allegro\s+agitato|poco\s+agitato|un\s+poco\s+agitato|\bpresto\b|\bprestissimo\b|"
    r"\bfugato\b|\bfugue\b|\bfuga\b|\bfughetta\b|efuge|contrapunctus|art\s+of\s+fugue|kunst\s+der\s+fuge|"
    r"\btoccata\b|\b[eé]tudes?\b|етюд|\brequiem\b|dies\s+irae|\bmass\b|\bmesse\b|\bmissa\b|"
    r"funeral|fun[eè]bre|d[eé]funte|mortuis|lamento|totentanz|macabre|devil|mephisto|faust|hell|murder|"
    r"death|dead|grave|tragique|tragic|path[eé]tique|appassionata|erlk[oö]nig|doppelg[aä]nger|coriolan|egmont|"
    r"frightening|f[uü]rchtenmachen|samuel\s+goldenberg|vecchio\s+castello|limoges|gibet|gaspard|"
    r"walk[uü]re|valkyrie|g[oö]tterd[aä]mmerung|tristan|parsifal|salome|elektra|wagner|1812|"
    r"march(?:es|ing)?|marsch|marcia|marche|marşı|military|sousa|creatore|scots\s+guards|"
    r"navy\s+band|air\s+force|army|ceremonial\s+brass|national\s+guard|marine\s+band(?!.*(?:water\s+music|grand\s+partita))|"
    r"opera(?!.*solo\s+orchestrale)|recitative|soprano|tenor|baritone|bass\b|contralto|mezzo|"
    r"vocal|sung|sings|voice|chorus|choir|choral|collegium\s+vocale|cantata|oratorio|passion|motet|psalm|hymn|"
    r"ave\s+maria|stabat\s+mater|te\s+deum|messiah|magnificat|credo|gloria|religioso|morceaux\s+religieux|"
    r"\blied\b|\blieder\b(?!\s+ohne\s+worte)|\bchanson\b|canzona|mr\.|mrs\.|miss\b|mme\.?|madame|monsieur|signor|herr|frau|"
    r"caruso|mccormack|chaliapin|шаляпин|galli-curci|melba|tetrazzini|gigli|schipa|ponselle|farrar|alma\s+gluck|"
    r"homer|schumann-heink|ruffo|amato|journet|de\s+luca|alda|martinelli|bonci|clement|werrenrath|crooks|"
    r"chamlee|graveure|radford|melodists|male\s+quartet|criterion|homestead|hempel|anderson|korsoff|moreschi|"
    r"golliwog\w*|bacchanale|fox\s*trot|foxtrot|\brag\b|ragtime|blues|jazz|cabaret|stomp|shimmy|one-step|two-step|tango|habanera|"
    r"drinking|kreutzer|part\s+i\b|part\s+ii\b|tarantell|caprice|moto\s+perpetuo|rhapsody|"
    r"nellie\s+kelly|ben\s+bolt|you\s+remind\s+me|cow\s+bells|chinese\s+lullaby|l'eclair|poppies|pierrot|madone|"
    r"\bdemo\b|performed\s+by\s+the\s+composer|wax\s+cylinder|edison|wikicast|wikichat"
    r")",
    re.I,
)

SONG_VOCAL_RE = re.compile(r"\b(songs?|singing|singer|duet|quartette)\b", re.I)
SONG_INSTR_OK_RE = re.compile(
    r"songs?\s+without\s+words|lieder\s+ohne\s+worte|venetian\s+boat\s+song|spring\s+song|"
    r"spinning\s+song|cradle\s+song|slumber\s+song",
    re.I,
)

SLEEP_SAFE_RE = re.compile(
    r"\b("
    r"lullaby|berceuse|wiegenlied|cradle|slumber|sing,\s*smile,\s*slumber|child\s+falling\s+asleep|"
    r"dreaming|tr[aä]umerei|at\s+the\s+fireside|of\s+foreign\s+lands|tale\s+of\s+distant\s+lands|"
    r"belle\s+au\s+bois\s+dormant|aquarium|le\s+cygne|the\s+swan|symphonywhiletheswans|"
    r"nocturne|notturno|clair\s+de\s+lune|r[eê]verie|arabesque|gymnop\w*|gnossienne|"
    r"barcarolle|sicilienne|siciliano|salut\s+d'?amour|m[eé]lodie|melody\s+of\s+love|dream\s+flowers|"
    r"adagio|largo|larghetto|lento|lentement|andante|andantino|sarabande|pastorale|ranz\s+des\s+vaches|"
    r"goldberg.*aria|prelude\s+no\.\s*1\s+in\s+c\s+major|prelude\s+in\s+c\s+major|venetian\s+boat|"
    r"o\s+mio\s+babbino|gershwin\s+prelude\s+no\s*2"
    r")\b",
    re.I,
)

SLEEP_FAST_RE = re.compile(
    r"\b(allegro|vivace|bumblebee|abeille|galop|polka|hornpipe|rigaudon|jig|gigue|bourr[eé]e|"
    r"fossiles|kangourous|final|hobbyhorse|important\s+event|curious\s+story|happiness|"
    r"souvenir\s+de\s+paganini|alla\s+tedesca|forlane)\b",
    re.I,
)

# Explicit curated title overrides for filenames with shorthand codes (IMSLP, Esmuc, WTC codes, lowercase, etc.)
EXACT_TITLE_MAP: dict[str, tuple[str, str]] = {
    "c4f630a860a": ("J. S. Bach — Cello Suite No. 1 in G major, BWV 1007: I. Prélude", "Darrell Jacobi (cello)"),
    "c9080bd815d": ("J. S. Bach — Cello Suite No. 1 in G major, BWV 1007: V. Menuet I & II", "Darrell Jacobi (cello)"),
    "c06de0df0fc": ("J. S. Bach — Cello Suite No. 1 in G major, BWV 1007: VI. Gigue", "Darrell Jacobi (cello)"),
    "c14b96d0c21": ("J. S. Bach — The Well-Tempered Clavier, Book I: Prelude No. 1 in C major, BWV 846", "Martha Goldstein (harpsichord), Pandora Music / Al Goldstein collection"),
    "cdab3e77ed9": ("J. S. Bach — The Well-Tempered Clavier, Book I: Prelude No. 5 in D major, BWV 850", "Martha Goldstein (harpsichord), Pandora Music / Al Goldstein collection"),
    "c28f768315b": ("Henry Purcell — The Fairy Queen, Z. 629: Act I Overture", "ESMUC Baroque Ensemble"),
    "c3e5d439d6c": ("Henry Purcell — The Fairy Queen, Z. 629: Act I Jig", "ESMUC Baroque Ensemble"),
    "c7f146f6c47": ("Henry Purcell — The Fairy Queen, Z. 629: Second Music — Aire", "ESMUC Baroque Ensemble"),
    "c084a9c0434": ("Henry Purcell — The Fairy Queen, Z. 629: Act II Prelude", "ESMUC Baroque Ensemble"),
    "c2a5ef9aecb": ("Henry Purcell — The Fairy Queen, Z. 629: Act II Fairies' Dance", "ESMUC Baroque Ensemble"),
    "c5cbd5067b7": ("Henry Purcell — The Fairy Queen, Z. 629: Act II Dance of the Followers of the Night", "ESMUC Baroque Ensemble"),
    "c4b223a6589": ("Henry Purcell — The Fairy Queen, Z. 629: Act III Hornpipe", "ESMUC Baroque Ensemble"),
    "c89ee867b1d": ("Henry Purcell — The Fairy Queen, Z. 629: Act III Symphony While the Swans Come Forward", "ESMUC Baroque Ensemble"),
    "c9350306d74": ("Henry Purcell — The Fairy Queen, Z. 629: Act III Dance of the Haymakers", "ESMUC Baroque Ensemble"),
    "ca9896fbc88": ("Henry Purcell — The Fairy Queen, Z. 629: Act V Prelude", "ESMUC Baroque Ensemble"),
    "c144e78d0dc": ("Henry Purcell — The Fairy Queen, Z. 629: Act V Monkeys' Dance", "ESMUC Baroque Ensemble"),
    "c14c9ac67f4": ("Maurice Ravel — Ma Mère l'Oye: I. Pavane de la Belle au bois dormant", "Duo Campion-Vachon (piano)"),
    "c562d107386": ("Robert Schumann — Kinderszenen, Op. 15: I. Of Foreign Lands and Peoples", "Musopen (piano)"),
    "c5a37f075b7": ("Robert Schumann — Kinderszenen, Op. 15: I. Von fremden Ländern und Menschen", "Leonard Vertighel (piano)"),
    "cc23b5ca34a": ("Robert Schumann — Kinderszenen, Op. 15: II. A Curious Story", "Musopen (piano)"),
    "ce23f17ea88": ("Robert Schumann — Kinderszenen, Op. 15: V. Happiness", "Musopen (piano)"),
    "cfce2536b4a": ("Robert Schumann — Kinderszenen, Op. 15: VI. An Important Event", "Musopen (piano)"),
    "cc0b316fd57": ("Robert Schumann — Kinderszenen, Op. 15: VII. Dreaming (Träumerei)", "Musopen (piano)"),
    "c72ae95c359": ("Robert Schumann — Kinderszenen, Op. 15: VIII. At the Fireside", "Musopen (piano)"),
    "c21e5c126c2": ("Robert Schumann — Kinderszenen, Op. 15: IX. Knight of the Hobbyhorse", "Musopen (piano)"),
    "c87fce562b8": ("Robert Schumann — Kinderszenen, Op. 15: XII. Child Falling Asleep", "Musopen (piano)"),
    "c33ebe06c67": ("Robert Schumann — Kinderszenen, Op. 15: A Tale of Distant Lands", "Musopen (piano)"),
    "c73d54acdc5": ("Modest Mussorgsky — Pictures at an Exhibition: V. Ballet of the Unhatched Chicks", "Musopen (piano)"),
    "cfc6028b39c": ("Pyotr Ilyich Tchaikovsky — Souvenir d'un lieu cher, Op. 42: III. Mélodie", "Leopold Auer (violin)"),
    "c53b12d5cba": ("J. S. Bach — Harpsichord Concerto in E major, BWV 1053: II. Siciliano", "Advent Chamber Orchestra, Matthew Ganong (harpsichord)"),
    "ca52d8153a4": ("George Frideric Handel — Organ Concerto in B-flat major, Op. 7 No. 1: III. Largo e piano", "Advent Chamber Orchestra, David Schrader (organ)"),
    "cac090b5d24": ("Maurice Ravel — Jeux d'eau, M. 30", "Anna Sutyagina (piano)"),
    "cb93b2ff53b": ("Maurice Ravel — Jeux d'eau, M. 30", "Bernd Krueger (piano)"),
    "c0696e4f349": ("George Frideric Handel — Water Music: Menuet I & II", "Chamber Orchestra"),
    "c54e71f20f7": ("George Frideric Handel — Water Music: Bourrée", "Chamber Orchestra"),
    "c74970b7ada": ("George Frideric Handel — Water Music: Sarabande", "Chamber Orchestra"),
    "c76b2044f1e": ("George Frideric Handel — Water Music: Alla Hornpipe", "Chamber Orchestra"),
    "c78f51b24d0": ("George Frideric Handel — Water Music: Minuet", "Chamber Orchestra"),
    "ce941044155": ("George Frideric Handel — Water Music: Lentement", "Chamber Orchestra"),
    "cfcc2797162": ("George Frideric Handel — Water Music: Rigaudon I & II", "Chamber Orchestra"),
    "c37519ce603": ("Wolfgang Amadeus Mozart — Serenade No. 10 in B-flat major, K. 361: III. Adagio", "Wind Ensemble"),
    "c4bcccb630f": ("Pyotr Ilyich Tchaikovsky — Symphony No. 3 in D major, Op. 29: II. Alla Tedesca", "European Archive Orchestra"),
    "cf73c0b8264": ("Antonio Vivaldi — The Four Seasons, Winter, Op. 8 No. 4: II. Largo", "John Harrison (violin)"),
    "c98a2e063a4": ("Antonio Vivaldi — The Four Seasons, Spring, Op. 8 No. 1: I. Allegro", "John Harrison (violin)"),
    "cc85870f232": ("Antonio Vivaldi — The Four Seasons, Autumn, Op. 8 No. 3: II. Adagio molto", "John Harrison (violin)"),
    "c011ac5c647": ("Joseph Haydn — Piano Sonata in F major, Hob. XVI:23: I. Moderato", "Ivan Ilić (piano)"),
    "c081f080731": ("Nikolai Rimsky-Korsakov — Flight of the Bumblebee", "Orchestra"),
    "cfa093a13ab": ("Nikolai Rimsky-Korsakov — Flight of the Bumblebee (Two Pianos)", "Neal & Nancy O'Doan (pianos)"),
    "c8f8b375e27": ("François Schubert — L'Abeille (The Bee), Op. 13 No. 9", "Advent Chamber Orchestra, arr. Roxana P. Goldstein"),
    "cd394c1bc89": ("Claude Debussy — Deuxième Arabesque, L. 66 No. 2", "Jason M. C. Han (piano)"),
    "cd5ce7a195f": ("Giacomo Puccini — O mio babbino caro (Orchestral Arrangement)", "Orchestra"),
    "cd8d09a3a48": ("Gioachino Rossini — William Tell: Ranz des Vaches (Pastorale)", "Kevin MacLeod"),
    "c81f6894e6e": ("Sergei Rachmaninoff — Prelude in A major, Op. 32 No. 9", "A1 (piano)"),
    "c8389cd0219": ("Frédéric Chopin — Mazurka in B-flat major, Op. 17 No. 1", "Musopen (piano)"),
    "cfff2018beb": ("George Gershwin — Prelude No. 2 (Blue Lullaby)", "Brian E. Young (piano)"),
    "c6d7c7a3533": ("Carl Ditters von Dittersdorf — Ovid Symphony No. 1: Menuet con Garbo", "Porticodoro / SmartCGArt Media Productions"),
    "g4cbdf1e1b2": ("Hans Engelmann — Melody of Love (Orchestra Bells)", "George Hamilton Green (1925)"),
    "g02759afe84": ("Siegfried Translateur — Dream Flowers Waltz", "Imperial Marimba Band (1923)"),
    "gacd734bdf5": ("Iosif Ivanovici — Waves of the Danube Waltz", "Argentine Marimba Band (1923)"),
    "g0c8b65f1ed": ("Ludwig van Beethoven — Minuet in G & François-Joseph Gossec — Gavotte in D", "Efrem Zimbalist & Sam Chotzinoff (1915)"),
    "g9b0ef56f93": ("Edward Elgar — Salut d'Amour, Op. 12", "Gennett Trio (1918)"),
    "g86acc6ec3c": ("Charles Gounod — Sing, Smile, Slumber (Serenade)", "Belvidere Trio (1919)"),
    "ga5b27e9efb": ("Frédéric Chopin — Nocturne in D-flat major, Op. 27 No. 2", "Frank La Forge (1911)"),
    "g2b66eed0b0": ("Frédéric Chopin — Nocturne in E-flat major, Op. 9 No. 2", "Hans Kronold, cello (1913)"),
    "gb6e5dff299": ("Jacques Offenbach — Minuetto and Barcarolle", "Henri's Orchestra (1921)"),
    "gccfaabd367": ("Moritz Moszkowski — Serenade, Op. 15 & Frédéric Chopin — Waltz", "Paul Henneberg, flute (1916)"),
    "ge593d52019": ("Jacques Offenbach — Barcarolle (The Tales of Hoffmann)", "Cherniavsky Trio (1918)"),
    "gf74a7e72b1": ("Wolfgang Amadeus Mozart — String Quartet in E-flat major, K. 428: III. Menuetto", "Mischa Elman String Quartet (1918)"),
}


def load_clicks(radio_dir: Path = RADIO) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for name in ("restored/clicks.json", "restored/clicks-shellac78.json"):
        p = radio_dir / name
        if p.is_file():
            d = json.loads(p.read_text())
            out.update(d.get("files", d))
    return out


def clean_artist_name(raw_artist: str, raw_title: str = "") -> str:
    """Normalize Wikimedia / archive performer credits into a single clean human line."""
    s = html.unescape(str(raw_artist or "")).replace("\r", " ").replace("\n", "; ")
    s = re.sub(r"\s+", " ", s).strip()
    if "see musopen" in s.lower() or "unknown author" in s.lower():
        s = ""
    # Extract performer when string has "Composer: ...; Performer/Performance: ..."
    m_perf = re.search(r"(?:performers?|performed by|performance|musicians?|play by|pianists?)\s*[:\-]?\s*([^;]+)", s, re.I)
    if m_perf:
        s = m_perf.group(1).strip()
    s = re.sub(r"^(?:the\s+)?", "", s, flags=re.I) if s.lower().startswith("the advent") else s
    s = re.sub(r"\(\d{4}\s*[–\-]\s*\d{4}(?:,\s*composer)?\)", "", s)
    s = re.sub(r"\(interpretation\)", "", s, flags=re.I)
    s = re.sub(r"\s*;\s*", ", ", s).strip(" ,;-")
    if s in ("CMV", "Pracchia-78", "Bdegazio"):
        s = ""
    if s and s.isupper() and len(s) > 3:
        s = s.title()
    if not s and "chamber orchestra - united states marine band" in raw_title.lower():
        s = "Chamber Orchestra"
    return s[:90].strip()


def extract_credit_licensor(v: dict) -> str:
    """Extract real CC BY / CC BY-SA licensor from `credit` when `artist` only repeats the composer."""
    cred = html.unescape(str(v.get("credit") or "")).replace("\n", " ").strip()
    clow = cred.lower()
    if "al goldstein" in clow or "pandora music" in clow:
        return "Pandora Music / Al Goldstein collection"
    if "musopen" in clow:
        return "Musopen"
    if "esmuc" in clow or "catalunya" in clow:
        return "Escola Superior de Música de Catalunya (ESMUC)"
    if cred and clow not in ("own work", "by uploader") and not clow.startswith(("http://", "https://", "youtube:")):
        return re.sub(r"\s+", " ", cred)[:80].strip()
    return ""


def clean_human_title(vid: str, v: dict) -> tuple[str, str]:
    """Return `(clean_title, clean_performer)` with zero file extensions, IMSLP/PMLP codes, or raw handles."""
    if vid in EXACT_TITLE_MAP:
        return EXACT_TITLE_MAP[vid]

    raw = html.unescape(str(v.get("title") or v.get("music") or vid)).strip()
    t = AUDIO_EXT_RE.sub("", raw)
    t = RAW_PREFIX_RE.sub("", t)
    t = t.replace("_", " ")
    t = re.sub(r"\s+", " ", t).strip()

    performer = clean_artist_name(v.get("artist") or "", raw)

    # Clean Open Goldberg Variations filenames into uniform editorial titles
    m_gold = re.search(
        r"Goldberg Variations(?:,?\s*BWV\s*988)?(?:\s*\(Piano\))?\s*[-–]?\s*(\d{2})[.\s]+(Aria|Variatio[^\(\)]*|Variation[^\(\)]*)",
        t,
        re.I,
    )
    if m_gold:
        num = int(m_gold.group(1))
        part = m_gold.group(2).strip().rstrip(".")
        m_p = re.search(r"\(([^)]+)\)\s*$", t)
        if m_p and not performer:
            performer = m_p.group(1).strip()
        if "kimiko ishizaka" in raw.lower() or "open goldberg" in str(v.get("credit") or "").lower():
            performer = "Kimiko Ishizaka (piano)"
        elif "shelley katz" in raw.lower():
            performer = "Shelley Katz (piano)"
        label = "Aria" if num == 1 or part.lower().startswith("aria") else part
        return f"J. S. Bach — Goldberg Variations, BWV 988: {label}", performer

    # Clean Kimiko Ishizaka Well-Tempered Clavier filenames
    m_wtc = re.search(r"Well-Tempered Clavier,\s*Book\s*1\s*-\s*\d+\s*(Prelude No\.\s*\d+\s*in\s*[^,]+,\s*BWV\s*\d+)", t, re.I)
    if m_wtc:
        return f"J. S. Bach — The Well-Tempered Clavier, Book I: {m_wtc.group(1)}", "Kimiko Ishizaka (piano)"

    # Clean Saint-Saëns Carnival of the Animals (preserve Pandora Music / Al Goldstein collection CC BY-SA 2.0 licensor)
    m_carn = re.search(r"Carnival of the Animals\s*-\s*\d+\s+(.+)$", t, re.I)
    if m_carn:
        perf_c = performer if (performer and "saint-sa" not in performer.lower()) else extract_credit_licensor(v)
        return f"Camille Saint-Saëns — Le Carnaval des animaux: {m_carn.group(1).strip()}", (perf_c or "Pandora Music / Al Goldstein collection")

    # Clean Mendelssohn Songs Without Words ("Performer - Mendelssohn's Songs Without Words, ...")
    m_mww = re.match(r"^([^-]+?)\s*-\s*Mendelssohn'?s\s+(Songs Without Words.+)$", t, re.I)
    if m_mww:
        perf = m_mww.group(1).strip()
        work = m_mww.group(2).strip()
        return f"Felix Mendelssohn — {work}", (performer or perf)

    # Clean "Performer - Composer's Work" patterns (New York Classical Players, Paul De Bra, etc.)
    m_poss = re.match(r"^([^-]+?)\s*-\s*(Haydn|Mozart|Mendelssohn|Ravel)'?s\s+(.+)$", t, re.I)
    if m_poss:
        perf, comp, work = m_poss.group(1).strip(), m_poss.group(2).strip(), m_poss.group(3).strip()
        comp_full = {
            "haydn": "Joseph Haydn",
            "mozart": "Wolfgang Amadeus Mozart",
            "mendelssohn": "Felix Mendelssohn",
            "ravel": "Maurice Ravel",
        }.get(comp.lower(), comp)
        work = re.sub(r"\s*-\s*Chamber Orchestra\s*-\s*United States Marine Band$", "", work, flags=re.I)
        return f"{comp_full} — {work}", (performer or perf)

    # Clean Handel's Water Music
    m_wm = re.match(r"^Handel'?s\s+Water Music\s*-\s*(.+?)\s*-\s*Chamber Orchestra.*$", t, re.I)
    if m_wm:
        return f"George Frideric Handel — Water Music: {m_wm.group(1).strip()}", "Chamber Orchestra"

    # Clean Ravel Le Tombeau de Couperin ("Maurice Ravel - Performer - Le Tombeau...")
    m_rav = re.match(r"^Maurice Ravel\s*-\s*([^-]+?)\s*-\s*(Le Tombeau de Couperin.+)$", t, re.I)
    if m_rav:
        work = re.sub(r"\s*\(live\)\s*$", "", m_rav.group(2).strip(), flags=re.I)
        return f"Maurice Ravel — {work}", f"{m_rav.group(1).strip()} (piano)"

    # Clean Brendan Kinsella Bach Aria Variata ("Brendan Kinsella - 02 - Bach - Aria Variata BVW 989 - Variation No 2")
    m_av = re.match(r"^Brendan Kinsella\s*-\s*\d+\s*-\s*Bach\s*-\s*Aria Variata\s*B[VW]{2}\s*989\s*-?\s*(.+)$", t, re.I)
    if m_av:
        var = re.sub(r"no\s*(\d+)", r"No. \1", m_av.group(1).strip(), flags=re.I)
        return f"J. S. Bach — Aria Variata, BWV 989: {var}", "Brendan Kinsella (piano)"

    # Clean trailing "- Chamber Orchestra - United States Marine Band"
    t = re.sub(r"\s*-\s*United States Marine Band$", "", t, flags=re.I)
    t = re.sub(r"\s*-\s*Chamber Orchestra$", "", t, flags=re.I)

    # Extract trailing "(Performer)" when performer is just the composer name
    m_trail_p = re.match(r"^(.+?)\s*\((Paul Pitman|Olga Gurevich|Edward Neeman|Luke Faulkner)\)\s*$", t)
    if m_trail_p:
        t = m_trail_p.group(1).strip()
        performer = f"{m_trail_p.group(2)} (piano)"

    # Normalize composer prefix separator " - " -> " — " on the first split
    if " — " not in t and " - " in t:
        left, right = t.split(" - ", 1)
        left_s = left.strip()
        if left_s.lower() in {"bach", "j.s.bach", "j.s. bach", "johann sebastian bach"}:
            left_s = "J. S. Bach"
        elif left_s.lower() in {"handel", "georg friedrich händel"}:
            left_s = "George Frideric Handel"
        elif left_s.lower() in {"vivaldi", "antonio vivaldi"}:
            left_s = "Antonio Vivaldi"
        elif left_s.lower() in {"chopin", "frederic chopin", "frédéric chopin"}:
            left_s = "Frédéric Chopin"
        elif left_s.lower() in {"schubert", "franz schubert"}:
            left_s = "Franz Schubert"
        elif left_s.lower() in {"mozart", "mozart's"}:
            left_s = "Wolfgang Amadeus Mozart"
        t = f"{left_s} — {right.strip()}"

    t = t.replace("Gmaj", "in G major").replace("Emaj", "in E major").replace("Dmaj", "in D major")
    t = re.sub(r"\s+", " ", t).strip()
    if performer and performer.lower() in t.lower():
        # Avoid repeating composer if artist field only held the composer name
        if any(c in performer.lower() for c in ("bach", "chopin", "schubert", "vivaldi", "handel", "saint-sa", "debussy", "mozart")):
            if not any(i in performer.lower() for i in ("orchestra", "quartet", "trio", "ishizaka", "gurevich", "pitman", "krueger")):
                performer = ""
    if not performer and str(v.get("licence") or "").upper().startswith("CC BY"):
        performer = extract_credit_licensor(v)
    return t, performer


def format_kids_display(clean_title: str, clean_performer: str, licence: str | None) -> str:
    """Format clean human string for `nowplaying-kids.json` and ICY stream metadata (with CC attribution)."""
    lic = (licence or "Public domain").strip()
    parts = [clean_title]
    if clean_performer and clean_performer.lower() not in clean_title.lower():
        parts.append(clean_performer)
    if lic and lic.lower() not in ("public domain", "pdm"):
        parts.append(lic)
    return " · ".join(parts)[:240]


def canonical_work_key(clean_title: str) -> str:
    """Deduplicate identical movements uploaded in multiple codecs (.ogg / .flac / .mp3)."""
    s = clean_title.lower()
    m_g = re.search(r"goldberg variations.*:\s*(aria|variatio\w*\s*\d+|variation\s*\d+)", s)
    if m_g:
        num = re.search(r"\d+", m_g.group(1))
        return f"bach:goldberg:{num.group(0) if num else 'aria'}"
    m_mww = re.search(r"songs without words.*mwv\s*u\s*(\d+)", s)
    if m_mww:
        return f"mendelssohn:mww:{m_mww.group(1)}"
    m_k = re.search(r"kinderszenen.*:\s*([ivx]+\.)", s)
    if m_k:
        return f"schumann:kinderszenen:{m_k.group(1)}"
    m_wtc = re.search(r"well-tempered clavier.*bwv\s*(\d+)", s)
    if m_wtc:
        return f"bach:wtc_pre:{m_wtc.group(1)}"
    return re.sub(r"[^a-z0-9]+", "", s)[:60]


def classify_kids_track(vid: str, v: dict, scenes: list[dict], cpm: float = 0.0) -> tuple[bool, bool]:
    """Return `(is_kids_day_safe, is_kids_sleep_safe)` under strict positive children's curation gate."""
    if not v.get("playable", True):
        return False, False
    if v.get("rights_scope") != "world":
        return False, False
    dur = int(v.get("dur") or 0)
    if not (42 <= dur <= 420):
        return False, False
    lra = float(v["lra"]) if v.get("lra") is not None else 10.0
    max_cpm = 88.0 if vid.startswith("g") else 120.0
    if lra > 11.5 or cpm > max_cpm:
        return False, False

    genre_low = (v.get("genre") or "").lower()
    if any(
        bad in genre_low
        for bad in ("vocal", "opera", "spoken", "popular", "jazz", "blues", "march", "sacred", "patriotic", "comedy", "fox-trot", "gospel", "spiritual", "hawaiian")
    ):
        return False, False

    # Curated 78 RPM archive items pass only when explicitly listed in EXACT_TITLE_MAP (hand-audited clean instrumental sides)
    if vid.startswith("g") and vid not in EXACT_TITLE_MAP:
        return False, False

    sc_txt = " ".join(str(s.get("music") or "") for s in scenes)
    txt = f"{v.get('title') or ''} {v.get('music') or ''} {v.get('artist') or ''} {v.get('credit') or ''} {v.get('genre') or ''} {sc_txt}"
    txt_norm = SONG_INSTR_OK_RE.sub("instrumental_piece", txt)
    if vid in {"c0696e4f349", "c54e71f20f7", "c74970b7ada", "c76b2044f1e", "c78f51b24d0", "ce941044155", "cfcc2797162", "c37519ce603"}:
        txt_norm = re.sub(r"united\s+states\s+marine\s+band", "chamber_orchestra", txt_norm, flags=re.I)

    if vid not in EXACT_TITLE_MAP and not KIDS_POSITIVE_RE.search(txt):
        return False, False
    if KIDS_HARD_BAN_RE.search(txt_norm) or SONG_VOCAL_RE.search(txt_norm):
        return False, False

    clean_title, _ = clean_human_title(vid, v)
    check_sleep_txt = f"{clean_title} {txt_norm}"
    is_sleep = (
        bool(SLEEP_SAFE_RE.search(check_sleep_txt))
        and not bool(SLEEP_FAST_RE.search(check_sleep_txt))
        and lra <= 11.2
    )
    return True, is_sleep


def build_kids_catalog(cat: dict, clicks: dict[str, dict]) -> dict:
    scenes_by_vid: dict[str, list[dict]] = {}
    for s in cat.get("scenes", []):
        if s.get("vid"):
            scenes_by_vid.setdefault(s["vid"], []).append(s)

    # Prefer lossless/clean OGG/FLAC over duplicate MP3 encodings of the same movement
    def rank_vid(item: tuple[str, dict]) -> tuple[int, float, str]:
        vid, v = item
        raw_t = str(v.get("title") or "").lower()
        ext_rank = 0 if raw_t.endswith((".flac", ".ogg", ".oga", ".opus")) else 1
        in_map = 0 if vid in EXACT_TITLE_MAP else 1
        cpm = float((clicks.get(vid) or {}).get("cpm", 0.0))
        return (in_map, ext_rank, cpm, vid)

    seen_works: set[str] = set()
    day_ids: list[str] = []
    sleep_ids: list[str] = []
    videos_out: dict[str, dict] = {}
    scenes_out: list[dict] = []

    for vid, v in sorted(cat["videos"].items(), key=rank_vid):
        cpm = float((clicks.get(vid) or {}).get("cpm", 0.0))
        sc_list = scenes_by_vid.get(vid, [])
        ok_day, ok_sleep = classify_kids_track(vid, v, sc_list, cpm)
        if not ok_day:
            continue

        clean_title, clean_perf = clean_human_title(vid, v)
        wkey = canonical_work_key(clean_title)
        if wkey in seen_works:
            continue
        seen_works.add(wkey)

        v_clean = dict(v)
        v_clean.pop("title_suffix", None)
        v_clean["association"] = False
        v_clean["title"] = clean_title
        v_clean["music"] = clean_title
        v_clean["artist"] = clean_perf or (clean_title.split(" — ", 1)[0] if " — " in clean_title else "Instrumental")
        v_clean["kids_display"] = format_kids_display(clean_title, clean_perf, v.get("licence"))
        videos_out[vid] = v_clean
        day_ids.append(vid)
        if ok_sleep:
            sleep_ids.append(vid)

        composer_name = clean_title.split(" — ", 1)[0] if " — " in clean_title else v_clean["artist"]
        scenes_out.append({
            "id": 900000 + len(scenes_out),
            "vid": vid,
            "book": clean_perf or composer_name,
            "author": composer_name[:40],
            "music": clean_title,
        })

    day_ids.sort()
    sleep_ids.sort()
    scenes_out.sort(key=lambda s: s["vid"])

    return {
        "schema": cat.get("schema", "readaudiotistia.catalog/1"),
        "station_mode": "kids",
        "playlists": [
            {"key": "KIDS-DAY", "title": "Детская шкатулка · день", "ids": day_ids},
            {"key": "KIDS-SLEEP", "title": "Детская шкатулка · колыбельная", "ids": sleep_ids},
        ],
        "scenes": scenes_out,
        "videos": videos_out,
    }


def build_kids_station() -> dict:
    return {
        "station": "readaudiotistia-radio-kids",
        "tz": "Europe/Moscow",
        "epoch": "2026-11-29",
        "jingles": "none.json",  # soft built-in two-tone sine chime only; zero adult voice/literary liners
        "rules": {
            "video_rest_min": 120,
            "book_rest_slots": 1,
            "author_rest_slots": 1,
            "lost_rest_min": 1440,
            "jingle_rest_min": 30,
            "min_track_s": 42,
            "max_track_s": 420,
            "lost_dur_s": 0,
            "top_of_hour": True,
            "imaging_gap_s": 900,
            "imaging_min_gap_s": 480,
        },
        "clocks": {
            "kids_day": ["station_id", "music", "music", "music", "music", "sweeper", "music", "music", "music"],
            "kids_night": ["station_id", "music", "music", "music", "music", "music", "music"],
        },
        "programs": {
            "morning_tales": {
                "name": {"ru": "Утренняя сказка", "en": "Morning Playroom"},
                "pools": ["KIDS-DAY"],
                "clock": "kids_day",
                "max_track_s": 360,
            },
            "music_box": {
                "name": {"ru": "Музыкальная шкатулка", "en": "Music Box"},
                "pools": ["KIDS-DAY"],
                "clock": "kids_day",
                "max_track_s": 420,
            },
            "bedtime": {
                "name": {"ru": "Колыбельная", "en": "Bedtime Lullabies"},
                "pools": ["KIDS-SLEEP"],
                "clock": "kids_night",
                "night_guard": "anti_jolt",
                "max_track_s": 420,
            },
        },
        "grid": [
            {"days": "*", "from": "00:00", "to": "07:00", "program": "bedtime"},
            {"days": "*", "from": "07:00", "to": "13:00", "program": "morning_tales"},
            {"days": "*", "from": "13:00", "to": "20:00", "program": "music_box"},
            {"days": "*", "from": "20:00", "to": "24:00", "program": "bedtime"},
        ],
        "dsp": {
            "target_lufs": -18.0,
            "max_limit_db": 2.0,
        },
        "xfade": {
            "music_music": 2.0,
            "music_jingle": 1.0,
            "jingle_music": 0.8,
            "jingle_jingle": 0.6,
            "music_tick": 1.5,
            "default": 0.6,
            "curve": "qsin",
            "outro": True,
        },
        "time_marks": {
            "every_s": 1800,
            "manifest": "jingles/time/time.json",
            "gaps": [1.5, 3, 6, 12],
            "min_left_s": 150,
            "late_s": 2,
            "lu": {
                "time_hour": -6,
                "time_half": -10,
                "time_tick": -17,
                "time_tick_hour": -17,
            },
        },
    }


def main() -> None:
    cat = json.loads(CATALOG_IN.read_text())
    clicks = load_clicks()
    kcat = build_kids_catalog(cat, clicks)
    kst = build_kids_station()
    CATALOG_OUT.write_text(json.dumps(kcat, ensure_ascii=False, indent=1) + "\n")
    STATION_OUT.write_text(json.dumps(kst, ensure_ascii=False, indent=1) + "\n")
    day_ids = kcat["playlists"][0]["ids"]
    slp_ids = kcat["playlists"][1]["ids"]
    day_h = sum(kcat["videos"][i]["dur"] for i in day_ids) / 3600
    slp_h = sum(kcat["videos"][i]["dur"] for i in slp_ids) / 3600
    print(f"kids catalog: {len(day_ids)} day tracks ({day_h:.2f} h), {len(slp_ids)} bedtime tracks ({slp_h:.2f} h)")


if __name__ == "__main__":
    main()
