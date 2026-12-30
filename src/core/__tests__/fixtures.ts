/** Requests used across tests. The bakery message is the plan's illustrative Walkthrough B. */
export const PS_EXAMPLE = "Build a modern website quickly.";

export const BAKERY =
  "Hi! We need a simple website for our bakery in Vizag — home, menu and contact pages. " +
  "Maybe online ordering later, not now. No need for a blog. My nephew will send the photos. " +
  "Can you finish by 15 January? It should look clean and modern, like the Starbucks site.";

/** The same bakery message as it often arrives from WhatsApp or Word: curly quotes, NBSP, CRLF, zero-width. */
export const BAKERY_MESSY =
  "Hi!\u00A0We need a  simple website for our bakery\u200B in Vizag \u2014 Home, Menu and Contact pages.\r\n" +
  "Maybe online ordering later,\tnot now. No need for a blog. My nephew\u2019ll send the photos.\r\n" +
  "Can you finish by 15\u00A0January? It should look \u201Cclean and modern\u201D, like the Starbucks site.";
