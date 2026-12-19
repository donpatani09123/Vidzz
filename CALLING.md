# Live calling

Run `npm --prefix backend run build` and `npm --prefix backend start` from the repository root. Keep the root index.html and web/src files alongside the backend. Open http://localhost:4000 in two independent browser profiles. The old file preview redirects to this address.

For Next.js, start the backend and run `npm run dev:web`. Set NEXT_PUBLIC_CALL_ORIGIN to the backend origin when it is not the same host on port 4000. Both interfaces use /live and web/src/live.js. All participants must use the same backend instance.

## Local test accounts

- The development premium member is 9111111111. The creator is 9333333333. Use the code displayed by the development OTP screen. Keep the creator signed in and available, then use Celebrities on the member side.
- For a random call, sign in as two different members. Choose Voice Only and Find a friend on each. A single member should remain waiting until cancelled.
- A newly registered member is free. The server checks its own tier. Do not enable demo upgrades for production.
- The server keeps accounts, presence and calls in memory. Restarting it resets test state. Sign out and back in if a test session expires.

## Mobile

Android and iOS use their native sign-in and tabs with an embedded WebRTC client at /calls. Use Connect for random audio and Stars for direct calls. A creator must keep a calling tab open. Leaving the calling screen can end a call. Background, locked-screen and terminated-app delivery require native push and call lifecycle integration.

- Android defaults to localhost. For local testing use `adb reverse tcp:4000 tcp:4000`. For a hosted backend set the Gradle property VIBZZ_CALL_ORIGIN to its HTTPS origin without a trailing slash.
- iOS defaults to localhost for the simulator. The repository ships a Swift package. Include Calling.xcconfig in the hosting iOS app target with generated Info.plist, or copy its usage descriptions into Info.plist. Set the VibzzCallOrigin Info.plist key to the HTTPS origin for physical devices.
- Serve the API and Socket.IO behind HTTPS with WebSocket upgrades. The server binds to loopback by default. Use a reverse proxy or explicitly set HOST for a controlled deployment. Configure TURN_URLS, TURN_USERNAME and TURN_CREDENTIAL for your relay. Test a forced relay connection over separate networks. Local tests cannot prove relay availability.
- This is a development build. Replace demo OTP delivery, seeded accounts and in-memory subscription state before opening it to the public. Use a private JWT_SECRET.

## Regression checks

After building, run `npm --prefix backend test` and `node backend/src/tests/signaling.cjs`. The signaling test starts and closes an isolated backend and uses the installed web socket.io-client.

With Chrome, Playwright and a fresh local demo server, run `node backend/src/tests/live.cjs`. It uses three independent sessions, a synthetic microphone and generated camera frames. It checks incoming audio samples, remote picture changes, track cleanup, permissions and call states. Set MOBILE_TEST=1 to exercise the embedded page in Chrome or NEXT_TEST_URL=http://localhost:3000/ to use Next.js as caller. TEST_CONFIGURED_ICE=1 keeps the supplied ICE server settings. By default the test uses local host candidates. Restart the demo server between runs to reset call quotas.

Before release, repeat on real Android and iOS phones. Check earpiece and speaker routing, microphone privacy indicators, camera switching, headset changes, interruptions and loss of connectivity. Confirm both users can hear a different spoken phrase and see movement in each direction.
