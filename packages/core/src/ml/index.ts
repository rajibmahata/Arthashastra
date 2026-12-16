// ml: inference of the model trained by /ml/train (docs/12). The server sends JSON weights; the
// device repeats the arithmetic of scikit-learn: TF-IDF over character 3 to 5 grams, then a
// linear layer. Same labels as the server for the same text (AC7.6).
export const MODULE = "ml" as const;

export interface Weights {
  version: number;
  analyzer: "char_wb";
  ngram_range: [number, number];
  vocab: Record<string, number>;
  idf: number[];
  classes: string[];
  /** Two classes: one row and a sigmoid. More: one row per class and a softmax. */
  coef: number[][];
  intercept: number[];
  eval_accuracy: number;
  labels: number;
}

/** Digits of the rupee amount: 1 to 9 rupees is 1, up to 99 is 2, and so on. */
export function amountBucket(amountPaise: number): number {
  return String(Math.floor(amountPaise / 100)).length;
}

/** The text the model reads. Holds the size of the amount, never the amount. */
export function features(name: string, codes: readonly string[], mode: string, direction: string, bucket: number): string {
  const tokens = [`M_${mode}`, `D_${direction}`, `A_${bucket}`, ...codes.map((c) => `C_${c.replace(/ /g, "_")}`)];
  return `${name} ${tokens.join(" ")}`.toUpperCase();
}

function* grams(text: string, lo: number, hi: number): Generator<string> {
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const w = Array.from(` ${word} `);
    for (let n = lo; n <= hi; n++) {
      const count = Math.max(1, w.length - n + 1);
      for (let i = 0; i < count; i++) yield w.slice(i, i + n).join("");
    }
  }
}

export interface Prediction {
  category: string;
  probability: number;
}

export function predictText(w: Weights, text: string): Prediction {
  const counts = new Map<number, number>();
  for (const g of grams(text, w.ngram_range[0], w.ngram_range[1])) {
    const i = w.vocab[g];
    if (i !== undefined) counts.set(i, (counts.get(i) ?? 0) + 1);
  }
  const x = new Map<number, number>();
  let sumSquares = 0;
  for (const [i, c] of counts) {
    const v = c * w.idf[i]!;
    x.set(i, v);
    sumSquares += v * v;
  }
  const norm = Math.sqrt(sumSquares) || 1;
  const logits = w.coef.map((row, k) => {
    let sum = w.intercept[k]!;
    for (const [i, v] of x) sum += row[i]! * (v / norm);
    return sum;
  });
  let probs: number[];
  if (w.classes.length === 2) {
    const p1 = 1 / (1 + Math.exp(-logits[0]!));
    probs = [1 - p1, p1];
  } else {
    const top = Math.max(...logits);
    const exps = logits.map((v) => Math.exp(v - top));
    const total = exps.reduce((a, b) => a + b, 0);
    probs = exps.map((e) => e / total);
  }
  let best = 0;
  for (let k = 1; k < probs.length; k++) if (probs[k]! > probs[best]!) best = k;
  return { category: w.classes[best]!, probability: probs[best]! };
}

export function predict(w: Weights, name: string, codes: readonly string[], mode: string, direction: string, amountPaise: number): Prediction {
  return predictText(w, features(name, codes, mode, direction, amountBucket(amountPaise)));
}
