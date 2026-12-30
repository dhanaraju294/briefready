/**
 * Vague-term development set: 24 short client requests, written by the team and labelled by hand
 * with every term a builder would have to ask about. Used to measure recall (plan target:
 * at least 90% of annotated vague terms found) and precision while building the lexicon.
 *
 * This is a development set, not the evaluation set: the held-out test set is labelled
 * separately by two people in Module 13, so lexicon tuning here cannot inflate the final score.
 *
 * Labelling guide
 *   - Flag: taste words, unmeasured speed/size/amount/quality, time words without a date,
 *     open list tails, loopholes, comparatives and superlatives without a reference,
 *     absolute words that make scope unbounded.
 *   - Do not flag: hedges and deferrals (maybe, later: those are cues for the guard),
 *     references ("like Swiggy"), exact dates, numbers and named technologies.
 *   - A label is written as it appears in the text; "#2" picks the second occurrence.
 */
import type { VagueCategory } from "../contracts";

export interface DevCase {
  readonly text: string;
  readonly vague: ReadonlyArray<readonly [term: string, category: VagueCategory]>;
}

export const VAGUE_DEVSET: readonly DevCase[] = [
  { text: "Build a modern website quickly.", vague: [["modern", "subjective"], ["quickly", "time"]] },
  {
    text:
      "Hi! We need a simple website for our bakery in Vizag — home, menu and contact pages. Maybe online ordering later, not now. " +
      "No need for a blog. My nephew will send the photos. Can you finish by 15 January? It should look clean and modern, like the Starbucks site.",
    vague: [["simple", "subjective"], ["clean", "subjective"], ["modern", "subjective"]],
  },
  {
    text: "Need an e-commerce site for my saree shop ASAP. It should be fast, secure and easy to use, with all the usual features like cart, payments etc.",
    vague: [["ASAP", "time"], ["fast", "quantity"], ["secure", "quantity"], ["easy to use", "subjective"], ["all", "totality"], ["usual", "subjective"], ["etc", "open_ended"]],
  },
  {
    text: "Hi, I want an app for booking yoga classes. Make it look premium and professional. Budget is around 30k. Need it in a couple of weeks.",
    vague: [["premium", "subjective"], ["professional", "subjective"], ["around 30k", "quantity"], ["a couple of weeks", "time"]],
  },
  {
    text: "We are a CA firm. Website with home, about, services and contact. Maybe a blog later. Logo we will send. Should be done by 20 Feb.",
    vague: [],
  },
  {
    text: "Can you redesign our school website? Current one is outdated. We want something better, more colourful and engaging for parents. Also add a gallery and other pages as needed.",
    vague: [["better", "comparative"], ["more colourful", "comparative"], ["engaging", "subjective"], ["other pages", "open_ended"], ["as needed", "loophole"]],
  },
  {
    text: "Looking for someone to build a landing page for our startup. Should be best-in-class, load super fast and handle lots of traffic. Timeline: soon.",
    vague: [["best-in-class", "comparative"], ["super fast", "quantity"], ["lots of traffic", "quantity"], ["soon", "time"]],
  },
  {
    text: "need a simple site with few pages, nothing fancy. pls make it mobile friendly. can u do it cheap?",
    vague: [["simple", "subjective"], ["few", "quantity"], ["nothing fancy", "subjective"], ["cheap", "quantity"]],
  },
  {
    text: "Restaurant website: menu, reservations, reviews and so on. Photos will be high quality. Make sure everything works perfectly on all devices.",
    vague: [["and so on", "open_ended"], ["high quality", "subjective"], ["everything", "totality"], ["perfectly", "subjective"], ["all", "totality"]],
  },
  {
    text: "Our NGO needs a donation page. Use our brand colours. Keep it minimal. Deadline: 31/03/2027. Payment via Razorpay.",
    vague: [["minimal", "subjective"]],
  },
  {
    text: "I need a mobile app like Swiggy but for groceries in Srikakulam. All features of Swiggy. Launch within 2 months if possible.",
    vague: [["All", "totality"], ["if possible", "loophole"]],
  },
  {
    text: "Please build a portfolio site. Make it stylish and unique, with smooth animations. I'd like it to be really eye-catching.",
    vague: [["stylish", "subjective"], ["unique", "subjective"], ["smooth", "subjective"], ["eye-catching", "subjective"]],
  },
  {
    text: "Need a website for my clinic. Patients should be able to book easily. Integrate with WhatsApp if required. Should be ready at the earliest.",
    vague: [["easily", "subjective"], ["if required", "loophole"], ["at the earliest", "time"]],
  },
  {
    text: "Hey! Want a site for my photography business. Large images, quick loading, and a nice contact form. Something like Squarespace templates. Up to you on colours.",
    vague: [["Large", "quantity"], ["quick loading", "quantity"], ["nice", "subjective"], ["Up to you", "loophole"]],
  },
  {
    text: "We want an inventory app for 3 warehouses. It must be scalable and reliable. Reports daily. Users: approx 50.",
    vague: [["scalable", "quantity"], ["reliable", "quantity"], ["approx 50", "quantity"]],
  },
  {
    text: "Shop site with products, categories, offers, etc. Customers should always get order updates. Payment: UPI and cards.",
    vague: [["etc", "open_ended"], ["always", "totality"]],
  },
  {
    text: "Wedding invitation website, beautiful and elegant, with RSVP. Need by next Friday. Guests around 300.",
    vague: [["beautiful", "subjective"], ["elegant", "subjective"], ["around 300", "quantity"]],
  },
  {
    text: "Make our existing site faster and more modern. Fix any bugs you find. Add whatever pages you think are useful.",
    vague: [["faster", "comparative"], ["more modern", "comparative"], ["any", "totality"], ["whatever", "open_ended"], ["useful", "subjective"]],
  },
  {
    text: "Need a tutoring app with video calls, chat, quizzes and more. Must support many students at once. Should be intuitive for kids.",
    vague: [["and more", "open_ended"], ["many", "quantity"], ["intuitive", "subjective"]],
  },
  {
    text: "Hello sir, kindly develop a website for our temple trust with event updates and donation details. Updates will be posted regularly. Design should be traditional.",
    vague: [["regularly", "time"], ["traditional", "subjective"]],
  },
  {
    text: "Need a quick website for a 2 day event on 14 March. Single page. Register button links to our Google Form. Thanks!",
    vague: [["quick", "time"]],
  },
  {
    text: "Build a CRM for our sales team that is user-friendly and highly customisable, with dashboards, reports, etc. We need it in the shortest possible time.",
    vague: [["user-friendly", "subjective"], ["highly customisable", "quantity"], ["etc", "open_ended"], ["shortest possible time", "time"]],
  },
  {
    text: "Could you make a site for my gym with class timings, trainer profiles and a membership form? Not sure about payments yet. Colours: black and red.",
    vague: [],
  },
  {
    text: "Our bakery needs a fresh look with a vibe similar to cafes in Bangalore. Bigger photos and better fonts. Should pop on Instagram too.",
    vague: [["fresh look", "subjective"], ["vibe", "subjective"], ["Bigger", "comparative"], ["better", "comparative"], ["pop", "subjective"]],
  },
];

/**
 * Second set: 16 requests written and labelled after lexicon v1.0.0 was frozen. Scored once on
 * v1.0.0 (recall 57.8%, precision 100%). Lexicon v1.1.0 then added general rules (NASA ARM weak
 * phrases, adverb forms, degree words, design-style vocabulary), some of which overlap this set's
 * misses, so its v1.1.0 score is no longer an unseen score. The honest one is VAGUE_UNSEEN_2.
 */
export const VAGUE_SECOND: readonly DevCase[] = [
  {
    text: "Dear team, we require a corporate website for our logistics company. The design must be sophisticated and in line with current trends. Kindly share a quote at your earliest convenience.",
    vague: [["sophisticated", "subjective"], ["current trends", "subjective"], ["at your earliest convenience", "time"]],
  },
  {
    text: "bro need app for my tea stall chain, customers order from phone, pay online. make it snappy and simple. need before diwali",
    vague: [["snappy", "quantity"], ["simple", "subjective"]],
  },
  {
    text: "Requirements:\n- Home page with hero banner\n- Product catalogue (approx. 200 items)\n- Fast checkout\n- Admin panel to manage everything\nTimeline: flexible",
    vague: [["approx. 200", "quantity"], ["Fast", "quantity"], ["everything", "totality"], ["flexible", "time"]],
  },
  {
    text: "We'd like a membership portal similar to what other gyms have. Members should be able to do most things themselves. Launch next quarter.",
    vague: [["similar to what other gyms have", "open_ended"], ["most things", "quantity"]],
  },
  {
    text: "Need a clean, professional website for my law practice. Should rank well on Google. Content will be provided in due course.",
    vague: [["clean", "subjective"], ["professional", "subjective"], ["rank well", "quantity"], ["in due course", "time"]],
  },
  {
    text: "Please create an Android app for our hostel: room booking, complaints, mess menu and the like. It needs to be very user friendly.",
    vague: [["and the like", "open_ended"], ["user friendly", "subjective"]],
  },
  {
    text: "Our current website is slow. We want it to load instantly and look more premium. Also some SEO.",
    vague: [["instantly", "quantity"], ["more premium", "comparative"], ["some SEO", "quantity"]],
  },
  {
    text: "Can you build a site for my handmade jewellery? Lots of photos, a neat layout, and Instagram integration. Budget is flexible but not too high.",
    vague: [["Lots of", "quantity"], ["neat", "subjective"], ["flexible", "quantity"], ["not too high", "quantity"]],
  },
  {
    text: "Website for a dental clinic in Guntur. Pages: home, treatments, doctors, contact. Appointment form sends email to reception@clinic.in. Deadline 10 April.",
    vague: [],
  },
  {
    text: "We need a dashboard that shows sales in real time with all relevant metrics, and it should be easy to extend later.",
    vague: [["all relevant metrics", "totality"], ["easy to extend", "subjective"]],
  },
  {
    text: "Looking for a developer to make our app better. Fix crashes, improve speed, add a few new features. Ideally done within a month or so.",
    vague: [["better", "comparative"], ["improve speed", "quantity"], ["a few", "quantity"], ["a month or so", "time"]],
  },
  {
    text: "Make a one-page site for our college fest with schedule, sponsors and registration. Make it look cool and youthful!",
    vague: [["cool", "subjective"], ["youthful", "subjective"]],
  },
  {
    text: "Hi, I run a coaching centre. I need a website where students can see results, notes etc. Everything should be secure. Should support lots of users at exam time.",
    vague: [["etc", "open_ended"], ["Everything", "totality"], ["secure", "quantity"], ["lots of users", "quantity"]],
  },
  {
    text: "We are launching an organic food brand. Website should reflect our values, feel warm and natural, and be optimised for mobile.",
    vague: [["reflect our values", "subjective"], ["warm", "subjective"], ["natural", "subjective"], ["optimised", "quantity"]],
  },
  {
    text: "Please develop a mobile app for our society: notices, maintenance payments, visitor entry. Must work smoothly even on old phones.",
    vague: [["smoothly", "subjective"], ["old phones", "quantity"]],
  },
  {
    text: "Need a basic online store with around 50 products and standard payment options. Delivery only within Visakhapatnam.",
    vague: [["basic", "subjective"], ["around 50", "quantity"], ["standard", "subjective"]],
  },
];

/**
 * Unseen set: 14 requests written and labelled after lexicon v1.1.0 was frozen, and never used
 * to tune it. Its score is the honest estimate for new text. Misses are expected: Module 7
 * (model flags) and Module 13 (the held-out, double-labelled test set) cover them.
 */
export const VAGUE_UNSEEN_2: readonly DevCase[] = [
  {
    text: "Hi team, need a website for my interior design studio. It should feel luxurious yet approachable, with a portfolio that loads fast. Please quote soon.",
    vague: [["luxurious", "subjective"], ["approachable", "subjective"], ["fast", "quantity"], ["soon", "time"]],
  },
  {
    text: "We run 4 pharmacies. Need an app where customers upload prescriptions and get delivery. Should handle peak hours without issues. Go live by 1 June.",
    vague: [["peak hours", "quantity"]],
  },
  {
    text: "Make me a personal blog. Minimal, dark theme, readable fonts. I'll write posts occasionally.",
    vague: [["Minimal", "subjective"], ["readable", "subjective"], ["occasionally", "time"]],
  },
  {
    text: "Our textile export company needs a B2B catalogue site with enquiry form. Content in English only. Domain we already have. Target date 15/05/2027.",
    vague: [],
  },
  {
    text: "Need a food delivery app with real-time tracking, multiple payment options and a robust admin panel. Must be ready in record time.",
    vague: [["multiple", "quantity"], ["robust", "quantity"], ["in record time", "time"]],
  },
  {
    text: "Plz make a site for my uncle's sweet shop, kinda like Haldiram's but smaller. Few photos, prices, location. Nothing too complicated.",
    vague: [["smaller", "comparative"], ["Few", "quantity"], ["Nothing too complicated", "subjective"]],
  },
  {
    text: "We need an HR portal: leave requests, payslips, attendance and other HR stuff. It must be intuitive and work flawlessly on all browsers.",
    vague: [["other HR stuff", "open_ended"], ["intuitive", "subjective"], ["flawlessly", "subjective"], ["all browsers", "totality"]],
  },
  {
    text: "Looking to revamp our hotel website to attract more bookings. Big hero images, smooth booking flow, and a premium feel throughout.",
    vague: [["more bookings", "comparative"], ["Big", "quantity"], ["smooth", "subjective"], ["premium", "subjective"]],
  },
  {
    text: "Simple landing page for my podcast with episode list and subscribe buttons. Should be lightweight. Need it by tomorrow evening.",
    vague: [["Simple", "subjective"], ["lightweight", "quantity"]],
  },
  {
    text: "Develop a learning app for kids aged 5-8 with games, stories, and so forth. Colourful but not overwhelming. Should keep kids engaged for long.",
    vague: [["and so forth", "open_ended"], ["Colourful", "subjective"], ["overwhelming", "subjective"], ["engaged", "subjective"], ["for long", "time"]],
  },
  {
    text: "Need a quote for a website like our competitor's (link below) but better. Same pages, improved design.",
    vague: [["better", "comparative"], ["improved", "comparative"]],
  },
  {
    text: "Our society needs a notice board app. Admins post notices; residents get alerts instantly. Keep the cost reasonable.",
    vague: [["instantly", "quantity"], ["reasonable", "subjective"]],
  },
  {
    text: "Build an attendance system for 120 employees with face recognition. Accuracy should be high and it should be hard to fake.",
    vague: [["high", "quantity"], ["hard to fake", "quantity"]],
  },
  {
    text: "Event ticketing site for our music festival on 20-21 Dec. 3 ticket tiers, UPI payments, QR tickets by email. Must not crash on launch day.",
    vague: [],
  },
];
