const karachiHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Karachi',
  hour: 'numeric',
  hourCycle: 'h23',
});

/** Hour of day (0-23) in Karachi, whatever the server's time zone. */
export const hourInKarachi = (time: Date): number => Number(karachiHour.format(time));

/** Random variation changes this often. */
export const JITTER_SLOT_MS = 15 * 60 * 1000;

export const jitterSlot = (time: Date): number => Math.floor(time.getTime() / JITTER_SLOT_MS);
