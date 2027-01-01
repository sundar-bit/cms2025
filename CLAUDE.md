# karnatikbuzz.com

Static site, live from `main`. Events and the daily quiz live in `index.html`.

- After any change to the site, and before committing, run `node tools/build-search.mjs` and commit everything it changes. It rebuilds what Google and AI tools read: `today/`, `concerts/`, `sitemap.xml` and the part of `index.html` between the `search-listing` markers. Never edit those by hand.
- If `index.html` is generated or replaced from a copy kept elsewhere, keep its `<title>`, `canonical` link, `og:site_name` and `WebSite` label in the head, then run the script.
- When adding a page, add it to the site menu on every page and to `pages` in `tools/build-search.mjs`.
- `quiz/index.html` reads the `const quiz = [...]` line from the live home page, so keep its format.
- Never put quiz answers in listings, page descriptions or labels as quiz answers.
