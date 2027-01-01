# 036 Guided CAS import

Date: 2027-01-01 (CR-100). People do not know what a CAS is or where to get one, so the upload page for it was of little use to them.

## Decided
- **The guide stands on the CAS upload page**, above the file box, so getting the file and uploading it are one place. It asks what you have (shares with CDSL, shares with NSDL, only mutual funds) and then shows three steps and one button.
- **Links go only to the companies that make the statement**: CDSL, NSDL, CAMS and KFintech. A test holds the list of allowed hosts, because fake pages that ask for a PAN and a code exist.
- **The app never asks for a one time code or signs in for the person.** The code is typed on the official page.
- **The password switch starts on** for a CAS. CDSL and NSDL use the PAN in capital letters (said on their own help pages); CAMS and KFintech use the one the person chose.

## Not now
- Account Aggregator: only a company regulated by RBI, SEBI, IRDAI, PFRDA or the Department of Revenue can receive that data, so it needs a licence or a licensed partner. The owner wants to think about it after this.
- A broker connection: the owner does not want it.

## Limits
- The PDF and its password are sent to our server, read in memory and not stored.
- A CDSL file is read by the casparser library. We have no test file for it, and unlike for NSDL the result is not checked against the totals printed in the statement.
- The official sites can change their pages and steps.
