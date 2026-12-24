import type { EngineClient } from '../engine/client.ts';
import type { SensorAdapter } from './types.ts';

/**
 * Measures how loud a sound is, 20 times a second, in decibels. Words are never recognised and the
 * sound is never kept: each reading overwrites the one before.
 */
function meter(ctx: AudioContext, input: AudioNode, emit: (db: number, at: number) => void): () => void {
  // Rumble from desks and fans sits below the voice.
  const cut = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 100 });
  const ear = new AnalyserNode(ctx, { fftSize: 2048 });
  input.connect(cut).connect(ear);
  const wave = new Float32Array(ear.fftSize);
  const half = ear.fftSize / ctx.sampleRate / 2;
  const timer = setInterval(() => {
    ear.getFloatTimeDomainData(wave);
    let e = 0;
    for (const v of wave) e += v * v;
    emit(Math.max(-90, 10 * Math.log10(e / wave.length + 1e-12)), performance.now() / 1000 - half);
  }, 50);
  return () => {
    clearInterval(timer);
    cut.disconnect();
  };
}

let close: (() => void) | null = null;

export const microphone: SensorAdapter = {
  id: 'microphone',
  name: 'Microphone',
  feed: 'voice',
  unit: 'decibels',
  about: 'Already in your device. It times answers far better than watching lips, and only sound can show pauses inside an answer. It measures loudness, never words.',
  needs: 'Needs a microphone and a secure page.',
  supported: () => !!globalThis.navigator?.mediaDevices?.getUserMedia && 'AudioContext' in globalThis,
  async connect(emit, lost) {
    // Browsers normally even out loudness and mute quiet moments, which would hide the pauses.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = new AudioContext();
    await ctx.resume();
    const stop = meter(ctx, ctx.createMediaStreamSource(stream), emit);
    stream.getAudioTracks()[0]!.addEventListener('ended', lost);
    close = () => {
      stop();
      for (const t of stream.getTracks()) t.stop();
      void ctx.close();
    };
  },
  async disconnect() {
    close?.();
    close = null;
  },
};

/** A recording brings its own sound, so its answers can be timed by ear without a microphone. */
export function hearVideo(video: HTMLVideoElement, engine: EngineClient): () => void {
  const ctx = new AudioContext();
  const sound = ctx.createMediaElementSource(video);
  // Taking the sound silences the video, so pass it on to the speakers.
  sound.connect(ctx.destination);
  void ctx.resume();
  const stop = meter(ctx, sound, (db, at) => {
    if (!video.paused) engine.extra('voice', at, db);
  });
  return () => {
    if (ctx.state === 'closed') return;
    stop();
    void ctx.close();
  };
}
