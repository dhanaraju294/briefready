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

## Disclosures
Open-source libraries: React, TypeScript, Vite, Tailwind CSS, Zod, Vitest, fast-check. LLM access will go through OpenRouter (Module 7). AI assistance was used while writing code and documents; all choices are reviewed and owned by the team. No real client data is stored in this repository.
