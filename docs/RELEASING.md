# Publishing the project website

Keep Pages disabled while the repository is private. Changing the repository
from private to public is the owner's decision. This change only adds the static
site and workflow; it does not enable Pages or publish anything.

Before publication:

- Review the entire working tree and all Git history for private identifiers,
  internal hosts, addresses, credentials, personal data and unrelated branding.
  Use the owner's identifier pattern with `git grep -niE "$IDENTIFIER_PATTERN"`
  and `git rev-list --all | while IFS= read -r commit; do git grep -niE "$IDENTIFIER_PATTERN" "$commit"; done`.
  Both must produce zero matches. Set the pattern locally; never commit private
  identifiers into a checklist or command example. Review binary images too.
- Run the syntax checks, `sh test/smoke.sh` and `sh test/mutations.sh` on Node 22.
- Start the app with synthetic data (set `PIXEL_PARTY_BOARD_PORT=8766`) and confirm `/api/state` returns
  HTTP 200. Preview both site languages and verify their local assets resolve.
- Review the three screenshots (synthetic demo data only, no real window names or
  paths). Retake them following [SCREENSHOTS.md](SCREENSHOTS.md) if the UI changed.
- Confirm the site has no scripts, analytics, web fonts or third-party resources.
- Review the MIT license, README, roadmap and installation instructions.

Once the owner has made the repository public:

1. Open Settings → Pages → Source and select **GitHub Actions**.
2. Run **Deploy site to GitHub Pages** from the Actions tab using `main`.
   A push to `main` changing `site/**` or `.github/workflows/pages.yml` also runs it.
3. Check the deployment and open <https://duedue.github.io/pixel-party-board/>.
4. Check <https://duedue.github.io/pixel-party-board/zh-TW/>, the language switch,
   stylesheet, icons and screenshots.

For local static preview, use the README's Website preview instructions.
The static site is separate from the local dashboard server; runtime data must
never be copied into `site/`.
