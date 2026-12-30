/**
 * The English "Golden Rules" for sentence boundary detection, from pragmatic_segmenter
 * (https://github.com/diasks2/pragmatic_segmenter), the benchmark also used by pySBD (EMNLP 2020).
 *
 * `chat` marks the two rules that assume PDF text, where a line break is an accident.
 * In chat and e-mail requests a line break is deliberate (rule 42 agrees), so BriefReady
 * keeps every line as its own statement. Those two rules are reported, not required.
 */
export interface GoldenRule {
  readonly id: number;
  readonly name: string;
  readonly text: string;
  readonly expected: readonly string[];
  readonly pdfOnly?: true;
  /** The one rule no segmenter passed when the set was published. */
  readonly holyGrail?: true;
}

export const GOLDEN_RULES: readonly GoldenRule[] = [
  { id: 1, name: "Simple period to end sentence", text: "Hello World. My name is Jonas.", expected: ["Hello World.", "My name is Jonas."] },
  { id: 2, name: "Question mark to end sentence", text: "What is your name? My name is Jonas.", expected: ["What is your name?", "My name is Jonas."] },
  { id: 3, name: "Exclamation point to end sentence", text: "There it is! I found it.", expected: ["There it is!", "I found it."] },
  { id: 4, name: "One letter upper case abbreviations", text: "My name is Jonas E. Smith.", expected: ["My name is Jonas E. Smith."] },
  { id: 5, name: "One letter lower case abbreviations", text: "Please turn to p. 55.", expected: ["Please turn to p. 55."] },
  { id: 6, name: "Two letter lower case abbreviations in the middle of a sentence", text: "Were Jane and co. at the party?", expected: ["Were Jane and co. at the party?"] },
  { id: 7, name: "Two letter upper case abbreviations in the middle of a sentence", text: "They closed the deal with Pitt, Briggs & Co. at noon.", expected: ["They closed the deal with Pitt, Briggs & Co. at noon."] },
  { id: 8, name: "Two letter lower case abbreviations at the end of a sentence", text: "Let's ask Jane and co. They should know.", expected: ["Let's ask Jane and co.", "They should know."] },
  { id: 9, name: "Two letter upper case abbreviations at the end of a sentence", text: "They closed the deal with Pitt, Briggs & Co. It closed yesterday.", expected: ["They closed the deal with Pitt, Briggs & Co.", "It closed yesterday."] },
  { id: 10, name: "Two letter (prepositive) abbreviations", text: "I can see Mt. Fuji from here.", expected: ["I can see Mt. Fuji from here."] },
  { id: 11, name: "Two letter (prepositive & postpositive) abbreviations", text: "St. Michael's Church is on 5th st. near the light.", expected: ["St. Michael's Church is on 5th st. near the light."] },
  { id: 12, name: "Possesive two letter abbreviations", text: "That is JFK Jr.'s book.", expected: ["That is JFK Jr.'s book."] },
  { id: 13, name: "Multi-period abbreviations in the middle of a sentence", text: "I visited the U.S.A. last year.", expected: ["I visited the U.S.A. last year."] },
  { id: 14, name: "Multi-period abbreviations at the end of a sentence", text: "I live in the E.U. How about you?", expected: ["I live in the E.U.", "How about you?"] },
  { id: 15, name: "U.S. as sentence boundary", text: "I live in the U.S. How about you?", expected: ["I live in the U.S.", "How about you?"] },
  { id: 16, name: "U.S. as non sentence boundary with next word capitalized", text: "I work for the U.S. Government in Virginia.", expected: ["I work for the U.S. Government in Virginia."] },
  { id: 17, name: "U.S. as non sentence boundary", text: "I have lived in the U.S. for 20 years.", expected: ["I have lived in the U.S. for 20 years."] },
  {
    id: 18,
    name: "A.M. / P.M. as non sentence boundary and sentence boundary",
    text: "At 5 a.m. Mr. Smith went to the bank. He left the bank at 6 P.M. Mr. Smith then went to the store.",
    expected: ["At 5 a.m. Mr. Smith went to the bank.", "He left the bank at 6 P.M.", "Mr. Smith then went to the store."],
    holyGrail: true,
  },
  { id: 19, name: "Number as non sentence boundary", text: "She has $100.00 in her bag.", expected: ["She has $100.00 in her bag."] },
  { id: 20, name: "Number as sentence boundary", text: "She has $100.00. It is in her bag.", expected: ["She has $100.00.", "It is in her bag."] },
  {
    id: 21,
    name: "Parenthetical inside sentence",
    text: "He teaches science (He previously worked for 5 years as an engineer.) at the local University.",
    expected: ["He teaches science (He previously worked for 5 years as an engineer.) at the local University."],
  },
  { id: 22, name: "Email addresses", text: "Her email is Jane.Doe@example.com. I sent her an email.", expected: ["Her email is Jane.Doe@example.com.", "I sent her an email."] },
  {
    id: 23,
    name: "Web addresses",
    text: "The site is: https://www.example.50.com/new-site/awesome_content.html. Please check it out.",
    expected: ["The site is: https://www.example.50.com/new-site/awesome_content.html.", "Please check it out."],
  },
  { id: 24, name: "Single quotations inside sentence", text: "She turned to him, 'This is great.' she said.", expected: ["She turned to him, 'This is great.' she said."] },
  { id: 25, name: "Double quotations inside sentence", text: 'She turned to him, "This is great." she said.', expected: ['She turned to him, "This is great." she said.'] },
  {
    id: 26,
    name: "Double quotations at the end of a sentence",
    text: 'She turned to him, "This is great." She held the book out to show him.',
    expected: ['She turned to him, "This is great."', "She held the book out to show him."],
  },
  { id: 27, name: "Double punctuation (exclamation point)", text: "Hello!! Long time no see.", expected: ["Hello!!", "Long time no see."] },
  { id: 28, name: "Double punctuation (question mark)", text: "Hello?? Who is there?", expected: ["Hello??", "Who is there?"] },
  { id: 29, name: "Double punctuation (exclamation point / question mark)", text: "Hello!? Is that you?", expected: ["Hello!?", "Is that you?"] },
  { id: 30, name: "Double punctuation (question mark / exclamation point)", text: "Hello?! Is that you?", expected: ["Hello?!", "Is that you?"] },
  { id: 31, name: "List (period followed by parens and no period to end item)", text: "1.) The first item 2.) The second item", expected: ["1.) The first item", "2.) The second item"] },
  { id: 32, name: "List (period followed by parens and period to end item)", text: "1.) The first item. 2.) The second item.", expected: ["1.) The first item.", "2.) The second item."] },
  { id: 33, name: "List (parens and no period to end item)", text: "1) The first item 2) The second item", expected: ["1) The first item", "2) The second item"] },
  { id: 34, name: "List (parens and period to end item)", text: "1) The first item. 2) The second item.", expected: ["1) The first item.", "2) The second item."] },
  { id: 35, name: "List (period to mark list and no period to end item)", text: "1. The first item 2. The second item", expected: ["1. The first item", "2. The second item"] },
  { id: 36, name: "List (period to mark list and period to end item)", text: "1. The first item. 2. The second item.", expected: ["1. The first item.", "2. The second item."] },
  { id: 37, name: "List with bullet", text: "• 9. The first item • 10. The second item", expected: ["• 9. The first item", "• 10. The second item"] },
  { id: 38, name: "List with hypthen", text: "⁃9. The first item ⁃10. The second item", expected: ["⁃9. The first item", "⁃10. The second item"] },
  { id: 39, name: "Alphabetical list", text: "a. The first item b. The second item c. The third list item", expected: ["a. The first item", "b. The second item", "c. The third list item"] },
  { id: 40, name: "Errant newline in the middle of a sentence (PDF)", text: "This is a sentence\ncut off in the middle because pdf.", expected: ["This is a sentence\ncut off in the middle because pdf."], pdfOnly: true },
  { id: 41, name: "Errant newline in the middle of a sentence", text: "It was a cold \nnight in the city.", expected: ["It was a cold night in the city."], pdfOnly: true },
  { id: 42, name: "Lower case list separated by newline", text: "features\ncontact manager\nevents, activities\n", expected: ["features", "contact manager", "events, activities"] },
  { id: 43, name: "Geo Coordinates", text: "You can find it at N°. 1026.253.553. That is where the treasure is.", expected: ["You can find it at N°. 1026.253.553.", "That is where the treasure is."] },
  { id: 44, name: "Named entities with an exclamation point", text: "She works at Yahoo! in the accounting department.", expected: ["She works at Yahoo! in the accounting department."] },
  {
    id: 45,
    name: "I as a sentence boundary and I as an abbreviation",
    text: "We make a good team, you and I. Did you see Albert I. Jones yesterday?",
    expected: ["We make a good team, you and I.", "Did you see Albert I. Jones yesterday?"],
  },
  {
    id: 46,
    name: "Ellipsis at end of quotation",
    text: "Thoreau argues that by simplifying one’s life, “the laws of the universe will appear less complex. . . .”",
    expected: ["Thoreau argues that by simplifying one’s life, “the laws of the universe will appear less complex. . . .”"],
  },
  {
    id: 47,
    name: "Ellipsis with square brackets",
    text: '"Bohr [...] used the analogy of parallel stairways [...]" (Smith 55).',
    expected: ['"Bohr [...] used the analogy of parallel stairways [...]" (Smith 55).'],
  },
  {
    id: 48,
    name: "Ellipsis as sentence boundary (standard ellipsis rules)",
    text: "If words are left off at the end of a sentence, and that is all that is omitted, indicate the omission with ellipsis marks (preceded and followed by a space) and then indicate the end of the sentence with a period . . . . Next sentence.",
    expected: [
      "If words are left off at the end of a sentence, and that is all that is omitted, indicate the omission with ellipsis marks (preceded and followed by a space) and then indicate the end of the sentence with a period . . . .",
      "Next sentence.",
    ],
  },
  { id: 49, name: "Ellipsis as sentence boundary (non-standard ellipsis rules)", text: "I never meant that.... She left the store.", expected: ["I never meant that....", "She left the store."] },
  {
    id: 50,
    name: "Ellipsis as non sentence boundary",
    text: "I wasn’t really ... well, what I mean...see . . . what I'm saying, the thing is . . . I didn’t mean it.",
    expected: ["I wasn’t really ... well, what I mean...see . . . what I'm saying, the thing is . . . I didn’t mean it."],
  },
  {
    id: 51,
    name: "4-dot ellipsis",
    text: "One further habit which was somewhat weakened . . . was that of combining words into self-interpreting compounds. . . . The practice was not abandoned. . . .",
    expected: [
      "One further habit which was somewhat weakened . . . was that of combining words into self-interpreting compounds.",
      ". . . The practice was not abandoned. . . .",
    ],
  },
  {
    id: 52,
    name: "No whitespace in between sentences",
    text: "Hello world.Today is Tuesday.Mr. Smith went to the store and bought 1,000.That is a lot.",
    expected: ["Hello world.", "Today is Tuesday.", "Mr. Smith went to the store and bought 1,000.", "That is a lot."],
  },
];

/** Client-request cases the Golden Rules do not cover: Indian money and dates, chat style, inline lists. */
export const CHAT_RULES: readonly { readonly text: string; readonly expected: readonly string[] }[] = [
  { text: "Budget is Rs. 50,000 only. Deadline 15 Jan. 2027 please.", expected: ["Budget is Rs. 50,000 only.", "Deadline 15 Jan. 2027 please."] },
  { text: "hi. we need a site. thanks", expected: ["hi.", "we need a site.", "thanks"] },
  { text: "Need:\n- home page\n- menu page\n• contact form", expected: ["Need:", "- home page", "- menu page", "• contact form"] },
  { text: "Pages: 1. Home 2. Menu 3. Contact. Done by Friday.", expected: ["Pages:", "1. Home", "2. Menu", "3. Contact.", "Done by Friday."] },
  { text: "Add pages e.g. gallery, i.e. photos. Then stop.", expected: ["Add pages e.g. gallery, i.e. photos.", "Then stop."] },
  { text: "Menu, gallery etc. We also need SEO.", expected: ["Menu, gallery etc.", "We also need SEO."] },
  { text: "About 2.5 lakh. See bakery.in/menu or mail orders@bakery.co.in now.", expected: ["About 2.5 lakh.", "See bakery.in/menu or mail orders@bakery.co.in now."] },
  { text: "Open 10 a.m. to 9 p.m. daily. Call No. 98480 22338.", expected: ["Open 10 a.m. to 9 p.m. daily.", "Call No. 98480 22338."] },
  { text: "Can you do it?? pls reply asap!!", expected: ["Can you do it??", "pls reply asap!!"] },
  { text: "Ask Dr. Rao or Smt. Lakshmi about it.", expected: ["Ask Dr. Rao or Smt. Lakshmi about it."] },
  { text: "We want a site like www.starbucks.com. It should be clean.", expected: ["We want a site like www.starbucks.com.", "It should be clean."] },
  { text: "Version 2.0 is fine. Ship it", expected: ["Version 2.0 is fine.", "Ship it"] },
];
