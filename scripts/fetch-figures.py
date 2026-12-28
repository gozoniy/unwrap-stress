#!/usr/bin/env python3
"""Build the 2D acrylic figure pool for unwrap-stress.

Pipeline:
  1. Fetch popular character fan-art posts from the configured subreddits
     (Reddit JSON first, PullPush Reddit archive as fallback) with retries and
     pauses, filtering NSFW / video / gallery / text / wide-wallpaper posts.
     OCR captions/collage text are rejected with local tesseract when present.
  2. Run the local rembg u2netp ONNX model (via onnxruntime) to cut out the
     character, rejecting bad masks by alpha share (<15% / >85%), multiple
     figures/collages, detached fragments and aspect ratio.
  3. Tight-crop, fit to 512px, bake a translucent acrylic die-cut border and
     write WebP + silhouette mask PNG + manifest + generated TS module.
     Oversized PNG/WebP sources are downscaled with sharp before analysis.
  4. Keep raw downloads and detailed logs in a temp work dir, never in the repo.

Usage:
  python3 scripts/fetch-figures.py --target 8
  python3 scripts/fetch-figures.py --model silueta --target 12
  FIGURES_WORK_DIR=/tmp/unwrap-figures python3 scripts/fetch-figures.py

Requires: pillow, numpy, scipy, onnxruntime, optionally tesseract-ocr (text
filter; skipped with a warning when unavailable). The first run downloads
u2netp.onnx (~4.4 MB, the same rembg model) into ~/.u2net/.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import io
import json
import os
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "figures"
MASK_DIR = OUT_DIR / "masks"
GENERATED_TS = ROOT / "src" / "figures.generated.ts"

SUBREDDITS = [
    "SmashBrosUltimate",
    "Mario",
    "zelda",
    "Minecraft",
    "AnimeART",
    "BlueArchive",
    "Genshin_Impact",
    "arknights",
    "ZenlessZoneZero",
    "dccomics",
    "Marvel",
]


CURATED_FIGURES: list[dict[str, Any]] = [
    # Minecraft
    {"group": "Minecraft", "name": "Steve", "source": ("fandom", "minecraft.fandom.com", "Steve")},
    {"group": "Minecraft", "name": "Creeper", "source": ("fandom", "minecraft.fandom.com", "Creeper")},
    {"group": "Minecraft", "name": "Pig", "source": ("fandom", "minecraft.fandom.com", "Pig")},
    {"group": "Minecraft", "name": "Cow", "source": ("fandom_file", "minecraft.fandom.com", "File:Cow JE5 BE2.png")},
    # Pokémon
    {"group": "Pokémon", "name": "Pikachu", "source": ("url", "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png")},
    {"group": "Pokémon", "name": "Charizard", "source": ("url", "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/6.png")},
    {"group": "Pokémon", "name": "Gengar", "source": ("url", "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/94.png")},
    # Super Mario
    {"group": "Super Mario", "name": "Mario", "source": ("fandom", "mario.fandom.com", "Mario")},
    {"group": "Super Mario", "name": "Luigi", "source": ("fandom", "mario.fandom.com", "Luigi")},
    {"group": "Super Mario", "name": "Bowser", "source": ("fandom", "mario.fandom.com", "Bowser")},
    # Sonic
    {"group": "Sonic", "name": "Sonic", "source": ("fandom", "sonic.fandom.com", "Sonic the Hedgehog")},
    {"group": "Sonic", "name": "Tails", "source": ("fandom", "sonic.fandom.com", 'Miles "Tails" Prower')},
    {"group": "Sonic", "name": "Shadow", "source": ("fandom", "sonic.fandom.com", "Shadow the Hedgehog")},
    # Overwatch
    {"group": "Overwatch", "name": "Tracer", "source": ("fandom", "overwatch.fandom.com", "Tracer")},
    {"group": "Overwatch", "name": "D.Va", "source": ("fandom", "overwatch.fandom.com", "D.Va")},
    {"group": "Overwatch", "name": "Mercy", "source": ("fandom", "overwatch.fandom.com", "Mercy")},
    # The Legend of Zelda
    {"group": "The Legend of Zelda", "name": "Link", "source": ("fandom", "zelda.fandom.com", "Link")},
    {"group": "The Legend of Zelda", "name": "Zelda", "source": ("fandom_file", "zelda.fandom.com", "File:BotW Zelda Artwork.png")},
    {"group": "The Legend of Zelda", "name": "Ganondorf", "source": ("fandom_file", "zelda.fandom.com", "File:SSBU Ganondorf Render.png")},
    # Resident Evil
    {"group": "Resident Evil", "name": "Leon S. Kennedy", "source": ("fandom", "residentevil.fandom.com", "Leon S. Kennedy")},
    {"group": "Resident Evil", "name": "Chris Redfield", "source": ("fandom", "residentevil.fandom.com", "Chris Redfield")},
    {"group": "Resident Evil", "name": "Ada Wong", "source": ("fandom", "residentevil.fandom.com", "Ada Wong")},
    # GTA
    {"group": "GTA", "name": "Lucia", "source": ("fandom", "gta.fandom.com", "Lucia Caminos")},
    {"group": "GTA", "name": "Jason", "source": ("fandom", "gta.fandom.com", "Jason Duval")},
    {"group": "GTA", "name": "Tommy Vercetti", "source": ("fandom", "gta.fandom.com", "Tommy Vercetti")},
    # DOOM
    {"group": "DOOM", "name": "Doom Slayer", "source": ("fandom_file", "doom.fandom.com", "File:DoomSlayerPro-League Armor (Quake Champions.jpg.jpg")},
    # Vocaloid
    {"group": "Vocaloid", "name": "Hatsune Miku", "source": ("fandom", "vocaloid.fandom.com", "Hatsune Miku")},
    {"group": "Vocaloid", "name": "Megurine Luka", "source": ("fandom", "vocaloid.fandom.com", "Megurine Luka")},
    # Evangelion
    {"group": "Evangelion", "name": "Asuka", "source": ("fandom", "evangelion.fandom.com", "Asuka Langley Soryu")},
    {"group": "Evangelion", "name": "Rei", "source": ("fandom", "evangelion.fandom.com", "Rei Ayanami/Rebuild")},
]

USER_AGENT = "unwrap-stress-asset-pipeline/1.0 (acrylic figure pool)"
PULLPUSH_URL = "https://api.pullpush.io/reddit/search/submission/"
REDDIT_URL = "https://www.reddit.com/r/{subreddit}/top.json"
MODEL_SPECS = {
    "silueta": {
        "url": "https://github.com/danielgatis/rembg/releases/download/v0.0.0/silueta.onnx",
        "mean": (0.485, 0.456, 0.406),
        "std": (0.229, 0.224, 0.225),
    },
    "u2netp": {
        "url": "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx",
        "mean": (0.485, 0.456, 0.406),
        "std": (0.229, 0.224, 0.225),
    },
    "isnet-anime": {
        "url": "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-anime.onnx",
        "mean": (0.485, 0.456, 0.406),
        "std": (1.0, 1.0, 1.0),
    },
}
DEFAULT_MODEL = "u2netp"

# Filters.
MIN_SOURCE_SIDE = 350
MAX_PIXELS = 40_000_000
MAX_PNG_PIXELS = 16_000_000
MAX_DOWNLOAD_BYTES = 18 * 1024 * 1024
MAX_WORK_SIDE = 1024
MIN_ALPHA_SHARE = 0.15
MAX_ALPHA_SHARE = 0.85
MIN_CROP_ASPECT = 0.32
MAX_CROP_ASPECT = 0.82
OUTPUT_SIZE = 512
BORDER_RADIUS = 9
CANVAS_PADDING = 10

TITLE_BLACKLIST = re.compile(
    r"\b("
    r"nsfw|nsfl|gore|gory|nude|nudes|naked|lewd|hentai|sex|sexy|porn|rule\s*34|"
    r"onlyfans|furry|vore|fetish|suicide|selfharm|"
    r"hips|thighs|bikini|swimsuit|soaked|butt|boobs|breasts|cleavage|lingerie|"
    r"panties|underwear|shirtless|topless|suggestive|cutesexy|"
    r"bath|beach|sweat|brazilian|kiss|girlfriend|waifu|horny|curves|cleavage|"
    r"hot\s+girl|sexy\s+girl|thirst|feet|"

    r"tier\s*list|tierlist|ranking|chart|infographic|meme|memes|shitpost|"
    r"collage|compilation|grid|dump|sheet|reference|wallpaper|wallpapers|desktop|"
    r"comic|manga|panel|panels|screenshot|screenshots|poster|"
    r"giveaway|sell|selling|commission|commissions?|price|"
    r"poll|vote|discussion|question|help|bug|update|news|"
    r"chalk|festival|cosplay|irl|in\s+real\s+life|forearm|broke\s+my|renfaire|tattoo|"
    r"cake|cookie|baking|recipe|food|meal|lego|knit|crochet|perler|kandi|merch|"
    r"collection|haul|unboxing|shelfie|setup|room|desk|"
    r"removed\s+by\s+moderator|"
    r"汗|夏|水着|ビキニ|濡れ|お風呂|ビーチ|胸|尻|太もも|"
    r"ai\s+art|ai\s+generated|midjourney|stable\s+diffusion"
    r")\b",
    re.IGNORECASE,
)
ART_HINT = re.compile(
    r"\b(art|artwork|fanart|fan\s+art|drawing|drew|painted|painting|illustration|"
    r"sketch|render|concept|portrait|original\s+character|oc|design|sculpt|"
    r"pixel\s+art|acrylic|standee|model|diorama|enamel|pins?|made|created)\b|@\w+|\[oc\]",
    re.IGNORECASE,
)
IMAGE_EXT = re.compile(r"\.(?:jpe?g|png|webp)(?:$|[?#])", re.IGNORECASE)
# Reject posts whose title reads like a multi-picture dump or text image.
COLLAGE_URL = re.compile(r"reddit\.com/(?:gallery|media)|v\.redd\.it|youtube\.com|youtu\.be", re.IGNORECASE)


class PipelineError(RuntimeError):
    pass


def log(log_path: Path, message: str) -> None:
    stamp = datetime.now().strftime("%H:%M:%S")
    line = f"[{stamp}] {message}"
    print(line, flush=True)
    with log_path.open("a", encoding="utf-8") as handle:
        handle.write(line + "\n")


def request_bytes(url: str, timeout: float = 30, headers: dict[str, str] | None = None) -> bytes:
    req = urllib.request.Request(url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        **(headers or {}),
    })
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return response.read(MAX_DOWNLOAD_BYTES + 1)


def fetch_json(url: str, attempts: int = 3, pause: float = 1.2, timeout: float = 14) -> Any:
    last_error: Exception | None = None
    for attempt in range(attempts):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            })
            with urllib.request.urlopen(req, timeout=timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            last_error = error
            if error.code in (400, 401, 403, 404, 410):
                raise
            time.sleep(pause * (2 ** attempt))
        except Exception as error:  # noqa: BLE001
            last_error = error
            time.sleep(pause * (2 ** attempt))
    raise PipelineError(f"request failed after {attempts} attempts: {last_error}")


def normalize_post(raw: dict[str, Any], subreddit: str, source: str) -> dict[str, Any] | None:
    title = str(raw.get("title") or "").strip()
    url = str(raw.get("url") or "").strip()
    over_18 = bool(raw.get("over_18"))
    post_hint = str(raw.get("post_hint") or "")
    permalink = str(raw.get("permalink") or "")
    if permalink and not permalink.startswith("http"):
        permalink = f"https://www.reddit.com{permalink}"
    if over_18:
        return None
    if post_hint in ("hosted:video", "rich:video", "self", "link"):
        return None
    if COLLAGE_URL.search(url):
        return None
    if not IMAGE_EXT.search(url):
        return None
    if TITLE_BLACKLIST.search(title):
        return None
    if not re.search(r"[A-Za-z0-9\u0400-\u04FF\u3040-\u30ff\u4e00-\u9fff]", title):
        return None
    if subreddit in ("SmashBrosUltimate", "Mario", "zelda", "Minecraft") and not ART_HINT.search(title):
        return None
    host = urllib.parse.urlparse(url).hostname or ""
    if host not in ("i.redd.it", "i.imgur.com", "imgur.com", "preview.redd.it"):
        return None
    return {
        "id": str(raw.get("id") or ""),
        "subreddit": subreddit,
        "title": title[:160],
        "author": str(raw.get("author") or "unknown")[:80],
        "url": url,
        "permalink": permalink,
        "score": int(raw.get("score") or 0),
        "created_utc": int(raw.get("created_utc") or 0),
        "source_api": source,
    }


def fetch_direct_reddit(subreddit: str) -> list[dict[str, Any]]:
    url = REDDIT_URL.format(subreddit=subreddit) + "?t=year&limit=100&raw_json=1"
    payload = fetch_json(url, attempts=1)
    posts = payload.get("data", {}).get("children", [])
    result: list[dict[str, Any]] = []
    for child in posts:
        normalized = normalize_post(child.get("data", {}), subreddit, "reddit-json")
        if normalized:
            result.append(normalized)
    return result


def fetch_pullpush(subreddit: str, hours_back: int = 24 * 365 * 2) -> list[dict[str, Any]]:
    after = int(time.time()) - hours_back * 3600
    last_error: Exception | None = None
    for attempt in range(2):
        query = urllib.parse.urlencode({
            "subreddit": subreddit,
            "size": 50,
            "sort": "desc",
            "sort_type": "score",
            "after": after,
        })
        try:
            payload = fetch_json(f"{PULLPUSH_URL}?{query}", attempts=2, pause=1.2, timeout=12)
            result: list[dict[str, Any]] = []
            for raw in payload.get("data", []):
                normalized = normalize_post(raw, subreddit, "pullpush")
                if normalized:
                    result.append(normalized)
            result.sort(key=lambda post: post["score"], reverse=True)
            return result
        except Exception as error:  # noqa: BLE001
            last_error = error
            time.sleep(1.5)
    raise PipelineError(str(last_error))


def fetch_subreddit_candidates(subreddit: str, log_path: Path) -> tuple[str, list[dict[str, Any]]]:
    time.sleep((SUBREDDITS.index(subreddit) % 4) * 0.35)
    posts: list[dict[str, Any]] = []
    source = "reddit-json"
    try:
        posts = fetch_direct_reddit(subreddit)
    except Exception as error:  # noqa: BLE001
        log(log_path, f"r/{subreddit}: direct reddit JSON unavailable ({error}); trying PullPush archive")
        try:
            posts = fetch_pullpush(subreddit)
            source = "pullpush"
        except Exception as fallback_error:  # noqa: BLE001
            log(log_path, f"r/{subreddit}: PullPush also failed ({fallback_error}); skipping")
            return "failed", []
    # Deduplicate by URL and keep score order.
    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for post in sorted(posts, key=lambda item: item["score"], reverse=True):
        if post["url"] in seen:
            continue
        seen.add(post["url"])
        unique.append(post)
    log(log_path, f"r/{subreddit}: {len(unique)} image candidates via {source}")
    time.sleep(0.55)
    return source, unique


def build_round_robin(by_subreddit: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    queue: list[dict[str, Any]] = []
    lists = [list(by_subreddit.get(sub, [])) for sub in SUBREDDITS]
    while any(lists):
        for queue_list in lists:
            if queue_list:
                queue.append(queue_list.pop(0))
    return queue


def collect_candidates(
    log_path: Path,
    work_dir: Path,
    refresh: bool = False,
    augment: bool = False,
) -> list[dict[str, Any]]:
    cache_path = work_dir / "candidates.json"
    cached_by_sub: dict[str, list[dict[str, Any]]] = {}
    if cache_path.exists() and not refresh:
        try:
            cached = json.loads(cache_path.read_text(encoding="utf-8"))
            cached_queue = cached.get("queue")
            if isinstance(cached_queue, list):
                seen_urls: set[str] = set()
                for post in cached_queue:
                    if not isinstance(post, dict):
                        continue
                    title = str(post.get("title") or "")
                    url = str(post.get("url") or "")
                    if not url or url in seen_urls:
                        continue
                    subreddit_name = str(post.get("subreddit") or "")
                    if TITLE_BLACKLIST.search(title) or COLLAGE_URL.search(url) or not IMAGE_EXT.search(url):
                        continue
                    if subreddit_name in ("SmashBrosUltimate", "Mario", "zelda", "Minecraft") and not ART_HINT.search(title):
                        continue
                    seen_urls.add(url)
                    cached_by_sub.setdefault(post.get("subreddit", ""), []).append(post)
                filtered_queue = build_round_robin(cached_by_sub)
                if not augment:
                    log(log_path, f"reusing cached candidate queue: {len(filtered_queue)}")
                    return filtered_queue
        except Exception:  # noqa: BLE001
            pass
    if augment:
        fetch_subs = [sub for sub in SUBREDDITS if not cached_by_sub.get(sub)]
        if not fetch_subs:
            log(log_path, "cache already has candidates for every subreddit")
            return build_round_robin(cached_by_sub)
        log(log_path, f"augmenting cache for: {', '.join(fetch_subs)}")
        by_subreddit = {sub: list(cached_by_sub.get(sub, [])) for sub in SUBREDDITS}
        for subreddit in fetch_subs:
            try:
                _, posts = fetch_subreddit_candidates(subreddit, log_path)
            except Exception as error:  # noqa: BLE001
                log(log_path, f"r/{subreddit}: fetch crashed ({error}); skipping")
                posts = []
            if posts:
                by_subreddit[subreddit] = posts
            time.sleep(2.5)
        queue = build_round_robin(by_subreddit)
        cache_path.write_text(json.dumps({"queue": queue}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return queue

    by_subreddit = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        futures = {
            executor.submit(fetch_subreddit_candidates, subreddit, log_path): subreddit
            for subreddit in SUBREDDITS
        }
        for future in concurrent.futures.as_completed(futures):
            subreddit = futures[future]
            try:
                _, posts = future.result()
            except Exception as error:  # noqa: BLE001
                log(log_path, f"r/{subreddit}: fetch crashed ({error}); skipping")
                posts = []
            by_subreddit[subreddit] = posts
    queue = build_round_robin(by_subreddit)
    cache_path.write_text(json.dumps({"queue": queue}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return queue


def fetch_fandom_page_image(host: str, title: str) -> tuple[str, str] | None:
    query = urllib.parse.urlencode({
        "action": "query",
        "titles": title,
        "prop": "pageimages",
        "format": "json",
        "pithumbsize": 2000,
        "redirects": 1,
    })
    url = f"https://{host}/api.php?{query}"
    payload = fetch_json(url, attempts=3, pause=1.0, timeout=15)
    pages = payload.get("query", {}).get("pages", {})
    for page in pages.values():
        thumb = page.get("thumbnail", {})
        source = thumb.get("source")
        if source:
            page_url = f"https://{host}/wiki/{urllib.parse.quote(str(page.get('title') or title).replace(' ', '_'))}"
            return str(source), page_url
    return None


def fetch_fandom_file_image(host: str, title: str) -> tuple[str, str] | None:
    query = urllib.parse.urlencode({
        "action": "query",
        "titles": title,
        "prop": "imageinfo",
        "iiprop": "url|size",
        "iiurlwidth": 1800,
        "format": "json",
    })
    payload = fetch_json(f"https://{host}/api.php?{query}", attempts=3, pause=1.0, timeout=15)
    pages = payload.get("query", {}).get("pages", {})
    for page in pages.values():
        infos = page.get("imageinfo") or []
        if infos:
            info = infos[0]
            source = info.get("thumburl") or info.get("url")
            if source:
                page_url = f"https://{host}/wiki/{urllib.parse.quote(title.replace(' ', '_'))}"
                return str(source), page_url
    return None


def build_curated_candidates(log_path: Path) -> list[dict[str, Any]]:
    queue: list[dict[str, Any]] = []
    for index, item in enumerate(CURATED_FIGURES, 1):
        group = str(item["group"])
        name = str(item["name"])
        source = item["source"]
        image_url: str | None = None
        page_url = ""
        api_name = ""
        if source[0] == "url":
            image_url = str(source[1])
            page_url = image_url
            api_name = "curated-url"
        else:
            host = str(source[1])
            title = str(source[2])
            api_name = f"curated-{source[0]}:{host}"
            try:
                if source[0] == "fandom_file":
                    resolved = fetch_fandom_file_image(host, title)
                else:
                    resolved = fetch_fandom_page_image(host, title)
            except Exception as error:  # noqa: BLE001
                log(log_path, f"curated {group}/{name}: image lookup failed ({error}); skipping")
                resolved = None
            if resolved:
                image_url, page_url = resolved
        if not image_url:
            log(log_path, f"curated {group}/{name}: no image found; skipping")
            continue
        queue.append({
            "id": f"curated-{index:02d}",
            "group": group,
            "name": name,
            "subreddit": group,
            "title": name,
            "author": "Curated",
            "url": image_url,
            "permalink": page_url,
            "score": 0,
            "created_utc": 0,
            "source_api": api_name,
        })
        log(log_path, f"curated {index:02d}: {group} / {name} -> {image_url[:90]}")
        time.sleep(0.12)
    return queue


def ensure_model(log_path: Path, model_name: str) -> Path:
    override = os.environ.get("FIGURES_MODEL_PATH")
    models_dir = Path(os.environ.get("U2NET_HOME", Path.home() / ".u2net"))
    models_dir.mkdir(parents=True, exist_ok=True)
    model_path = Path(override) if override else models_dir / f"{model_name}.onnx"
    if model_path.exists() and model_path.stat().st_size > 1_000_000:
        return model_path
    url = MODEL_SPECS[model_name]["url"]
    log(log_path, f"downloading {model_name}.onnx -> {model_path}")
    partial = model_path.with_suffix(".onnx.part")
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=120) as response, partial.open("wb") as handle:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    handle.write(chunk)
            partial.replace(model_path)
            return model_path
        except Exception as error:  # noqa: BLE001
            log(log_path, f"model download attempt {attempt + 1} failed: {error}")
            time.sleep(2 * (attempt + 1))
    raise PipelineError(f"could not download {model_name}.onnx")


class Segmenter:
    """Local rembg ONNX model via onnxruntime (no remote segmentation)."""

    def __init__(self, model_path: Path, model_name: str):
        import onnxruntime as ort

        ort.set_default_logger_severity(3)
        options = ort.SessionOptions()
        threads = int(os.environ.get("OMP_NUM_THREADS", "4"))
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(model_path),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        input_meta = self.session.get_inputs()[0]
        self.input_name = input_meta.name
        shape = input_meta.shape
        self.input_width = int(shape[3]) if isinstance(shape[3], int) else 320
        self.input_height = int(shape[2]) if isinstance(shape[2], int) else 320
        spec = MODEL_SPECS[model_name]
        self.mean = spec["mean"]
        self.std = spec["std"]

    def predict_mask(self, image: Image.Image) -> Image.Image:
        width, height = image.size
        rgb = image.convert("RGB").resize(
            (self.input_width, self.input_height),
            Image.Resampling.LANCZOS,
        )
        pixels = np.asarray(rgb)
        max_value = max(float(pixels.max()), 1e-6)
        levels = np.arange(256, dtype=np.float64) / max_value
        tensor = np.empty((1, 3, self.input_height, self.input_width), dtype=np.float32)
        for channel in range(3):
            lookup = ((levels - self.mean[channel]) / self.std[channel]).astype(np.float32)
            tensor[0, channel] = lookup[pixels[:, :, channel]]
        output = self.session.run(None, {self.input_name: tensor})[0][:, 0, :, :]
        ma = float(output.max())
        mi = float(output.min())
        normalized = (output - mi) / max(ma - mi, 1e-6)
        mask = Image.fromarray((np.squeeze(normalized) * 255).astype("uint8"), mode="L")
        return mask.resize((width, height), Image.Resampling.LANCZOS)


def detect_text_fraction(image: Image.Image, work_dir: Path, log_path: Path) -> tuple[bool, str, dict[str, Any]]:
    """Use local tesseract (if installed) to reject memes/captions/collages with text."""
    tesseract = shutil.which("tesseract")
    if not tesseract:
        return True, "tesseract unavailable; text filter skipped", {}
    try:
        buf = io.BytesIO()
        preview = image.copy()
        preview.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        preview.save(buf, format="PNG")
        result = subprocess.run(
            [tesseract, "stdin", "stdout", "--psm", "11", "tsv"],
            input=buf.getvalue(),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=18,
            check=False,
        )
        if result.returncode != 0:
            return True, "tesseract failed; text filter skipped", {}
        words: list[tuple[str, int, float, float, float, float]] = []
        lines = result.stdout.decode("utf-8", errors="ignore").splitlines()
        for line in lines[1:]:
            cols = line.split("\t")
            if len(cols) < 12:
                continue
            text = cols[11].strip()
            if not text:
                continue
            try:
                conf = float(cols[10])
                left = float(cols[6]); top = float(cols[7])
                width = float(cols[8]); height = float(cols[9])
            except ValueError:
                continue
            if conf < 55 or len(text) < 2:
                continue
            if not any(ch.isalpha() for ch in text):
                continue
            words.append((text, int(conf), left, top, width, height))
        total_chars = sum(len(item[0]) for item in words)
        # Small artist signatures / short watermarks (1-5 short words) are fine;
        # reject real captions, meme text blocks and multi-word overlays.
        widest_word = max((item[4] / max(1, image.width) for item in words), default=0.0)
        if len(words) >= 6 or total_chars >= 22:
            return False, f"text/caption detected by OCR ({len(words)} words, {total_chars} chars)", {
                "ocrWords": len(words),
                "ocrChars": total_chars,
            }
        if len(words) >= 3 and total_chars >= 12 and widest_word > 0.2:
            return False, f"caption overlay detected by OCR ({len(words)} words)", {"ocrWords": len(words)}
        if len(words) == 2 and total_chars >= 9 and widest_word > 0.28:
            return False, "large text caption detected by OCR", {"ocrWords": len(words)}
        return True, "ok", {"ocrWords": len(words), "ocrChars": total_chars}
    except Exception as error:  # noqa: BLE001
        log(log_path, f"    OCR check skipped: {error}")
        return True, "ocr failed; text filter skipped", {}


def analyze_mask(alpha: np.ndarray, max_aspect: float = MAX_CROP_ASPECT) -> tuple[bool, str, dict[str, Any]]:
    alpha_share = float((alpha > 0.5).mean())
    stats: dict[str, Any] = {"alphaShare": round(alpha_share, 4)}
    if alpha_share < MIN_ALPHA_SHARE:
        return False, f"alpha share {alpha_share:.3f} < {MIN_ALPHA_SHARE}", stats
    if alpha_share > MAX_ALPHA_SHARE:
        return False, f"alpha share {alpha_share:.3f} > {MAX_ALPHA_SHARE}", stats
    binary = alpha > 0.35
    labels, count = ndimage.label(binary)
    if count == 0:
        return False, "empty mask", stats
    sizes = np.bincount(labels.ravel())[1:]
    order = np.argsort(sizes)[::-1]
    largest = int(sizes[order[0]])
    total = int(sizes.sum())
    significant = [int(sizes[i]) for i in order if sizes[i] >= max(64, largest * 0.025)]
    second_ratio = float(sizes[order[1]] / max(1, largest)) if len(order) > 1 else 0.0
    stats.update({
        "components": len(significant),
        "largestShare": round(largest / max(1, total), 3),
        "secondRatio": round(second_ratio, 3),
    })
    if len(significant) > 4:
        return False, f"too many detached components ({len(significant)})", stats
    if second_ratio > 0.035:
        return False, f"multiple figures / collage (second ratio {second_ratio:.2f})", stats
    # Bounding box of the mask.
    ys, xs = np.where(alpha > 0.12)
    if len(xs) == 0:
        return False, "empty alpha bounding box", stats
    bbox_w = int(xs.max() - xs.min() + 1)
    bbox_h = int(ys.max() - ys.min() + 1)
    aspect = bbox_w / max(1, bbox_h)
    stats.update({"bboxAspect": round(aspect, 3), "bbox": [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())]})
    if aspect > max_aspect or aspect < MIN_CROP_ASPECT:
        return False, f"bad crop aspect {aspect:.2f}", stats
    return True, "ok", stats


def clean_alpha(alpha: np.ndarray) -> np.ndarray:
    # Suppress weak model haze and keep only meaningful components.
    cleaned = np.clip((alpha - 0.1) / 0.8, 0.0, 1.0)
    binary = cleaned > 0.35
    labels, count = ndimage.label(binary)
    if count <= 1:
        return cleaned
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    largest = int(sizes.max())
    keep = np.zeros(count + 1, dtype=bool)
    for label_index in range(1, count + 1):
        if sizes[label_index] >= max(32, largest * 0.015):
            keep[label_index] = True
    keep_mask = keep[labels]
    # Dilate the keep-mask slightly so soft edges of detached pieces survive.
    keep_mask = ndimage.binary_dilation(keep_mask, iterations=2)
    return cleaned * keep_mask.astype(np.float32)


def build_acrylic_asset(
    source: Image.Image,
    alpha: np.ndarray,
    out_webp: Path,
    out_mask: Path,
) -> dict[str, Any]:
    cleaned = clean_alpha(alpha)
    rgba = np.dstack([
        np.asarray(source.convert("RGB"), dtype=np.float32),
        cleaned * 255.0,
    ]).astype(np.uint8)
    image = Image.fromarray(rgba, mode="RGBA")

    ys, xs = np.where(cleaned > 0.08)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = image.crop((x0, y0, x1, y1))

    # Fit tight crop into a 512 canvas, leaving room for the die-cut border.
    inner_limit = OUTPUT_SIZE - 2 * (BORDER_RADIUS + CANVAS_PADDING)
    scale = min(inner_limit / cropped.width, inner_limit / cropped.height)
    new_size = (max(1, round(cropped.width * scale)), max(1, round(cropped.height * scale)))
    resized = cropped.resize(new_size, Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (OUTPUT_SIZE, OUTPUT_SIZE), (0, 0, 0, 0))
    offset = ((OUTPUT_SIZE - resized.width) // 2, (OUTPUT_SIZE - resized.height) // 2)
    canvas.paste(resized, offset)

    arr = np.asarray(canvas).astype(np.float32)
    alpha_canvas = arr[:, :, 3] / 255.0
    solid = alpha_canvas > 0.2
    # Die-cut clear/white acrylic outline: dilate silhouette and shade a soft
    # glassy rim from cool blue-white on the outside to warm white inside.
    if BORDER_RADIUS > 0:
        distance = ndimage.distance_transform_edt(~solid)
        expanded = distance <= BORDER_RADIUS
        rim_t = np.clip(distance / BORDER_RADIUS, 0.0, 1.0)
        rim_alpha = np.where(expanded, 0.9 - 0.18 * rim_t, 0.0)
        outer = np.array([205.0, 238.0, 244.0], dtype=np.float32)
        inner = np.array([250.0, 254.0, 253.0], dtype=np.float32)
        rim_rgb = outer[None, None, :] * rim_t[:, :, None] + inner[None, None, :] * (1.0 - rim_t[:, :, None])
        # Slight inner shadow ring for a readable acrylic thickness edge.
        edge_band = expanded & (distance > BORDER_RADIUS - 1.8)
        rim_rgb = np.where(edge_band[:, :, None], rim_rgb * 0.88, rim_rgb)
        # Composite character over rim with proper straight-alpha blending.
        fg_a = alpha_canvas
        bg_a = rim_alpha
        out_a = fg_a + bg_a * (1.0 - fg_a)
        safe = np.maximum(out_a, 1e-6)
        out_rgb = (arr[:, :, :3] * fg_a[:, :, None] + rim_rgb * bg_a[:, :, None] * (1.0 - fg_a[:, :, None])) / safe[:, :, None]
        final = np.dstack([out_rgb, out_a * 255.0]).astype(np.uint8)
        silhouette = expanded
    else:
        final = arr.astype(np.uint8)
        silhouette = alpha_canvas > 0.1

    # Save final PNG (transparent acrylic figure with baked contour). Pillow's
    # WebP encoder is very slow on some ARM builds, so the pipeline publishes
    # lossless PNGs; the browser editor can still export WebP client-side.
    Image.fromarray(final, mode="RGBA").save(
        out_webp,
        format="PNG",
        compress_level=4,
    )
    # Save mask PNG for the browser acrylic slab / stand.
    mask_image = Image.fromarray((silhouette.astype(np.uint8) * 255), mode="L")
    out_mask.parent.mkdir(parents=True, exist_ok=True)
    mask_image.save(out_mask, format="PNG", optimize=True)

    return {
        "width": OUTPUT_SIZE,
        "height": OUTPUT_SIZE,
        "assetBytes": out_webp.stat().st_size,
        "maskBytes": out_mask.stat().st_size,
        "contentBox": {
            "x": offset[0],
            "y": offset[1],
            "width": resized.width,
            "height": resized.height,
        },
    }


def downscale_with_sharp(raw: bytes) -> bytes | None:
    node = shutil.which("node")
    helper = ROOT / "scripts" / "downscale-figure.mjs"
    if not node or not helper.exists():
        return None
    try:
        result = subprocess.run(
            [node, str(helper)],
            input=raw,
            cwd=str(ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=25,
            check=False,
        )
        return result.stdout if result.returncode == 0 and len(result.stdout) > 1000 else None
    except Exception:  # noqa: BLE001
        return None


def process_candidate(
    post: dict[str, Any],
    segmenter: Segmenter,
    work_dir: Path,
    log_path: Path,
) -> tuple[Image.Image | None, np.ndarray | None, str]:
    try:
        raw = request_bytes(post["url"], timeout=35, headers={"Accept": "image/*"})
    except Exception as error:  # noqa: BLE001
        return None, None, f"download failed: {error}"
    if len(raw) < 4000:
        return None, None, "download too small"
    if len(raw) > MAX_DOWNLOAD_BYTES:
        return None, None, "download too large"
    try:
        image = Image.open(io.BytesIO(raw))
        if getattr(image, "is_animated", False):
            return None, None, "animated image"
        width, height = image.size
        if min(width, height) < MIN_SOURCE_SIDE:
            return None, None, f"too small ({width}x{height})"
        if width * height > MAX_PIXELS:
            return None, None, f"too many pixels ({width}x{height})"
        aspect = width / max(1, height)
        curated_mode = str(post.get("source_api", "")).startswith("curated")
        if aspect > (1.25 if curated_mode else 1.32):
            return None, None, f"wide wallpaper/landscape ({width}x{height})"
        if aspect < 0.34:
            return None, None, f"too tall strip ({width}x{height})"
        if image.format == "JPEG" and max(width, height) > MAX_WORK_SIDE:
            # DCT draft downscales JPEG while decoding, avoiding large RGB buffers.
            image.draft("RGB", (MAX_WORK_SIDE, MAX_WORK_SIDE))
            image.load()
        elif width * height > MAX_PNG_PIXELS:
            # Oversized PNG/WebP: downscale outside Python with sharp/libvips so
            # RAM stays bounded, then reload the small result.
            resized = downscale_with_sharp(raw)
            if resized is None:
                return None, None, f"large lossless source ({width}x{height})"
            image.close()
            image = Image.open(io.BytesIO(resized))
            image.load()
        else:
            image.load()
    except Exception as error:  # noqa: BLE001
        return None, None, f"invalid image: {error}"
    # The published asset is 512px; downscale before analysis so masks stay
    # fast and memory use stays low on small hosts.
    width, height = image.size
    if max(width, height) > MAX_WORK_SIDE:
        scale = MAX_WORK_SIDE / max(width, height)
        image = image.resize(
            (max(1, round(width * scale)), max(1, round(height * scale))),
            Image.Resampling.LANCZOS,
        )
    direct_alpha: np.ndarray | None = None
    has_alpha_channel = image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info)
    if has_alpha_channel:
        rgba = image.convert("RGBA")
        candidate_alpha = np.asarray(rgba.getchannel("A"), dtype=np.float32) / 255.0
        foreground = float((candidate_alpha > 0.5).mean())
        transparent = float((candidate_alpha < 0.05).mean())
        # Use an already-transparent official render directly; opaque PNGs with
        # only a stray transparent border still go through segmentation.
        if transparent > 0.04 and 0.05 < foreground < 0.9:
            direct_alpha = candidate_alpha
        white = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        white.alpha_composite(rgba)
        image = white.convert("RGB")
    else:
        image = image.convert("RGB")

    if curated_mode:
        post["ocrStats"] = {"skipped": "curated source"}
    else:
        text_ok, text_reason, text_stats = detect_text_fraction(image, work_dir, log_path)
        if not text_ok:
            return None, None, f"text/collage rejected: {text_reason}"
        post["ocrStats"] = text_stats
    if direct_alpha is not None:
        alpha = direct_alpha
    else:
        try:
            mask = segmenter.predict_mask(image)
        except Exception as error:  # noqa: BLE001
            return None, None, f"segmentation failed: {error}"
        alpha = np.asarray(mask, dtype=np.float32) / 255.0
    max_aspect = 1.35 if str(post.get("source_api", "")).startswith("curated") else MAX_CROP_ASPECT
    ok, reason, stats = analyze_mask(alpha, max_aspect=max_aspect)
    if not ok:
        return None, None, f"mask rejected: {reason} {stats}"
    post["maskStats"] = stats
    # Keep source copy in work dir for debugging rejected/accepted assets only.
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", post["id"] or str(abs(hash(post["url"]))))[:24]
    work_dir.joinpath(f"source-{post['subreddit']}-{safe_id}.jpg").write_bytes(
        (lambda buf: (image.save(buf, "JPEG", quality=90), buf.getvalue())[1])(io.BytesIO())
    )
    return image, alpha, "ok"


def build_ts_module(records: list[dict[str, Any]]) -> str:
    lines = [
        "// Auto-generated by scripts/fetch-figures.py. Do not edit by hand.",
        "export interface FigureRecord {",
        "  index: number;",
        "  label: string;",
        "  group: string;",
        "  file: string;",
        "  mask: string;",
        "  width: number;",
        "  height: number;",
        "  subreddit: string;",
        "  post: string;",
        "  author: string;",
        "}",
        "",
        "export const FIGURES: FigureRecord[] = [",
    ]
    for record in records:
        lines.append(
            "  {"
            f" index: {record['index']},"
            f" label: {json.dumps(record['label'], ensure_ascii=False)},"
            f" group: {json.dumps(record.get('group', ''), ensure_ascii=False)},"
            f" file: {json.dumps(record['file'])},"
            f" mask: {json.dumps(record['mask'])},"
            f" width: {record['width']},"
            f" height: {record['height']},"
            f" subreddit: {json.dumps(record['source']['subreddit'])},"
            f" post: {json.dumps(record['source']['permalink'])},"
            f" author: {json.dumps(record['source']['author'])}"
            " },"
        )
    lines.append("];")
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch and prepare 2D acrylic figure assets.")
    parser.add_argument("--target", type=int, default=12, help="accepted figures to collect")
    parser.add_argument("--max-attempts", type=int, default=140, help="max candidates to try")
    parser.add_argument("--work-dir", default=os.environ.get("FIGURES_WORK_DIR", "/tmp/unwrap-figures-work"))
    parser.add_argument("--refresh", action="store_true", help="ignore cached candidate queue")
    parser.add_argument("--augment", action="store_true", help="fetch only subreddits missing from cache")
    parser.add_argument("--model", choices=sorted(MODEL_SPECS), default=DEFAULT_MODEL)
    parser.add_argument("--curated", action="store_true", help="use the curated popular-character list")
    args = parser.parse_args()

    work_dir = Path(args.work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)
    log_path = work_dir / "pipeline.log"
    if log_path.exists():
        log_path.unlink()
    log(log_path, f"work dir: {work_dir}")

    if args.curated:
        queue = build_curated_candidates(log_path)
    else:
        queue = collect_candidates(log_path, work_dir, refresh=args.refresh, augment=args.augment)
    log(log_path, f"total candidate queue: {len(queue)}")

    model_path = ensure_model(log_path, args.model)
    log(log_path, f"using local segmenter model: {args.model} ({model_path})")
    segmenter = Segmenter(model_path, args.model)

    # Prepare clean staging dirs so a failed run never leaves broken assets behind.
    staging = work_dir / "staging"
    shutil.rmtree(staging, ignore_errors=True)
    stage_assets = staging / "assets"
    stage_masks = staging / "masks"
    stage_assets.mkdir(parents=True, exist_ok=True)
    stage_masks.mkdir(parents=True, exist_ok=True)

    accepted: list[dict[str, Any]] = []
    reject_counts: Counter[str] = Counter()
    reject_log: list[dict[str, Any]] = []
    attempted = 0

    for post in queue:
        if len(accepted) >= args.target or attempted >= args.max_attempts:
            break
        attempted += 1
        log(log_path, f"[{attempted}] r/{post['subreddit']} \"{post['title']}\"")
        image, alpha, reason = process_candidate(post, segmenter, work_dir, log_path)
        if image is None or alpha is None:
            category = reason.split(":", 1)[0]
            reject_counts[category] += 1
            reject_log.append({"url": post["url"], "subreddit": post["subreddit"], "title": post["title"], "reason": reason})
            log(log_path, f"    reject: {reason}")
            time.sleep(0.35)
            continue

        index = len(accepted) + 1
        stem = f"figure-{index:02d}"
        out_webp = stage_assets / f"{stem}.png"
        out_mask = stage_masks / f"{stem}-mask.png"
        asset_info = build_acrylic_asset(image, alpha, out_webp, out_mask)
        label = re.sub(r"\s+", " ", post["title"]).strip()
        record = {
            "index": index,
            "label": label,
            "group": post.get("group", post["subreddit"]),
            "file": f"{stem}.png",
            "mask": f"masks/{stem}-mask.png",
            "width": asset_info["width"],
            "height": asset_info["height"],
            "alphaShare": post.get("maskStats", {}).get("alphaShare"),
            "source": {
                "group": post.get("group", post["subreddit"]),
                "subreddit": post["subreddit"],
                "title": post["title"],
                "author": post["author"],
                "permalink": post["permalink"],
                "url": post["url"],
                "score": post["score"],
                "api": post["source_api"],
            },
            "stats": {
                "mask": post.get("maskStats", {}),
                "assetBytes": asset_info["assetBytes"],
                "maskBytes": asset_info["maskBytes"],
                "contentBox": asset_info["contentBox"],
            },
        }
        accepted.append(record)
        log(log_path, f"    accepted -> {stem} ({asset_info['assetBytes']} B png)")
        time.sleep(0.35)

    if len(accepted) < max(4, min(args.target, 6)):
        log(log_path, f"only {len(accepted)} assets accepted; existing published set kept (need at least {max(4, min(args.target, 6))})")
        return 1

    # Publish atomically-ish: clear old figure files and copy staging output.
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    MASK_DIR.mkdir(parents=True, exist_ok=True)
    for old in OUT_DIR.glob("*.webp"):
        old.unlink()
    for old in OUT_DIR.glob("figure-*.png"):
        old.unlink()
    for old in MASK_DIR.glob("*-mask.png"):
        old.unlink()
    for record in accepted:
        (ROOT / "public" / "figures" / record["file"]).write_bytes((stage_assets / record["file"]).read_bytes())
        (ROOT / "public" / "figures" / record["mask"]).write_bytes((stage_masks / Path(record["mask"]).name).read_bytes())

    manifest = {
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "segmenter": f"rembg {args.model} ONNX (local onnxruntime)",
        "model": args.model,
        "count": len(accepted),
        "figures": accepted,
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    GENERATED_TS.write_text(build_ts_module(accepted), encoding="utf-8")

    report = {
        "accepted": len(accepted),
        "attempted": attempted,
        "queue": len(queue),
        "rejectCounts": dict(reject_counts),
        "rejects": reject_log,
        "figures": [
            {
                "index": record["index"],
                "label": record["label"],
                "subreddit": record["source"]["subreddit"],
                "author": record["source"]["author"],
                "permalink": record["source"]["permalink"],
                "alphaShare": record["alphaShare"],
                "assetBytes": record["stats"]["assetBytes"],
            }
            for record in accepted
        ],
    }
    (work_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(log_path, f"done: accepted {len(accepted)}, attempted {attempted}, rejects {dict(reject_counts)}")
    log(log_path, f"manifest -> {OUT_DIR / 'manifest.json'}")
    log(log_path, f"report -> {work_dir / 'report.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
