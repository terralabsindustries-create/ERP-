# Carbon explainer video: continue from Phase 4

Paste everything below the line into a NEW Claude Code session opened in `/Users/macbookpro/Terra/ERP/Terra Erp`.

---

I'm continuing a product explainer video for **Carbon Print Flow Engine** (app.carbonprintflow.com), a print-shop management platform. Audience: print-shop owners and managers. Goal: show how Carbon saves time and money and make them want a demo. Offer: "2–3 months free, pay only if you like it".

The Higgsfield MCP is now connected in this session (`higgsfield: https://mcp.higgsfield.ai/mcp`). Use it. If its tools are missing, tell me and stop. Do not invent voices or credit numbers.

## Rules
- Work in phases and STOP at every ⏸ for my approval.
- Never invent features that aren't in the code. Keep every claim truthful.
- Ask me if anything is unclear instead of guessing.
- UI scenes use REAL screenshots only, never AI-generated UI.
- Never touch the real database. The production Atlas DB is in `backend/.env`. Only use the local demo DB `carbon_demo`.
- Never use `pkill -f "node src/server.js"`: it would kill my own dev server. Stop processes by port only (`lsof -ti tcp:PORT -sTCP:LISTEN | xargs kill`).

## Where we are
- **Phases 1–3 are done and approved.**
- Project folder: `/Users/macbookpro/Terra/ERP/Terra Erp/video/`
  - `assets/screens/`: 1920×1080 PNG screens and 3 MP4 clips
  - `assets/sample-artwork/`
  - `scripts/`: Playwright capture and seed scripts, `_lib.mjs` shared helper
  - `.demo-run/`: working directory for the demo backend
- **Phase 4 (voice and AI shots) is next.** Phase 5 (Remotion build) and Phase 6 (render) are not started. There is no Remotion project in `video/` yet.
  - An unrelated empty template exists in `demo-video/`. Leave it alone.
  - Create the new Remotion project in `video/`: TypeScript, 1920×1080, 30fps.

## Brand (from code)
- **Fonts:** Sora 500/600/700 (headings), Inter 400/500/600 (body), JetBrains Mono 500/600 (numbers and codes). The woff2 files are in `client/node_modules/@fontsource/*/files/`.
- **Colours:** Paper `#fbf7f0`, Card `#ffffff`, Ink `#1f1609`, Ink-2 `#5b4b36`, Brand `#704a00`, Amber `#f5a000`, Cream `#f7dca6` (wordmark on dark), Night `#17110a`.
- **Phase colours:** cyan `#0a87bb`, magenta `#c0157a`, yellow `#e2a200`, green `#13855c`.
- **Logos:** `client/public/brand/carbon-logo.png` (640×580), `carbon-mark.png` (512×512), `carbon-social.png`.

## APPROVED script (about 210 words, roughly 88s). One voice clip per scene.
1. **Hook:** Jobs lost in a pile of slips. Orders running late. A customer on the phone asking, "where's my job?"
2. **Intro:** Meet Carbon, the print flow engine that runs your shop, from the first enquiry to the final delivery.
3. **Board:** Every job lives on one live board. Drag it from pre-press to press to dispatch, and spot what's due before it's late.
4. **Estimator:** Price any job in minutes. Carbon lays out your press sheet, works out paper, plates, press time and finishing, and shows price breaks for different quantities.
5. **Design charge:** Design work gets billed too. Add a design charge to your estimate, quote or invoice, and track every designer hour on a timer.
6. **Proofing:** Send artwork for sign-off, and record the customer's approval before anything goes to press. No more guessing who said yes.
7. **Reminders:** Send GST invoices on WhatsApp. Then set your reminders once, how many days after the due date and how often, and let Carbon follow up on overdue payments automatically.
8. **Profit and stock:** See what each job really cost against what you billed, with stock levels that tell you when to reorder.
9. **Result:** Counter jobs and rush orders stay on track too. Less chasing. Fewer mistakes. You, in control of every job and every rupee.
10. **CTA:** Try Carbon free for two to three months. Pay only if you love it. Start at app.carbonprintflow.com.

(Scene 0 is a 2s logo intro with no voice.)

## Storyboard (approved)
- **S1 Hook:** Higgsfield cinematic shot. Busy print shop, worried owner, ringing phone, papers piled up. No screens, no readable text. On-screen text: "Where's my job?"
- **S2 Intro:** `01-dashboard.png`, slow push-in on the KPI tiles.
- **S3 Board:** `clip-board-drag.mp4`, then `02b-board-wide.png`.
- **S4 Estimator:** `clip-estimator-edit.mp4`, `03-estimator.png` (press-sheet layout), `11-estimator-design-charge.png` (price breaks).
- **S5 Design charge:** `11b-estimator-design-charge-filled.png`, `19b-quotation-design-charge.png`, `14-design-time.png`.
- **S6 Proofing:** `04-proofing.png`, `04b-proof-detail.png`.
- **S7 Reminders:** `clip-invoice-menu.mp4` (shows Send on WhatsApp), `12-reminders-settings.png`, `06-payment-reminders.png`.
- **S8 Profit and stock:** `07-costs.png`, `08b-inventory-reorder.png`.
- **S9 Result:** second Higgsfield shot (relaxed owner at a tidy workstation, press running behind), with cutaways to `09-counter-jobs.png` and `10-rush-orders.png`.
- **S10 CTA:** end card on Night. "2–3 months free. Pay only if you love it." plus `app.carbonprintflow.com`.

## Honesty notes for captions and voiceover
- WhatsApp sending needs the shop's own WhatsApp Business number connected. For the reminder screenshots I set the demo DB to a fake "connected" state (placeholder IDs, nothing was ever sent). The video describes features only, never delivered messages.
- Design time does not automatically become an invoice line. Don't claim it does.
- One earlier wording fix: don't say a quote "becomes a job". The real options are Convert to sales order and Convert to invoice.

## Your task now: Phase 4 (Higgsfield MCP)
1. List the available voices and show me **3 options** (male and female, professional English). **Wait for my pick.**
2. Show the **credit estimate** before generating anything. My notes say the account had 0 credits in November, so check the balance first. Tell me if it's too low. Do not generate anything that can't be afforded.
3. Generate the voiceover as ONE clip PER SCENE, saved to `video/assets/voice/scene-01.mp3` … `scene-10.mp3`.
4. Generate the 2 cinematic AI shots at 16:9 (S1 and S9) to `video/assets/ai/` (for example `scene-01.mp4` and `scene-09.mp4`).
5. ⏸ Let me listen and approve.

After approval, **Phase 5**:
- Build the Remotion project in `video/`. Time each scene to its real voice-clip length.
- Product scenes use the real screenshots in a clean frame, with smooth zoom and pan, an animated cursor, highlight boxes, callout labels and kinetic feature titles.
- Use the brand colours and fonts, with a 2s logo intro and an end card with the CTA and URL.
- Add word-timed captions (transcribe the voice clips locally with `whisper-cli`, which is at `/opt/homebrew/bin/whisper-cli`) in a clean bottom style.
- Music from `video/assets/music/`: I'll add the file. If it's missing, leave a placeholder. Duck it about 20 dB under the voice.
- Modern SaaS style (Linear or Stripe), smooth transitions, no cheesy effects.
- Open Remotion Studio and wait for my feedback.

**Phase 6** (render):
- `out/carbon-explainer-16x9.mp4`: H.264, 1080p, about -14 LUFS.
- `out/carbon-explainer-9x16.mp4`: 1080×1920, re-laid out for Reels and Shorts, not just cropped.
- `out/carbon-teaser.mp4`: 15 seconds.
- Finish with a short summary of the files and credits spent.

## Local demo stack (only needed if screens must be re-captured)
Check first whether it's still running: `lsof -ti tcp:4101` and `lsof -ti tcp:5174`. If not, start it:
```
# backend (demo DB, port 4101, own cwd so it loads no real credentials)
cd "/Users/macbookpro/Terra/ERP/Terra Erp/video/.demo-run" && MONGODB_URI=mongodb://127.0.0.1:27017/carbon_demo PORT=4101 NODE_ENV=development JWT_SECRET=demo-local-secret FRONTEND_URL=http://localhost:5174 node ../../backend/src/server.js
# frontend (port 5174)
cd "/Users/macbookpro/Terra/ERP/Terra Erp/client" && VITE_API_URL=http://localhost:4101/api npx vite --port 5174 --strictPort
```
Demo login: `demo@carbon.test` / `Passw0rd!`. Capture scripts: `video/scripts/capture-screens.mjs`, `capture-unique.mjs`, `capture-design-charge.mjs`, `record-clips.mjs`.

Start by confirming the Higgsfield tools are available, then do step 1.
