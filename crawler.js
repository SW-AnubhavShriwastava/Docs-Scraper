const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { extractPageMarkdown, extractPageMetadata, fetchDirectMarkdown } = require('./extractor');
const { sanitizeFileName, ensureDirSync } = require('./utils');

class DocsCrawler {
  constructor(options = {}) {
    this.startUrl = options.url;
    this.outputDir = options.output;
    this.limit = options.limit || Infinity;
    this.delay = options.delay || 400;
    this.force = options.force || false;
    this.headless = options.headless !== false;
    this.browserChannel = options.browser || 'chrome';

    this.visitedUrls = new Set();
    this.usedFilePaths = new Set();
    this.effectiveBasePath = '';
    this.queue = [];
    this.results = [];
  }

  normalizeUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const cleanPath = u.pathname === '/' ? '/' : u.pathname.replace(/\/+$/, '');
      return `${u.origin}${cleanPath}`;
    } catch (e) {
      return rawUrl.split('#')[0].split('?')[0].replace(/\/+$/, '');
    }
  }

  async initBrowser() {
    console.log(`[Crawler] Launching browser (channel: ${this.browserChannel}, headless: ${this.headless})...`);
    try {
      this.browser = await chromium.launch({
        channel: this.browserChannel,
        headless: this.headless
      });
    } catch (e) {
      console.log(`[Crawler] Chrome channel not found, falling back to default chromium...`);
      this.browser = await chromium.launch({ headless: this.headless });
    }

    this.context = await this.browser.newContext({
      permissions: ['clipboard-read', 'clipboard-write'],
      viewport: { width: 1440, height: 900 }
    });
  }

  /**
   * Expands all collapsed menus / accordions in sidebar.
   */
  async expandSidebar(page) {
    for (let round = 0; round < 6; round++) {
      const expanded = await page.evaluate(() => {
        let count = 0;
        const sidebarContainers = Array.from(
          document.querySelectorAll(
            'aside, nav[class*="sidebar" i], nav.menu, [class*="docSidebarContainer" i], [class*="sidebar" i], [role="tree"]'
          )
        );
        const roots = sidebarContainers.length > 0
          ? sidebarContainers
          : Array.from(document.querySelectorAll('nav')).filter(
              nav => !nav.closest('header, footer') && !/breadcrumb|main/i.test(nav.getAttribute('aria-label') || '')
            );

        const selectors = [
          '.menu__list-item--collapsed > .menu__link--sublist-caret',
          '.menu__list-item--collapsed > a',
          '.menu__list-item--collapsed > button',
          'button[aria-expanded="false"]',
          '[role="button"][aria-expanded="false"]',
          '[class*="caret"][aria-expanded="false"]',
          'details:not([open]) > summary'
        ];

        roots.forEach(root => {
          const elements = root.querySelectorAll(selectors.join(', '));
          elements.forEach(el => {
            try {
              el.click();
              count++;
            } catch (e) {}
          });
        });
        return count;
      });

      if (expanded === 0) break;
      await page.waitForTimeout(400);
    }
  }

  /**
   * Scans page for all sidebar links and documentation navigation items.
   */
  async discoverLinks(page, referenceUrl = this.startUrl) {
    const parsedStart = new URL(referenceUrl);
    const origin = parsedStart.origin;
    const startPath = parsedStart.pathname === '/' ? '' : parsedStart.pathname.replace(/\/+$/, '');

    const discovery = await page.evaluate(({ origin, startPath }) => {
      const dedicatedSelectors =
        'aside, nav[class*="sidebar" i], nav.menu, [class*="docSidebarContainer" i], [class*="sidebar" i], [role="tree"]';
      let containers = Array.from(document.querySelectorAll(dedicatedSelectors));

      const navCandidates = Array.from(document.querySelectorAll('nav')).filter(
        nav => !nav.closest('header, footer') && !/breadcrumb|^main$/i.test((nav.getAttribute('aria-label') || '').trim())
      );

      // If no dedicated sidebar container has >= 2 links, pick the richest non-header/footer <nav>
      const dedicatedLinkCount = containers.reduce((sum, c) => sum + c.querySelectorAll('a[href]').length, 0);
      if (dedicatedLinkCount < 2 && navCandidates.length > 0) {
        const sortedNavs = [...navCandidates].sort(
          (a, b) => b.querySelectorAll('a[href]').length - a.querySelectorAll('a[href]').length
        );
        containers = sortedNavs[0].querySelectorAll('a[href]').length >= 3 ? [sortedNavs[0]] : navCandidates;
      }

      function collect(prefix) {
        const items = [];
        const seenHref = new Set();

        containers.forEach(container => {
          const aTags = container.querySelectorAll('a[href]');
          aTags.forEach(a => {
            const rawHref = a.getAttribute('href');
            if (!rawHref || rawHref === '#' || rawHref.startsWith('#')) return;

            let parsed;
            try {
              parsed = new URL(rawHref, window.location.href);
            } catch (e) {
              return;
            }

            if (parsed.origin !== origin) return;
            const cleanPath = parsed.pathname === '/' ? '/' : parsed.pathname.replace(/\/+$/, '');
            const cleanUrl = `${parsed.origin}${cleanPath}`;

            if (prefix && cleanPath !== prefix && !cleanPath.startsWith(prefix + '/')) return;
            if (seenHref.has(cleanUrl)) return;

            seenHref.add(cleanUrl);
            const linkText = a.textContent.trim().replace(/\s+/g, ' ');
            items.push({ url: cleanUrl, text: linkText });
          });
        });

        return items;
      }

      let effectiveBasePath = startPath;
      let items = collect(startPath);

      // If startUrl points to a leaf landing page like /.../whatsapp/overview,
      // try its parent section path (/.../whatsapp) when it yields the full sidebar tree.
      const segments = startPath.split('/').filter(Boolean);
      if (items.length <= 2 && segments.length >= 2) {
        const parentPath = '/' + segments.slice(0, -1).join('/');
        const parentItems = collect(parentPath);
        if (parentItems.length > items.length) {
          items = parentItems;
          effectiveBasePath = parentPath;
        }
      }

      const hasMainContent = Boolean(document.querySelector('article, main h1, h1'));
      return { items, effectiveBasePath, hasMainContent };
    }, { origin, startPath });

    this.effectiveBasePath = discovery.effectiveBasePath;
    return discovery;
  }

  resolveFolderParts(currentUrl, metadata) {
    const cleanUrl = this.normalizeUrl(currentUrl);
    const urlPath = new URL(cleanUrl).pathname.replace(/\/+$/, '');

    // Filter out generic root breadcrumbs (e.g. Meta's "Docs > Overview > Page")
    const genericCrumbs = new Set(['docs', 'documentation', 'overview', 'home', 'guide', 'guides']);
    const usefulBreadcrumbs = (metadata.breadcrumbs || []).filter(
      b => b && !genericCrumbs.has(b.toLowerCase().trim())
    );

    if (usefulBreadcrumbs.length > 1) {
      return usefulBreadcrumbs.slice(0, -1).map(sanitizeFileName);
    }

    // Fallback to URL path relative to effectiveBasePath
    if (this.effectiveBasePath && urlPath.startsWith(this.effectiveBasePath + '/')) {
      const rel = urlPath.slice(this.effectiveBasePath.length + 1);
      const parts = rel.split('/').filter(Boolean);
      if (parts.length > 1) {
        return parts.slice(0, -1).map(sanitizeFileName);
      }
    }

    return [];
  }

  dedupeFilePath(targetDir, baseName, currentUrl) {
    let fileName = `${sanitizeFileName(baseName)}.md`;
    let candidate = path.join(targetDir, fileName);
    let key = candidate.toLowerCase();

    if (!this.usedFilePaths.has(key)) {
      this.usedFilePaths.add(key);
      return candidate;
    }

    // Append URL slug to prevent collisions (e.g. multiple "Overview.md" in same folder)
    const slug = new URL(currentUrl).pathname.split('/').filter(Boolean).pop() || 'page';
    fileName = `${sanitizeFileName(baseName)} (${sanitizeFileName(slug)}).md`;
    candidate = path.join(targetDir, fileName);
    key = candidate.toLowerCase();

    let counter = 2;
    while (this.usedFilePaths.has(key)) {
      fileName = `${sanitizeFileName(baseName)} (${sanitizeFileName(slug)}-${counter}).md`;
      candidate = path.join(targetDir, fileName);
      key = candidate.toLowerCase();
      counter++;
    }

    this.usedFilePaths.add(key);
    return candidate;
  }

  async run() {
    await this.initBrowser();
    ensureDirSync(this.outputDir);

    const page = await this.context.newPage();
    console.log(`[Crawler] Navigating to starting page: ${this.startUrl}`);
    await page.goto(this.startUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(2500);

    console.log(`[Crawler] Expanding all sidebar categories...`);
    await this.expandSidebar(page);

    console.log(`[Crawler] Discovering documentation links...`);
    let effectiveStartUrl = this.startUrl;
    let discovery = await this.discoverLinks(page, effectiveStartUrl);

    // If startUrl is an empty shell without sidebar or content (e.g. .../whatsapp instead of .../whatsapp/overview),
    // automatically probe /overview
    const startCleanNoSlash = this.normalizeUrl(this.startUrl);
    if (discovery.items.length === 0 && !discovery.hasMainContent && !/\/overview$/i.test(startCleanNoSlash)) {
      const overviewCandidate = `${startCleanNoSlash}/overview`;
      console.log(`[Crawler] No sidebar found at start URL; probing ${overviewCandidate}...`);
      try {
        await page.goto(overviewCandidate, { waitUntil: 'domcontentloaded', timeout: 35000 });
        await page.waitForTimeout(2500);
        await this.expandSidebar(page);
        const retryDiscovery = await this.discoverLinks(page, overviewCandidate);
        if (retryDiscovery.items.length > 0) {
          discovery = retryDiscovery;
          effectiveStartUrl = overviewCandidate;
        }
      } catch (e) {
        // Keep original discovery if probe fails
      }
    }

    const discovered = discovery.items;
    console.log(`[Crawler] Discovered ${discovered.length} documentation links!`);

    // Add starting page if not already in queue (only if it actually has content or nothing else was discovered)
    const startClean = this.normalizeUrl(effectiveStartUrl);
    if (!discovered.some(d => d.url === startClean) && (discovery.hasMainContent || discovered.length === 0)) {
      discovered.unshift({ url: startClean, text: 'Start' });
    }

    this.queue = discovered.slice(0, this.limit);

    let count = 0;
    const total = this.queue.length;

    for (const item of this.queue) {
      count++;
      const currentUrl = item.url;
      if (this.visitedUrls.has(currentUrl)) continue;
      this.visitedUrls.add(currentUrl);

      const percent = ((count / total) * 100).toFixed(1);
      console.log(`\n[${count}/${total}] (${percent}%) Processing: ${currentUrl}`);

      try {
        // Fast path: check if a direct .md endpoint (e.g. Meta's View as Markdown or raw .md) is available
        const directMd = await fetchDirectMarkdown(page, currentUrl);

        if (directMd && directMd.isSelfContained) {
          const folderParts = this.resolveFolderParts(currentUrl, { breadcrumbs: [] });
          const targetDir = path.join(this.outputDir, ...folderParts);
          const headingName = directMd.h1 || item.text || 'untitled';
          const targetFilePath = this.dedupeFilePath(targetDir, headingName, currentUrl);

          if (!this.force && fs.existsSync(targetFilePath) && fs.statSync(targetFilePath).size > 100) {
            console.log(`  -> Already exists, skipping: ${path.relative(this.outputDir, targetFilePath)}`);
            this.results.push({ url: currentUrl, file: targetFilePath, status: 'SKIPPED' });
            continue;
          }

          ensureDirSync(targetDir);
          fs.writeFileSync(targetFilePath, directMd.content, 'utf8');

          console.log(`  -> Saved: ${path.relative(this.outputDir, targetFilePath)}`);
          console.log(`  -> Strategy: [${directMd.strategy}] (${directMd.content.length} chars)`);

          this.results.push({
            url: currentUrl,
            file: targetFilePath,
            strategy: directMd.strategy,
            status: 'SUCCESS'
          });
          continue;
        }

        await page.goto(currentUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForTimeout(this.delay);

        // Extract metadata (breadcrumbs, h1)
        const metadata = await extractPageMetadata(page);
        const folderParts = this.resolveFolderParts(currentUrl, metadata);

        const targetDir = path.join(this.outputDir, ...folderParts);
        const baseName = metadata.h1 || item.text || metadata.title;
        const targetFilePath = this.dedupeFilePath(targetDir, baseName, currentUrl);

        // Skip if exists and not forced
        if (!this.force && fs.existsSync(targetFilePath) && fs.statSync(targetFilePath).size > 100) {
          console.log(`  -> Already exists, skipping: ${path.relative(this.outputDir, targetFilePath)}`);
          this.results.push({ url: currentUrl, file: targetFilePath, status: 'SKIPPED' });
          continue;
        }

        // Extract content
        const extracted = await extractPageMarkdown(page, currentUrl, directMd);
        ensureDirSync(targetDir);
        fs.writeFileSync(targetFilePath, extracted.content, 'utf8');

        console.log(`  -> Saved: ${path.relative(this.outputDir, targetFilePath)}`);
        console.log(`  -> Strategy: [${extracted.strategy}] (${extracted.content.length} chars)`);

        this.results.push({
          url: currentUrl,
          file: targetFilePath,
          strategy: extracted.strategy,
          status: 'SUCCESS'
        });

      } catch (err) {
        console.error(`  -> Failed to scrape ${currentUrl}: ${err.message}`);
        this.results.push({ url: currentUrl, status: 'ERROR', error: err.message });
      }
    }

    await page.close();
    await this.browser.close();

    console.log(`\n======================================================`);
    console.log(`Scrape completed!`);
    console.log(`Total URLs processed: ${this.results.length}`);
    const successCount = this.results.filter(r => r.status === 'SUCCESS').length;
    const skippedCount = this.results.filter(r => r.status === 'SKIPPED').length;
    console.log(`Saved: ${successCount}, Skipped: ${skippedCount}, Failed: ${this.results.length - successCount - skippedCount}`);
    console.log(`Output directory: ${this.outputDir}`);
    console.log(`======================================================\n`);

    // Write index summary
    const summaryPath = path.join(this.outputDir, 'SCRAPE_SUMMARY.json');
    fs.writeFileSync(summaryPath, JSON.stringify(this.results, null, 2), 'utf8');
    console.log(`Summary written to ${summaryPath}`);
  }
}

module.exports = {
  DocsCrawler
};
