/**
 * Coverage scenarios: realistic requests with the points a reviewer would propose, and the
 * Missing items a careful reviewer expects. Labels are ours. They check both directions: a gap
 * that must be raised, and a question that must NOT be asked because the client answered it.
 *
 * COVERAGE_DEV     written after v1.0.0 was frozen and scored once (gaps raised 40/43, raised
 *                  items right 40/41, type 8/8); its misses then informed v1.1.0, so it is
 *                  now a development set.
 * COVERAGE_SECOND  written after v1.1.0 was frozen and scored once (gaps raised 40/45, raised
 *                  items right 40/44, type 7/8); its misses then informed v1.2.0.
 * COVERAGE_UNSEEN  written after v1.2.0 was frozen; never used for tuning.
 *
 * v1.4.0 (Module 12) split one decision into two: how customers pay (UPI, cards, cash on delivery)
 * and which provider takes the money (Razorpay …), so an answer naming one settles only that one.
 * Four labels were updated for that split, in all sets alike: a request naming UPI and cash but
 * no provider now also expects `payment_provider`; one naming neither, or only the provider, now
 * also expects `payment_methods`. No other label changed.
 */
import type { ProjectType } from "../contracts";
import type { Topic } from "../model";

export interface Scenario {
  readonly name: string;
  readonly text: string;
  readonly items: readonly { readonly topic: Topic; readonly value: string; readonly phrase: string; readonly label?: "confirmed" | "unclear" }[];
  readonly type: ProjectType;
  /** Every Missing id expected (core, detail and pack). */
  readonly missing: readonly string[];
}

export const COVERAGE_DEV: readonly Scenario[] = [
  {
    name: "dental clinic site, well specified",
    text: "We need a website for our dental clinic with home, services, about and contact pages. Contact page should show phone, address and a Google map. Our receptionist will send all text and photos. Budget is ₹30,000 and we already have a domain on GoDaddy. Launch by 10 February. We will approve once all pages work on mobile.",
    items: [
      { topic: "deliverable", value: "Website for a dental clinic", phrase: "website for our dental clinic" },
      { topic: "page", value: "Pages: Home, Services, About, Contact", phrase: "home, services, about and contact pages" },
      { topic: "content", value: "Contact page: phone, address, Google map", phrase: "Contact page should show phone, address and a Google map" },
      { topic: "responsibility", value: "Receptionist sends text and photos", phrase: "Our receptionist will send all text and photos" },
      { topic: "constraint", value: "Budget: ₹30,000", phrase: "Budget is ₹30,000" },
      { topic: "constraint", value: "Domain already on GoDaddy", phrase: "we already have a domain on GoDaddy" },
      { topic: "date", value: "Launch by 10 February", phrase: "Launch by 10 February" },
      { topic: "acceptance", value: "Approved when all pages work on mobile", phrase: "We will approve once all pages work on mobile" },
    ],
    type: "website",
    missing: ["site_updates", "brand_assets"],
  },
  {
    name: "saree store, payments named, delivery open",
    text: "I want an online store for my handloom sarees. Customers should pay by UPI through Razorpay. I have around 120 products and will add them myself. Need it before Diwali.",
    items: [
      { topic: "deliverable", value: "Online store for handloom sarees", phrase: "an online store for my handloom sarees" },
      { topic: "feature", value: "UPI payments through Razorpay", phrase: "pay by UPI through Razorpay" },
      { topic: "responsibility", value: "Client adds about 120 products", phrase: "I have around 120 products and will add them myself" },
      { topic: "date", value: "Before Diwali", phrase: "before Diwali", label: "unclear" },
    ],
    type: "ecommerce",
    // Relabelled at v1.2.0 for consistency with plan walkthrough B (a party supplying the products is content covered).
    missing: ["delivery", "order_handling", "store_policies", "definition_of_done", "constraints"],
  },
  {
    name: "gym app, Android only",
    text: "Build an Android app for our gym where members can book classes. We will publish it under our own Play Store account.",
    items: [
      { topic: "deliverable", value: "Android app for gym members", phrase: "an Android app for our gym" },
      { topic: "feature", value: "Members book classes", phrase: "members can book classes" },
      { topic: "responsibility", value: "Client publishes under own Play Store account", phrase: "We will publish it under our own Play Store account" },
    ],
    type: "mobile_app",
    missing: ["booking_rules", "app_backend", "content", "dates", "definition_of_done", "constraints"],
  },
  {
    name: "portfolio with gallery and contact form",
    text: "I'm a photographer and need a portfolio site with a gallery and a contact form. Messages from the form should come to my email. I'll pick 40 photos for the gallery.",
    items: [
      { topic: "deliverable", value: "Portfolio site for a photographer", phrase: "a portfolio site" },
      { topic: "feature", value: "Gallery", phrase: "a gallery" },
      { topic: "feature", value: "Contact form", phrase: "a contact form" },
      { topic: "feature", value: "Form messages come to email", phrase: "Messages from the form should come to my email" },
      { topic: "responsibility", value: "Client picks 40 gallery photos", phrase: "I'll pick 40 photos for the gallery" },
    ],
    type: "website",
    missing: ["dates", "definition_of_done", "constraints", "site_updates", "brand_assets"],
  },
  {
    name: "restaurant site with booking and WhatsApp",
    text: "Restaurant website with a menu, table booking and a WhatsApp button. Bookings should be confirmed by SMS. Use our WhatsApp business number. We have a logo and our colours are red and gold.",
    items: [
      { topic: "deliverable", value: "Restaurant website", phrase: "Restaurant website" },
      { topic: "page", value: "Menu", phrase: "a menu" },
      { topic: "feature", value: "Table booking", phrase: "table booking" },
      { topic: "feature", value: "WhatsApp button", phrase: "a WhatsApp button" },
      { topic: "feature", value: "Bookings confirmed by SMS", phrase: "Bookings should be confirmed by SMS" },
      { topic: "content", value: "WhatsApp business number", phrase: "Use our WhatsApp business number" },
      { topic: "style", value: "Logo exists; colours red and gold", phrase: "We have a logo and our colours are red and gold" },
    ],
    type: "website",
    missing: ["menu_content", "content", "dates", "responsibilities", "definition_of_done", "constraints", "site_updates"],
  },
  {
    name: "coaching site, hedged extras",
    text: "We need a website for our coaching centre. Maybe a blog later. Possibly online fee payment if budget allows. Our office staff will update the course list ourselves.",
    items: [
      { topic: "deliverable", value: "Website for a coaching centre", phrase: "a website for our coaching centre" },
      { topic: "page", value: "Blog", phrase: "a blog", label: "unclear" },
      { topic: "feature", value: "Online fee payment", phrase: "online fee payment", label: "unclear" },
      { topic: "responsibility", value: "Office staff update the course list", phrase: "Our office staff will update the course list ourselves" },
    ],
    type: "website",
    missing: ["content", "dates", "definition_of_done", "constraints", "brand_assets"],
  },
  {
    name: "store selling online courses",
    text: "An online store to sell our recorded courses. Payments via Instamojo. We will upload the course videos.",
    items: [
      { topic: "deliverable", value: "Online store for recorded courses", phrase: "An online store to sell our recorded courses" },
      { topic: "feature", value: "Payments via Instamojo", phrase: "Payments via Instamojo" },
      { topic: "responsibility", value: "Client uploads course videos", phrase: "We will upload the course videos" },
    ],
    type: "ecommerce",
    missing: ["payment_methods", "order_handling", "catalogue_content", "store_policies", "dates", "definition_of_done", "constraints"],
  },
  {
    name: "app with login and notifications",
    text: "We need an iPhone and Android app where customers sign in with phone OTP and get push notifications when their order ships. Backend on Firebase.",
    items: [
      { topic: "deliverable", value: "iPhone and Android app", phrase: "an iPhone and Android app" },
      { topic: "feature", value: "Sign in with phone OTP", phrase: "customers sign in with phone OTP" },
      { topic: "feature", value: "Push notifications when an order ships", phrase: "get push notifications when their order ships" },
      { topic: "constraint", value: "Backend on Firebase", phrase: "Backend on Firebase" },
    ],
    type: "mobile_app",
    missing: ["store_accounts", "content", "dates", "responsibilities", "definition_of_done", "constraints"],
  },
];

export const COVERAGE_SECOND: readonly Scenario[] = [
  {
    name: "event landing page",
    text: "Landing page for our product launch event on 5 March. Sections: about the event, speakers, and a registration form. Registrations should go to our Google Sheet. Our marketing team will send the copy and speaker photos.",
    items: [
      { topic: "deliverable", value: "Landing page for a product launch event", phrase: "Landing page for our product launch event" },
      { topic: "date", value: "Event date: 5 March", phrase: "on 5 March" },
      { topic: "page", value: "Sections: about the event, speakers, registration form", phrase: "about the event, speakers, and a registration form" },
      { topic: "feature", value: "Registrations go to a Google Sheet", phrase: "Registrations should go to our Google Sheet" },
      { topic: "responsibility", value: "Marketing team sends copy and speaker photos", phrase: "Our marketing team will send the copy and speaker photos" },
    ],
    type: "website",
    missing: ["responsibilities", "definition_of_done", "constraints", "site_updates", "brand_assets"],
  },
  {
    name: "bakery cake orders, no deliverable named",
    text: "We run a bakery and want customers to order cakes online with home delivery within Vizag. Payment by UPI or cash on delivery. Orders should come to our WhatsApp. Need it in 3 weeks.",
    items: [
      { topic: "feature", value: "Customers order cakes online", phrase: "customers to order cakes online" },
      { topic: "feature", value: "Home delivery within Vizag", phrase: "home delivery within Vizag" },
      { topic: "feature", value: "Payment by UPI or cash on delivery", phrase: "Payment by UPI or cash on delivery" },
      { topic: "feature", value: "Orders come to WhatsApp", phrase: "Orders should come to our WhatsApp" },
      { topic: "date", value: "Needed in 3 weeks", phrase: "Need it in 3 weeks" },
    ],
    type: "ecommerce",
    missing: ["payment_provider", "deliverables", "content", "responsibilities", "definition_of_done", "constraints", "catalogue_content", "store_policies"],
  },
  {
    name: "NGO site with donations and volunteer form",
    text: "NGO website with a donate button. Donations through Razorpay. Also a volunteer sign up form. We have no budget for hosting, please suggest free options.",
    items: [
      { topic: "deliverable", value: "NGO website", phrase: "NGO website" },
      { topic: "feature", value: "Donate button", phrase: "a donate button" },
      { topic: "feature", value: "Donations through Razorpay", phrase: "Donations through Razorpay" },
      { topic: "feature", value: "Volunteer sign up form", phrase: "a volunteer sign up form" },
      { topic: "constraint", value: "No budget for hosting; free options wanted", phrase: "We have no budget for hosting" },
    ],
    type: "website",
    missing: ["content", "dates", "responsibilities", "definition_of_done", "form_recipient", "site_updates", "brand_assets"],
  },
  {
    name: "real estate listings with admin panel",
    text: "Real estate website listing our 30 flats with search by location and price. Each listing needs photos, which our agents will upload. Admin panel for agents. Launch end of month.",
    items: [
      { topic: "deliverable", value: "Real estate website listing 30 flats", phrase: "Real estate website listing our 30 flats" },
      { topic: "feature", value: "Search by location and price", phrase: "search by location and price" },
      { topic: "responsibility", value: "Agents upload listing photos", phrase: "Each listing needs photos, which our agents will upload" },
      { topic: "feature", value: "Admin panel for agents", phrase: "Admin panel for agents" },
      { topic: "date", value: "Launch end of month", phrase: "Launch end of month" },
    ],
    type: "website",
    missing: ["definition_of_done", "constraints", "brand_assets"],
  },
  {
    name: "salon booking app",
    text: "Need a booking app for my salon, for both Android and iPhone. Customers pick a stylist and a time slot. We'll use our own developer accounts. Budget 1.5 lakhs.",
    items: [
      { topic: "deliverable", value: "Salon booking app", phrase: "a booking app for my salon" },
      { topic: "feature", value: "Android and iPhone", phrase: "both Android and iPhone" },
      { topic: "feature", value: "Customers pick a stylist and a time slot", phrase: "Customers pick a stylist and a time slot" },
      { topic: "responsibility", value: "Client's own developer accounts", phrase: "We'll use our own developer accounts" },
      { topic: "constraint", value: "Budget: 1.5 lakhs", phrase: "Budget 1.5 lakhs" },
    ],
    type: "mobile_app",
    missing: ["booking_rules", "app_backend", "content", "dates", "definition_of_done", "constraints"],
  },
  {
    name: "furniture shop, shipping and returns stated",
    text: "Furniture online shop, around 200 products, we ship across India via Shiprocket. Returns accepted within 7 days. Our staff will add the products. Please finish by 30 April. We'll sign off after testing a few test orders.",
    items: [
      { topic: "deliverable", value: "Furniture online shop", phrase: "Furniture online shop" },
      { topic: "content", value: "About 200 products", phrase: "around 200 products" },
      { topic: "feature", value: "Shipping across India via Shiprocket", phrase: "we ship across India via Shiprocket" },
      { topic: "constraint", value: "Returns accepted within 7 days", phrase: "Returns accepted within 7 days" },
      { topic: "responsibility", value: "Staff add the products", phrase: "Our staff will add the products" },
      { topic: "date", value: "Finish by 30 April", phrase: "Please finish by 30 April" },
      { topic: "acceptance", value: "Sign-off after test orders", phrase: "We'll sign off after testing a few test orders" },
    ],
    type: "ecommerce",
    missing: ["payment_methods", "payment_provider", "order_handling", "constraints"],
  },
  {
    name: "WordPress redesign",
    text: "Hi, can you redesign our existing WordPress site? Keep the same pages but make it faster and mobile friendly. Our content stays the same.",
    items: [
      { topic: "deliverable", value: "Redesign of the existing WordPress site", phrase: "redesign our existing WordPress site" },
      { topic: "page", value: "Same pages as now", phrase: "Keep the same pages" },
      { topic: "constraint", value: "Faster and mobile friendly", phrase: "make it faster and mobile friendly", label: "unclear" },
      { topic: "content", value: "Content stays the same", phrase: "Our content stays the same" },
    ],
    type: "website",
    missing: ["dates", "responsibilities", "definition_of_done", "constraints", "brand_assets"],
  },
  {
    name: "one-line app idea",
    text: "We want an app like Swiggy but only for our town's grocery shops.",
    items: [{ topic: "deliverable", value: "App like Swiggy for the town's grocery shops", phrase: "an app like Swiggy but only for our town's grocery shops" }],
    type: "mobile_app",
    missing: ["pages_features", "content", "dates", "responsibilities", "definition_of_done", "constraints", "app_platforms", "store_accounts", "app_backend"],
  },
];

/**
 * Labelling conventions (from plan walkthrough B): a party supplying photos, text or products
 * covers "content"; any stated responsibility covers "other responsibilities"; any date covers
 * "dates"; a partial answer to a detail counts as covered. Expected items are what a careful
 * reviewer would still ask.
 */
export const COVERAGE_UNSEEN: readonly Scenario[] = [
  {
    name: "yoga studio, mostly specified",
    text: "Website for my yoga studio: home, classes, schedule, pricing and contact. Contact should have WhatsApp and map. I'll write all the text myself and our logo is ready. Go live by 1 June. Budget ₹25k.",
    items: [
      { topic: "deliverable", value: "Website for a yoga studio", phrase: "Website for my yoga studio" },
      { topic: "page", value: "Pages: home, classes, schedule, pricing, contact", phrase: "home, classes, schedule, pricing and contact" },
      { topic: "content", value: "Contact page: WhatsApp and map", phrase: "Contact should have WhatsApp and map" },
      { topic: "responsibility", value: "Client writes all the text", phrase: "I'll write all the text myself" },
      { topic: "content", value: "Logo is ready", phrase: "our logo is ready" },
      { topic: "date", value: "Go live by 1 June", phrase: "Go live by 1 June" },
      { topic: "constraint", value: "Budget: ₹25k", phrase: "Budget ₹25k" },
    ],
    type: "website",
    missing: ["definition_of_done", "constraints", "site_updates"],
  },
  {
    name: "Shopify spice store",
    text: "Need a Shopify store for our organic spices. Around 50 products. Payments through Shopify Payments or Razorpay, whichever is cheaper. Ship only within Andhra Pradesh.",
    items: [
      { topic: "deliverable", value: "Shopify store for organic spices", phrase: "a Shopify store for our organic spices" },
      { topic: "content", value: "About 50 products", phrase: "Around 50 products" },
      { topic: "feature", value: "Payments through Shopify Payments or Razorpay", phrase: "Payments through Shopify Payments or Razorpay" },
      { topic: "feature", value: "Shipping only within Andhra Pradesh", phrase: "Ship only within Andhra Pradesh" },
    ],
    type: "ecommerce",
    missing: ["payment_methods", "order_handling", "store_policies", "content", "dates", "responsibilities", "definition_of_done", "constraints"],
  },
  {
    name: "school app",
    text: "We need a simple app for our school to share homework and notices with parents. Parents log in with their phone number. Teachers will post the updates. iOS and Android both.",
    items: [
      { topic: "deliverable", value: "School app to share homework and notices with parents", phrase: "app for our school to share homework and notices with parents" },
      { topic: "feature", value: "Parents log in with their phone number", phrase: "Parents log in with their phone number" },
      { topic: "responsibility", value: "Teachers post the updates", phrase: "Teachers will post the updates" },
      { topic: "feature", value: "iOS and Android", phrase: "iOS and Android both" },
    ],
    type: "mobile_app",
    missing: ["store_accounts", "dates", "definition_of_done", "constraints"],
  },
  {
    name: "CA firm site with enquiry form",
    text: "Our CA firm needs a 4 page website with an enquiry form. Enquiries should come to info@sharmaassociates.in. No blog. We already have hosting with Hostinger.",
    items: [
      { topic: "deliverable", value: "4-page website for a CA firm", phrase: "a 4 page website" },
      { topic: "feature", value: "Enquiry form", phrase: "an enquiry form" },
      { topic: "feature", value: "Enquiries go to info@sharmaassociates.in", phrase: "Enquiries should come to info@sharmaassociates.in" },
      { topic: "exclusion", value: "Blog", phrase: "No blog" },
      { topic: "constraint", value: "Hosting with Hostinger", phrase: "We already have hosting with Hostinger" },
    ],
    type: "website",
    missing: ["content", "dates", "responsibilities", "definition_of_done", "constraints", "site_updates", "brand_assets"],
  },
  {
    name: "members area on an existing gym site",
    text: "Can you build a members area on our gym site where members see their workout plans? Trainers will upload plans as PDFs. Before March.",
    items: [
      { topic: "feature", value: "Members area with workout plans", phrase: "a members area on our gym site where members see their workout plans" },
      { topic: "responsibility", value: "Trainers upload plans as PDFs", phrase: "Trainers will upload plans as PDFs" },
      { topic: "date", value: "Before March", phrase: "Before March" },
    ],
    type: "website",
    missing: ["account_scope", "definition_of_done", "constraints"],
  },
  {
    name: "one line",
    text: "Make me a website.",
    items: [{ topic: "deliverable", value: "A website", phrase: "a website" }],
    type: "website",
    missing: ["pages_features", "content", "dates", "responsibilities", "definition_of_done", "constraints", "site_updates", "brand_assets"],
  },
];
