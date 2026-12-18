"""Many wordings per bank, read field by field (CR-045).

SYNTHETIC: these messages are written from the public shapes of Indian bank alerts, with made-up
names, accounts and reference numbers. They are not real messages. Each row says what a careful
reader takes from the message: which way the money went, how much, which of your accounts, who was
on the other side, the bank reference and the balance after.
"""

from __future__ import annotations

from datetime import datetime

import pytest

from arthashastra.parsers.sms.parse import Ignored, ParsedSms, parse_sms

RECEIVED = datetime.fromisoformat("2026-12-14T18:30:00+05:30")

# (bank, body, direction, rupees, last4, kind, counterparty, ref, balance in rupees)
CASES: list[tuple[str, str, str, float, str | None, str, str | None, str | None, float | None]] = [
    # HDFC Bank
    ("hdfc-imps-in", "Received!\nINR 2,200.00 in HDFC Bank A/c xx9643\nOn 14-12-26\n"
     "For IMPS -RAJIB MAHATA- 634810634341\nAvl bal INR 2,200.02",
     "credit", 2200, "9643", "bank", "RAJIB MAHATA", "634810634341", 2200.02),
    ("hdfc-upi-sent", "Sent Rs.250.00\nFrom HDFC Bank A/C *9643\nTo SWIGGY\nOn 14/12/26\n"
     "Ref 634812345678\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808",
     "debit", 250, "9643", "bank", "SWIGGY", "634812345678", None),
    ("hdfc-upi-amt-sent", "Amt Sent Rs.300.00\nFrom HDFC Bank A/C *9643\nTo ZOMATO LTD\nOn 14-12\n"
     "Ref 634812345681\nNot You? Call 18002586161",
     "debit", 300, "9643", "bank", "ZOMATO LTD", "634812345681", None),
    ("hdfc-upi-in", "Money Received - INR 500.00 in HDFC Bank A/c xx9643 on 14-12-26 by A/c "
     "linked to VPA ramesh@okaxis (UPI Ref No 634812345680). Avl bal: INR 2,700.02",
     "credit", 500, "9643", "bank", "ramesh@okaxis", "634812345680", 2700.02),
    ("hdfc-neft-in", "Update! INR 50,000.00 deposited in HDFC Bank A/c XX9643 on 14-DEC-26 for "
     "NEFT Cr-ICIC0000001-ACME TECHNOLOGIES PVT LTD-RAJIB MAHATA-ICICN52026121400123.Avl bal "
     "INR 55,000.00. Cheque deposits in A/C are subject to clearing",
     "credit", 50000, "9643", "bank", "ACME TECHNOLOGIES PVT LTD", "ICICN52026121400123", 55000),
    ("hdfc-card-spent", "Spent Rs.1,234.00 On HDFC Bank Card 5678 At AMAZON PAY INDIA On "
     "2026-12-14:10:22:33 Bal Rs.45,678.00 Not You? Call 18002586161/SMS BLOCK CC 5678 to "
     "7308080808",
     "debit", 1234, "5678", "card", "AMAZON PAY INDIA", None, None),
    ("hdfc-card-upi", "Txn Rs.499.00\nOn HDFC Bank Card 5678\nAt netflix@hdfcbank\nby UPI "
     "634812345679\nOn 14-12\nNot You?\nCall 18002586161/SMS BLOCK CC 5678 to 7308080808",
     "debit", 499, "5678", "card", "netflix@hdfcbank", "634812345679", None),
    ("hdfc-atm", "Rs.2000 withdrawn from HDFC Bank A/c XX9643 on 14-12-26 at ATM SBI MG ROAD. "
     "Avl bal Rs.3000.00",
     "debit", 2000, "9643", "bank", None, None, 3000),
    ("hdfc-nach", "Rs.5,000.00 debited from A/c XX9643 on 05-12-26 towards NACH-DR- ICCL "
     "MUTUAL FUND. Avl Bal Rs 20,000.00",
     "debit", 5000, "9643", "bank", "ICCL MUTUAL FUND", None, 20000),
    ("hdfc-cc-payment", "DEAR HDFCBANK CARDMEMBER, PAYMENT OF Rs. 10000.00 RECEIVED TOWARDS "
     "YOUR CREDIT CARD ENDING WITH 5678 ON 14-12-2026. YOUR AVAILABLE LIMIT IS Rs. 90000.00",
     "credit", 10000, "5678", "card", None, None, None),
    # State Bank of India
    ("sbi-upi-out", "Dear UPI user A/C X1234 debited by 250.0 on date 14Dec26 trf to SWIGGY "
     "Refno 634812345682. If not u? call 1800111109. -SBI",
     "debit", 250, "1234", "bank", "SWIGGY", "634812345682", None),
    ("sbi-upi-in", "Dear SBI UPI User, ur A/cX1234 credited by Rs500 on 14Dec26 by "
     "(Ref no 634812345683)",
     "credit", 500, "1234", "bank", None, "634812345683", None),
    ("sbi-transfer-in", "Your A/C XXXXX1234 Credited INR 50,000.00 on 14/12/26 -Deposit by "
     "transfer from ACME TECH PVT LTD. Avl Bal INR 75,000.00-SBI",
     "credit", 50000, "1234", "bank", "ACME TECH PVT LTD", None, 75000),
    ("sbi-imps-out", "Your a/c no. XXXXXXXX1234 is debited for Rs.2000.00 on 14-12-26 and a/c "
     "XXXXXXX5678 credited (IMPS Ref no 634812345684). -SBI",
     "debit", 2000, "1234", "bank", "Account ending 5678", "634812345684", None),
    ("sbi-atm", "Dear Customer, Your a/c no. XXXXXXXX1234 is debited by Rs.2,000.00 on 14Dec26 "
     "by ATM withdrawal. Avl bal Rs.10,000.00 -SBI",
     "debit", 2000, "1234", "bank", None, None, 10000),
    ("sbi-card", "Rs.1,234.00 spent on your SBI Credit Card ending 5678 at AMAZON on 14/12/26. "
     "Trxn. not done by you? Report at https://sbicard.com/Dispute",
     "debit", 1234, "5678", "card", "AMAZON", None, None),
    # ICICI Bank: account tails are three digits
    ("icici-upi-out", "ICICI Bank Acct XX234 debited for Rs 250.00 on 14-Dec-26; SWIGGY "
     "credited. UPI:634812345685. Call 18002662 for dispute. SMS BLOCK 234 to 9215676766.",
     "debit", 250, "234", "bank", "SWIGGY", "634812345685", None),
    ("icici-upi-in", "Dear Customer, Acct XX234 is credited with Rs 500.00 on 14-Dec-26 from "
     "RAMESH KUMAR. UPI:634812345686-ICICI Bank.",
     "credit", 500, "234", "bank", "RAMESH KUMAR", "634812345686", None),
    ("icici-card", "INR 1,234.00 spent using ICICI Bank Card XX5678 on 14-Dec-26 on AMAZON. "
     "Avl Limit: INR 50,000.00. If not you, call 1800 2662/SMS BLOCK 5678 to 9215676766",
     "debit", 1234, "5678", "card", "AMAZON", None, None),
    ("icici-neft-in", "ICICI Bank Account XX234 credited:Rs. 50,000.00 on 14-Dec-26. Info "
     "NEFT-ACME TECHNOLOGIES. Available Balance is Rs. 75,000.00.",
     "credit", 50000, "234", "bank", "ACME TECHNOLOGIES", None, 75000),
    ("icici-imps-out", "ICICI Bank Acct XX234 debited with Rs 5,000.00 on 14-Dec-26 & Acct XX789 "
     "credited. IMPS:634812345687. Call 18002662 for dispute.",
     "debit", 5000, "234", "bank", "Account ending 789", "634812345687", None),
    ("icici-cc-payment", "We have received payment of Rs.10,000.00 on your ICICI Bank Credit "
     "Card Account 4xxx5678 on 14-Dec-26. Thank you.",
     "credit", 10000, "5678", "card", None, None, None),
    # Axis Bank
    ("axis-upi-out", "INR 250.00 debited\nA/c no. XX1234\n14-12-26, 10:22:33\n"
     "UPI/P2M/634812345688/SWIGGY\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank",
     "debit", 250, "1234", "bank", "SWIGGY", "634812345688", None),
    ("axis-upi-in", "INR 500.00 credited\nA/c no. XX1234\n14-12-26, 10:22:33 IST\n"
     "UPI/P2A/634812345689/RAMESH KU\nAxis Bank",
     "credit", 500, "1234", "bank", "RAMESH KU", "634812345689", None),
    ("axis-card", "Spent INR 1,234.00\nAxis Bank Card no. XX5678\n14-12-26 10:22:33 IST\n"
     "AMAZON\nAvl Limit: INR 50,000.00\nNot you? SMS BLOCK 5678 to 919951860002",
     "debit", 1234, "5678", "card", "AMAZON", None, None),
    ("axis-neft-in", "INR 50,000.00 credited to A/c no. XX1234 on 14-12-26 at 10:22:33 IST. "
     "Info- NEFT/AXOIC12345678/ACME TECH. Avl Bal- INR 75,000.00 - Axis Bank",
     "credit", 50000, "1234", "bank", "ACME TECH", "AXOIC12345678", 75000),
    # Kotak Mahindra Bank
    ("kotak-upi-out", "Sent Rs.250.00 from Kotak Bank AC X1234 to swiggy@icici on 14-12-26.UPI "
     "Ref 634812345690. Not you, https://kotak.com/KBANKT/Fraud",
     "debit", 250, "1234", "bank", "swiggy@icici", "634812345690", None),
    ("kotak-upi-in", "Received Rs.500.00 in your Kotak Bank AC X1234 from ramesh@okaxis on "
     "14-12-26.UPI Ref:634812345691.",
     "credit", 500, "1234", "bank", "ramesh@okaxis", "634812345691", None),
    # Punjab National Bank
    ("pnb-upi-out", "Ac XXXXXXXX1234 Debited with Rs.250.00 , 14-12-2026 10:22:33 thru "
     "UPI:634812345692. Bal Rs.1000.00 CR. Not you? Call 18001802222 -PNB",
     "debit", 250, "1234", "bank", None, "634812345692", 1000),
    ("pnb-upi-in", "Ac XXXXXXXX1234 Credited with Rs.500.00 , 14-12-2026 10:22:33 thru "
     "UPI:634812345693. Bal Rs.1500.00 CR. -PNB",
     "credit", 500, "1234", "bank", None, "634812345693", 1500),
    # Bank of Baroda
    ("bob-upi-out", "Rs.250.00 Dr. from A/C XXXXXX1234 and Cr. to swiggy@icici. "
     "Ref:634812345694. AvlBal:Rs1000.00(2026:12:14 10:22:33). Not you? Call 18005700-BOB",
     "debit", 250, "1234", "bank", "swiggy@icici", "634812345694", 1000),
    ("bob-upi-in", "Rs.500.00 Credited to A/c ...1234 thru UPI/634812345695 by ramesh@okaxis. "
     "Total Bal:Rs.1500.00CR. Avlbl Amt:Rs.1500.00(14-12-2026 10:22:33) - Bank of Baroda",
     "credit", 500, "1234", "bank", "ramesh@okaxis", "634812345695", 1500),
    # Canara Bank
    ("canara-out", "An amount of INR 250.00 has been DEBITED to your account XXX1234 on "
     "14/12/2026 towards UPI/634812345696/SWIGGY. Total Avail.bal INR 1,000.00. - Canara Bank",
     "debit", 250, "1234", "bank", "SWIGGY", "634812345696", 1000),
    ("canara-in", "An amount of INR 500.00 has been CREDITED to your account XXX1234 on "
     "14/12/2026. Total Avail.bal INR 1,500.00 - Canara Bank",
     "credit", 500, "1234", "bank", None, None, 1500),
    # Union Bank of India
    ("union-out", "A/c *1234 Debited for Rs:250.00 on 14-12-2026 10:22:33 by Mob Bk ref no "
     "634812345697 Avl Bal Rs:1000.00.If not you, Call 1800222243 -Union Bank of India",
     "debit", 250, "1234", "bank", None, "634812345697", 1000),
    # IDFC FIRST, Yes, IndusInd, Federal, AU
    ("idfc-out", "Your A/C XXXXXXX1234 has been debited by INR 250.00 on 14/12/26 for UPI txn "
     "with SWIGGY. New bal: INR 1,000.00. Not you? Call 18001024242 - IDFC FIRST Bank",
     "debit", 250, "1234", "bank", "SWIGGY", None, 1000),
    ("yes-out", "INR 250.00 debited from A/c XX1234 on 14-DEC-2026 for UPI to swiggy@icici. "
     "Avl Bal INR 1,000.00",
     "debit", 250, "1234", "bank", "swiggy@icici", None, 1000),
    ("indusind-out", "Your A/C 1234XXXXXXX5678 is debited by INR 250.00 towards "
     "UPI/634812345698/SWIGGY. Available Balance INR 1,000.00 on 14-12-2026.",
     "debit", 250, "5678", "bank", "SWIGGY", "634812345698", 1000),
    ("federal-out", "Rs 250.00 debited from your A/c XX1234 to VPA swiggy@icici on 14-12-2026 "
     "10:22:33. Ref 634812345699. Bal Rs 1000.00 -Federal Bank",
     "debit", 250, "1234", "bank", "swiggy@icici", "634812345699", 1000),
    ("au-out", "Rs 250.00 debited from your AU Bank A/c XX1234 on 14-12-2026 to SWIGGY via UPI "
     "Ref 634812345700. Avl bal Rs 1,000.00",
     "debit", 250, "1234", "bank", "SWIGGY", "634812345700", 1000),
    # Salary, loan instalment
    ("salary", "Rs.75,000.00 credited to your A/c XX1234 on 01-12-26 by NEFT-SALARY ACME TECH. "
     "Avl bal Rs 80,000.00",
     "credit", 75000, "1234", "bank", "SALARY ACME TECH", None, 80000),
    ("emi", "EMI of Rs.12,345.00 for Loan A/c XX9876 debited from A/c XX1234 on 05-12-26.",
     "debit", 12345, "1234", "bank", None, None, None),
]  # fmt: skip


@pytest.mark.parametrize("case", CASES, ids=[c[0] for c in CASES])
def test_reads_every_field(case: tuple[object, ...]) -> None:
    _, body, direction, rupees, last4, kind, party, ref, balance = case
    result = parse_sms(str(body), RECEIVED)
    assert isinstance(result, ParsedSms), result
    got = (
        result.direction,
        result.amount_paise,
        result.account_last4,
        result.account_kind,
        result.counterparty_raw,
        result.ref_no,
        result.balance_after_paise,
    )
    want = (
        direction,
        round(float(str(rupees)) * 100),
        last4,
        kind,
        party,
        ref,
        None if balance is None else round(float(str(balance)) * 100),
    )
    assert got == want


@pytest.mark.parametrize(
    ("body", "reason"),
    [
        ("Your A/c XX1234 balance is Rs.1,000.00 as on 14-12-26. -SBI", "balance_only"),
        ("Rs 499.00 will be debited from A/c XX1234 on 15-12-26 for NETFLIX autopay", "upcoming"),
        ("UPI mandate created for Rs 499.00 for NETFLIX on A/c XX1234", "mandate_setup"),
        ("Txn of Rs.250.00 from A/c XX1234 to swiggy@icici declined due to insufficient balance",
         "declined"),
    ],
)  # fmt: skip
def test_messages_that_move_no_money(body: str, reason: str) -> None:
    assert parse_sms(body, RECEIVED) == Ignored(reason)
