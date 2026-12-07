# RMT Study Sessions (React + Express)

Study app for massage therapy students in New Brunswick (regulated by the College of Massage Therapists of New Brunswick, CMTNB).

## Run
```
npm run install:all
npm run dev
```
Web: http://localhost:5173 (proxies /api to http://localhost:4000). Data: `server/db.json` (created on first save).

## Structure
- `data/content.json`: preloaded items per category (edit or extend here; no code changes needed)
- `data/sources/`: your uploaded chart and Word files for content extraction
- `server/index.js`: Express API (content, study sessions, image overrides)
- `client/src/App.jsx`: flow (study session, session, item picker, item card)
- `client/src/Diagram.jsx`: default body diagram; student uploads replace it per item

This first build was not run or tested in the build environment (no network there): run it and fix anything that shows up.
