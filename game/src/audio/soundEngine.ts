import { SoundGroup } from '../voxel/blocks';
import { GameSettings } from '../voxel/constants';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterVolume = 0.7;
  private sfxVolume = 0.85;
  private muted = false;

  applySettings(settings: GameSettings) {
    this.masterVolume = settings.masterVolume;
    this.sfxVolume = settings.sfxVolume;
    this.muted = settings.muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.masterVolume * this.sfxVolume <= 0.001) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer) {
      const len = this.ctx.sampleRate * 0.5;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }
    return this.ctx;
  }

  private effectiveGain(base: number): number {
    return base * this.masterVolume * this.sfxVolume;
  }

  private playFilteredNoise(
    freq: number,
    q: number,
    duration: number,
    gainVal: number,
    type: BiquadFilterType = 'bandpass',
  ) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.setValueAtTime(q, now);

    const gain = ctx.createGain();
    const g = this.effectiveGain(gainVal);
    gain.gain.setValueAtTime(g, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
    src.stop(now + duration);
  }

  private playTone(
    startFreq: number,
    endFreq: number,
    duration: number,
    gainVal: number,
    wave: OscillatorType = 'triangle',
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);

    const gain = ctx.createGain();
    const g = this.effectiveGain(gainVal);
    gain.gain.setValueAtTime(g, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playBlockBreak(group: SoundGroup) {
    const jitter = 0.88 + Math.random() * 0.24;
    switch (group) {
      case 'stone':
        this.playFilteredNoise(680 * jitter, 1.4, 0.14, 0.28);
        this.playTone(170 * jitter, 75, 0.09, 0.18, 'square');
        break;
      case 'wood':
        this.playFilteredNoise(420 * jitter, 2.2, 0.12, 0.24);
        this.playTone(230 * jitter, 110, 0.08, 0.2, 'triangle');
        break;
      case 'glass':
        this.playFilteredNoise(2800 * jitter, 3.0, 0.16, 0.22, 'highpass');
        this.playTone(1900 * jitter, 980, 0.09, 0.1, 'sine');
        break;
      case 'sand':
      case 'leaves':
      case 'wool':
        this.playFilteredNoise(1100 * jitter, 1.0, 0.13, 0.22);
        break;
      default:
        this.playFilteredNoise(320 * jitter, 1.2, 0.12, 0.25, 'lowpass');
        this.playTone(130 * jitter, 65, 0.08, 0.14, 'triangle');
        break;
    }
  }

  playBlockPlace(group: SoundGroup) {
    const jitter = 0.92 + Math.random() * 0.16;
    if (group === 'stone') {
      this.playTone(220 * jitter, 140, 0.06, 0.18, 'triangle');
      this.playFilteredNoise(900 * jitter, 2.0, 0.06, 0.16);
    } else if (group === 'wood') {
      this.playTone(290 * jitter, 165, 0.07, 0.18, 'triangle');
    } else {
      this.playFilteredNoise(480 * jitter, 1.5, 0.07, 0.16, 'lowpass');
    }
  }

  playFootstep(group: SoundGroup) {
    const jitter = 0.85 + Math.random() * 0.3;
    if (group === 'stone') {
      this.playFilteredNoise(780 * jitter, 2.2, 0.055, 0.09);
    } else if (group === 'wood') {
      this.playTone(185 * jitter, 105, 0.05, 0.08, 'triangle');
    } else {
      this.playFilteredNoise(420 * jitter, 1.1, 0.065, 0.08, 'lowpass');
    }
  }

  playSplash() {
    this.playFilteredNoise(620, 0.7, 0.28, 0.26, 'bandpass');
    this.playTone(260, 120, 0.16, 0.1, 'sine');
  }

  playPickup() {
    const jitter = 0.95 + Math.random() * 0.2;
    this.playTone(540 * jitter, 980 * jitter, 0.075, 0.14, 'sine');
  }

  playHurt() {
    this.playTone(190, 82, 0.14, 0.22, 'sawtooth');
    this.playFilteredNoise(360, 1.0, 0.12, 0.16, 'lowpass');
  }

  playFurnaceCrackle() {
    this.playFilteredNoise(1800 + Math.random() * 900, 3.0, 0.045, 0.05, 'bandpass');
  }

  playUiClick() {
    this.playTone(620, 440, 0.035, 0.09, 'square');
  }
}
