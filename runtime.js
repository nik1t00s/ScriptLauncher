'use strict';

function parseArgs(value) {
  const args = [];
  let current = '', quote = null, started = false;
  for (const char of String(value || '')) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      started = true;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) { args.push(current); current = ''; started = false; }
    } else { current += char; started = true; }
  }
  if (quote) throw new Error('В аргументах не закрыта кавычка.');
  if (started) args.push(current);
  return args;
}

function validateRepoUrl(value) {
  const url = new URL(String(value));
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password ||
      url.port || url.search || url.hash || !/^\/[\w.-]+\/[\w.-]+(?:\.git)?\/?$/.test(url.pathname)) {
    throw new Error('Укажите HTTPS-ссылку вида https://github.com/owner/repository.');
  }
  return url.toString();
}

module.exports = { parseArgs, validateRepoUrl };
