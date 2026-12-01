/**
 * The clock of the search animation: how many explored nodes are visible. It is
 * framework-free; the map layer and the controls both subscribe to it, so the
 * map redraws without re-rendering React on every frame.
 */
export interface PlaybackState {
  /** Nodes shown so far, 0 .. total. */
  shown: number;
  total: number;
  playing: boolean;
  /** Nodes per second. */
  speed: number;
}

export const MIN_SPEED = 20;
export const MAX_SPEED = 40_000;

/** The slider is logarithmic: slow speeds need as much room as fast ones. */
export const speedFromSlider = (position: number): number =>
  Math.round(MIN_SPEED * (MAX_SPEED / MIN_SPEED) ** (position / 100));
export const sliderFromSpeed = (speed: number): number =>
  Math.round((100 * Math.log(speed / MIN_SPEED)) / Math.log(MAX_SPEED / MIN_SPEED));

/** A speed that plays the whole search in about eight seconds. */
export const defaultSpeed = (total: number): number =>
  Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(total / 8)));

/** Schedules the next frame and returns a function that cancels it. */
export type Scheduler = (callback: (timeMs: number) => void) => () => void;

export const frameScheduler: Scheduler = (callback) => {
  const handle = requestAnimationFrame(callback);
  return () => {
    cancelAnimationFrame(handle);
  };
};

export class Playback {
  #state: PlaybackState;
  #listeners = new Set<() => void>();
  #cancel: (() => void) | undefined;
  #lastTime: number | undefined;
  /** Fraction of a node carried over between frames, so slow speeds still advance. */
  #carry = 0;
  readonly #schedule: Scheduler;

  constructor(total: number, schedule: Scheduler = frameScheduler) {
    this.#state = { shown: 0, total, playing: false, speed: defaultSpeed(total) };
    this.#schedule = schedule;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Returns the same object until something changes. */
  readonly getState = (): PlaybackState => this.#state;

  play(): void {
    if (this.#state.playing || this.#state.total === 0) return;
    // Playing a finished search starts it again.
    const shown = this.#state.shown >= this.#state.total ? 0 : this.#state.shown;
    this.#lastTime = undefined;
    this.#carry = 0;
    this.#update({ shown, playing: true });
    this.#next();
  }

  pause(): void {
    this.#cancel?.();
    this.#cancel = undefined;
    if (this.#state.playing) this.#update({ playing: false });
  }

  seek(shown: number): void {
    this.#update({ shown: Math.min(this.#state.total, Math.max(0, Math.round(shown))) });
  }

  setSpeed(speed: number): void {
    this.#update({ speed: Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed)) });
  }

  dispose(): void {
    this.pause();
    this.#listeners.clear();
  }

  #next(): void {
    this.#cancel = this.#schedule((time) => {
      this.#tick(time);
    });
  }

  #tick(time: number): void {
    if (!this.#state.playing) return;
    // A hidden tab can pause frames for a long time; never jump more than 100 ms.
    const elapsed = this.#lastTime === undefined ? 0 : Math.min(100, time - this.#lastTime);
    this.#lastTime = time;
    const advance = this.#carry + (this.#state.speed * elapsed) / 1000;
    const whole = Math.floor(advance);
    this.#carry = advance - whole;
    const shown = Math.min(this.#state.total, this.#state.shown + whole);
    const finished = shown >= this.#state.total;
    this.#update({ shown, playing: !finished });
    if (!finished) this.#next();
  }

  #update(change: Partial<PlaybackState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}
