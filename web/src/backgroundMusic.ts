export type BackgroundMusicTrackId =
  | "none"
  | "lofi_studio"
  | "synthwave_pulse"
  | "ambient_pad"
  | "acoustic_chill"
  | "podcast_groove"
  | "upbeat_vlog";

export interface BackgroundMusicTrack {
  id: Exclude<BackgroundMusicTrackId, "none">;
  title: string;
  mood: string;
  bpm: number;
  style: "lofi" | "synthwave" | "ambient" | "acoustic" | "groove" | "upbeat";
  rootHz: number;
  chordProgression: number[][];
}

export const DEFAULT_BACKGROUND_MUSIC_VOLUME = 35;

export const BACKGROUND_MUSIC_TRACKS: readonly BackgroundMusicTrack[] = [
  {
    id: "lofi_studio",
    title: "Lo-Fi Studio Beat",
    mood: "Chill",
    bpm: 82,
    style: "lofi",
    rootHz: 220, // A3
    chordProgression: [
      [0, 3, 7, 10], // Am7
      [-5, -2, 2, 5], // Dm7
      [-7, -3, 0, 4], // Gmaj7 -> C/G feel
      [-4, 0, 3, 7] // Fmaj7
    ]
  },
  {
    id: "synthwave_pulse",
    title: "Synthwave Pulse",
    mood: "Neon",
    bpm: 108,
    style: "synthwave",
    rootHz: 196, // G3
    chordProgression: [
      [0, 3, 7, 12],
      [-4, 0, 3, 8],
      [-2, 2, 5, 10],
      [-5, -1, 2, 7]
    ]
  },
  {
    id: "ambient_pad",
    title: "Ambient Horizon",
    mood: "Atmosphere",
    bpm: 70,
    style: "ambient",
    rootHz: 261.63, // C4
    chordProgression: [
      [0, 4, 7, 11],
      [-3, 0, 4, 7],
      [-7, -3, 0, 4],
      [-5, -1, 2, 7]
    ]
  },
  {
    id: "acoustic_chill",
    title: "Acoustic Chill",
    mood: "Warm",
    bpm: 92,
    style: "acoustic",
    rootHz: 293.66, // D4
    chordProgression: [
      [0, 4, 7, 12],
      [-5, -1, 2, 7],
      [-3, 0, 4, 7],
      [-7, -3, 0, 4]
    ]
  },
  {
    id: "podcast_groove",
    title: "Podcast Intro Groove",
    mood: "Talk",
    bpm: 100,
    style: "groove",
    rootHz: 174.61, // F3
    chordProgression: [
      [0, 3, 7, 10],
      [5, 8, 12, 15],
      [3, 7, 10, 14],
      [-2, 2, 5, 9]
    ]
  },
  {
    id: "upbeat_vlog",
    title: "Upbeat Vlog Tempo",
    mood: "Energy",
    bpm: 118,
    style: "upbeat",
    rootHz: 246.94, // B3
    chordProgression: [
      [0, 4, 7, 11],
      [-5, -1, 2, 6],
      [-3, 1, 4, 9],
      [-7, -3, 0, 4]
    ]
  }
] as const;

export function resolveBackgroundMusicTrack(
  trackId?: string | null
): BackgroundMusicTrack | null {
  const clean = (trackId || "").trim().toLowerCase();
  if (!clean || clean === "none") return null;
  return BACKGROUND_MUSIC_TRACKS.find((track) => track.id === clean) || null;
}

export function clampBackgroundMusicVolume(volume?: number | null): number {
  if (typeof volume !== "number" || !Number.isFinite(volume)) {
    return DEFAULT_BACKGROUND_MUSIC_VOLUME;
  }
  return Math.min(100, Math.max(0, Math.round(volume)));
}

export function formatBackgroundMusicBadge(
  trackId?: string | null,
  volume?: number | null
): string {
  const track = resolveBackgroundMusicTrack(trackId);
  if (!track) return "";
  const pct = clampBackgroundMusicVolume(volume);
  return `${track.title} · ${pct}%`;
}

function semitoneToHz(rootHz: number, semitones: number): number {
  return rootHz * Math.pow(2, semitones / 12);
}

class StudioBackgroundMusicEngine {
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private schedulerId: number | null = null;
  private activeTrackId: Exclude<BackgroundMusicTrackId, "none"> | null = null;
  private volumePct = DEFAULT_BACKGROUND_MUSIC_VOLUME;
  private stepIndex = 0;
  private activeNodes: Set<AudioNode> = new Set();

  getActiveTrackId(): Exclude<BackgroundMusicTrackId, "none"> | null {
    return this.activeTrackId;
  }

  private ensureContext(): { ctx: AudioContext; master: GainNode } | null {
    if (typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.audioCtx || this.audioCtx.state === "closed") {
      this.audioCtx = new AudioCtx();
      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = this.toLinearGain(this.volumePct);
      this.masterGain.connect(this.audioCtx.destination);
    }
    if (this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => {});
    }
    if (!this.masterGain) {
      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = this.toLinearGain(this.volumePct);
      this.masterGain.connect(this.audioCtx.destination);
    }
    return { ctx: this.audioCtx, master: this.masterGain };
  }

  private toLinearGain(pct: number): number {
    const safe = clampBackgroundMusicVolume(pct);
    return (safe / 100) * 0.24;
  }

  setVolume(volumePct: number): void {
    this.volumePct = clampBackgroundMusicVolume(volumePct);
    if (this.audioCtx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.toLinearGain(this.volumePct),
        this.audioCtx.currentTime,
        0.04
      );
    }
  }

  play(trackId: string | null | undefined, volumePct = this.volumePct): boolean {
    const track = resolveBackgroundMusicTrack(trackId);
    if (!track) {
      this.stop();
      return false;
    }

    this.volumePct = clampBackgroundMusicVolume(volumePct);
    const engine = this.ensureContext();
    if (!engine) return false;

    if (this.activeTrackId === track.id && this.schedulerId !== null) {
      this.setVolume(this.volumePct);
      return true;
    }

    this.stopSchedulerOnly();
    this.activeTrackId = track.id;
    this.stepIndex = 0;
    this.setVolume(this.volumePct);

    const stepMs = Math.max(180, Math.round((60 / track.bpm / 2) * 1000));
    const triggerStep = () => {
      if (!this.activeTrackId || this.activeTrackId !== track.id) return;
      this.scheduleStep(track, stepMs / 1000);
      this.stepIndex = (this.stepIndex + 1) % 32;
    };

    triggerStep();
    this.schedulerId = window.setInterval(triggerStep, stepMs);
    return true;
  }

  private scheduleStep(track: BackgroundMusicTrack, stepSec: number): void {
    const ctx = this.audioCtx;
    const master = this.masterGain;
    if (!ctx || !master) return;

    const now = ctx.currentTime + 0.015;
    const barIdx = Math.floor(this.stepIndex / 8) % track.chordProgression.length;
    const stepInBar = this.stepIndex % 8;
    const chord = track.chordProgression[barIdx];

    // Warm chord pad on beat 1 of each bar
    if (stepInBar === 0) {
      const chordDur = stepSec * 7.6;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value =
        track.style === "synthwave" ? 1900 : track.style === "ambient" ? 1100 : 1450;

      const padGain = ctx.createGain();
      padGain.gain.setValueAtTime(0.001, now);
      padGain.gain.linearRampToValueAtTime(0.28, now + Math.min(0.35, chordDur * 0.2));
      padGain.gain.exponentialRampToValueAtTime(0.001, now + chordDur);

      filter.connect(padGain);
      padGain.connect(master);

      for (const semi of chord) {
        const osc = ctx.createOscillator();
        osc.type =
          track.style === "synthwave"
            ? "sawtooth"
            : track.style === "acoustic"
              ? "triangle"
              : "sine";
        osc.frequency.setValueAtTime(semitoneToHz(track.rootHz, semi), now);
        osc.connect(filter);
        osc.start(now);
        osc.stop(now + chordDur + 0.03);
        this.trackOsc(osc);
      }
    }

    // Melodic arpeggio / pluck on off-beats for rhythmic interest
    const playPluck =
      track.style !== "ambient" &&
      (stepInBar % 2 === 0 || (track.style === "upbeat" && stepInBar === 5));
    if (playPluck) {
      const noteIdx = stepInBar % chord.length;
      const freq = semitoneToHz(track.rootHz * 2, chord[noteIdx]);
      const osc = ctx.createOscillator();
      osc.type = track.style === "synthwave" || track.style === "upbeat" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now);

      const env = ctx.createGain();
      const dur = Math.min(0.36, stepSec * 1.4);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(track.style === "lofi" ? 0.14 : 0.18, now + 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(env);
      env.connect(master);
      osc.start(now);
      osc.stop(now + dur + 0.02);
      this.trackOsc(osc);
    }

    // Soft sub bass pulse on beats 0 & 4
    if (stepInBar === 0 || (stepInBar === 4 && track.style !== "ambient")) {
      const bassOsc = ctx.createOscillator();
      bassOsc.type = "sine";
      bassOsc.frequency.setValueAtTime(semitoneToHz(track.rootHz * 0.5, chord[0]), now);

      const bassGain = ctx.createGain();
      const dur = stepSec * 2.4;
      bassGain.gain.setValueAtTime(0.001, now);
      bassGain.gain.linearRampToValueAtTime(0.34, now + 0.02);
      bassGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      bassOsc.connect(bassGain);
      bassGain.connect(master);
      bassOsc.start(now);
      bassOsc.stop(now + dur + 0.02);
      this.trackOsc(bassOsc);
    }
  }

  private trackOsc(osc: OscillatorNode): void {
    this.activeNodes.add(osc);
    osc.onended = () => {
      this.activeNodes.delete(osc);
      try {
        osc.disconnect();
      } catch {
        // ignore
      }
    };
  }

  private stopSchedulerOnly(): void {
    if (this.schedulerId !== null && typeof window !== "undefined") {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    this.activeNodes.forEach((node) => {
      try {
        if ("stop" in node && typeof (node as OscillatorNode).stop === "function") {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // ignore
      }
    });
    this.activeNodes.clear();
  }

  stop(): void {
    this.activeTrackId = null;
    this.stopSchedulerOnly();
  }
}

export const backgroundMusicPlayer = new StudioBackgroundMusicEngine();
