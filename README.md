# DLens Photography – website + CRM

Live at https://dlensphotography.in (Cloudflare Pages project "dlensphotography", connected to this GitHub repo).
Designed by NoviraVisuals.

## What's in here

- `index.html`, `logo.png`, `favicon.png`, `music.mp3` – the Coming soon page, with an enquiry form
- `crm/` – the CRM screens at dlensphotography.in/crm/
- `functions/` – the server side (runs on Cloudflare):
  - `api/lead.js` – saves enquiries from the website form into the CRM
  - `crm/api/` – everything the CRM reads and saves (leads, bookings, calendar, quotes, invoices, payments, delivery, galleries)
  - `d/` – the client's link to a quote or invoice
  - `g/` and `gapi/` – client photo galleries (photos stay in Google Drive)
- `assets/` – styles and scripts for the quote/invoice and gallery pages
- `_headers` – security settings
- `crm-schema.sql` – for reference only; the CRM creates its tables by itself

## Cloudflare settings the CRM needs

In Cloudflare → Workers & Pages → dlensphotography → Settings:

- **Binding** `DB` → D1 database `dlens-crm`
- **Secret** `CRM_USERS` → `username:password` (password at least 10 characters, no commas).
  Changing it logs every device out.
- **Secret** `GOOGLE_API_KEY` (optional, only for client galleries) → a Google API key with the Drive API turned on

After changing any of these, upload a file to GitHub (or click "Retry deployment") so Cloudflare picks them up.
