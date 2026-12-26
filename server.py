#!/usr/bin/env python3
"""Lokálny server pre Lyrics Generator.

- servíruje LyricsGenerator.html na http://localhost:5173
- /api/align: zarovná text skladby na zvuk (stable-ts / Whisper) a vráti čas každého riadku

Spustenie:  Mac: spustit.command (alebo .venv/bin/python server.py)
            Windows: spustit.bat (alebo .venv\\Scripts\\python server.py)
"""
import json, os, struct, subprocess, sys, threading, time, traceback, uuid, webbrowser
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODELS = Path(os.environ.get("LYRICS_DATA") or ROOT) / "models"  # desktopová appka má dáta mimo svojho balíka
os.environ.setdefault("TORCH_HOME", str(MODELS / "torch"))  # demucs a pod. – v priečinku projektu
PORT = int(os.environ.get("PORT", "5173"))
SR = 16000

JOBS = {}
MODEL_CACHE = {}
LOCK = threading.Lock()  # na GPU naraz len jedna úloha


def pick_device():
    """cuda (NVIDIA) → mps (grafika Apple) → cpu"""
    import torch
    if torch.cuda.is_available():
        return "cuda", torch.cuda.get_device_name(0)
    if torch.backends.mps.is_available():
        return "mps", "grafika Apple"
    return "cpu", "procesor"


def patch_dtw():
    """Whisper počíta DTW vo float64, ktoré grafika Apple nevie – tenzor treba najprv presunúť na CPU."""
    import stable_whisper.timing as st
    import whisper.timing as wt

    def dtw(x):
        return wt.dtw_cpu(x.detach().cpu().double().numpy())
    st.dtw = wt.dtw = dtw


def status_info():
    info = {"ok": True, "align": False}
    try:
        import stable_whisper  # noqa: F401
        info.update(align=True, device=pick_device()[1])
        try:
            import demucs  # noqa: F401
            info["demucs"] = True
        except ImportError:
            info["demucs"] = False
    except ImportError as e:
        info["error"] = f"chýba balík: {e.name}"
    return info


def get_model(name, dev):
    import torch, stable_whisper
    if (name, dev) not in MODEL_CACHE:
        MODEL_CACHE.clear()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        elif torch.backends.mps.is_available():
            torch.mps.empty_cache()
        patch_dtw()
        MODEL_CACHE[name, dev] = stable_whisper.load_model(name, device=dev, download_root=str(MODELS / "whisper"))
    return MODEL_CACHE[name, dev]


def split_by_words(result, lines):
    """Záloha: ak sa počet segmentov nezhoduje s riadkami, rozdelí slová postupne podľa počtu slov v riadkoch."""
    words = [w for seg in result.segments for w in seg.words]
    out, k = [], 0
    for ln in lines:
        n = max(1, len(ln.split()))
        chunk = words[k:k + n]
        k += n
        if chunk:
            out.append({"start": float(chunk[0].start), "end": float(chunk[-1].end)})
        else:
            out.append(None)
    return out


def run_align(job, pcm, opts):
    import numpy as np
    lines = [str(x).strip() for x in opts.get("lines", []) if str(x).strip()]
    lang = opts.get("language") or None
    model_name = opts.get("model") or "medium"
    vocals = bool(opts.get("vocals"))
    with LOCK:
        t0 = time.time()
        job.update(state="running", message=f"Načítavam model {model_name}… (prvýkrát sa sťahuje)")
        dev = pick_device()[0]
        model = get_model(model_name, dev)
        audio = np.frombuffer(pcm, dtype=np.float32).copy()
        job["message"] = ("Oddeľujem vokál a z" if vocals else "Z") + f"arovnávam {len(lines)} riadkov na {len(audio) / SR / 60:.1f} min zvuku…"
        kw = dict(language=lang, original_split=True)
        if vocals:
            kw.update(denoiser="demucs", denoiser_options={"device": dev})
        try:
            result = model.align(audio.copy(), "\n".join(lines), **kw)
        except Exception:  # noqa: BLE001
            if dev != "mps":
                raise
            # niektorú operáciu grafika Apple nemusí vedieť → to isté na procesore
            traceback.print_exc()
            job["message"] = "Grafika to nezvládla, skúšam na procesore…"
            if vocals:
                kw["denoiser_options"] = {"device": "cpu"}
            result = get_model(model_name, "cpu").align(audio.copy(), "\n".join(lines), **kw)
        if result is None:
            raise RuntimeError("zarovnanie zlyhalo (skús iný jazyk alebo model)")
        segs = result.segments
        if len(segs) == len(lines):
            times = [{"start": float(s.start), "end": float(s.end)} for s in segs]
        else:
            times = split_by_words(result, lines)
        job.update(state="done", message=f"Hotovo za {time.time() - t0:.0f} s", result={"lines": times, "language": result.language})


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def log_message(self, fmt, *args):
        if "/api/job/" not in self.path:
            sys.stderr.write("%s\n" % (fmt % args))

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/":
            self.send_response(302)
            self.send_header("Location", "/LyricsGenerator.html")
            self.end_headers()
            return
        if self.path == "/api/ping":
            return self.send_json({"ok": True})
        if self.path == "/api/status":
            return self.send_json(status_info())
        if self.path.startswith("/api/job/"):
            job = JOBS.get(self.path.rsplit("/", 1)[-1])
            if not job:
                return self.send_json({"state": "error", "message": "neznáma úloha"}, 404)
            return self.send_json({k: v for k, v in job.items() if k != "thread"})
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/align":
            return self.send_json({"error": "not found"}, 404)
        n = int(self.headers.get("Content-Length", "0"))
        data = self.rfile.read(n)
        jl = struct.unpack("<I", data[:4])[0]
        opts = json.loads(data[4:4 + jl].decode("utf-8"))
        pcm = data[4 + jl:]
        jid = uuid.uuid4().hex[:12]
        job = {"state": "queued", "message": "Čakám…", "started": time.time()}
        JOBS[jid] = job

        def work():
            try:
                run_align(job, pcm, opts)
            except Exception as e:  # noqa: BLE001
                traceback.print_exc()
                msg = str(e)
                if "out of memory" in msg.lower():
                    msg = "grafike došla pamäť — skús menší model (small)"
                job.update(state="error", message=msg)

        threading.Thread(target=work, daemon=True).start()
        self.send_json({"job": jid})


def open_app(url):
    """Na Macu radšej Chromium prehliadač (export je v ňom odskúšaný), inak predvolený."""
    if sys.platform == "darwin":
        for name in ("Google Chrome", "Brave Browser", "Microsoft Edge"):
            if subprocess.run(["open", "-a", name, url], stderr=subprocess.DEVNULL).returncode == 0:
                return
    webbrowser.open(url)


def quit_with_parent():
    """Keď desktopová appka spadne, server nesmie ostať bežať."""
    parent = os.getppid()
    while os.getppid() == parent:
        time.sleep(2)
    os._exit(0)


def main():
    if os.environ.get("LYRICS_CHILD"):
        threading.Thread(target=quit_with_parent, daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://localhost:{PORT}/LyricsGenerator.html"
    info = status_info()
    print(f"Lyrics Generator beží na {url}")
    print("Zarovnanie textu:", f"áno ({info.get('device')})" if info["align"] else f"nie — {info.get('error')}")
    if "--open" in sys.argv:
        open_app(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
