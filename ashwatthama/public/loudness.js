// Runs on the browser's audio thread, so a busy page can't make it miss a word. Measures how loud the
// sound is 20 times a second and forgets the sound itself. Plain JavaScript, because it loads on its own.
registerProcessor(
  'loudness',
  class extends AudioWorkletProcessor {
    energy = 0;
    count = 0;
    process([input]) {
      const wave = input[0];
      if (wave) for (const v of wave) this.energy += v * v;
      this.count += wave ? wave.length : 128;
      if (this.count >= sampleRate / 20) {
        const db = Math.max(-90, 10 * Math.log10(this.energy / this.count + 1e-12));
        // Dated to the middle of the stretch it describes.
        this.port.postMessage({ db, t: currentTime - this.count / sampleRate / 2 });
        this.energy = 0;
        this.count = 0;
      }
      return true;
    }
  },
);
