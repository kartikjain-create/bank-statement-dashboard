# Vercel Deployment (Static HTML)

This dashboard is ready for static deployment on Vercel.

## Already configured
- Main entry file: `index.html`
- Relative asset paths:
  - `./styles.css`
  - `./app.js`
  - `./classification0038.js`
- Apps Script `/exec` URL is already present in `app.js` (`DRIVE_API_CONFIG.baseUrl`)
- `vercel.json` added for static routing/cache behavior

## Deploy steps
1. Push this folder to a Git repository (GitHub/GitLab/Bitbucket).
2. Open Vercel and click **Add New Project**.
3. Import your repository.
4. Framework preset: **Other**.
5. Build settings:
   - Build Command: *(leave empty)*
   - Output Directory: *(leave empty / root)*
6. Click **Deploy**.

## After deploy
- Open your Vercel URL.
- Click **Load from Drive** to pull data from Apps Script.

## Notes
- No backend/database is added in Vercel.
- This remains a static site.
- If you update `app.js` rules later, redeploy to publish changes.

