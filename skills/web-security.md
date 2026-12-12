---
name: Web security
description: No customer data exposed; prevent XSS/CSRF/SQLi; check admin permissions
tags: security, web
---

- Never expose private files over HTTP: data/JSON stores, logs, backups, `.env`, config. Deny them in the server config and verify with a real request.
- Escape every output (`htmlspecialchars` / template escaping). Never echo raw user input.
- Forms that change data need a CSRF token and server-side validation. Rate-limit public forms.
- Use parameterised queries. Never build SQL from strings.
- Passwords: `password_hash` / bcrypt. No default passwords in code. Sessions: `httponly`, `secure`, `samesite`.
- Admin pages check login on every request, including AJAX and upload endpoints.
- Uploads: check type and size, store outside the web root or forbid script execution there.
- Report every finding with file:line and how to reproduce it.
