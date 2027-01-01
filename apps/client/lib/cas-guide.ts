/** How to get a CAS, in short steps (CR-100). The words and the official links in one place, so a test can watch both. */

export type CasWay = "cdsl" | "nsdl" | "funds";

interface CasLink {
  label: string;
  url: string;
}

export interface CasGuideText {
  /** The name on the chip. */
  label: string;
  steps: { title: string; text: string }[];
  link: CasLink;
  /** A second official way to the same statement. */
  other: CasLink & { text: string };
  password: string;
}

/** Only pages of the companies that make the statement. Fake ones exist, so a new link needs a new line in the test too. */
export const CAS_GUIDE: Record<CasWay, CasGuideText> = {
  cdsl: {
    label: "Shares, with CDSL",
    steps: [
      { title: "Open the CDSL page", text: "Type your PAN, your 16 digit demat number and your date of birth." },
      { title: "Confirm it is you", text: "CDSL sends a one time code to your phone or email. Type it only on the CDSL page." },
      { title: "Download the newest CAS", text: "It is a PDF with your shares and your mutual funds." },
    ],
    link: { label: "Get my CAS from CDSL", url: "https://www.cdslindia.com/cas/logincas.aspx" },
    other: { label: "CDSL help on CAS", url: "https://www.cdslindia.com/cas/FAQ.html", text: "Page not opening? Start from the CAS tab on the CDSL website." },
    password: "The password is your PAN in capital letters. With a joint account, the PAN of the first holder.",
  },
  nsdl: {
    label: "Shares, with NSDL",
    steps: [
      { title: "Open NSDL e-Services", text: "Sign in to IDeAS. The first time, register there with your demat account details." },
      { title: "Open your e-CAS", text: "It keeps the statements of the last 12 months." },
      { title: "Download the newest one", text: "It is a PDF with your shares and your mutual funds." },
    ],
    link: { label: "Get my CAS from NSDL", url: "https://eservices.nsdl.com/" },
    other: { label: "Get it by email from NSDL", url: "https://nsdlcas.nsdl.com/", text: "Do not want to register? Subscribe to e-CAS, and NSDL emails it to you." },
    password: "The password is your PAN in capital letters. With a joint account, the PAN of the first holder.",
  },
  funds: {
    label: "Only mutual funds",
    steps: [
      { title: "Open the CAMS page", text: "One request covers the funds of both CAMS and KFintech." },
      { title: "Choose Detailed, and the period", text: "Start from the day of your first investment, so the full history comes in." },
      { title: "Type your email and a new password", text: "Use the email your funds know. The PDF comes to that email." },
    ],
    link: { label: "Get my CAS from CAMS", url: "https://www.camsonline.com/Investors/Statements/Consolidated-Account-Statement" },
    other: { label: "Get it from KFintech", url: "https://mfs.kfintech.com/investor/General/ConsolidatedAccountStatement", text: "CAMS not working? KFintech gives the same statement." },
    password: "The password is the one you chose on the page when you asked for the statement.",
  },
};

export const CAS_WAYS = Object.keys(CAS_GUIDE) as CasWay[];
