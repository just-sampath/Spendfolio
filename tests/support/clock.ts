/** Runs work on a device whose clock shows this local time. */
export async function atClock<T>(time: string, work: () => Promise<T>): Promise<T> {
  const RealDate = Date
  const now = new RealDate(time).getTime()
  globalThis.Date = class extends RealDate {
    constructor(...args: [] | [string | number | Date]) {
      super(args.length ? args[0] : now)
    }
    static override now = () => now
  } as DateConstructor
  try {
    return await work()
  } finally {
    globalThis.Date = RealDate
  }
}
