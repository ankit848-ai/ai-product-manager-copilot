# Demo script (8 to 10 minutes)

## Before you start

1. Run `npm run dev` and open http://localhost:5173.
2. Check that the bottom left says **Gemini is on**. If it doesn't, the demo still works, with simpler wording.
3. Use the Paramount+ workspace with real reviews. Keep a Tasklane workspace ready, because its sample data has usage numbers.
4. Write one PRD and one summary beforehand. If Gemini is busy, show those.

## The demo

| Time | Page | Do this | Say this |
|---|---|---|---|
| 0:00 | Home | Point at the biggest problem | "Thousands of comments become one clear list. These are real reviews." |
| 1:00 | Upload feedback | Open a file, show the preview, cancel | "It reads CSV, Excel, PDF and Word. Emails and phone numbers are masked before saving." |
| 2:00 | Problems | Click a blue problem name | "No topic list was given. Every number opens the customers' own words." |
| 3:00 | Priorities | Open the first item, show the formula, approve it | "The app suggests. The Product Manager decides, and the reason is saved." |
| 4:30 | PRDs | Open the PRD, click an F code | "Each requirement points to the comments behind it. Weak claims are flagged." |
| 5:30 | Roadmap | Drag a card, change an effort | "The dates move with the order, the effort and the team size." |
| 6:30 | Summary | Download the PDF | "One page for leadership, with sources." |
| 7:30 | Ask a question | Ask "What are users complaining about most?", then something the data can't answer | "It says when it doesn't know." |
| 8:30 | AI usage | Show tokens, times and failed calls | "This is our token tracking. If one Gemini model is busy, the next one takes over." |

## Likely questions

**How accurate is it?** Theme precision is 96.6% on 96 comments, but those comments are invented. Text-only sentiment matches star ratings 62.2% of the time. Real-review theme accuracy still needs hand labels from two people.

**What stops the AI from inventing things?** Citations that don't exist are removed. Numbers that aren't in the data are flagged. A person approves every document.

**What happens without Gemini?** Everything still runs with local methods. The wording is plainer.

**Why two databases and two interfaces?** The SRS asks for React, Express and MongoDB. The design guide asks for Streamlit, FastAPI and PostgreSQL. The first set runs the app and the second runs the AI and reports.

**Is it live on the internet?** No. It runs on one computer or in Docker.
