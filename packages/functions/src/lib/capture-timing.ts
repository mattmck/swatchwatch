/**
 * Where a capture frame's time went (#671): one `capture.frame_timing` event per stored frame, so
 * the wait a tester sees can be read per stage instead of being joined together from request and
 * model logs. Stages that run side by side overlap, so they do not add up to `totalMs`.
 */
export interface StageTimer {
  /** Runs `work` and records how long it took as `<stage>Ms`, whether it succeeds or throws. */
  time<T>(stage: string, work: () => Promise<T>): Promise<T>;
  /** The stages recorded so far, plus `totalMs` since the timer was made. */
  timings(): Record<string, number>;
}

export function createStageTimer(now: () => number = () => performance.now()): StageTimer {
  const started = now();
  const stages: Record<string, number> = {};
  return {
    async time(stage, work) {
      const stageStarted = now();
      try {
        return await work();
      } finally {
        stages[`${stage}Ms`] = Math.round(now() - stageStarted);
      }
    },
    timings: () => ({ ...stages, totalMs: Math.round(now() - started) }),
  };
}
