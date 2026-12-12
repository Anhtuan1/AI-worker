---
name: Technical SEO
description: Find and fix technical SEO problems: title, meta, canonical, schema, sitemap, speed
tags: seo, web
---

- Each page: one unique `<title>` (50–60 chars) and meta description (120–160 chars), one `<h1>`, a self-referencing canonical with an absolute URL.
- Published URLs never change. When one must change, add a 301 redirect from the old URL.
- Structured data in JSON-LD (Organization, BreadcrumbList, Article/Product/RealEstateListing as fits). Validate that it parses and that its URLs are absolute.
- Images: `alt` text, width/height set, `loading="lazy"` below the fold, absolute `og:image`.
- `sitemap.xml` lists only canonical, indexable URLs with a real `lastmod`. `robots.txt` never blocks CSS/JS or pages that should rank.
- No accidental `noindex`. A 404 page returns status 404, not 200.
- Check with the real HTML output, not only the template.
