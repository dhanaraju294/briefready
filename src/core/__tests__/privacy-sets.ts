/**
 * Labelled sets for masking (Module 6). Each case lists every value that must be masked, as
 * [kind, exact text]. Anything else masked is a false positive. Checksum-valid numbers are
 * made up (Verhoeff/Luhn computed), not real people's.
 *
 *   MASK_DEV     tuned on while building.
 *   MASK_SECOND  written after DEV, scored, fixes reported as post-hoc.
 *   MASK_UNSEEN  written last, scored once, never tuned on.
 */
import type { SensitiveKind } from "../privacy/detect";

export interface MaskCase {
  readonly text: string;
  readonly expect: readonly (readonly [SensitiveKind, string])[];
}

export const MASK_DEV: readonly MaskCase[] = [
  { text: "Mail me at ravi.k@gmail.com. Call +91 98480 22338 or 0891-2345678. Also 98480-22338.", expect: [["EMAIL", "ravi.k@gmail.com"], ["PHONE", "+91 98480 22338"], ["PHONE", "0891-2345678"], ["PHONE", "98480-22338"]] },
  { text: "Photos: https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv?usp=sharing. Ref: www.starbucks.com", expect: [["LINK", "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv?usp=sharing"]] },
  { text: "Admin login is admin / password: Bakery@2024! The password is required for login. Add a password reset page.", expect: [["SECRET", "Bakery@2024!"]] },
  { text: "OTP is 482913. PIN code 530001. Budget ₹40,000 or Rs 50000. Deadline 15/01/2027 or 15-01-2027. Call 1800-123-4567.", expect: [["SECRET", "482913"], ["PHONE", "1800-123-4567"]] },
  { text: "Card 4111 1111 1111 1111. Aadhaar 4918 2736 4553. PAN ABCPK1234L. GSTIN 37ABCPK1234L1Z5. UPI ravi@okaxis.", expect: [["CARD", "4111 1111 1111 1111"], ["AADHAAR", "4918 2736 4553"], ["PAN", "ABCPK1234L"], ["GSTIN", "37ABCPK1234L1Z5"], ["UPI", "ravi@okaxis"]] },
  { text: "Account no: 123456789012, IFSC SBIN0001234. WhatsApp me: wa.me/919848022338. Key sk-or-v1-abc123def456ghi789jkl012mno345.", expect: [["ACCOUNT", "123456789012"], ["LINK", "wa.me/919848022338"], ["SECRET", "sk-or-v1-abc123def456ghi789jkl012mno345"]] },
  { text: "We sell 1500 cakes a month, 25 pages, 3 weeks, call at 10.30, version 2.1.3, year 2026, +44 20 7946 0958, (040) 2345 6789.", expect: [["PHONE", "+44 20 7946 0958"], ["PHONE", "(040) 2345 6789"]] },
  { text: "Reset link https://site.com/reset?token=abc123XYZ and token: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U", expect: [["LINK", "https://site.com/reset?token=abc123XYZ"], ["SECRET", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"]] },
  { text: "Budget 40,000, 1,50,000 rupees, or 2 lakhs. We get 5000 visitors. Order #48213.", expect: [] },
];

export const MASK_SECOND: readonly MaskCase[] = [
  {
    text: "Hi, I'm Priya from Sweet Treats. Our current site is sweettreats.in, hosted on Hostinger (login: priya.sweet@yahoo.co.in, pwd = Treats#99). My number is 7032145698.",
    expect: [["EMAIL", "priya.sweet@yahoo.co.in"], ["SECRET", "Treats#99"], ["PHONE", "7032145698"]],
  },
  {
    text: "Payments go to our current account, A/C No. 50100234567890, HDFC. Razorpay key rzp_live_9aBcDeFgHiJkLm is already set up.",
    expect: [["ACCOUNT", "50100234567890"], ["SECRET", "rzp_live_9aBcDeFgHiJkLm"]],
  },
  {
    text: "Figma file: https://www.figma.com/file/Xy7Qp2LmN9RsT4Uv/Bakery-Home?node-id=0-1. Our Instagram is @sweettreats_vizag and the menu is at https://sweettreats.in/menu.",
    expect: [["LINK", "https://www.figma.com/file/Xy7Qp2LmN9RsT4Uv/Bakery-Home?node-id=0-1"]],
  },
  {
    text: "WordPress admin: username editor, password - Sunrise2025. Office landline 040-23456789, ext 12.",
    expect: [["SECRET", "Sunrise2025"], ["PHONE", "040-23456789"]],
  },
  {
    text: "We expect 200 orders a day and around 12000 users in the first year. Launch on 26.01.2027 at 9:30.",
    expect: [],
  },
  {
    text: "Send the invoice to accounts@sweettreats.in or pay to sweettreats@ybl. GST no 37ABCPK1234L1Z5.",
    expect: [["EMAIL", "accounts@sweettreats.in"], ["UPI", "sweettreats@ybl"], ["GSTIN", "37ABCPK1234L1Z5"]],
  },
];

export const MASK_UNSEEN: readonly MaskCase[] = [
  {
    text: "Hello, this is Arjun (arjun.mehta+web@outlook.com, +91 70321 45698). Our clinic's old site is on GoDaddy, user arjunm, password is Clinic@123.",
    expect: [["EMAIL", "arjun.mehta+web@outlook.com"], ["PHONE", "+91 70321 45698"], ["SECRET", "Clinic@123"]],
  },
  {
    text: "Doctor photos are in this Dropbox: https://www.dropbox.com/scl/fi/k2j4h5g6/photos.zip?rlkey=ab12cd34ef56&dl=0. Brochure PDF at https://clinic.example.com/brochure.pdf.",
    expect: [["LINK", "https://www.dropbox.com/scl/fi/k2j4h5g6/photos.zip?rlkey=ab12cd34ef56&dl=0"]],
  },
  {
    text: "For the payment test use card 5222 3333 4444 5552. Patients pay ₹500 per visit and we see 40 patients daily.",
    expect: [["CARD", "5222 3333 4444 5552"]],
  },
  {
    text: "Receptionist: 08912 567890. Emergency line 1800 425 1234. Our GitHub token ghp_aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG5 has repo access.",
    expect: [["PHONE", "08912 567890"], ["PHONE", "1800 425 1234"], ["SECRET", "ghp_aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG5"]],
  },
  {
    text: "Owner Aadhaar (for the domain KYC): 7351 9028 4672, PAN: abcpm4321k.",
    expect: [["AADHAAR", "7351 9028 4672"], ["PAN", "abcpm4321k"]],
  },
  {
    text: "The site needs 6 pages, a 10% discount banner, and must load in under 3 seconds on 4G. Pincode search for 530001 to 530048 areas.",
    expect: [],
  },
];
