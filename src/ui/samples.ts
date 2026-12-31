/** Built-in samples (plan F1, 4.3: "Paste one client request or pick a sample"). Made up, no real clients. */
export interface Sample {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export const SAMPLES: readonly Sample[] = [
  {
    id: "bakery",
    title: "Bakery website",
    text: "Hi! We need a simple website for our bakery in Vizag — home, menu and contact pages. Maybe online ordering later, not now. No need for a blog. My nephew will send the photos. Can you finish by 15 January? It should look clean and modern, like the Starbucks site.",
  },
  {
    id: "one-line",
    title: "One-line request",
    text: "Build a modern website quickly.",
  },
  {
    id: "saree-shop",
    title: "Saree shop",
    text: "Hello, I run a small saree boutique in Srikakulam and want to sell online. Customers should be able to browse by fabric and pay with UPI or cards. We have around 120 products and I can send photos and prices in an Excel sheet. Delivery only within Andhra Pradesh for now. Please make it look elegant. Budget is around ₹40,000. Call me on 98480 22338 if you have questions.",
  },
  {
    id: "clinic-app",
    title: "Clinic booking app",
    text: "We are a dental clinic in Visakhapatnam. We want an Android app where patients can book appointments and get reminders. Maybe an iPhone version later. The receptionist should see all bookings for the day. We need it before our clinic anniversary on 10 March if possible. No online payments.",
  },
];
