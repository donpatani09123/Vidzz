# Vibzz public website

The Worker serves the website and mediates all access to profiles and the WebRTC signaling lobby. This deployment is separate from the standalone Node application and native clients.

## Supabase activation

1. Use a dedicated Supabase project. Apply both SQL files under `supabase/migrations` in order. The worker access migration uses a project-specific SHA-256 digest of a random 32-byte worker credential encoded as lowercase hex. Generate a new credential and use its digest for another installation. Row-level policies permit the site Worker to read and insert profiles and read and update the lobby. Keep the Data API available for the public schema.
2. In Supabase Authentication URL Configuration set the Site URL and allow the exact return URL `https://vibzz-connect.slateflask128.chatgpt.site/`. The web client uses the authorization code flow with PKCE and returns to the same browser tab.
3. Create a Google OAuth web client with the Vibzz origin and the exact Supabase callback shown in the Google provider settings (normally https://PROJECT_REF.supabase.co/auth/v1/callback). Configure its client ID and secret inside Supabase. Check audience, branding and publishing status for external users. See [Google login](https://supabase.com/docs/guides/auth/social-login/auth-google).
4. For [SMS login](https://supabase.com/docs/guides/auth/phone-login) configure Phone with an authorized SMS provider and six-digit codes. Restrict delivery to approved destinations and set rate and spend limits. Verify the sender and any applicable SMS template registration with the provider. Sending real messages may cost money. Use provider test numbers in a non-production environment only.
5. In the website environment set SUPABASE_URL to the project URL (https://PROJECT_REF.supabase.co without a trailing slash), SUPABASE_PUBLISHABLE_KEY to its sb_publishable_ key and VIBZZ_WORKER_TOKEN to the private 64-character worker credential used to generate that digest. Mark the secret as sensitive. Only the URL and publishable key are returned to browsers. Never put service credentials in the frontend, source tree, browser console or chat.
6. Set ENABLE_GOOGLE and ENABLE_SMS to auto to read active providers from Supabase on the login screen and on sign-in. Only enable a provider in Supabase after configuring valid credentials. Use false to disable either method or true to pin a verified provider. Republish after changing environment variables. Changes in the Supabase provider dashboard take effect on the next login page load in auto mode. Verify the public login with a real account, returning profile, logout, then member and creator calls on two devices.

## Cutover and access

- With none of the Supabase variables or provider flags present, the existing D1 guest preview stays available. Partial credentials cause the service to fail closed. With all three Supabase variables set, PostgreSQL is the only active store. There is no automatic fallback on an outage.
- With both providers disabled, named guests can use the preview. By default, enabling either provider disables new guest sessions. The public demo uses ENABLE_GUEST_PREVIEW=true to retain the existing guest option. Guests and verified users have separate directories and can only call within their own group. Schedule the switch outside active calls. Existing calls are transient and are not copied between stores. The D1 profiles table was empty during preparation. Recheck before cutover. If accounts exist, map verified identities to Supabase auth.users before importing profiles. Preserve D1 for rollback.
- A verified user selects Member, Creator or Organizer at first sign-in. Existing profiles retain their original role. Premium and staff privileges come only from administrator-controlled app_metadata.premium (boolean) and app_metadata.role (ADMIN or SUPPORT). Guest preview calls stay limited to guest creators.
- The Worker checks the Supabase user and recent sign-in method before issuing a Vibzz session. Sessions expire after 15 minutes of inactivity. The existing shared lobby caps concurrent sessions at 120. STUN and WebRTC handle media. No TURN relay or payment provider was added.

## Testing

Run npm ci, then npm test with Node 24. The build bundles the official Supabase Auth client into the Worker. Tests use a temporary PostgreSQL database through PGlite, simulated provider responses and SQLite for the guest preview. They never send SMS messages.
