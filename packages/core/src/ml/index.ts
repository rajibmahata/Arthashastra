// ml: inference of the model trained by /ml/train (docs/12). The server sends JSON weights; the
// device repeats the arithmetic of scikit-learn: TF-IDF over character 3 to 5 grams, then a
// linear layer. Same labels as the server for the same text (AC7.6).
// Version 2 adds TF-IDF over whole words and word pairs after the character columns; a version 1
// file has no word part and is read as before.
export const MODULE = "ml" as const;

export interface Weights {
  version: number;
  analyzer: "char_wb";
  ngram_range: [number, number];
  vocab: Record<string, number>;
  idf: number[];
  /** Version 2: word and word pair vocabulary (indexes start at 0; the columns follow the character columns). */
  word_ngram_range?: [number, number];
  word_vocab?: Record<string, number>;
  word_idf?: number[];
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

/** Counts of each known term, then tf * idf, then L2 normalised: what one TfidfVectorizer gives. */
function tfidf(counts: Map<number, number>, idf: number[], offset: number, into: Map<number, number>): void {
  let sumSquares = 0;
  const part = new Map<number, number>();
  for (const [i, c] of counts) {
    const v = c * idf[i]!;
    part.set(i, v);
    sumSquares += v * v;
  }
  const norm = Math.sqrt(sumSquares) || 1;
  for (const [i, v] of part) into.set(offset + i, v / norm);
}

/** Whole words, and pairs of neighbouring words, in the order sklearn builds them. */
function* wordGrams(text: string, lo: number, hi: number): Generator<string> {
  const tokens = text.match(/[A-Z0-9_]+/g) ?? [];
  for (let n = lo; n <= hi; n++) {
    for (let i = 0; i + n <= tokens.length; i++) yield tokens.slice(i, i + n).join(" ");
  }
}

export function predictText(w: Weights, text: string): Prediction {
  const chars = new Map<number, number>();
  for (const g of grams(text, w.ngram_range[0], w.ngram_range[1])) {
    const i = w.vocab[g];
    if (i !== undefined) chars.set(i, (chars.get(i) ?? 0) + 1);
  }
  const x = new Map<number, number>();
  tfidf(chars, w.idf, 0, x);
  if (w.word_vocab && w.word_idf && w.word_ngram_range) {
    const words = new Map<number, number>();
    for (const g of wordGrams(text, w.word_ngram_range[0], w.word_ngram_range[1])) {
      const i = w.word_vocab[g];
      if (i !== undefined) words.set(i, (words.get(i) ?? 0) + 1);
    }
    tfidf(words, w.word_idf, w.idf.length, x);
  }
  const logits = w.coef.map((row, k) => {
    let sum = w.intercept[k]!;
    for (const [i, v] of x) sum += row[i]! * v;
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
