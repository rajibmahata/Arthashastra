import type { Row } from "../db/types";

/** Who a payment is with, in words. Cash has no payee, so it says what it was instead. Needs calias, cname, mode and source. */
export function payeeWords(r: Row): string {
  for (const k of ["calias", "cname"]) if (typeof r[k] === "string" && r[k]) return r[k] as string;
  if (r["source"] === "mirror") return "Your other account"; // the side of a move that you named (agents/own-moves.ts)
  if (r["source"] === "move_fee") return "Bank fee";
  if (r["mode"] === "atm") return "Cash withdrawal";
  return r["mode"] === "cash" ? "Cash" : "Unknown payee";
}
