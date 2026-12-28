# Prism AI

**AI Product Manager Copilot.** Reads customer feedback, finds the problems that matter and drafts the PRD. Every claim links back to the customer who said it, and the Product Manager makes every decision.

![Home page with six steps, the biggest problems and weekly comments](docs/dashboard.png)

The home page shows six steps: upload feedback, see the problems, choose what to fix, get the PRD, plan the roadmap and share the summary. It marks the one to do next.

All four milestones are built. See the [final report](docs/Final_Report.pdf), [API reference](docs/API.md), [evaluation](docs/EVALUATION.md) and [demo script](docs/DEMO.md).

## What it does

| Milestone | Features |
|---|---|
| **1. Collect and clean** | Accounts and workspaces with Admin, PM and Viewer roles. CSV, JSON, text, Excel, PDF and Word import with column matching. Masks emails, phone numbers and introduced names before saving. Removes duplicates and spam. Labels each item as Bug, Feature Request, Complaint, Praise or Question. |
| **2. Understand** | Groups feedback into themes and feature requests without a fixed topic list. Counts different customers, so one loud customer can't look like wide demand. Shows trends, compares feedback with usage data, and lets the PM merge, split and rename groups. |
| **3. Decide and write** | RICE, Impact vs Effort or custom weights, with the reasoning shown and every number editable. PRDs with user stories and Given/When/Then criteria, editing, versions, and PDF and Markdown export. A chat that cites its evidence, or says the data can't answer. |
| **4. Plan and share** | A roadmap in Now, Next and Later that the PM rearranges by dragging, with dates from the effort and team size. A one-page executive summary with sources, as PDF or Markdown. An AI usage page with tokens, times and failed calls. |

Blue names and blue codes like F-12 work the same everywhere: click one to read the feedback behind it.

| Priorities | PRD |
|---|---|
| ![Priorities ranked by RICE with the formula shown](docs/priorities.png) | ![PRD with evidence codes beside each claim](docs/prd.png) |

| Roadmap | Executive summary |
|---|---|
| ![Roadmap with a timeline and three columns of cards](docs/roadmap.png) | ![Executive summary with key figures and evidence codes](docs/summary.png) |

A separate report view, built with Streamlit and Plotly, reads the PostgreSQL tables. It also has upload and chat.

![Streamlit report with weekly sentiment for 3,000 reviews](docs/reports.png)

## Run it

You need [Node.js 22 or newer](https://nodejs.org) and [uv](https://docs.astral.sh/uv/getting-started/installation/). uv installs Python for you.

```bash
npm install
npm run setup
npm run dev
```

Open http://localhost:5173, create an account and a workspace, then load a sample dataset. The report view is at http://localhost:8501 and uses the same account.

Setup downloads about 1 GB of libraries, the local embedding model (80 MB), MongoDB and PostgreSQL. Later starts are quick.

If you used an earlier version, open **Problems** and choose **Refresh problems** once, so older feedback gets embeddings.

### Run it with Docker

Set `JWT_SECRET` in `.env`, then run `docker compose up --build` and open http://localhost:4000.

### If it doesn't start on Windows

| What you see | What to do |
|---|---|
| MongoDB closed with code `3221225477` or `3221225781` | Run `winget install Microsoft.VCRedist.2015+.x64` (or `winget upgrade` if it is already installed), then restart the computer |
| `npm` can't be loaded because running scripts is disabled | Use `npm.cmd` instead of `npm` |
| Setup stops with "being used by another process" | An antivirus scan is holding a file. Run `npm run setup` again |

### Turn on Gemini (optional)

The app works offline. A Gemini key gives better theme names, fuller PRDs and more natural answers.

1. Copy `.env.example` to `.env`.
2. Get a key from [Google AI Studio](https://aistudio.google.com) and set `GEMINI_API_KEY`.
3. Restart `npm run dev`.

Only masked feedback is sent to Gemini. If a request fails, it is retried, and the app then tells you it used the offline method. Never commit `.env`.

### Use your own databases

Set `MONGODB_URI` or `POSTGRES_URL` in `.env`. Otherwise the app runs local ones and keeps their data in `.data/`. If PostgreSQL is missing, only the report view stops working.

### Connect an MCP client (optional)

`mcp_servers/product_server.py` lets tools such as Claude Desktop search feedback, read metrics, priorities and the roadmap, and save a draft PRD. It signs in as a normal user. Run it with `uv run python mcp_servers/product_server.py` and set `PRISM_EMAIL`, `PRISM_PASSWORD` and `PRISM_WORKSPACE`.

## How it works

```mermaid
flowchart LR
    U[Product Manager] --> W["React + TypeScript<br/>web/"]
    U --> R["Streamlit + Plotly<br/>frontend/"]
    W -->|"REST + JWT"| S["Express + TypeScript<br/>server/"]
    R -->|"REST + JWT"| S
    C["MCP clients<br/>(optional)"] --> S
    S <-->|main record| M[(MongoDB)]
    S -->|background jobs| A["FastAPI + LangGraph agents<br/>backend/, orchestration/, agents/"]
    A <-->|embeddings| V[(ChromaDB)]
    A <-->|report tables| P[(PostgreSQL)]
    A -->|"masked text only, through LangChain"| G["Gemini API<br/>(optional)"]
```

MongoDB is the main record, and only Express writes to it. ChromaDB and PostgreSQL hold copies built from masked feedback, so they can be deleted and rebuilt.

### Agents

Each workflow is a LangGraph graph, built in `orchestration/graph.py`. The agents themselves are in `agents/`.

| Workflow | Steps |
|---|---|
| Import | Clean with Pandas → sentiment agent → feedback analysis agent |
| Analysis | Embed → theme agent and feature aggregation agent → prioritization agent |
| PRD | Human review gate → retrieve evidence → PRD agent → check citations |
| Roadmap | Roadmap agent: approved items first, then score, filled up to what the team can finish |
| Summary | Gather counted facts → summary agent → check citations and numbers |
| Chat | Retrieve (keywords and meaning) → count facts → answer agent → check citations |

The Product Manager reviews between analysis and writing. A rejected item can't get a PRD, and every PRD stays a draft until someone approves it.

### Folders

These follow the team's low-level design. The parts marked * are additions.

```text
frontend/        Streamlit app: app.py, dashboard.py, components.py
backend/         FastAPI: main.py, auth.py, workspace.py, routes/
ingestion/       CSV, Excel, PDF, Word* and text* loaders
preprocessing/   cleaning, duplicates, normalization, validation, masking*
database/        PostgreSQL: models.py, connection.py, crud.py
rag/             chunking, embeddings, vector_store, retrieval
agents/          feedback, sentiment, theme, prioritization, prd, roadmap, feature*, conversation*, summary*
orchestration/   LangGraph: graph.py, state.py, nodes.py, trace.py*
schemas/         feedback, feature, priority, prd, roadmap*
mcp_servers/     product_server.py
prompts/         the text sent to Gemini
tests/           Python tests
web/ *           React app, from the SRS
server/ *        Express API and MongoDB, from the SRS
evaluation/ *    accuracy checks, document checks and sentiment training
data/, docs/ *   sample files, reports and pictures
```

### Technology, by milestone

| Milestone | Used for | Technology |
|---|---|---|
| **1** | Web app and API | React, TypeScript, Node.js, Express, MongoDB, JWT, bcrypt |
| **1** | Reading files | Pandas (CSV, Excel), PyPDF (PDF), python-docx (Word) |
| **1** | Cleaning and checking | Python, FastAPI, Pydantic, Pandas, NumPy, regular expressions, NLTK |
| **1** | Structured storage | PostgreSQL, SQLAlchemy |
| **2** | Embeddings and search by meaning | ChromaDB, Gemini Embedding API, MiniLM (local) |
| **2** | Grouping | scikit-learn |
| **2** | Report view | Streamlit, Plotly |
| **3** | Agents and writing | LangGraph, LangChain, Gemini API |
| **4** | Roadmap, summary and token tracking | React, Express, MongoDB, LangGraph, Gemini API, PDFKit, Plotly |
| **Extra** | Outside tools, packaging and tests | MCP Python SDK (FastMCP), Docker, Pytest |

The project documents describe two stacks. The SRS and architecture documents use React, Express and MongoDB, and the design guide uses Streamlit, FastAPI and PostgreSQL. Here the first set runs the main app and the second set runs the AI and reports.

| Step | Offline | With Gemini |
|---|---|---|
| Sentiment | Linear model trained on 77,840 marketplace reviews, plus the star rating | Same |
| Embeddings | MiniLM on this computer | Gemini for workspaces of up to 300 items, MiniLM above that to stay inside the free quota |
| Themes | Clustering on the embeddings (Ward up to 400 items, KMeans above) | Gemini also names each theme |
| PRDs | Built from customer quotes | Written by Gemini, then every citation is checked |
| Roadmap | Rules: decision, score, effort and team size | Same |
| Summary | Counted facts and customer quotes | Written by Gemini from the same facts, then checked |
| Chat | Counts from the database and matching quotes | Written by Gemini from the same facts |

### How evidence is checked

- A citation that doesn't exist in the workspace is removed.
- A claim left without evidence is flagged **No evidence cited**.
- A claim is flagged **Check the evidence** when it shares no wording with what it cites, or states a number that no cited customer or imported fact contains.
- Goals and metrics that come from the writer, not customers, are marked **Proposal**.

### Token tracking

Every AI step records its model, time, tokens and any error, but never the customer's text. The **AI usage** page shows the totals by task, model and day. Records are removed after 90 days. Gemini doesn't report tokens for embeddings, so those show as "Not reported".

## Results so far

| Check | Result | Data |
|---|---|---|
| Sentiment against the dataset labels, text only | 84.2% match (74.0% if you always guess the most common label), macro F1 0.69 | 13,737 reviews held out from training. These labels were probably made by a program (VADER), not people |
| Sentiment against star ratings, text only | 62.2% match (56.7% if you always guess the most common label) | 3,000 Paramount+ reviews. When a rating exists, the app relies on it more than on the text |
| Theme precision with embeddings | 96.6%, with 92.7% of items placed in a theme | 96 labelled items from the fictional demo data |
| Theme precision with TF-IDF only | 90.2%, with 95.8% placed | The same 96 items |
| Import and analysis of 5,000 rows | 83 seconds (target: under 2 minutes) | Two-core cloud machine, offline mode, local embeddings |
| Gemini PRD requirements and stories that cite real feedback | 100% cited, 95.7% also match their evidence | Six PRDs from the demo data. See [the evaluation](docs/EVALUATION.md) |

The theme score comes from invented demo data, so treat it as a first check. To measure it on real reviews:

1. Two people each fill in the `theme` column in a copy of `data/labelling_sheet.csv` (120 real reviews).
2. Run `uv run python -m evaluation.evaluate data/person1.csv data/person2.csv`.

## Tests

```bash
npm test
```

This runs 58 tests: 20 for the Express server, including the full flow from upload to summary with a real MongoDB, and 38 for the AI service. The PostgreSQL test runs only while `npm run dev` is running.

## Sample data

- **Tasklane** is a fictional task app. All 120 rows and its usage numbers are invented by `data/make_demo.py`.
- **Interview notes** (`interview_notes.docx`, `.pdf` and `.xlsx`) are a fictional transcript for trying file import.
- **Phone reviews** are 1,122 real marketplace reviews of one phone, taken from the team's review dataset. They have no dates or customer IDs, so the app shows no trend and marks customers as unknown. Check the dataset's licence before making this repository public.

## Known limits

- Names are masked when the wording introduces them, such as "my name is" or "regards". A name on its own can get through.
- Offline theme names are one or two words, and themes from very short reviews are rough. Rename or merge them, or add a Gemini key.
- PDF import reads text, not scanned images. Check the preview, because long notes can be split or joined.
- Language is flagged, but labels and themes work best in English.
- Sentiment from text alone is a weak spot, as the star rating check shows. Retraining on reviews with ratings is the next step.
- Effort starts at 3 person-weeks for everything until someone enters a real estimate.
- Roadmap dates assume one item at a time by the whole team. They don't know about holidays or people's skills.
- Offline PRDs repeat general acceptance criteria. Gemini drafts don't.
- PDF export covers Western characters only. Use Markdown for Hindi and other scripts.
