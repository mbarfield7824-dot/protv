// The built React shell as a "page not found" document: no canonical address, no homepage structured data,
// no social preview of the homepage, and kept out of search results.
export function notFoundPage(indexHtml) {
  return indexHtml
    .replace(/<link\s+rel="canonical"[^>]*>\s*/g, '')
    .replace(/<script type="application\/ld\+json" id="protv-site-data">[^]*?<\/script>\s*/g, '')
    .replace(/<meta\s+(?:property="og:[^"]*"|name="twitter:[^"]*")[^>]*>\s*/g, '')
    .replace(/<title>[^]*?<\/title>/, '<title>Page not found | PROtv</title>')
    .replace('</head>', '  <meta name="robots" content="noindex" />\n  </head>')
}
