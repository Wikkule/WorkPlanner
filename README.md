# WorkPlanner

Automated shift planner for **Arkadia**, **Mokotów**, and **Port Łódź**, hosted on **GitHub Pages** (`https://wikkule.github.io/WorkPlanner/`).

## Features
- **Live Google Sheets Sync (No Backend / No API Keys):** Fetches both the Warsaw and Port Łódź spreadsheets directly in the browser via `/export?format=xlsx`, preserving all cell colors:
  - **Pink** — locked shift from the sheet (never modified by the auto-scheduler)
  - **White / no fill** — day off (unavailable)
  - **Magenta** — cross-location shift in Warsaw (Arkadia ↔ Mokotów)
  - **Cyan** — working in the other city (Warsaw ↔ Łódź)
  - **Green** — *niedziela handlowa* (trading Sunday)
  - **Yellow** — closed Sunday / holiday
- **Automated Schedule Generation:**
  - Enforces shift times & daily headcount per location (Arkadia, Mokotów, Port Łódź)
  - Enforces Polish statutory holidays (including Dec 24 *Wigilia*) and *niedziele handlowe*
  - Enforces individual hour & availability constraints (Iwona Kawka ≥ 185h, Anastasia Lushnikova ≥ 185h, Valeriia Ogrodnicha 70–90h across all 3 locations, Mariia Bilatchuk Thu–Sun only)
  - Balances hours fairly across remaining staff and prefers home locations
- **Interactive Editing & Export:**
  - Click any cell to edit shift times, lock/unlock, mark days off, or assign cross-location shifts
  - Download color-coded `.xlsx` files or copy TSV tables straight back into Google Sheets

## Local Development

```bash
npm install
npm run dev
```

## Testing & Build

```bash
npm test
npm run build
```

## GitHub Pages Deployment
Push to `main` and enable **Settings → Pages → Source: GitHub Actions** in your repository. The workflow in `.github/workflows/deploy.yml` automatically runs tests, builds the app, and publishes it to GitHub Pages.