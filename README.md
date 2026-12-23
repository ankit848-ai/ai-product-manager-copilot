# Project Mythos

**AI Product Manager Copilot.** Reads customer feedback, finds the problems that matter and drafts the PRD. Every claim links back to the customer who said it, and the Product Manager makes every decision.

![Dashboard showing customer themes as constellations, where each star is one feedback item](docs/dashboard.png)

On the dashboard, each star is one real feedback item and each constellation is a theme. Click a star to read what that customer wrote.

This repository covers Milestones 1 to 3 of the project.

## What it does

| Milestone | Features |
|---|---|
| **1. Collect and clean** | Accounts and workspaces with Admin, PM and Viewer roles. CSV, JSON and text import with column matching. Masks emails, phone numbers and introduced names before saving. Removes duplicates and spam. Labels each item as Bug, Feature Request, Complaint, Praise or Question. |
| **2. Understand** | Groups feedback into themes and feature requests without a fixed topic list. Counts different customers, so one loud customer can't look like wide demand. Shows trends, compares feedback with usage data, and lets the PM merge, split and rename groups. |
| **3. Decide and write** | RICE, Impact vs Effort or custom weights, with the reasoning shown and every number editable. PRDs with user stories and Given/When/Then criteria, editing, versions, and PDF and Markdown export. A chat that cites its evidence, or says the data can't answer. |

Gold underlined names and gold codes like F-12 work the same everywhere: click one to read the feedback behind it. A day view is available for bright rooms and projectors.

| Priorities | PRD |
|---|---|
| ![Priorities ranked by RICE with the formula shown](docs/priorities.png) | ![PRD with evidence codes beside each claim](docs/prd.png) |

## Run it

You need [Node.js 22 or newer](https://nodejs.org) and [uv](https://docs.astral.sh/uv/getting-started/installation/). uv installs Python for you.

```bash
npm install
npm run setup
npm run dev
```

Open http://localhost:5173, create an account and a workspace, then load a sample dataset. Setup downloads MongoDB once, which can take several minutes on a slow connection.

### Turn on Gemini (optional)

The app works offline. A Gemini key gives better theme names, fuller PRDs and more natural answers.

1. Copy `.env.example` to `.env`.
2. Get a key from [Google AI Studio](https://aistudio.google.com) and set `GEMINI_API_KEY`.
3. Restart `npm run dev`.

Only masked feedback is sent to Gemini. If a request fails, it is retried, and the app then tells you it used the offline method. Never commit `.env`.

### Use your own MongoDB

Set `MONGODB_URI` in `.env`, for example to a MongoDB Atlas connection string. Otherwise the app runs a local MongoDB and keeps its data in `.data/`.

## How it works

```mermaid
flowchart LR
    U[Product Manager] --> W["React + TypeScript<br/>web/"]
    W -->|"REST + JWT"| S["Express + TypeScript<br/>server/"]
    S <-->|read and write| M[(MongoDB)]
    S -->|background jobs| A["Python + FastAPI<br/>ai-service/"]
    A -->|masked text only| G["Gemini API<br/>(optional)"]
```

- **`web/`** is the dashboard. It only talks to the Express API.
- **`server/`** owns accounts, permissions, all database writes, scoring and exports.
- **`ai-service/`** cleans, labels, groups and drafts. It stores nothing.
- **`data/`** holds the sample files.

| Step | Offline | With Gemini |
|---|---|---|
| Sentiment | Linear model trained on 77,840 marketplace reviews, plus the star rating | Same |
| Themes | TF-IDF and NMF topic modelling | Gemini names each theme. Sets of up to 300 items also use Gemini embeddings and agglomerative clustering |
| PRDs | Built from customer quotes | Written by Gemini, then every citation is checked |
| Chat | Counts from the database and matching quotes | Written by Gemini from the same facts |

### How evidence is checked

- A citation that doesn't exist in the workspace is removed.
- A claim left without evidence is flagged **No evidence cited**.
- A claim is flagged **Check the evidence** when it shares no wording with what it cites, or states a number that no cited customer or imported fact contains.
- Goals and metrics that come from the writer, not customers, are marked **Proposal**.

## Results so far

| Check | Result | Data |
|---|---|---|
| Sentiment against the dataset labels, text only | 84.2% match (74.0% if you always guess the most common label), macro F1 0.69 | 13,737 reviews held out from training. These labels were probably made by a program (VADER), not people |
| Sentiment against star ratings, text only | 62.2% match (56.7% if you always guess the most common label) | 3,000 Paramount+ reviews. When a rating exists, the app relies on it more than on the text |
| Theme precision | 90.2%, with 95.8% of items placed in a theme | 96 labelled items from the fictional demo data |
| Import and analysis of 5,000 rows | 1.4 seconds (target: under 2 minutes) | Cloud machine, offline mode |

The theme score comes from invented demo data, so treat it as a first check. To measure it on real reviews:

1. Two people each fill in the `theme` column in a copy of `data/labelling_sheet.csv` (120 real reviews).
2. Run `uv run --directory ai-service python evaluate.py ../data/person1.csv ../data/person2.csv`.

## Tests

```bash
npm test
```

This runs 37 tests: 15 for the backend, including the full flow from upload to PRD and chat with a real MongoDB, and 22 for the AI service.

## Sample data

- **Tasklane** is a fictional task app. All 120 rows and its usage numbers are invented by `data/make_demo.py`.
- **Phone reviews** are 1,122 real marketplace reviews of one phone, taken from the team's review dataset. They have no dates or customer IDs, so the app shows no trend and marks customers as unknown. Check the dataset's licence before making this repository public.

## Known limits

- Names are masked when the wording introduces them, such as "my name is" or "regards". A name on its own can get through.
- Offline theme names are one or two words, and themes from very short reviews are rough. Rename or merge them, or add a Gemini key.
- Language is flagged, but labels and themes work best in English.
- Sentiment from text alone is a weak spot, as the star rating check shows. Retraining on reviews with ratings is the next step.
- Effort starts at 3 person-weeks for everything until someone enters a real estimate.
- PDF export covers Western characters only. Use Markdown for Hindi and other scripts.

Roadmaps, executive summaries and the final report belong to Milestone 4 and aren't included.
