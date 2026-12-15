# Docs Scraper

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-green.svg)](https://nodejs.org/)
[![Playwright](https://img.shields.io/badge/Powered%20by-Playwright-orange.svg)](https://playwright.dev/)

A universal, Playwright-powered documentation scraper that crawls any documentation website, mirrors its sidebar hierarchy, and exports every page as clean, structured **Markdown (`.md`)** files.

Built for **AI-assisted development**: feed an entire SDK, API, or framework's documentation directly into your AI coding assistant (Cursor, Windsurf, Antigravity, Claude, ChatGPT, or custom LLM agents) so it implements integrations **exactly as specified in the official docs**—without hallucinations or outdated training data.

---

## Why Use Docs Scraper?

When integrating a new API or library, AI models often rely on stale training data or miss subtle configuration details. Copying and pasting pages one by one is tedious, and raw HTML wastes tokens on navbars, scripts, and footers.

**Docs Scraper** solves this by:
- Crawling the entire documentation tree automatically from a single starting URL.
- Extracting **native Markdown** whenever the site exposes it, or converting clean article HTML into GitHub-Flavored Markdown (GFM).
- Organizing every page into local folders that match the documentation's navigation hierarchy.

---

## Key Features

1. **Multi-Tier Markdown Extraction**
   - **Direct `.md` Endpoint**: Automatically checks if the site serves raw Markdown at `.md` URLs (including Meta Developer Docs wrappers) and fetches the original source.
   - **Copy-as-Markdown Button**: Detects *"Copy page"* / *"Copy as Markdown"* buttons on modern doc platforms (Mintlify, Docusaurus, etc.) and captures the pristine Markdown with frontmatter.
   - **Clean HTML-to-Markdown Fallback**: Isolates the main content container (`<article>`, `<main>`, `.markdown`), strips navigation, sidebars, footers, and UI buttons, and converts tables and fenced code blocks with language tags using **Turndown + GFM**.
2. **Full Sidebar & Breadcrumb Discovery**
   - Automatically expands collapsed sidebar categories, accordions, carets, and `<details>` menus.
   - Maps breadcrumb trails into clean folder structures (e.g., `Routing and Reliability/Router - Load Balancing.md`).
   - Sanitizes file and folder names for cross-platform compatibility (Windows, macOS, Linux).
3. **Smart Resume**
   - Skips pages that have already been downloaded so interrupted runs can resume where they left off (override anytime with `--force`).
4. **Works Across Documentation Platforms**
   - Tested on Docusaurus, Mintlify, Nextra, GitBook, Meta Developer Docs, LiteLLM, Anthropic, Supabase, Stripe, and custom documentation sites.

---

## Prerequisites

- **Node.js** `18.0.0` or higher
- **Google Chrome**, **Microsoft Edge**, or **Playwright Chromium**

---

## Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/SW-AnubhavShriwastava/Docs-Scraper.git
   cd Docs-Scraper
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **(Optional) Install Playwright's Chromium browser:**
   By default, the scraper tries to use your locally installed Chrome (`--browser=chrome`) and automatically falls back to Playwright's Chromium if Chrome isn't found. To ensure Chromium is available:
   ```bash
   npx playwright install chromium
   ```

---

## Quick Start

### 1. Test on the first 5 pages
Always do a quick test run with `--limit 5` to verify the target site's structure before scraping everything:

```bash
node scrape.js https://docs.anthropic.com/en/docs/ ./docs/Anthropic --limit 5
```

### 2. Scrape an entire documentation site
```bash
node scrape.js <startUrl> [outputDirectory] [options]
```

**More Examples:**
```bash
# Scrape Supabase docs into ./docs/Supabase
node scrape.js https://supabase.com/docs ./docs/Supabase

# Scrape LiteLLM docs using the built-in npm script
npm run scrape:litellm

# Force re-download and overwrite existing .md files
node scrape.js https://docs.litellm.ai/docs/ ./docs/LiteLLM --force

# Run with a visible browser window and slower delay for rate-limited sites
node scrape.js https://example.com/docs ./docs/Example --headed --delay 1000
```

---

## Using Scraped Docs with AI Assistants

Once scraped, you can use the generated `.md` folder as an accurate, offline knowledge base for AI tools:

- **Cursor / Windsurf / Antigravity / IDE Agents**: Place the scraped folder inside your project (e.g., `./docs/provider-name/`) or reference specific `.md` files directly in chat (`@docs/provider-name/`).
- **Claude Projects / Custom GPTs**: Upload the generated `.md` files as project knowledge so the assistant answers strictly from the official documentation.
- **Single-File Context (Optional)**: If you want a single consolidated `.md` file for smaller doc sets, you can merge the folder:
  - **macOS / Linux (bash/zsh):**
    ```bash
    find ./docs/Example -name "*.md" -print0 | xargs -0 cat > all-docs.md
    ```
  - **Windows (PowerShell):**
    ```powershell
    Get-ChildItem -Path ./docs/Example -Recurse -Filter *.md | ForEach-Object { Get-Content $_.FullName -Raw } | Set-Content all-docs.md
    ```

---

## CLI Options

| Flag | Description | Default |
|------|-------------|---------|
| `[startUrl]` | Starting documentation URL (positional) | `https://docs.litellm.ai/docs/` |
| `[outputDirectory]` | Local output folder (positional) | `../docs/LiteLLM` |
| `--output <dir>`, `-o <dir>` | Specify output directory explicitly | `../docs/LiteLLM` |
| `--limit <n>` | Maximum number of pages to scrape | `Unlimited` |
| `--delay <ms>` | Delay between page navigations (ms) | `500` |
| `--force`, `-f` | Re-scrape and overwrite existing `.md` files | `false` |
| `--headed` | Run browser in visible (non-headless) mode | `false` (headless) |
| `--browser=<name>` | Browser channel (`chrome`, `msedge`, `chromium`) | `chrome` |
| `--help`, `-h` | Display CLI help message | — |

---

## Output Structure

The scraper mirrors the site's hierarchy locally and writes a `SCRAPE_SUMMARY.json` report in the output folder:

```text
docs/Example/
├── Quickstart.md
├── Overview.md
├── Guides/
│   ├── Authentication.md
│   └── Rate Limits.md
├── API Reference/
│   ├── Endpoints.md
│   └── Webhooks.md
└── SCRAPE_SUMMARY.json
```

---

## Troubleshooting

- **Browser fails to launch**: Run `npx playwright install chromium` so Playwright has a fallback browser if Chrome is not installed.
- **Missing pages or collapsed menus**: Try running with `--headed` to watch how the sidebar expands on that specific site, or increase `--delay 1000` for slower client-side rendered apps.
- **Rate limiting / Bot protection**: Increase `--delay` (e.g., `--delay 1500`) and run with `--headed`.
- **Respect site terms**: Always check a website's `robots.txt` and Terms of Service before scraping, and use reasonable delays to avoid overloading documentation servers.

---

## Contributing

Contributions, bug reports, and feature requests are welcome!
1. Fork the repository.
2. Create a feature branch (`git checkout -b feat/my-improvement`).
3. Commit your changes and open a Pull Request.

---

## License

This project is licensed under the [MIT License](./LICENSE).
