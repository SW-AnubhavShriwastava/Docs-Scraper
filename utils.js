const fs = require('fs');
const path = require('path');

/**
 * Sanitize a string to be safe for Windows/Linux folder or file names.
 */
function sanitizeFileName(name) {
  if (!name) return 'untitled';
  return name
    .replace(/&/g, 'and')
    .replace(/[:*?"<>|\\/]/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[-. ]+|[-. ]+$/g, '')
    .trim()
    .slice(0, 150) || 'untitled';
}

/**
 * Ensure a directory exists.
 */
function ensureDirSync(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

/**
 * Parse CLI arguments into an options object.
 */
function parseArgs(argv) {
  const args = {
    url: '',
    output: '',
    limit: Infinity,
    headless: true,
    force: false,
    delay: 500,
    browser: 'chrome'
  };

  const positional = [];
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--force' || arg === '-f') {
      args.force = true;
    } else if (arg === '--headed') {
      args.headless = false;
    } else if (arg.startsWith('--limit=')) {
      args.limit = parseInt(arg.split('=')[1], 10);
    } else if (arg === '--limit' && i + 1 < argv.length) {
      args.limit = parseInt(argv[++i], 10);
    } else if (arg.startsWith('--delay=')) {
      args.delay = parseInt(arg.split('=')[1], 10);
    } else if (arg === '--delay' && i + 1 < argv.length) {
      args.delay = parseInt(argv[++i], 10);
    } else if (arg.startsWith('--output=') || arg.startsWith('-o=')) {
      args.output = arg.split('=')[1];
    } else if ((arg === '--output' || arg === '-o') && i + 1 < argv.length) {
      args.output = argv[++i];
    } else if (arg.startsWith('--browser=')) {
      args.browser = arg.split('=')[1];
    } else if (!arg.startsWith('-')) {
      positional.push(arg);
    }
  }

  if (positional.length > 0) args.url = positional[0];
  if (positional.length > 1 && !args.output) args.output = positional[1];

  return args;
}

module.exports = {
  sanitizeFileName,
  ensureDirSync,
  parseArgs
};

