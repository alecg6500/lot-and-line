# Lot & Line

Lot & Line is a local home-plan prototype. It generates one-story concepts from
the project brief and tests their placement on a survey. The plan library
informs design patterns and patio proportions.

## Start on Windows

Double-click **Start-Lot-and-Line.cmd**. It opens the app at
`http://127.0.0.1:8765` on the computer running the project. Leave the terminal
open while testing. Press Ctrl+C in that terminal to stop the app.

You can also run:

```powershell
python run_app.py
```

The default mode needs no API key. Try the sample lot, then open your survey.
For Codex analysis, upload the survey in your Codex chat, request the Lot & Line
survey-analysis JSON, and import it with **Import Codex analysis** on the same
survey page. The browser can also open `index.html` directly for manual setup
and Codex imports.

## Optional API survey analysis

Run `python run_app.py --analysis` and enter an OpenAI API key in the terminal.
Open your survey and navigate to the page that shows the complete property
boundary. Fill in the project brief and choose **Analyze survey and generate
concept**. The app sends the displayed sheet to the API project associated with
your key, then uses the detected boundary, scale and mapped exclusions to screen
and place concept layouts. Review the detected marks on the drawing.

If the sheet is unclear, select a clearer page or set the scale and trace the
boundary manually. A new survey or PDF page clears the previous lot's marks.

## Work on the project

- `design-logic.js` holds the archive rules and market guidance.
- `concept.js` ranks designs and screens placements and driveway routes.
- `survey-analysis.js` validates and applies survey data.
- `studio.js`, `index.html`, and `studio.css` are the browser app.
- See [design logic](DESIGN-LOGIC.md) for the archive and market sources.

The project includes derived starter plan data for use in the private project.
Keep client surveys, survey analysis exports, API keys, and rendered client
concepts outside the repository.
