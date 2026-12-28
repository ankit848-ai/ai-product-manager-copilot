# Testing and quality evaluation

Measured on 28 December 2026. Run the commands to repeat them.

## Generated documents

The SRS asks that PRDs are specific, backed by evidence and testable. `npm run evaluate:documents` writes six PRDs and a summary, then checks each rule.

| Check | Gemini, demo data | Offline, demo data | Offline, 1,000 real reviews |
|---|---|---|---|
| Requirements that name something in their evidence and aren't generic | 96.6% | 100% | 100% |
| Requirements and stories that cite real feedback | 100% | 100% | 100% |
| Those that also match what they cite | 95.7% | 100% | 100% |
| Criteria with Given, When and Then | 100% | 100% | 100% |
| Criteria without vague words such as "easily" | 96.7% | 100% | 100% |
| Criteria that aren't repeated in another story | 100% | 31.6% | 10% |
| Summary points that are cited, counted or marked as proposals | 100% | 100% | 100% |
| Summary points whose numbers all come from the data | 100% | 100% | 100% |

How to read this:

- **Offline scores are high because offline drafts quote customers directly.** They are safe but plain, and most of their acceptance criteria are the same general sentences. Use Gemini for documents you will share.
- These are automatic checks by the same team that built the app. They find missing evidence and vague wording. They can't tell whether a requirement is a good idea.
- The Gemini run is one run of six PRDs, so the percentages can move by a few points.

**Still needed:** two people should score the drafts from 1 to 5. The script saves a sheet for this at `.data/evaluation/scoring_sheet.csv`.

## Themes and sentiment

| Check | Result | Data |
|---|---|---|
| Theme precision with embeddings | 96.6%, with 92.7% of comments placed | 96 invented, labelled comments |
| Theme precision without embeddings | 90.2%, with 95.8% placed | The same 96 comments |
| Sentiment from text against star ratings | 62.2% (56.7% by always guessing the most common) | 3,000 real Paramount+ reviews |
| Sentiment from text against dataset labels | 84.2% (74.0% by always guessing the most common) | 13,737 real reviews. A program probably made these labels |

**Still needed:** the SRS asks for 100 or more hand-labelled comments. `data/labelling_sheet.csv` has 120 real reviews ready, and nobody has labelled them yet. Two people should each fill in a copy, then run `uv run python -m evaluation.evaluate data/person1.csv data/person2.csv`.

## Speed

Measured on a two-core cloud computer, offline, with 5,000 real reviews.

| Task | Time | SRS target |
|---|---|---|
| Import and find problems | 83 seconds | Under 2 minutes |
| Open the home page data | 0.06 seconds | Under 3 seconds |
| Propose a roadmap | 0.03 seconds | None |
| Write the summary | 0.1 seconds | None |

With Gemini, a document takes a few seconds longer, and more when Google is busy.

## Automated tests

`npm test` runs 58 tests: 20 for the Express server and 38 for the AI service. All pass on Windows and Linux. They cover:

- the full path from upload to summary with a real MongoDB
- roles and workspace isolation, including the roadmap, summary and usage pages
- masking, duplicates and file reading
- citation checks, invented numbers and rejected items
- switching to the offline method when Gemini fails

The main screens were also clicked through in a real browser, on desktop and phone sizes, with no page errors.
