/**
 * Held-out set for the interpretation guard (I1). Written after guard.ts, verify.ts, support.ts
 * and context-triggers.json v1.0.1 were frozen; nothing here was used to tune them.
 * Labels are ours. Each case: text, the point, the cited phrase, the expected label.
 * "confirmed" cases are controls: plain statements the guard must leave alone.
 */
import type { Topic } from "../model";

export interface HeldoutCase {
  readonly text: string;
  readonly topic: Topic;
  readonly value: string;
  readonly phrase: string;
  readonly expected: "confirmed" | "unclear" | "out_of_scope";
}

export const VERIFY_HELDOUT: readonly HeldoutCase[] = [
  // hedged
  { text: "Possibly we add a members area.", topic: "feature", value: "Members area", phrase: "a members area", expected: "unclear" },
  { text: "Hopefully there's a WhatsApp button on every page.", topic: "feature", value: "WhatsApp button", phrase: "a WhatsApp button", expected: "unclear" },
  { text: "Maybe Tamil too, not sure yet.", topic: "feature", value: "Tamil version", phrase: "Tamil", expected: "unclear" },
  { text: "I guess a pricing table would help.", topic: "feature", value: "Pricing table", phrase: "a pricing table", expected: "unclear" },
  { text: "Open to a blog if you think it helps.", topic: "page", value: "Blog", phrase: "a blog", expected: "unclear" },
  { text: "We could also do an events calendar, your call.", topic: "feature", value: "Events calendar", phrase: "an events calendar", expected: "unclear" },
  // deferred
  { text: "Online payments after launch.", topic: "feature", value: "Online payments", phrase: "Online payments", expected: "unclear" },
  { text: "The app version can come down the line.", topic: "deliverable", value: "App version", phrase: "The app version", expected: "unclear" },
  { text: "Multi-language support in v2.", topic: "feature", value: "Multi-language support", phrase: "Multi-language support", expected: "unclear" },
  // conditional
  { text: "Add a shop only if the budget stretches.", topic: "feature", value: "Shop", phrase: "a shop", expected: "unclear" },
  { text: "Depending on cost, a booking widget.", topic: "feature", value: "Booking widget", phrase: "a booking widget", expected: "unclear" },
  { text: "Unless it is expensive, we want SMS alerts.", topic: "feature", value: "SMS alerts", phrase: "SMS alerts", expected: "unclear" },
  // negated
  { text: "We don't need a contact form.", topic: "feature", value: "Contact form", phrase: "a contact form", expected: "out_of_scope" },
  { text: "Never mind the newsletter.", topic: "feature", value: "Newsletter", phrase: "the newsletter", expected: "out_of_scope" },
  { text: "Login is not required.", topic: "feature", value: "Login", phrase: "Login", expected: "out_of_scope" },
  { text: "Leave out the team page.", topic: "page", value: "Team page", phrase: "the team page", expected: "out_of_scope" },
  { text: "Everything except the blog.", topic: "page", value: "Blog", phrase: "the blog", expected: "out_of_scope" },
  { text: "No animations please.", topic: "style", value: "Animations", phrase: "animations", expected: "out_of_scope" },
  // added detail
  { text: "A handful of product photos.", topic: "content", value: "10 product photos", phrase: "A handful of product photos", expected: "unclear" },
  { text: "Launch early next month.", topic: "date", value: "Launch: 1 February", phrase: "Launch early next month", expected: "unclear" },
  { text: "Pay through UPI.", topic: "feature", value: "UPI payments via PhonePe", phrase: "Pay through UPI", expected: "unclear" },
  // controls: plain statements
  { text: "We need an about page and a gallery.", topic: "page", value: "Gallery", phrase: "a gallery", expected: "confirmed" },
  { text: "Please add a WhatsApp chat button.", topic: "feature", value: "WhatsApp chat button", phrase: "a WhatsApp chat button", expected: "confirmed" },
  { text: "Deadline is 28 February.", topic: "date", value: "Deadline: 28 February", phrase: "Deadline is 28 February", expected: "confirmed" },
  { text: "Budget is ₹40,000.", topic: "constraint", value: "Budget: ₹40,000", phrase: "Budget is ₹40,000", expected: "confirmed" },
  { text: "My brother will write the text.", topic: "responsibility", value: "Text written by client's brother", phrase: "My brother will write the text", expected: "confirmed" },
  { text: "It must work on phones.", topic: "constraint", value: "Works on phones", phrase: "work on phones", expected: "confirmed" },
  { text: "No later than 10 March, we need the menu page live.", topic: "page", value: "Menu page", phrase: "the menu page", expected: "confirmed" },
  { text: "Not only a menu but also a gallery.", topic: "page", value: "Gallery", phrase: "a gallery", expected: "confirmed" },
  { text: "We need five pages, no more than that.", topic: "page", value: "5 pages", phrase: "five pages", expected: "confirmed" },
];
