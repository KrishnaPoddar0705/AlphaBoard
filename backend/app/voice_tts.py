"""
The voice assistant's spoken replies, in one steady, professional voice.

The browser's own speechSynthesis voices differ by machine and most sound robotic; this
speaks short replies through OpenRouter's /audio/speech (Gemini Flash TTS, the same
provider as the podcast briefs) and returns a WAV. Replies repeat a lot ("Opening the
Thinking Board"), so audio is cached in memory by text. If this fails or is slow, the
browser falls back to its best local voice.

VOICE_TTS_MODEL / VOICE_TTS_VOICE override the model and the voice (Gemini's Algieba,
smooth and professional, by default).
"""
import os
import struct
import threading
from collections import OrderedDict

import httpx

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
MODEL = os.getenv("VOICE_TTS_MODEL") or os.getenv("BRIEF_TTS_MODEL") or "google/gemini-3.8-flash-tts"
VOICE = os.getenv("VOICE_TTS_VOICE", "Algieba")
SAMPLE_RATE = 24_000
MAX_CHARS = 400
CACHE_SIZE = 300

_http = httpx.Client(timeout=12)
_cache: "OrderedDict[str, bytes]" = OrderedDict()
_lock = threading.Lock()


class TtsUnavailable(Exception):
    pass


def _wav(pcm: bytes) -> bytes:
    header = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVE"
    header += b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, SAMPLE_RATE, SAMPLE_RATE * 2, 2, 16)
    header += b"data" + struct.pack("<I", len(pcm))
    return header + pcm


def speak(text: str) -> bytes:
    """WAV bytes for `text`, in the assistant's one voice. Raises TtsUnavailable."""
    voice = VOICE
    text = " ".join(text.split())[:MAX_CHARS]
    if not text:
        raise TtsUnavailable("Nothing to say.")
    key = f"{MODEL}|{voice}|{text}"
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key:
        raise TtsUnavailable("Speech is not configured on the server.")
    try:
        res = _http.post(f"{OPENROUTER_BASE_URL}/audio/speech",
                         json={"model": MODEL, "input": text, "voice": voice, "response_format": "pcm"},
                         headers={"Authorization": f"Bearer {api_key}", "X-Title": "AlphaBoard"})
    except httpx.HTTPError as exc:
        raise TtsUnavailable(f"TTS request failed: {type(exc).__name__}")
    ctype = res.headers.get("content-type", "")
    if res.status_code != 200 or not ctype.startswith("audio/"):
        raise TtsUnavailable(f"TTS HTTP {res.status_code}: {res.text[:200] if not ctype.startswith('audio/') else ctype}")
    if f"rate={SAMPLE_RATE}" not in ctype:
        raise TtsUnavailable(f"unexpected audio format: {ctype}")
    wav = _wav(res.content)
    with _lock:
        _cache[key] = wav
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)
    return wav
