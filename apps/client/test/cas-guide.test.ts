import { describe, expect, it } from "vitest";
import { CAS_GUIDE, CAS_WAYS } from "../lib/cas-guide";

// The companies that make a CAS. A link to anywhere else could be a fake page that asks for a PAN and a code.
const OFFICIAL = ["www.cdslindia.com", "eservices.nsdl.com", "nsdlcas.nsdl.com", "www.camsonline.com", "mfs.kfintech.com"];

describe("how to get a CAS", () => {
  it("links only to the official pages, over https", () => {
    for (const way of CAS_WAYS)
      for (const { url } of [CAS_GUIDE[way].link, CAS_GUIDE[way].other]) {
        expect(new URL(url).protocol).toBe("https:");
        expect(OFFICIAL).toContain(new URL(url).hostname);
      }
  });
  it("is short, and says how the password is made", () => {
    for (const way of CAS_WAYS) {
      expect(CAS_GUIDE[way].steps).toHaveLength(3);
      expect(CAS_GUIDE[way].password).toMatch(way === "funds" ? /you chose/ : /PAN in capital letters/);
    }
  });
  it("sends a one time code only to the official page", () => {
    const words = JSON.stringify(CAS_GUIDE);
    expect(words).toContain("Type it only on the CDSL page");
    expect(words).not.toMatch(/['’]/);
  });
});
