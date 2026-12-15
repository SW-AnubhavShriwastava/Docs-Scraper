#!/usr/bin/env node

const path = require('path');
const { DocsCrawler } = require('./crawler');
const { parseArgs } = require('./utils');

async function main() {
  const args = parseArgs(process.argv);

  if (args.help) {
    console.log(`
Universal Documentation Scraper
================================
Scrapes full documentation websites locally into organized markdown (.md) files.
Extracts native markdown (Copy Page button / .md endpoint) with automatic fallback
to clean HTML-to-Markdown conversion (Turndown + GFM).

Usage:
  node scrape.js [startUrl] [outputDirectory] [options]

Examples:
  # Scrape LiteLLM documentation into docs/LiteLLM:
  node scrape.js https://docs.litellm.ai/docs/ ../docs/LiteLLM

  # Test scrape first 5 pages:
  node scrape.js https://docs.litellm.ai/docs/ ../docs/LiteLLM --limit 5

  # Scrape any other docs website:
  node scrape.js https://docs.anthropic.com/en/docs/ ../docs/Anthropic

Options:
  --limit <n>      Limit maximum number of pages to scrape (default: all)
  --delay <ms>     Delay between page navigations in ms (default: 400)
  --force          Re-scrape and overwrite already existing files
  --headed         Run browser in visible (non-headless) mode
  --browser <name> Browser channel to use (default: 'chrome', fallback: 'chromium')
  --help, -h       Show this help message
`);
    process.exit(0);
  }

  // Set default URL and output directory if not provided
  const targetUrl = args.url || 'https://docs.litellm.ai/docs/';
  const defaultOutputDir = path.resolve(__dirname, '..', 'docs', 'LiteLLM');
  const targetOutput = args.output ? path.resolve(args.output) : defaultOutputDir;

  console.log(`======================================================`);
  console.log(`Universal Documentation Scraper`);
  console.log(`======================================================`);
  console.log(`Target URL:       ${targetUrl}`);
  console.log(`Output Directory: ${targetOutput}`);
  console.log(`Page Limit:       ${args.limit === Infinity ? 'Unlimited' : args.limit}`);
  console.log(`Force Overwrite:  ${args.force}`);
  console.log(`Headless Mode:    ${args.headless}`);
  console.log(`======================================================\n`);

  const crawler = new DocsCrawler({
    url: targetUrl,
    output: targetOutput,
    limit: args.limit,
    delay: args.delay,
    force: args.force,
    headless: args.headless,
    browser: args.browser
  });

  try {
    await crawler.run();
  } catch (err) {
    console.error('Scraper error:', err);
    process.exit(1);
  }
}

main();

