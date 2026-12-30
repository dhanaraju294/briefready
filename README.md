# BriefReady

Turns one pasted client request into an honest, editable brief, a deliverables checklist and a short list of questions to send back, so nothing the client did not say is ever presented as agreed.

Team **DAK INNOVATORS**: Avinash Kodamanchili (frontend), Dhara Kavya Sri (AI and verification), Bokka Dhana Raju (testing and quality).

## Status
Built module by module. See [`docs/MODULES.md`](docs/MODULES.md) for the roadmap and the checklist mapping every item of the Round 1 plan to a module.

## Run
Requires Node 22.12 or newer (Node 24 LTS recommended).

```bash
npm install
npm run check   # typecheck + unit and property tests
npm run dev     # local app
```

AI review needs an OpenRouter key on the server: copy `.env.example` to `.env` and set `OPENROUTER_API_KEY`. Without a key the app shows the rule-based review. In production the same endpoint runs as the Vercel function `api/review.ts`, with the key set as an environment variable.

## Disclosures
Open-source libraries: React, TypeScript, Vite, Tailwind CSS, Zod, Vitest, fast-check. AI review goes through OpenRouter. Only masked text is sent (contact details, IDs, links and secrets are replaced by placeholders before anything leaves the browser). Requests are routed only to zero-data-retention endpoints (`zdr: true`), and the OpenRouter account is set to "ZDR only". OpenRouter still screens all traffic in flight for child-safety abuse (CSAM) and may keep flagged content. The server stores nothing and logs no request text. Local-only mode sends nothing. AI assistance was used while writing code and documents; all choices are reviewed and owned by the team. No real client data is stored in this repository.
