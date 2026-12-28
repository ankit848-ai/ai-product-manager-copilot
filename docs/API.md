# API reference

The app has two APIs. The web app, the report view and the MCP server use only the first one.

- **Express API**, `http://localhost:4000/api`. Accounts, permissions and all saved data.
- **AI service**, `http://localhost:8001`. Internal. Only Express calls it, with the `x-service-token` header. Its interactive page is at http://localhost:8001/docs.

## Rules for every Express call

- Send and receive JSON, except file uploads, which use `multipart/form-data` with the field `file`.
- Send `Authorization: Bearer <token>` on everything except health, register and login. A token lasts 12 hours.
- Errors look like `{ "error": "What went wrong" }`. Codes: 400 bad input, 401 not signed in, 403 role not allowed, 404 not found or not your workspace, 409 someone saved first, 429 too many wrong passwords.
- Roles: **Viewer** can read, export and chat. **PM** can also change data. **Admin** can also manage the workspace and members.

## Accounts and workspaces

| Call | Role | What it does |
|---|---|---|
| `GET /health` | Anyone | Shows which parts are running |
| `POST /auth/register` | Anyone | `name`, `email`, `password`. Returns `token` and `user` |
| `POST /auth/login` | Anyone | `email`, `password`. Returns `token` and `user` |
| `GET /me` | Signed in | The current user |
| `GET /workspaces` | Signed in | Your workspaces and roles |
| `POST /workspaces` | Signed in | `name`. You become its Admin |

Everything below starts with `/workspaces/:id`.

| Call | Role | What it does |
|---|---|---|
| `GET /` | Viewer | The workspace and its members |
| `PATCH /` | Admin | Change the name or last release date |
| `POST /members` | Admin | Add an existing account by email, with a role |
| `PATCH /members/:userId` | Admin | Change a role |
| `DELETE /members/:userId` | Admin | Remove a member |

## Feedback

| Call | Role | What it does |
|---|---|---|
| `POST /imports/preview` | PM | Reads a file and suggests which column is which. Saves nothing |
| `POST /imports` | PM | Imports the file with a `mapping`, then analyses it in the background |
| `GET /imports` | Viewer | Past imports with accepted, rejected and duplicate counts |
| `POST /demo` | PM | Loads a sample: `{ "set": "tasklane" }` or `"phone"` |
| `GET /jobs` | Viewer | Progress of background work |
| `POST /analyse` | PM | Finds the problems again |
| `GET /analytics`, `POST /analytics` | Viewer, PM | Read or import product usage numbers |
| `GET /dashboard` | Viewer | Numbers for the home page |
| `GET /feedback` | Viewer | Filter with `q`, `category`, `sentiment`, `source`, `group`, `ids`, `review`, `page` |
| `PATCH /feedback/:id` | PM | Correct a label |
| `GET /search?q=` | Viewer | Search by meaning |

## Problems, priorities and PRDs

| Call | Role | What it does |
|---|---|---|
| `GET /groups` | Viewer | Problems and feature requests |
| `PATCH /groups/:id` | PM | Rename a group |
| `POST /groups/merge` | PM | Join groups |
| `POST /groups/:id/split` | PM | Move some comments into a new group |
| `GET /priorities` | Viewer | The ranked list with formulas and history |
| `PUT /priorities/framework` | PM | `RICE`, `Impact vs Effort` or `Custom` with weights |
| `PATCH /priorities/:itemId` | PM | `inputs` with a `reason`, or a `decision`: `Approved`, `Rejected`, `Undecided` |
| `GET /documents`, `GET /documents/:id` | Viewer | PRDs |
| `POST /documents` | PM | `{ "itemId": "..." }` writes a PRD. Rejected items are refused |
| `PUT /documents/:id` | PM | Save an edit. Send the `version` you started from |
| `POST /documents/:id/regenerate`, `/restore` | PM | Write again, or go back to an older version |
| `PATCH /documents/:id` | PM | `status`: `Draft` or `Approved` |
| `DELETE /documents/:id` | PM | Delete a PRD |
| `GET /documents/:id/export?format=pdf` | Viewer | Download as `pdf` or `md` |

## Roadmap, summary and AI usage

| Call | Role | What it does |
|---|---|---|
| `GET /roadmap` | Viewer | Items in order with dates, load per period and warnings |
| `POST /roadmap/propose` | PM | Builds a new plan from the priorities. Replaces the current order |
| `PUT /roadmap` | PM | `{ "items": [{ "itemId": "...", "phase": "Now" }] }`. The full list in its new order. Items left out are removed |
| `PATCH /roadmap/settings` | PM | `teamSize` and `startDate` |
| `GET /summary` | Viewer | The executive summary, or `null`. `stale` is true when the data changed after it was written |
| `POST /summary` | PM | Writes a new version |
| `PUT /summary`, `PATCH /summary` | PM | Save an edit, or change the status |
| `GET /summary/export?format=pdf` | Viewer | Download as `pdf` or `md` |
| `GET /usage?days=30` | Viewer | Tokens, calls, failures and time by task, model, day and step |
| `GET /report` | Viewer | The PostgreSQL copy used by the report view |
| `GET /chat`, `POST /chat`, `DELETE /chat` | Viewer | Your own questions and answers. Send `{ "question": "..." }` |

## AI service

| Call | Workflow |
|---|---|
| `POST /extract` | Turns Excel, PDF and Word files into rows |
| `POST /process` | Cleans, masks and labels feedback |
| `POST /index`, `GET /search/{workspace}` | Stores embeddings and searches them |
| `POST /analyse` | Groups feedback and rates severity |
| `POST /prd`, `POST /chat` | Writes PRDs and answers |
| `POST /roadmap`, `POST /summary` | Proposes a roadmap and writes the summary |
| `PUT /report/{workspace}`, `GET /report/{workspace}` | Saves and reads the PostgreSQL copy |

Each answer has an `x-trace` header. It lists the steps that ran, with model, time, tokens and any error, and never contains customer text. Express saves it for 90 days, and the AI usage page shows it.
