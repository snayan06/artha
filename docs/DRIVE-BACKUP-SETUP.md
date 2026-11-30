# Connect Google Drive backup (one private owner)

Optional. Artha works without a Google account. This operator setup lets the API send encrypted snapshots to **one** owner's Drive. It never sends the private decryption key. This is not a shared family backup service.

1. In the [Google Cloud console](https://console.cloud.google.com/apis/library/drive.googleapis.com), enable the Google Drive API for your project. Configure the OAuth consent screen with only the [per-file Drive permission](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) (`drive.file`). For an external app in Testing, add your Google account as a test user. Download a [Desktop app OAuth client](https://developers.google.com/identity/protocols/oauth2/native-app) JSON to a private folder outside Git. Do not use service account credentials or share the file.
2. Copy **your** user UUID from Supabase → Authentication → Users (not the project or household ID). From the Artha checkout, run the helper below on your own computer. Use actual paths and a **new** output directory in an existing private parent. The helper will not overwrite anything:

   ```sh
   uv run --project apps/api python scripts/connect_drive_backup.py init \
     --owner YOUR_AUTH_USER_UUID \
     --client-json "/absolute/private/path/desktop-client.json" \
     --out-dir "/absolute/private/path/new-artha-backup-setup"
   ```

   Choose the intended Google account in the system browser. Nothing is deployed, enabled or uploaded by this command. A Google consent screen in **Testing** may issue a short-lived refresh token: review [Google's refresh-token expiry rules](https://developers.google.com/identity/protocols/oauth2#expiration) before relying on unattended backups.
3. Safeguard `recovery-private.pem`. It is an **unencrypted** recovery key, readable only by your OS user. Store two offline copies separately on encrypted media or in a trusted password manager, not alongside the backups. **Never upload it to Vercel, Drive, chat, or Git.** Losing it makes files encrypted for this key unreadable. Existing snapshots always need their original key, even after rotation.
4. In the **API** Vercel project's Production environment, import the six `ARTHA_BACKUP_…` settings from the local, mode-0600 `.env.vercel-backup` using Vercel's environment settings; mark secrets Sensitive where available. Never upload this file to Drive, Git or the frontend. Keep any existing server `CRON_SECRET`; if the API project has none, pass `--include-new-cron-secret` on the **initial** setup command to generate one as an additional server-only setting. Redeploy the API and sign in to Artha as the selected owner to **enable** backups. Without enrollment no snapshot is authorized.
5. Verify the first scheduled run with the in-app status and a new `.artha-drive` file in your private Drive. Test that your downloaded file and private key can be opened in the restore preview on an empty test account; **do not confirm a restore into your live account**. Treat backup as unverified until a real file has passed this check. Keep using the manual passphrase-encrypted download if Drive is not configured.

**Stop or rotate:** Disable backups in Artha to revoke the export capability. Revoking the application's access in your Google Account stops Drive uploads too. Preserve prior keys. If replacing credentials, run setup into a different private directory, update the API settings, redeploy and re-enable. Disabling does not delete existing files.
