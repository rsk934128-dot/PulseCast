export type VoiceEffectId = "natural" | "robot" | "echo" | "helium" | "deep" | "radio";

export interface VoiceEffectPreset {
  id: VoiceEffectId;
  label: string;
  shortHint: string;
  pitchRatio: number;
  ringModHz: number;
  ringMix: number;
  robotCombMix: number;
  echoMix: number;
  echoFeedback: number;
  highpassHz: number;
  lowpassHz: number;
  midBoostHz: number;
  midBoostDb: number;
  midBoostQ: number;
  drive: number;
}

export const VOICE_EFFECT_PRESETS: readonly VoiceEffectPreset[] = [
  {
    id: "natural",
    label: "Natural",
    shortHint: "Clean studio mic",
    pitchRatio: 1.0,
    ringModHz: 0,
    ringMix: 0,
    robotCombMix: 0,
    echoMix: 0,
    echoFeedback: 0,
    highpassHz: 75,
    lowpassHz: 14000,
    midBoostHz: 1200,
    midBoostDb: 0,
    midBoostQ: 1.0,
    drive: 0
  },
  {
    id: "robot",
    label: "Robot",
    shortHint: "Metallic vocoder synth",
    pitchRatio: 0.96,
    ringModHz: 92,
    ringMix: 0.78,
    robotCombMix: 0.36,
    echoMix: 0,
    echoFeedback: 0,
    highpassHz: 180,
    lowpassHz: 4200,
    midBoostHz: 1050,
    midBoostDb: 5.5,
    midBoostQ: 1.8,
    drive: 18
  },
  {
    id: "echo",
    label: "Echo",
    shortHint: "Spacious studio cavern",
    pitchRatio: 1.0,
    ringModHz: 0,
    ringMix: 0,
    robotCombMix: 0,
    echoMix: 0.62,
    echoFeedback: 0.44,
    highpassHz: 85,
    lowpassHz: 12000,
    midBoostHz: 1500,
    midBoostDb: 1.5,
    midBoostQ: 0.9,
    drive: 0
  },
  {
    id: "helium",
    label: "Helium",
    shortHint: "High-pitched voice",
    pitchRatio: 1.46,
    ringModHz: 0,
    ringMix: 0,
    robotCombMix: 0,
    echoMix: 0,
    echoFeedback: 0,
    highpassHz: 160,
    lowpassHz: 15000,
    midBoostHz: 2600,
    midBoostDb: 4.0,
    midBoostQ: 1.0,
    drive: 0
  },
  {
    id: "deep",
    label: "Deep",
    shortHint: "Low bass resonance",
    pitchRatio: 0.72,
    ringModHz: 0,
    ringMix: 0,
    robotCombMix: 0,
    echoMix: 0,
    echoFeedback: 0,
    highpassHz: 55,
    lowpassHz: 6200,
    midBoostHz: 210,
    midBoostDb: 5.0,
    midBoostQ: 0.85,
    drive: 6
  },
  {
    id: "radio",
    label: "Radio",
    shortHint: "Vintage walkie-talkie",
    pitchRatio: 1.0,
    ringModHz: 0,
    ringMix: 0,
    robotCombMix: 0,
    echoMix: 0.14,
    echoFeedback: 0.15,
    highpassHz: 520,
    lowpassHz: 2400,
    midBoostHz: 1450,
    midBoostDb: 6.5,
    midBoostQ: 1.7,
    drive: 34
  }
] as const;

export function getVoiceEffectPreset(id: VoiceEffectId): VoiceEffectPreset {
  return VOICE_EFFECT_PRESETS.find((preset) => preset.id === id) || VOICE_EFFECT_PRESETS[0];
}

export function summarizeAppliedVoiceEffects(usedEffects: VoiceEffectId[]): string {
  const nonNatural = Array.from(
    new Set(usedEffects.filter((effect) => effect !== "natural"))
  );
  if (nonNatural.length === 0) return "";
  const labels = nonNatural.map((id) => getVoiceEffectPreset(id).label);
  if (labels.length === 1) {
    return `Voice FX: ${labels[0]}`;
  }
  return `Voice FX: ${labels.join(" + ")}`;
}

/**
 * Pure dual-tap Hann-squared overlap-add delay-line pitch shifter.
 * Exported so both ScriptProcessorNode fallback and unit tests share exact DSP math.
 */
export class PitchShiftProcessor {
  private readonly ringSize = 8192;
  private readonly ringMask = 8191;
  private readonly windowSamples = 2048;
  private readonly minDelaySamples = 16;
  private readonly ring = new Float32Array(8192);
  private writeIndex = 0;
  private phase = 0;
  private targetRatio = 1.0;
  private currentRatio = 1.0;

  constructor(initialRatio = 1.0) {
    const clamped = PitchShiftProcessor.clampRatio(initialRatio);
    this.targetRatio = clamped;
    this.currentRatio = clamped;
  }

  static clampRatio(ratio: number): number {
    if (!Number.isFinite(ratio)) return 1.0;
    return Math.min(2.0, Math.max(0.5, ratio));
  }

  setRatio(ratio: number): void {
    this.targetRatio = PitchShiftProcessor.clampRatio(ratio);
  }

  getRatio(): number {
    return this.targetRatio;
  }

  processBlock(input: Float32Array, output: Float32Array): void {
    const len = Math.min(input.length, output.length);
    const ring = this.ring;
    const mask = this.ringMask;
    const win = this.windowSamples;
    const baseDelay = this.minDelaySamples;

    for (let i = 0; i < len; i++) {
      const dry = input[i];
      ring[this.writeIndex] = dry;

      // Smoothly slew ratio to avoid clicks during live preset changes
      this.currentRatio += (this.targetRatio - this.currentRatio) * 0.004;
      const ratio = this.currentRatio;

      if (Math.abs(ratio - 1.0) < 0.002) {
        output[i] = dry;
        this.writeIndex = (this.writeIndex + 1) & mask;
        continue;
      }

      const phaseStep = (1.0 - ratio) / win;
      let p1 = this.phase + phaseStep;
      p1 = p1 - Math.floor(p1);
      this.phase = p1;
      const p2 = p1 >= 0.5 ? p1 - 0.5 : p1 + 0.5;

      const d1 = baseDelay + p1 * win;
      const d2 = baseDelay + p2 * win;

      const s1 = this.readInterpolated(d1);
      const s2 = this.readInterpolated(d2);

      const sin1 = Math.sin(Math.PI * p1);
      const w1 = sin1 * sin1;
      const w2 = 1.0 - w1;

      output[i] = s1 * w1 + s2 * w2;
      this.writeIndex = (this.writeIndex + 1) & mask;
    }
  }

  private readInterpolated(delaySamples: number): number {
    const pos = this.writeIndex - delaySamples;
    const floored = Math.floor(pos);
    const frac = pos - floored;
    const i0 = floored & this.ringMask;
    const i1 = (i0 + 1) & this.ringMask;
    return this.ring[i0] * (1.0 - frac) + this.ring[i1] * frac;
  }
}

export function buildSoftClipCurve(drive: number, samples = 1024): Float32Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buffer);
  const safeDrive = Math.max(0, drive);
  if (safeDrive <= 0.01) {
    for (let i = 0; i < samples; i++) {
      curve[i] = (i * 2) / (samples - 1) - 1;
    }
    return curve;
  }
  const gain = 1 + safeDrive / 8;
  const norm = Math.tanh(gain);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * gain) / norm;
  }
  return curve;
}

const PITCH_WORKLET_SOURCE = `
class PulseCastPitchShiftWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ringSize = 8192;
    this.ringMask = 8191;
    this.windowSamples = 2048;
    this.minDelaySamples = 16;
    this.ring = new Float32Array(this.ringSize);
    this.writeIndex = 0;
    this.phase = 0;
    this.targetRatio = 1.0;
    this.currentRatio = 1.0;
    this.port.onmessage = (event) => {
      const next = event.data && typeof event.data.pitchRatio === "number"
        ? event.data.pitchRatio
        : 1.0;
      this.targetRatio = Math.min(2.0, Math.max(0.5, next));
    };
  }

  readInterpolated(delaySamples) {
    const pos = this.writeIndex - delaySamples;
    const floored = Math.floor(pos);
    const frac = pos - floored;
    const i0 = floored & this.ringMask;
    const i1 = (i0 + 1) & this.ringMask;
    return this.ring[i0] * (1.0 - frac) + this.ring[i1] * frac;
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    const output = outputs[0] && outputs[0][0];
    if (!output) return true;
    if (!input) {
      output.fill(0);
      return true;
    }

    const ring = this.ring;
    const mask = this.ringMask;
    const win = this.windowSamples;
    const baseDelay = this.minDelaySamples;

    for (let i = 0; i < output.length; i++) {
      const dry = input[i];
      ring[this.writeIndex] = dry;

      this.currentRatio += (this.targetRatio - this.currentRatio) * 0.004;
      const ratio = this.currentRatio;

      if (Math.abs(ratio - 1.0) < 0.002) {
        output[i] = dry;
        this.writeIndex = (this.writeIndex + 1) & mask;
        continue;
      }

      const phaseStep = (1.0 - ratio) / win;
      let p1 = this.phase + phaseStep;
      p1 = p1 - Math.floor(p1);
      this.phase = p1;
      const p2 = p1 >= 0.5 ? p1 - 0.5 : p1 + 0.5;

      const s1 = this.readInterpolated(baseDelay + p1 * win);
      const s2 = this.readInterpolated(baseDelay + p2 * win);

      const sin1 = Math.sin(Math.PI * p1);
      const w1 = sin1 * sin1;
      const w2 = 1.0 - w1;

      output[i] = s1 * w1 + s2 * w2;
      this.writeIndex = (this.writeIndex + 1) & mask;
    }
    return true;
  }
}
registerProcessor("pulsecast-pitch-shifter", PulseCastPitchShiftWorklet);
`;

export interface LiveVoiceEffectSession {
  outputStream: MediaStream;
  setEffect: (effectId: VoiceEffectId) => void;
  setMonitorEnabled: (enabled: boolean) => void;
  getInputLevel: () => number;
  dispose: () => void;
}

export async function createLiveVoiceEffectSession(
  micStream: MediaStream,
  initialEffect: VoiceEffectId,
  monitorEnabled = false
): Promise<LiveVoiceEffectSession> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("Web Audio API is unavailable in this browser.");
  }

  const audioCtx = new AudioCtx();
  if (audioCtx.state === "suspended") {
    await audioCtx.resume();
  }

  const source = audioCtx.createMediaStreamSource(micStream);
  const destination = audioCtx.createMediaStreamDestination();

  // Stage 1: Clean rumble highpass + Pitch-shifter crossfade
  const highpass = audioCtx.createBiquadFilter();
  highpass.type = "highpass";

  const pitchDryGain = audioCtx.createGain();
  const pitchWetGain = audioCtx.createGain();
  const pitchMerge = audioCtx.createGain();

  let pitchWorkletNode: AudioWorkletNode | null = null;
  let pitchScriptNode: ScriptProcessorNode | null = null;
  let scriptProcessorKernel: PitchShiftProcessor | null = null;

  const initialPreset = getVoiceEffectPreset(initialEffect);

  if (typeof AudioWorkletNode !== "undefined" && audioCtx.audioWorklet) {
    const blob = new Blob([PITCH_WORKLET_SOURCE], { type: "application/javascript" });
    const moduleUrl = URL.createObjectURL(blob);
    try {
      await audioCtx.audioWorklet.addModule(moduleUrl);
      pitchWorkletNode = new AudioWorkletNode(audioCtx, "pulsecast-pitch-shifter", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1]
      });
      pitchWorkletNode.port.postMessage({ pitchRatio: initialPreset.pitchRatio });
    } catch {
      pitchWorkletNode = null;
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }
  }

  if (pitchWorkletNode) {
    highpass.connect(pitchWorkletNode);
    pitchWorkletNode.connect(pitchWetGain);
  } else if (typeof audioCtx.createScriptProcessor === "function") {
    scriptProcessorKernel = new PitchShiftProcessor(initialPreset.pitchRatio);
    pitchScriptNode = audioCtx.createScriptProcessor(2048, 1, 1);
    pitchScriptNode.onaudioprocess = (ev) => {
      const inp = ev.inputBuffer.getChannelData(0);
      const out = ev.outputBuffer.getChannelData(0);
      scriptProcessorKernel?.processBlock(inp, out);
    };
    highpass.connect(pitchScriptNode);
    pitchScriptNode.connect(pitchWetGain);
  } else {
    highpass.connect(pitchWetGain);
  }

  source.connect(highpass);
  highpass.connect(pitchDryGain);
  pitchDryGain.connect(pitchMerge);
  pitchWetGain.connect(pitchMerge);

  // Stage 2: EQ shaping + soft saturation
  const lowpass = audioCtx.createBiquadFilter();
  lowpass.type = "lowpass";

  const midFilter = audioCtx.createBiquadFilter();
  midFilter.type = "peaking";

  const shaper = audioCtx.createWaveShaper();
  shaper.oversample = "2x";

  pitchMerge.connect(lowpass);
  lowpass.connect(midFilter);
  midFilter.connect(shaper);

  // Stage 3: Ring modulator (Robot)
  const ringDryGain = audioCtx.createGain();
  const ringModCarrierGain = audioCtx.createGain();
  ringModCarrierGain.gain.value = 0.22;
  const ringOsc = audioCtx.createOscillator();
  ringOsc.type = "sine";
  ringOsc.frequency.value = 92;
  const ringOscDepth = audioCtx.createGain();
  ringOscDepth.gain.value = 0.78;
  ringOsc.connect(ringOscDepth);
  ringOscDepth.connect(ringModCarrierGain.gain);
  ringOsc.start();

  const ringWetGain = audioCtx.createGain();
  const ringMerge = audioCtx.createGain();

  shaper.connect(ringDryGain);
  shaper.connect(ringModCarrierGain);
  ringModCarrierGain.connect(ringWetGain);
  ringDryGain.connect(ringMerge);
  ringWetGain.connect(ringMerge);

  // Stage 4a: Metallic short comb resonator (Robot)
  const robotCombDelay = audioCtx.createDelay(0.1);
  robotCombDelay.delayTime.value = 0.013;
  const robotCombFeedback = audioCtx.createGain();
  robotCombFeedback.gain.value = 0.34;
  const robotCombWetGain = audioCtx.createGain();

  ringMerge.connect(robotCombDelay);
  robotCombDelay.connect(robotCombFeedback);
  robotCombFeedback.connect(robotCombDelay);
  robotCombDelay.connect(robotCombWetGain);

  // Stage 4b: Cavern Echo feedback delay
  const echoDelay = audioCtx.createDelay(1.0);
  echoDelay.delayTime.value = 0.23;
  const echoDampFilter = audioCtx.createBiquadFilter();
  echoDampFilter.type = "lowpass";
  echoDampFilter.frequency.value = 2400;
  const echoFeedbackGain = audioCtx.createGain();
  const echoWetGain = audioCtx.createGain();

  ringMerge.connect(echoDelay);
  echoDelay.connect(echoDampFilter);
  echoDampFilter.connect(echoFeedbackGain);
  echoFeedbackGain.connect(echoDelay);
  echoDampFilter.connect(echoWetGain);

  // Stage 5: Master sum -> limiter compressor -> MediaStreamDestination + Analyser + Optional Monitor
  const preLimitSum = audioCtx.createGain();
  preLimitSum.gain.value = 1.0;

  ringMerge.connect(preLimitSum);
  robotCombWetGain.connect(preLimitSum);
  echoWetGain.connect(preLimitSum);

  const compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 12;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.14;

  const masterGain = audioCtx.createGain();
  masterGain.gain.value = 1.05;

  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.72;
  const analyserBins = new Uint8Array(analyser.frequencyBinCount);

  const monitorGain = audioCtx.createGain();
  monitorGain.gain.value = monitorEnabled ? 0.75 : 0;

  preLimitSum.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(destination);
  masterGain.connect(analyser);
  masterGain.connect(monitorGain);
  monitorGain.connect(audioCtx.destination);

  const applyEffect = (effectId: VoiceEffectId) => {
    const preset = getVoiceEffectPreset(effectId);
    const now = audioCtx.currentTime;
    const tc = 0.025;

    highpass.frequency.setTargetAtTime(preset.highpassHz, now, tc);
    lowpass.frequency.setTargetAtTime(preset.lowpassHz, now, tc);
    midFilter.frequency.setTargetAtTime(preset.midBoostHz, now, tc);
    midFilter.gain.setTargetAtTime(preset.midBoostDb, now, tc);
    midFilter.Q.setTargetAtTime(preset.midBoostQ, now, tc);
    shaper.curve = buildSoftClipCurve(preset.drive);

    const needsPitch = Math.abs(preset.pitchRatio - 1.0) >= 0.01;
    pitchDryGain.gain.setTargetAtTime(needsPitch ? 0 : 1, now, tc);
    pitchWetGain.gain.setTargetAtTime(needsPitch ? 1 : 0, now, tc);

    if (pitchWorkletNode) {
      pitchWorkletNode.port.postMessage({ pitchRatio: preset.pitchRatio });
    }
    if (scriptProcessorKernel) {
      scriptProcessorKernel.setRatio(preset.pitchRatio);
    }

    if (preset.ringModHz > 0) {
      ringOsc.frequency.setTargetAtTime(preset.ringModHz, now, tc);
    }
    ringDryGain.gain.setTargetAtTime(1 - preset.ringMix, now, tc);
    ringWetGain.gain.setTargetAtTime(preset.ringMix, now, tc);

    robotCombWetGain.gain.setTargetAtTime(preset.robotCombMix, now, tc);
    echoFeedbackGain.gain.setTargetAtTime(preset.echoFeedback, now, tc);
    echoWetGain.gain.setTargetAtTime(preset.echoMix, now, tc);
  };

  applyEffect(initialEffect);

  return {
    outputStream: destination.stream,
    setEffect: applyEffect,
    setMonitorEnabled: (enabled: boolean) => {
      const now = audioCtx.currentTime;
      monitorGain.gain.setTargetAtTime(enabled ? 0.75 : 0, now, 0.02);
    },
    getInputLevel: () => {
      analyser.getByteTimeDomainData(analyserBins);
      let sumSquares = 0;
      for (let i = 0; i < analyserBins.length; i++) {
        const centered = (analyserBins[i] - 128) / 128;
        sumSquares += centered * centered;
      }
      const rms = Math.sqrt(sumSquares / analyserBins.length);
      return Math.min(1, rms * 3.2);
    },
    dispose: () => {
      try {
        ringOsc.stop();
      } catch {
        // ignore
      }
      try {
        source.disconnect();
        pitchWorkletNode?.disconnect();
        pitchScriptNode?.disconnect();
        destination.disconnect();
        monitorGain.disconnect();
      } catch {
        // ignore
      }
      void audioCtx.close().catch(() => {});
    }
  };
}
