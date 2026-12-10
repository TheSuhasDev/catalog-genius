import { useRef, useState } from "react";
import { transcribeVoice } from "../api.js";

const LANG_OPTIONS = [
  { code: "en", bcp47: "en-IN", label: "EN" },
  { code: "hi", bcp47: "hi-IN", label: "HI" },
  { code: "kn", bcp47: "kn-IN", label: "KN" },
];

export default function VoiceInputButton({ onTranscript, disabled = false }) {
  const [lang, setLang] = useState("en");
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const mediaRecRef = useRef(null);
  const recObjRef = useRef(null);

  async function startVoice() {
    setVoiceError("");
    const SpeechRec =
      typeof window !== "undefined" &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        const langMeta = LANG_OPTIONS.find((l) => l.code === lang) || LANG_OPTIONS[0];
        rec.lang = langMeta.bcp47;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        recObjRef.current = rec;
        rec.onresult = (event) => {
          const text = event.results?.[0]?.[0]?.transcript || "";
          if (text) onTranscript?.(text);
        };
        rec.onerror = (ev) => {
          if (ev?.error && ev.error !== "no-speech" && ev.error !== "aborted") {
            setVoiceError("Speech recognition unavailable; try typing or check mic permissions.");
          }
          setRecording(false);
        };
        rec.onend = () => setRecording(false);
        setRecording(true);
        rec.start();
        return;
      } catch {
        // Fall through to MediaRecorder + backend Whisper
      }
    }

    // Backend Whisper fallback (/api/transcribe -> faster-whisper)
    if (!navigator?.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError("Microphone recording is unavailable in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      const mr = new MediaRecorder(stream);
      mediaRecRef.current = mr;
      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      mr.onstop = async () => {
        for (const t of stream.getTracks()) t.stop();
        setRecording(false);
        if (chunks.length === 0) return;
        setTranscribing(true);
        try {
          const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
          const res = await transcribeVoice(blob, lang);
          if (res?.text) onTranscript?.(res.text);
        } catch (err) {
          setVoiceError(err.message || "Voice transcription failed.");
        } finally {
          setTranscribing(false);
        }
      };
      mr.start();
      setRecording(true);
    } catch {
      setVoiceError("Microphone access denied or unavailable.");
      setRecording(false);
    }
  }

  function stopVoice() {
    if (recObjRef.current) {
      try {
        recObjRef.current.stop();
      } catch {}
    }
    if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
      try {
        mediaRecRef.current.stop();
      } catch {}
    }
    setRecording(false);
  }

  return (
    <span className="voice-wrap">
      <select
        className="input input-voice-lang"
        value={lang}
        onChange={(e) => setLang(e.target.value)}
        aria-label="Voice language"
        disabled={recording || transcribing || disabled}
      >
        {LANG_OPTIONS.map((l) => (
          <option key={l.code} value={l.code}>
            {l.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={`btn btn-sm ${recording ? "btn-danger" : "btn-secondary"}`}
        onClick={recording ? stopVoice : startVoice}
        disabled={disabled || transcribing}
        title="Dictate change request (browser speech or Whisper fallback)"
      >
        {transcribing ? "Transcribing..." : recording ? "Stop mic" : "Voice"}
      </button>
      {voiceError && <span className="voice-err">{voiceError}</span>}
    </span>
  );
}
