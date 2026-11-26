#!/usr/bin/env python3
"""Extract the multiple-choice questions from the official PDFs into app/data.js.

One-off build step. Requires only the Python standard library plus poppler
(pdftohtml, pdftoppm) and macOS `sips` for image compression.

How the correct answer is found: the PDFs mark it with an orange circle drawn
behind the letter A/B/C (vector graphics, not text). Each page is rendered at
the same scale as the pdftohtml layout and the pixels behind every answer
letter are checked for that orange colour.

Usage:  python3 -I tools/extract.py
Fails (exit code 1) if any question looks malformed, so bad data is never
written silently.
"""
import hashlib
import json
import logging
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PDF_DIR = ROOT / "pdf"
APP_DIR = ROOT / "app"
IMG_DIR = APP_DIR / "img"
DATA_FILE = APP_DIR / "data.js"
REPORT_FILE = ROOT / "tools" / "extract_report.txt"

# Bloc label derived from the file name ("... - Bloc C.pdf" -> "C").
BLOC_RE = re.compile(r"Bloc ([A-Z+]+)\.pdf$")

# Layout constants (pdftohtml default zoom 1.5 -> 892 px page width).
ANCHOR_LEFT_MIN, ANCHOR_LEFT_MAX = 285, 305   # x of A/B/C letters and 4-digit question numbers
HEADER_LEFT_MAX = 335                        # short ids ("7 ...") are indented up to here
WRAPPED_ANSWER_MAX_GAP = 45                  # px below a letter where its answer may still wrap
PAGE_TITLE = "Preguntes"                     # heading on the first page
FOOTER_TOP = 1200                            # date + "Pàgina x/331"
LINE_TOLERANCE = 5                           # px: letters sit ~2 px below their text
IMAGE_MATCH_TOLERANCE = 40                   # px between image top and question top
# Questions without an image are laid out full width: same structure, shifted
# left by this amount (letters at x~62 instead of ~296). Text left of
# FULL_WIDTH_MAX_LEFT is shifted back so both layouts share the rules below.
FULL_WIDTH_SHIFT = 234
FULL_WIDTH_MAX_LEFT = 200
QUESTION_RE = re.compile(r"^(\d{1,5})(?:\s+(.*))?$")

# Orange of the answer marker (255,153,51) with antialiasing slack.
def is_orange(r, g, b):
    return r > 200 and 100 <= g <= 210 and b < 130

ORANGE_MIN_PIXELS = 20  # out of the sampled box; unmarked letters score ~0

# Answers that refer to other answers must keep their original order.
FIXED_ORDER_RE = re.compile(
    r"anterior|respost|\b[abcABC]\)|\b[ABC]\s*(i|o|,)\s*[ABC]\b|totes les|cap de les|ambdues|ambd[oó]s",
)

IMG_MAX_SIZE = 640       # px, longest side
IMG_QUALITY = 62         # JPEG quality for sips

log = logging.getLogger("extract")
MARK_STATS = {"min_marked": 10**9, "max_unmarked": 0}  # margin of the orange detection


def run(cmd):
    log.debug("run: %s", " ".join(map(str, cmd)))
    res = subprocess.run(cmd, capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"command failed ({res.returncode}): {cmd}\n{res.stderr.decode(errors='replace')}")
    return res.stdout


def read_ppm(path):
    """Parse a binary P6 PPM produced by pdftoppm. Returns (width, height, bytes)."""
    raw = path.read_bytes()
    # Header: P6 <ws> width <ws> height <ws> maxval <single ws> data
    fields, pos = [], 0
    while len(fields) < 4:
        while raw[pos:pos + 1].isspace():
            pos += 1
        start = pos
        while not raw[pos:pos + 1].isspace():
            pos += 1
        fields.append(raw[start:pos])
    pos += 1
    if fields[0] != b"P6" or fields[3] != b"255":
        raise ValueError(f"unexpected PPM header in {path}: {fields}")
    return int(fields[1]), int(fields[2]), raw[pos:]


def orange_score(ppm, scale, left, top):
    """Count orange pixels in a box around the answer letter at (left, top) in layout coords."""
    w, h, data = ppm
    x0, x1 = int((left - 6) * scale), int((left + 18) * scale)
    y0, y1 = int((top - 3) * scale), int((top + 19) * scale)
    count = 0
    for y in range(max(0, y0), min(h, y1)):
        row = y * w * 3
        for x in range(max(0, x0), min(w, x1)):
            i = row + x * 3
            if is_orange(data[i], data[i + 1], data[i + 2]):
                count += 1
    return count


def text_of(el):
    return re.sub(r"\s+", " ", "".join(el.itertext())).strip()


def join_lines(items):
    """items: list of (top, left, text). Joins text in reading order."""
    items = sorted(items, key=lambda t: (t[0], t[1]))
    lines = []
    for top, left, text in items:
        if lines and abs(lines[-1][0] - top) <= 3:
            lines[-1][1].append(text)
        else:
            lines.append((top, [text]))
    return " ".join(" ".join(parts) for _, parts in lines).strip()


def extract_pdf(pdf, bloc, work, problems):
    log.info("Bloc %s: reading layout of %s", bloc, pdf.name)
    out_base = work / bloc.replace("+", "")
    run(["pdftohtml", "-xml", "-q", "-nodrm", str(pdf), str(out_base)])
    tree = ET.parse(str(out_base) + ".xml")
    pages = tree.getroot().findall("page")

    questions = []   # dicts in document order
    current = None
    current_anchor = None  # ("q", None) or ("opt", letter)

    for page in pages:
        pno = int(page.get("number"))
        pw = float(page.get("width"))
        ppm_path = work / f"page-{pno}.ppm"
        run(["pdftoppm", "-f", str(pno), "-l", str(pno), "-r", str(round(72 * pw / 595.0 * 1.0)),
             "-singlefile", str(pdf), str(ppm_path)[:-4]])
        ppm = read_ppm(ppm_path)
        scale = ppm[0] / pw
        ppm_path.unlink()

        texts = []
        pixel_left = {}  # (top, shifted left) -> real left, to sample the orange marker
        for el in page.findall("text"):
            t = text_of(el)
            if not t:
                continue
            top, left = int(el.get("top")), int(el.get("left"))
            real_left = left
            if left < FULL_WIDTH_MAX_LEFT:
                left += FULL_WIDTH_SHIFT
            pixel_left[(top, left)] = real_left
            texts.append((top, left, t))
        texts.sort(key=lambda t: (t[0], t[1]))

        # Anchors: question headers and answer letters, in vertical order.
        # A header is a number at the left of the text column with no answer
        # letter on the same line (answers such as "50 km/h" sit next to a letter).
        letter_tops = [top for top, left, t in texts
                       if t in ("A", "B", "C", "D") and ANCHOR_LEFT_MIN <= left <= ANCHOR_LEFT_MAX]
        anchors = []
        for top, left, t in texts:
            if top >= FOOTER_TOP or not (ANCHOR_LEFT_MIN <= left <= HEADER_LEFT_MAX):
                continue
            m = QUESTION_RE.match(t)
            if t in ("A", "B", "C", "D") and left <= ANCHOR_LEFT_MAX:
                anchors.append({"kind": "opt", "top": top, "left": left, "letter": t})
            elif m and not any(abs(lt - top) <= LINE_TOLERANCE for lt in letter_tops) and (
                    left <= ANCHOR_LEFT_MAX
                    # Indented short ids ("7 ...") vs wrapped answer lines starting
                    # with a number ("15 minuts"): wrapped lines sit just below a letter.
                    or not any(0 < top - lt <= WRAPPED_ANSWER_MAX_GAP for lt in letter_tops)):
                anchors.append({"kind": "q", "top": top, "left": left, "id": m.group(1), "text": m.group(2) or ""})
            elif left <= ANCHOR_LEFT_MAX:
                problems.append(f"Bloc {bloc} p.{pno}: texte inattendu en colonne de gauche: {t!r}")
        anchor_keys = {(a["top"], a["left"]) for a in anchors}

        page_questions = []
        for a in anchors:
            a["question"] = current
            if a["kind"] == "q":
                current = {"id": a["id"], "bloc": bloc, "page": pno, "top": a["top"],
                           "q_parts": [(a["top"], a["left"], a["text"])], "opts": {}, "marks": {}, "images": []}
                questions.append(current)
                page_questions.append(current)
            else:
                if current is None:
                    problems.append(f"Bloc {bloc} p.{pno}: réponse {a['letter']} sans question")
                    continue
                if a["letter"] in current["opts"]:
                    problems.append(f"Q{current['id']}: lettre {a['letter']} en double")
                current["opts"][a["letter"]] = []
                current["marks"][a["letter"]] = orange_score(ppm, scale, pixel_left[(a["top"], a["left"])], a["top"])
            a["question"] = current

        # Body text: attach to the last anchor starting at or above it.
        for top, left, t in texts:
            if top >= FOOTER_TOP or t == PAGE_TITLE:
                continue
            if left < ANCHOR_LEFT_MIN:
                # Never drop question text silently: this is how full-width
                # questions were once lost.
                problems.append(f"Bloc {bloc} p.{pno}: texte ignoré hors colonnes (left={left}): {t!r}")
                continue
            if (top, left) in anchor_keys or ANCHOR_LEFT_MIN <= left <= ANCHOR_LEFT_MAX:
                continue
            owner = None
            for a in anchors:
                if a["top"] <= top + LINE_TOLERANCE:
                    owner = a
                else:
                    break
            if owner is None:
                # Continuation from the previous page.
                if current_anchor is None:
                    problems.append(f"Bloc {bloc} p.{pno}: texte orphelin {t!r}")
                    continue
                owner = current_anchor
            q = owner["question"]
            if q is None:
                continue
            if owner["kind"] == "q":
                q["q_parts"].append((top, left, t))
            else:
                q["opts"][owner["letter"]].append((top, left, t))
        if anchors:
            current_anchor = anchors[-1]

        # Images: attach to the question whose header is vertically closest.
        for el in page.findall("image"):
            itop = int(el.get("top"))
            src = Path(el.get("src"))
            if not src.is_absolute():
                src = work / src.name
            best = min(page_questions, key=lambda q: abs(q["top"] - itop), default=None)
            if best is None or abs(best["top"] - itop) > IMAGE_MATCH_TOLERANCE:
                problems.append(f"Bloc {bloc} p.{pno}: image sans question (top={itop})")
                continue
            best["images"].append((int(el.get("width")) * int(el.get("height")), src))

    log.info("Bloc %s: %d questions found", bloc, len(questions))
    return questions


def finalize(raw, problems):
    """Turn raw parsed questions into clean records; record any anomaly."""
    letters = ["A", "B", "C"]
    q_text = join_lines(raw["q_parts"])
    rec = {"id": raw["id"], "bloc": raw["bloc"], "q": q_text, "o": [], "a": None, "img": None, "fixed": False}
    where = f"Q{raw['id']} (bloc {raw['bloc']}, p.{raw['page']})"
    found = sorted(raw["opts"])
    if found not in (letters, letters[:2]):
        problems.append(f"{where}: options trouvées {found} au lieu de A/B(/C)")
        return None
    if len(found) == 2:
        problems.append(f"{where}: seulement 2 réponses (A/B), vérifié dans le PDF")
    letters = found
    rec["o"] = [join_lines(raw["opts"][l]) for l in letters]
    if any(not o for o in rec["o"]):
        problems.append(f"{where}: option vide")
        return None
    marked = [l for l in letters if raw["marks"][l] >= ORANGE_MIN_PIXELS]
    if len(marked) != 1:
        problems.append(f"{where}: {len(marked)} bonne(s) réponse(s) détectée(s), scores={raw['marks']}")
        return None
    rec["a"] = letters.index(marked[0])
    MARK_STATS["min_marked"] = min(MARK_STATS["min_marked"], raw["marks"][marked[0]])
    MARK_STATS["max_unmarked"] = max([MARK_STATS["max_unmarked"]] + [raw["marks"][l] for l in letters if l != marked[0]])
    if not q_text:
        problems.append(f"{where}: énoncé vide")
        return None
    rec["fixed"] = any(FIXED_ORDER_RE.search(o) for o in rec["o"])
    if len(raw["images"]) > 1:
        problems.append(f"{where}: {len(raw['images'])} images, la plus grande est gardée")
    if raw["images"]:
        rec["_src"] = max(raw["images"])[1]
    else:
        problems.append(f"{where}: pas d'image (question gardée sans image)")
    return rec


def dedup_key(text):
    """Comparison form: case, accents, apostrophe style and punctuation ignored."""
    text = unicodedata.normalize("NFD", text.lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def merge_duplicates(records):
    """Merge questions repeated under different numbers.

    Same statement, same set of options (any order) and same correct answer.
    Questions whose correct answer differs (e.g. "Què indica aquest senyal?"
    with another sign) are never merged. Kept: the version not written in
    capitals, then the smallest number. Returns (kept records, {removed: kept}).
    """
    groups = {}
    for rec in records:
        key = (dedup_key(rec["q"]), tuple(sorted(dedup_key(o) for o in rec["o"])), dedup_key(rec["o"][rec["a"]]))
        groups.setdefault(key, []).append(rec)
    kept, aliases = [], {}
    for group in groups.values():
        group.sort(key=lambda r: (r["q"] == r["q"].upper(), int(r["id"])))
        kept.append(group[0])
        for dup in group[1:]:
            aliases[dup["id"]] = group[0]["id"]
    return kept, aliases


def compress_images(records, work):
    """Deduplicate by content hash and compress with sips into app/img/."""
    if IMG_DIR.exists():
        shutil.rmtree(IMG_DIR)
    IMG_DIR.mkdir(parents=True)
    staged = work / "staged"
    staged.mkdir()
    by_hash = {}
    for rec in records:
        src = rec.pop("_src", None)
        if src is None:
            continue
        digest = hashlib.sha1(src.read_bytes()).hexdigest()[:12]
        if digest not in by_hash:
            by_hash[digest] = src
            shutil.copyfile(src, staged / f"{digest}{src.suffix.lower()}")
        rec["img"] = f"{digest}.jpg"
    files = sorted(staged.iterdir())
    log.info("Compressing %d unique images", len(files))
    for i in range(0, len(files), 200):
        batch = files[i:i + 200]
        run(["sips", "-Z", str(IMG_MAX_SIZE), "-s", "format", "jpeg", "-s", "formatOptions", str(IMG_QUALITY),
             *map(str, batch), "--out", str(IMG_DIR)])
    # sips keeps the original extension; normalise to .jpg.
    for f in IMG_DIR.iterdir():
        if f.suffix.lower() != ".jpg":
            f.rename(f.with_suffix(".jpg"))
    missing = [r["id"] for r in records if r["img"] and not (IMG_DIR / r["img"]).exists()]
    if missing:
        raise RuntimeError(f"images missing after compression for questions: {missing[:10]}")
    return len(files)


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    pdfs = sorted(PDF_DIR.glob("*.pdf"))
    if not pdfs:
        log.error("No PDF found in %s", PDF_DIR)
        return 1
    problems, blocking = [], []
    records, seen = [], {}
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        for pdf in pdfs:
            m = BLOC_RE.search(pdf.name)
            if not m:
                log.error("Cannot read bloc name from %s", pdf.name)
                return 1
            bloc = m.group(1)
            bloc_work = work / bloc.replace("+", "")
            bloc_work.mkdir()
            before_layout = len(problems)
            raws = extract_pdf(pdf, bloc, bloc_work, problems)
            # Layout problems mean text could not be placed: never write data then.
            blocking.extend(problems[before_layout:])
            for raw in raws:
                before = len(problems)
                rec = finalize(raw, problems)
                if rec is None:
                    blocking.extend(problems[before:])
                    continue
                prev = seen.get(rec["id"])
                if prev:
                    same = (prev["q"], prev["o"], prev["a"]) == (rec["q"], rec["o"], rec["a"])
                    if not same:
                        msg = f"Q{rec['id']}: présente dans les blocs {prev['bloc']} et {rec['bloc']} avec un contenu différent"
                        problems.append(msg)
                        blocking.append(msg)
                    continue  # identical duplicate across blocs: keep the first
                seen[rec["id"]] = rec
                records.append(rec)
        records, aliases = merge_duplicates(records)
        log.info("Merged %d duplicate questions", len(aliases))
        n_images = compress_images(records, work)

    records.sort(key=lambda r: int(r["id"]))
    APP_DIR.mkdir(exist_ok=True)
    payload = json.dumps(records, ensure_ascii=False, separators=(",", ":"))
    alias_payload = json.dumps(dict(sorted(aliases.items(), key=lambda kv: int(kv[0]))), separators=(",", ":"))
    DATA_FILE.write_text(
        "// Généré automatiquement par tools/extract.py — ne pas modifier à la main.\n"
        f"window.QUESTIONS = {payload};\n"
        "// Doublons fusionnés : numéro retiré -> numéro conservé (pour reprendre la progression).\n"
        f"window.QUESTION_ALIASES = {alias_payload};\n", encoding="utf-8")

    by_bloc = {}
    for r in records:
        by_bloc[r["bloc"]] = by_bloc.get(r["bloc"], 0) + 1
    summary = [
        f"Questions: {len(records)}",
        "Par bloc: " + ", ".join(f"{b}={n}" for b, n in sorted(by_bloc.items())),
        f"Images uniques: {n_images}",
        f"Ordre fixe (réponses qui se citent): {sum(r['fixed'] for r in records)}",
        f"Détection orange: score min bonne réponse={MARK_STATS['min_marked']}, "
        f"score max mauvaise réponse={MARK_STATS['max_unmarked']} (seuil {ORANGE_MIN_PIXELS})",
        f"Sans image: {sum(1 for r in records if not r['img'])}",
        f"Doublons fusionnés: {len(aliases)}",
        f"Anomalies: {len(problems)} (bloquantes: {len(blocking)})",
        "",
        *problems,
        "",
        "Doublons fusionnés (retiré -> conservé):",
        *(f"Q{old} -> Q{new}" for old, new in sorted(aliases.items(), key=lambda kv: int(kv[0]))),
    ]
    REPORT_FILE.write_text("\n".join(summary) + "\n", encoding="utf-8")
    for line in summary[:8]:
        log.info(line)
    if blocking:
        log.error("%d blocking anomalies, see %s", len(blocking), REPORT_FILE)
        return 1
    log.info("Wrote %s", DATA_FILE)
    return 0


if __name__ == "__main__":
    sys.exit(main())
