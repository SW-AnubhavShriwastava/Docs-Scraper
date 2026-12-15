const TurndownService = require('turndown');
const { gfm } = require('turndown-plugin-gfm');

// Configure Turndown with GitHub-Flavored Markdown
const turndown = new TurndownService({
  headingStyle: 'atx',
  hr: '---',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*'
});
turndown.use(gfm);

// Custom Turndown rules for clean docs conversion
turndown.addRule('removeHidden', {
  filter: (node) => {
    return (
      node.classList?.contains('copyBtnRow_D5eh') ||
      node.classList?.contains('theme-doc-footer') ||
      node.classList?.contains('pagination-nav') ||
      node.getAttribute?.('aria-hidden') === 'true' ||
      node.tagName === 'BUTTON' ||
      node.tagName === 'NAV'
    );
  },
  replacement: () => ''
});

// Preserve code block languages properly
turndown.addRule('fencedCodeBlocks', {
  filter: (node, options) => {
    return (
      options.codeBlockStyle === 'fenced' &&
      node.nodeName === 'PRE' &&
      node.firstChild &&
      node.firstChild.nodeName === 'CODE'
    );
  },
  replacement: (content, node) => {
    const codeEl = node.querySelector('code');
    const className = codeEl ? codeEl.className : '';
    const langMatch = className.match(/language-(\S+)/) || className.match(/lang-(\S+)/);
    const lang = langMatch ? langMatch[1] : '';
    const text = codeEl ? codeEl.textContent : node.textContent;
    return `\n\n\`\`\`${lang}\n${text.replace(/\n+$/, '')}\n\`\`\`\n\n`;
  }
});

/**
 * Extracts top-level H1 heading from the start of raw markdown content (after optional frontmatter).
 */
function extractH1FromMarkdown(md) {
  if (!md) return '';
  let body = md.trimStart();
  if (body.startsWith('---')) {
    const endIdx = body.indexOf('\n---', 3);
    if (endIdx !== -1) {
      body = body.slice(endIdx + 4).trimStart();
    }
  }
  const firstLine = body.split(/\r?\n/, 1)[0] || '';
  const match = firstLine.match(/^#\s+(.+)$/);
  return match ? match[1].trim() : '';
}

/**
 * Fetches markdown directly from a .md endpoint (including Meta's <pre data-testid="developer-docs-markdown-page"> wrapper).
 */
async function fetchDirectMarkdown(page, url) {
  try {
    const cleanUrl = url.replace(/\/+$/, '');
    const mdUrl = cleanUrl.endsWith('.md') ? cleanUrl : `${cleanUrl}.md`;
    const res = await page.request.get(mdUrl, { timeout: 15000 });
    if (!res.ok()) return null;

    const contentType = (res.headers()['content-type'] || '').toLowerCase();
    const text = await res.text();

    // Meta Developer Docs wrap raw markdown inside <pre data-testid="developer-docs-markdown-page">
    if (text.includes('developer-docs-markdown-page')) {
      const decoded = await page.evaluate((html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const pre = doc.querySelector('pre[data-testid="developer-docs-markdown-page"]');
        return pre ? pre.textContent : '';
      }, text);

      if (decoded && decoded.trim().length > 50) {
        const content = decoded.trim();
        return {
          content,
          strategy: '.md Endpoint (Meta Markdown)',
          isSelfContained: true,
          h1: extractH1FromMarkdown(content)
        };
      }
    }

    const trimmed = text.trim();
    const looksLikeHtml = /^<!doctype|^<html/i.test(trimmed);
    if (!looksLikeHtml && (contentType.includes('markdown') || contentType.includes('text/plain') || trimmed.startsWith('---')) && trimmed.length > 50) {
      return {
        content: trimmed,
        strategy: '.md Endpoint',
        isSelfContained: false,
        h1: extractH1FromMarkdown(trimmed)
      };
    }
  } catch (err) {
    // Fall through
  }
  return null;
}

/**
 * Extracts markdown from the active Playwright page using multi-strategy fallback:
 * Strategy 1: "Copy page as Markdown" button (Mintlify / Docusaurus)
 * Strategy 2: Direct .md URL endpoint (or View as Markdown link)
 * Strategy 3: Clean DOM conversion using Turndown + GFM
 */
async function extractPageMarkdown(page, url, prefetchedMd = null) {
  if (prefetchedMd && prefetchedMd.content) {
    return {
      content: prefetchedMd.content,
      strategy: prefetchedMd.strategy
    };
  }

  // Strategy 1: Look for "Copy page as Markdown" or similar button
  try {
    const copyBtnSelector = [
      'button[title*="Copy page" i]',
      'button[title*="Copy markdown" i]',
      'button[aria-label*="Copy page" i]',
      'button[aria-label*="Copy markdown" i]',
      'button.copyBtn_bwlu',
      '[class*="copyBtn"]'
    ].join(', ');

    const copyBtn = await page.$(copyBtnSelector);
    if (copyBtn) {
      // Clear clipboard before clicking
      await page.evaluate(async () => {
        try { await navigator.clipboard.writeText(''); } catch(e) {}
      });

      await copyBtn.click({ timeout: 2000 });
      await page.waitForTimeout(400);

      const clipboardText = await page.evaluate(async () => {
        try {
          return await navigator.clipboard.readText();
        } catch (e) {
          return '';
        }
      });

      if (clipboardText && clipboardText.trim().length > 50) {
        return {
          content: clipboardText.trim(),
          strategy: 'Copy Button (Pristine Markdown)'
        };
      }
    }
  } catch (err) {
    // Fall through to next strategy
  }

  // Strategy 2: Check if appending .md (or a "View as Markdown" link on the page) yields raw markdown
  const directMd = await fetchDirectMarkdown(page, url);
  if (directMd) {
    return {
      content: directMd.content,
      strategy: directMd.strategy
    };
  }

  try {
    const mdHref = await page.evaluate(() => {
      const link = Array.from(document.querySelectorAll('a[href$=".md"]')).find(a =>
        /markdown/i.test(a.textContent || '')
      );
      return link ? new URL(link.getAttribute('href'), window.location.href).href : null;
    });
    if (mdHref) {
      const linkMd = await fetchDirectMarkdown(page, mdHref);
      if (linkMd) {
        return {
          content: linkMd.content,
          strategy: linkMd.strategy
        };
      }
    }
  } catch (err) {
    // Fall through
  }

  // Strategy 3: Clean DOM HTML to Markdown via Turndown
  const domResult = await page.evaluate(() => {
    // Find main content container
    const mainEl = 
      document.querySelector('article') ||
      document.querySelector('main') ||
      document.querySelector('[role="main"]') ||
      document.querySelector('.markdown') ||
      document.querySelector('.theme-doc-markdown') ||
      document.querySelector('.content') ||
      document.body;

    if (!mainEl) return null;

    // Clone to avoid modifying active page
    const clone = mainEl.cloneNode(true);

    // Remove noise elements
    const unwanted = clone.querySelectorAll(
      'nav, header, footer, [class*="breadcrumbs"], [class*="pagination"], [class*="feedback"], [class*="edit-page"], button, script, style, svg'
    );
    unwanted.forEach(el => el.remove());

    const title = document.querySelector('h1')?.innerText?.trim() || document.title;
    const hasH1Inside = Boolean(clone.querySelector('h1'));
    const html = clone.innerHTML;

    return { title, hasH1Inside, html };
  });

  if (domResult && domResult.html) {
    const markdown = turndown.turndown(domResult.html).replace(/\n{3,}/g, '\n\n').trim();
    const finalContent = domResult.hasH1Inside
      ? markdown
      : `# ${domResult.title}\n\n${markdown}`.trim();
    return {
      content: finalContent,
      strategy: 'HTML to Markdown (Turndown)'
    };
  }

  // Fallback: raw page text if all else fails
  const rawText = await page.evaluate(() => document.body.innerText);
  return {
    content: rawText,
    strategy: 'Raw Text Fallback'
  };
}

/**
 * Extracts page metadata (H1 title, breadcrumb category path).
 */
async function extractPageMetadata(page) {
  return await page.evaluate(() => {
    // 1. Breadcrumbs
    const breadcrumbs = [];
    const breadcrumbEls = document.querySelectorAll(
      'nav[aria-label*="breadcrumb" i] li, nav[aria-label*="breadcrumb" i] a, .breadcrumbs__item, [class*="breadcrumb" i] a, [class*="breadcrumb" i] span'
    );
    breadcrumbEls.forEach(el => {
      const text = el.innerText.trim();
      if (text && text !== '/' && text !== '>' && !breadcrumbs.includes(text)) {
        breadcrumbs.push(text);
      }
    });

    // 2. Main H1 title
    const h1 = document.querySelector('h1')?.innerText?.trim();

    // 3. Fallback title from doc or meta
    const title = h1 || document.title.split('|')[0].split('-')[0].trim();

    // 4. Sidebar label
    const activeSidebar = document.querySelector(
      '.menu__link--active, [class*="active"]'
    )?.innerText?.trim();

    return {
      title,
      h1,
      breadcrumbs,
      activeSidebar
    };
  });
}

module.exports = {
  extractPageMarkdown,
  extractPageMetadata,
  fetchDirectMarkdown
};

