/**
 * The personal recovery code for "Only I can recover" mode: 24 words (BIP-39 English list, 256 bits
 * plus a checksum, so a typo is caught). The 32 bytes behind the words are the key that locks the
 * Data Key as `dk_by_code`.
 */
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { randomBytes } from "../crypto/index";

export const WORD_COUNT = 24;

export interface RecoveryCode {
  words: string[];
  key: Uint8Array;
}

export async function newRecoveryCode(): Promise<RecoveryCode> {
  const key = await randomBytes(32);
  return { words: entropyToMnemonic(key, wordlist).split(" "), key };
}

/** What a person types: any spacing, any case, maybe commas or line breaks. */
export function splitWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 0);
}

export class BadRecoveryCode extends Error {}

/** The key for a typed code. Throws when a word is unknown, a word is missing or the checksum fails. */
export function recoveryKeyFromWords(text: string): Uint8Array {
  const words = splitWords(text);
  if (words.length !== WORD_COUNT) throw new BadRecoveryCode(`Enter all ${WORD_COUNT} words`);
  const phrase = words.join(" ");
  if (!validateMnemonic(phrase, wordlist)) throw new BadRecoveryCode("One of the words is wrong. Check each word against your copy");
  return mnemonicToEntropy(phrase, wordlist);
}

/** Three different positions (1 based) to ask for, so the person shows they wrote the code down. */
export function pickConfirmPositions(random: (n: number) => number = (n) => Math.floor(Math.random() * n)): number[] {
  const picked = new Set<number>();
  while (picked.size < 3) picked.add(1 + random(WORD_COUNT));
  return [...picked].sort((a, b) => a - b);
}

export function confirmMatches(words: readonly string[], positions: readonly number[], typed: readonly string[]): boolean {
  return positions.every((p, i) => (typed[i] ?? "").trim().toLowerCase() === words[p - 1]);
}
