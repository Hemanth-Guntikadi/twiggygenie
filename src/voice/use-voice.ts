"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { encodeWav, localCommand, pickVoice, speechText } from "./logic";

export type VoiceState = "idle" | "listening" | "transcribing" | "speaking";
type Lang = "en" | "hinglish" | "hi";
type Heard = (text: string, confidence?: number) => void;

/* The Web Speech API is not in TypeScript's DOM library. */
type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean; start(): void; abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string; confidence: number }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
};
const recognitionClass = () => (typeof window === "undefined" ? undefined
  : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) as (new () => Recognition) | undefined);

const PROBLEMS: Record<string, string> = {
  "not-allowed": "Microphone access is off. Allow it in your browser's site settings, or type below.",
  "service-not-allowed": "Speech recognition is blocked here. You can type below.",
  "audio-capture": "No microphone found. You can type below.",
  network: "Speech recognition needs a connection. You can type below.",
  "no-speech": "I didn't hear anything. Tap the mic to try again, or type below.",
};
const MAX_RECORDING_MS = 12_000;
const SILENCE_MS = 1_600;

export function useVoice(onHeard: Heard) {
  const [state, setState] = useState<VoiceState>("idle");
  const [interim, setInterim] = useState("");
  const [problem, setProblem] = useState("");
  const [muted, setMuted] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [micLang, setMicLang] = useState<"en-IN" | "hi-IN">("en-IN");
  const heard = useRef(onHeard);
  heard.current = onHeard;
  const live = useRef({ handsFree: false, muted: false, micLang: "en-IN", stop: null as (() => void) | null, last: { text: "", lang: "en" as Lang }, speaking: 0 });
  live.current.handsFree = handsFree; live.current.muted = muted; live.current.micLang = micLang;

  const deliver = useCallback((text: string, confidence?: number) => {
    setInterim("");
    const cmd = localCommand(text);
    if (cmd === "stop") { setHandsFree(false); return; }
    if (cmd === "repeat") { speakRef.current(live.current.last.text, live.current.last.lang); return; }
    if (text.trim()) heard.current(text.trim(), confidence);
  }, []);

  const fail = useCallback((code: string) => {
    setProblem(PROBLEMS[code] ?? "Voice stopped working. You can type below.");
    setHandsFree(false);
    setState("idle");
  }, []);

  /** Browsers without speech recognition: record, convert to WAV here, transcribe on our server. */
  const record = useCallback(async () => {
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { return fail((e as Error).name === "NotAllowedError" ? "not-allowed" : "audio-capture"); }
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(analyser);
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    let spoke = false, quietSince = Date.now(), dropped = false;
    const began = Date.now();
    const level = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(level);
      const loud = level.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0) > 12;
      if (loud) { spoke = true; quietSince = Date.now(); }
      if (Date.now() - began > MAX_RECORDING_MS || (spoke && Date.now() - quietSince > SILENCE_MS) || (!spoke && Date.now() - began > 6000)) recorder.stop();
    }, 100);
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = async () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      live.current.stop = null;
      try {
        if (dropped) return setState("idle");
        if (!spoke) return fail("no-speech");
        setState("transcribing");
        const decoded = await ctx.decodeAudioData(await new Blob(chunks).arrayBuffer());
        const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16_000), 16_000);
        const src = off.createBufferSource();
        src.buffer = decoded; src.connect(off.destination); src.start();
        const wav = encodeWav((await off.startRendering()).getChannelData(0), 16_000);
        const r = await fetch("/api/transcribe", { method: "POST", headers: { "content-type": "audio/wav" }, body: wav });
        const j = await r.json();
        if (!r.ok) { setProblem(j.error?.message ?? "Could not transcribe that. You can type below."); setHandsFree(false); return setState("idle"); }
        setState("idle");
        if (j.text) deliver(j.text); else fail("no-speech");
      } catch { fail("network"); } finally { void ctx.close(); }
    };
    live.current.stop = () => { dropped = true; if (recorder.state !== "inactive") recorder.stop(); };
    recorder.start();
    setState("listening");
  }, [deliver, fail]);

  const listen = useCallback(() => {
    if (live.current.stop) return;
    window.speechSynthesis?.cancel(); // tapping the mic interrupts Genie; they are never on together
    live.current.speaking++;
    setProblem(""); setInterim("");
    const R = recognitionClass();
    if (!R) {
      if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices) return fail("service-not-allowed");
      return void record();
    }
    const rec = new R();
    rec.lang = live.current.micLang; rec.interimResults = true; rec.continuous = false;
    let final = "", confidence: number | undefined, error = "", dropped = false;
    rec.onresult = (e) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i][0].transcript;
        if (e.results[i].isFinal) { final = text; const c = e.results[i][0].confidence; confidence = c > 0 ? c : undefined; } // Android reports 0 for "unknown"
      }
      setInterim(text);
    };
    rec.onerror = (e) => { error = e.error; };
    rec.onend = () => {
      live.current.stop = null;
      setState("idle");
      if (dropped) return setInterim("");
      if (final) return deliver(final, confidence);
      if (error !== "aborted") fail(error || "no-speech");
    };
    live.current.stop = () => { dropped = true; rec.abort(); };
    try { rec.start(); setState("listening"); } catch { live.current.stop = null; fail("network"); }
  }, [deliver, fail, record]);

  const speak = useCallback((text: string, lang: Lang) => {
    live.current.last = { text, lang };
    live.current.stop?.(); // never listen to ourselves
    const synth = window.speechSynthesis;
    const turn = ++live.current.speaking;
    const done = () => {
      if (turn !== live.current.speaking) return; // interrupted or replaced
      setState("idle");
      if (live.current.handsFree) setTimeout(() => { if (turn === live.current.speaking && live.current.handsFree) listen(); }, 250);
    };
    if (!synth || live.current.muted || !text) return done();
    synth.cancel();
    const u = new SpeechSynthesisUtterance(speechText(text, lang));
    const voice = pickVoice(synth.getVoices(), lang);
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? (lang === "hi" ? "hi-IN" : "en-IN");
    u.onend = done; u.onerror = done;
    setState("speaking");
    synth.speak(u);
  }, [listen]);
  const speakRef = useRef(speak);
  speakRef.current = speak;

  const silence = useCallback(() => { live.current.speaking++; window.speechSynthesis?.cancel(); live.current.stop?.(); setState("idle"); }, []);
  useEffect(() => {
    window.speechSynthesis?.getVoices(); // starts loading the list
    return () => { window.speechSynthesis?.cancel(); live.current.stop?.(); };
  }, []);

  return { state, interim, problem, muted, handsFree, micLang, setMicLang, listen, speak, silence,
    toggleMute: () => { if (!muted) silence(); setMuted(!muted); },
    toggleHandsFree: () => { if (handsFree) { setHandsFree(false); silence(); } else { setHandsFree(true); live.current.handsFree = true; listen(); } } };
}
