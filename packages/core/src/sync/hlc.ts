// Hybrid logical clock. A timestamp is a string that sorts correctly as text:
// 15 digit wall clock milliseconds, ":", 4 hex digits of counter, ":", node (device) id.
export interface HlcParts {
  wall: number;
  counter: number;
  node: string;
}

export function formatHlc(p: HlcParts): string {
  return `${String(p.wall).padStart(15, "0")}:${p.counter.toString(16).padStart(4, "0")}:${p.node}`;
}

export function parseHlc(text: string): HlcParts {
  const m = /^(\d{15}):([0-9a-f]{4}):(.+)$/.exec(text);
  if (!m) throw new Error("bad hlc");
  return { wall: Number(m[1]), counter: parseInt(m[2]!, 16), node: m[3]! };
}

export function compareHlc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export class HlcClock {
  private wall = 0;
  private counter = 0;

  constructor(
    private readonly node: string,
    private readonly now: () => number = Date.now,
    last?: string,
  ) {
    if (last) {
      const p = parseHlc(last);
      this.wall = p.wall;
      this.counter = p.counter;
    }
  }

  /** A new timestamp for a local change. Always greater than any seen before. */
  tick(): string {
    const t = this.now();
    if (t > this.wall) {
      this.wall = t;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return formatHlc({ wall: this.wall, counter: this.counter, node: this.node });
  }

  /** Moves the clock past a timestamp read from another device. */
  receive(remote: string): void {
    const r = parseHlc(remote);
    const t = this.now();
    const wall = Math.max(this.wall, r.wall, t);
    if (wall === this.wall && wall === r.wall) this.counter = Math.max(this.counter, r.counter) + 1;
    else if (wall === this.wall) this.counter += 1;
    else if (wall === r.wall) this.counter = r.counter + 1;
    else this.counter = 0;
    this.wall = wall;
  }

  last(): string {
    return formatHlc({ wall: this.wall, counter: this.counter, node: this.node });
  }
}
