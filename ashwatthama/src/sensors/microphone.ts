import type { EngineClient } from '../engine/client.ts';
import type { SensorAdapter } from './types.ts';

/**
 * Measures how loud a sound is, 20 times a second, in decibels. Words are never recognised and the
 * sound is never kept. The measuring happens in public/loudness.js.
 */
async function meter(ctx: AudioContext, input: AudioNode, emit: (db: number, at: number) => void): Promise<() => void> {
  await ctx.audioWorklet.addModule(new URL(`${import.meta.env.BASE_URL}loudness.js`, document.baseURI));
  // Rumble from desks and fans sits below the voice.
  const cut = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 100 });
  const ear = new AudioWorkletNode(ctx, 'loudness', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  // Readings carry the audio clock. A message can arrive late but never early, so the smallest gap
  // seen between the two clocks is the true one. It creeps up slowly in case the clocks drift.
  let gap = Infinity;
  ctx.onstatechange = () => (gap = Infinity);
  ear.port.onmessage = ({ data }: MessageEvent<{ db: number; t: number }>) => {
    gap = Math.min(gap + 1e-5, performance.now() / 1000 - data.t);
    emit(data.db, data.t + gap);
  };
  input.connect(cut).connect(ear);
  return () => {
    ear.port.onmessage = null;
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
  supported: () => !!globalThis.navigator?.mediaDevices?.getUserMedia && 'AudioWorkletNode' in globalThis,
  async connect(emit, lost) {
    // Browsers normally even out loudness and mute quiet moments, which would hide the pauses.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = new AudioContext();
    await ctx.resume();
    const stop = await meter(ctx, ctx.createMediaStreamSource(stream), emit);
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
  // Without the meter the video still plays, and its answers are timed from the lips.
  void meter(ctx, sound, (db, at) => {
    if (!video.paused) engine.extra('voice', at, db);
  }).catch(() => undefined);
  return () => {
    if (ctx.state !== 'closed') void ctx.close();
  };
}
