import http.server
import json
import os
import re
import shutil
import socketserver
import struct
import subprocess
import sys
import tempfile
import urllib.parse
import uuid

DIRECTORY = os.path.dirname(os.path.abspath(__file__))
EXPORT_DIR = os.path.join(DIRECTORY, "output", "mp4_exports")
os.makedirs(EXPORT_DIR, exist_ok=True)


def find_ffmpeg():
    # 1. Bundled portable FFmpeg (zero external setup required!)
    local_bin = os.path.join(DIRECTORY, "bin", "ffmpeg.exe")
    if os.path.isfile(local_bin):
        return local_bin
    # 2. Optional imageio-ffmpeg fallback
    try:
        import imageio_ffmpeg
        p = imageio_ffmpeg.get_ffmpeg_exe()
        if p and os.path.isfile(p):
            return p
    except Exception:
        pass
    # 3. System PATH fallback
    return shutil.which("ffmpeg")


FFMPEG_EXE = find_ffmpeg()
PORT = int(os.environ.get("PORT", "3000"))
RENDER_JOBS = {}


def has_audio_stream(ffmpeg_exe, input_path):
    p = subprocess.run([ffmpeg_exe, "-i", input_path], capture_output=True, text=True)
    return "Audio:" in (p.stderr or "")


class QuardsStudioHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def _send_json(self, code, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path in ("/", ""):
            self.send_response(302)
            self.send_header("Location", "/engine/quards_studio.html")
            self.end_headers()
            return

        if parsed.path == "/api/sfx/list":
            sfx_dir = os.path.join(DIRECTORY, "assets", "sfx", "quards")
            allowed_ext = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".aac"}
            found = {}
            if os.path.isdir(sfx_dir):
                for fn in sorted(os.listdir(sfx_dir)):
                    stem, ext = os.path.splitext(fn)
                    if ext.lower() in allowed_ext:
                        slot = stem.lower().strip()
                        if slot not in found:
                            found[slot] = {
                                "filename": fn,
                                "url": f"/assets/sfx/quards/{urllib.parse.quote(fn)}"
                            }
            self._send_json(200, {"brand": "quards", "files": found})
            return

        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)

        if not FFMPEG_EXE or not os.path.exists(FFMPEG_EXE):
            self.send_error(500, "FFmpeg binary not available")
            return

        # ------------------------------------------------------------
        # FAST WEBCODECS H.264 ANNEX-B + WAV -> MP4 MUXER (2-STEP)
        # ------------------------------------------------------------
        if parsed.path == "/api/render/mux-h264":
            raw_name = (qs.get("name", ["quards_export.mp4"])[0] or "quards_export.mp4")
            safe_name = re.sub(r"[^a-zA-Z0-9_.-]+", "_", raw_name)
            if not safe_name.lower().endswith(".mp4"):
                safe_name = os.path.splitext(safe_name)[0] + ".mp4"
            fps = max(24, min(60, int(qs.get("fps", ["30"])[0] or "30")))
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length) if length > 4 else b""
            if len(body) < 8:
                self.send_error(400, "Empty H.264 payload")
                return

            h264_len = struct.unpack_from("<I", body, 0)[0]
            h264_bytes = body[4:4 + h264_len]
            wav_bytes = body[4 + h264_len:]
            job_dir = tempfile.mkdtemp(prefix="quards_mux_")
            out_mp4 = os.path.join(EXPORT_DIR, safe_name)

            try:
                h264_path = os.path.join(job_dir, "video.h264")
                with open(h264_path, "wb") as vf:
                    vf.write(h264_bytes)

                wav_path = os.path.join(job_dir, "audio.wav")
                has_wav = len(wav_bytes) > 64
                if has_wav:
                    with open(wav_path, "wb") as wf:
                        wf.write(wav_bytes)

                v_mp4 = os.path.join(job_dir, "video_only.mp4")
                step1 = subprocess.run([
                    FFMPEG_EXE, "-y",
                    "-r", str(fps), "-f", "h264", "-i", h264_path,
                    "-c:v", "copy",
                    "-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1",
                    v_mp4
                ], capture_output=True, text=True)

                if step1.returncode != 0 or not os.path.exists(v_mp4):
                    step1 = subprocess.run([
                        FFMPEG_EXE, "-y",
                        "-r", str(fps), "-f", "h264", "-i", h264_path,
                        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                        "-c:v", "libx264", "-profile:v", "high", "-level", "4.2",
                        "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
                        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
                        v_mp4
                    ], capture_output=True, text=True)

                if has_wav:
                    cmd = [
                        FFMPEG_EXE, "-y",
                        "-i", v_mp4, "-i", wav_path,
                        "-map", "0:v:0", "-map", "1:a:0",
                        "-c:v", "copy",
                        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                        "-shortest", "-movflags", "+faststart",
                        out_mp4
                    ]
                else:
                    cmd = [
                        FFMPEG_EXE, "-y",
                        "-i", v_mp4,
                        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
                        "-map", "0:v:0", "-map", "1:a:0",
                        "-c:v", "copy",
                        "-c:a", "aac", "-b:a", "128k",
                        "-shortest", "-movflags", "+faststart",
                        out_mp4
                    ]

                res = subprocess.run(cmd, capture_output=True, text=True)
                if res.returncode != 0 or not os.path.exists(out_mp4):
                    sys.stderr.write(f"[!] H.264 mux error:\n{res.stderr}\n")
                    self.send_error(500, "FFmpeg H.264 mux failed")
                    return

                with open(out_mp4, "rb") as mf:
                    mp4_bytes = mf.read()

                self.send_response(200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(len(mp4_bytes)))
                self.send_header("Content-Disposition", f'attachment; filename="{safe_name}"')
                self.end_headers()
                self.wfile.write(mp4_bytes)
                print(f"[OK] QUARDS {fps}fps MP4: {out_mp4} ({len(mp4_bytes) // 1024} KB)", flush=True)
            finally:
                shutil.rmtree(job_dir, ignore_errors=True)
            return

        # ------------------------------------------------------------
        # DETERMINISTIC FRAME-BY-FRAME JPEG BATCH FALLBACK
        # ------------------------------------------------------------
        if parsed.path == "/api/render/start":
            raw_name = (qs.get("name", ["quards_export.mp4"])[0] or "quards_export.mp4")
            safe_name = re.sub(r"[^a-zA-Z0-9_.-]+", "_", raw_name)
            if not safe_name.lower().endswith(".mp4"):
                safe_name = os.path.splitext(safe_name)[0] + ".mp4"
            fps = max(24, min(60, int(qs.get("fps", ["30"])[0] or "30")))
            job_id = uuid.uuid4().hex[:12]
            job_dir = tempfile.mkdtemp(prefix=f"quards_render_{job_id}_")
            RENDER_JOBS[job_id] = {"dir": job_dir, "name": safe_name, "fps": fps, "frames": 0}
            self._send_json(200, {"job": job_id, "name": safe_name, "fps": fps})
            return

        if parsed.path == "/api/render/batch":
            job_id = (qs.get("job", [""])[0] or "")
            job = RENDER_JOBS.get(job_id)
            if not job:
                self.send_error(404, "Unknown render job")
                return
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length) if length > 0 else b""
            offset = 0
            count = 0
            while offset + 8 <= len(body):
                frame_idx, blen = struct.unpack_from("<II", body, offset)
                offset += 8
                if offset + blen > len(body):
                    break
                fpath = os.path.join(job["dir"], f"frame_{frame_idx:05d}.jpg")
                with open(fpath, "wb") as f:
                    f.write(body[offset:offset + blen])
                offset += blen
                count += 1
            job["frames"] += count
            self._send_json(200, {"ok": True, "written": count, "total": job["frames"]})
            return

        if parsed.path == "/api/render/finish":
            job_id = (qs.get("job", [""])[0] or "")
            job = RENDER_JOBS.pop(job_id, None)
            if not job:
                self.send_error(404, "Unknown render job")
                return
            length = int(self.headers.get("Content-Length", "0"))
            wav_bytes = self.rfile.read(length) if length > 0 else b""
            job_dir = job["dir"]
            out_mp4 = os.path.join(EXPORT_DIR, job["name"])
            fps = job["fps"]
            frame_pattern = os.path.join(job_dir, "frame_%05d.jpg")

            try:
                wav_path = os.path.join(job_dir, "audio.wav")
                has_wav = len(wav_bytes) > 64
                if has_wav:
                    with open(wav_path, "wb") as wf:
                        wf.write(wav_bytes)

                if has_wav:
                    cmd = [
                        FFMPEG_EXE, "-y",
                        "-framerate", str(fps), "-i", frame_pattern,
                        "-i", wav_path,
                        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                        "-c:v", "libx264", "-profile:v", "high", "-level", "4.2",
                        "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
                        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
                        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                        "-shortest", "-movflags", "+faststart",
                        out_mp4
                    ]
                else:
                    cmd = [
                        FFMPEG_EXE, "-y",
                        "-framerate", str(fps), "-i", frame_pattern,
                        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
                        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                        "-c:v", "libx264", "-profile:v", "high", "-level", "4.2",
                        "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
                        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
                        "-c:a", "aac", "-b:a", "128k",
                        "-shortest", "-movflags", "+faststart",
                        out_mp4
                    ]

                res = subprocess.run(cmd, capture_output=True, text=True)
                if res.returncode != 0 or not os.path.exists(out_mp4):
                    sys.stderr.write(f"[!] Deterministic FFmpeg error:\n{res.stderr}\n")
                    self.send_error(500, "FFmpeg deterministic render failed")
                    return

                with open(out_mp4, "rb") as mf:
                    mp4_bytes = mf.read()

                self.send_response(200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(len(mp4_bytes)))
                self.send_header("Content-Disposition", f'attachment; filename="{job["name"]}"')
                self.end_headers()
                self.wfile.write(mp4_bytes)
                print(f"[OK] QUARDS Batch {fps}fps MP4 ({job['frames']} frames): {out_mp4}", flush=True)
            finally:
                shutil.rmtree(job_dir, ignore_errors=True)
            return

        self.send_error(404, "Unknown endpoint")


class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    print(f"[*] QUARDS Cinema Studio 8.0 running on http://localhost:{PORT}/engine/quards_studio.html", flush=True)
    print(f"[*] QUARDS Content Hub:                http://localhost:{PORT}/engine/hub.html", flush=True)
    print(f"[*] Portable FFmpeg binary:            {FFMPEG_EXE}", flush=True)
    with ReusableTCPServer(("", PORT), QuardsStudioHandler) as httpd:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n[!] Server stopped.")
