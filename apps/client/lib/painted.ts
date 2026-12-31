const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Lets the screen draw a loader first. The device database works on the same thread, so without this it never shows. */
export const painted = (): Promise<void> => wait(32);

/** Keeps a state on screen long enough to be read. */
export const seen = wait;
