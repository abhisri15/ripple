# Ripple

**Know which customers a release will affect before you ship it, tell them in their own words, and catch regressions the day it goes live.**

[Demo video (5 min)](https://youtu.be/eBKi3AWNvoo) · [Devpost](https://devpost.com/software/precedent-b5lc76) · Built for Codegeist 2026

![Ripple impact before release: 4 customers affected, each with a reason](docs/images/before-release.png)

Ripple is a Forge app for Jira, Jira Service Management and Customer Service Management (Codegeist 2026). It connects engineering releases (Jira versions) to customer support tickets and customer organizations, then helps both sides act:

- **Engineers and release managers** see who a release touches and why, before shipping.
- **Support agents** get a briefing, ready-to-approve customer notices, and live regression alerts.
- **Customers** hear "your fix is coming" and "it's live" without asking.

It runs entirely on Atlassian: UI Kit screens, Forge SQL storage, Forge LLM (Claude Haiku), Rovo, and the Teamwork Graph. No external servers, and no data leaves the platform.

## What it does

| Phase | What happens | Where you see it |
| --- | --- | --- |
| **Find** | For a release, Ripple combines 3 signals per customer: tickets **linked** to its changes, tickets it **finds by meaning** (keyword shortlist + LLM judge), and which customers **use the product** each change touches. Customers are grouped into *waiting for this*, *behaviour change* and *at risk*, with key accounts weighted higher. | **Ripple impact** page (Before release tab) in the engineering space sidebar, **Ripple** panel on each work item, Rovo |
| **Tell** | The LLM drafts one plain-English notice per customer (good news + heads-ups, never internal keys or risk) and a support briefing (each change in customer words, what to say, who to expect). A person edits and approves each notice; Ripple posts it as a public reply on the customer's tickets. | Ripple impact page, **Ripple** panel on tickets, Rovo |
| **Watch** | When the release is marked **Released** in Jira, Ripple starts a 7-day watch, drafts "it's live" notes for waiting customers, and judges every new ticket: is it caused by something we just shipped? Two customers (or one key account) with the same suspected cause opens a **"Possible regression"** bug in the engineering space, assigned to the change's owner (High priority for key accounts) and linked to the change and the tickets. Look-alike tickets that no change explains are grouped as an **emerging issue**. | Ripple impact page (After release tab), **Ripple** panel, the new bug, Rovo |
| **Close the loop** | When engineering resolves a regression bug Ripple raised, Ripple drafts an "it's fixed" note for every customer who reported it and tells their agents. | Notices on the Ripple impact page, internal notes on tickets |

| Regression caught after the release | Same alert once engineering closes the bug |
| --- | --- |
| ![Regression caught](docs/images/regression-caught.png) | ![Regression fixed](docs/images/regression-fixed.png) |

Inside a **service space** (like SUP) the same Ripple page becomes the **support home**: every release Ripple knows about, live ones first, with the briefing, the customers to expect, regression alerts, emerging issues and how many notices went out.

The **Ripple** Rovo agent answers "Which customers are affected by v4.2?", "What should I tell Kestrel Retail about v4.2?" and "Any problems since v4.2 went live?", and can **draft** a release's notices on request (never send). Its four actions are also exposed as **MCP tools** (`rovo:mcp`).

![The Ripple agent in Rovo answering "Any problems since v4.2 went live?"](docs/images/rovo.png)

## Architecture

```
Jira PAY space ──┐                                   ┌─> Ripple impact page (jira:projectPage)
CSM SUP space ───┤   Ripple Forge app                ├─> Ripple panel on work items (jira:issueContext)
Teamwork Graph ──┼─> indexer · impact engine ·       ├─> Ripple agent (rovo:agent) + MCP tools (rovo:mcp)
Jira events ─────┘   notice writer · watcher         └─> Ripple Lab (jira:adminPage)
                     Forge SQL (13 tables) · Forge LLM
```

| Folder | Contents |
| --- | --- |
| `src/indexing/` | Turns support tickets into searchable text in `ticket_index` (customer from the CSM Organization field) |
| `src/impact/` | `text-match.js` (BM25 + synonyms), `llm-judge.js`, `engine.js` (3 signals, groups, scores, live status) |
| `src/notices/` | `writer.js` (customer notices, briefing, it's-live and it's-fixed notes), `sender.js` (approve and send), `issue-briefing.js`, `support-home.js` |
| `src/watch/` | `release.js` (release detected, watch window), `regression.js` (judge new tickets, raise alerts), `clusters.js` (emerging issues), `resolution.js` (close the loop) |
| `src/customers/` | Products and key accounts per customer (signal 3 input) |
| `src/rovo/` | Rovo / MCP actions |
| `src/seed/` | Fictional demo data (Acme Payroll), the seeder and Reset demo |
| `src/setup/` | First-run demo setup: a queued job (Forge async events) that creates PAY/SUP, loads the demo data and indexes the tickets. Analysis and drafts wait for a click |
| `src/storage/` | Forge SQL migrations and queries |
| `src/frontend/` | UI Kit screens |
| `test/` | 28 offline end-to-end tests on fake Jira, SQL and LLM (`npm test`) |

## Judges: install and test (about 5 minutes, no commands)

1. Open the installation link from our [Devpost submission](https://devpost.com/software/precedent-b5lc76), choose your Jira site and click **Install**
   (you must be a site admin; the site needs Jira, Customer Service Management or Jira Service Management, and Rovo).
2. Wait about 2 minutes. Ripple creates the **PAY** and **SUP** demo spaces and fills them with fictional data by itself.
   Do not create spaces or click anything in the meantime. Progress: **Jira settings > Apps > Ripple Lab > Demo setup**
   (if that panel keeps spinning on the first visit, refresh the page).
3. When Demo setup says **Done**, follow "Then try it" below. The [demo video](https://youtu.be/eBKi3AWNvoo) shows the same steps.

If PAY or SUP already exists on your site as a different project, setup stops and says so instead of touching it.

## Run it yourself (about 45 minutes)

You need: an Atlassian account and [API token](https://id.atlassian.com/manage-profile/security/api-tokens), Node.js 24, and the Forge CLI.

```bash
npm install -g @forge/cli@latest
forge login                      # email + API token
forge site provision             # your own demo site with Jira, JSM, CSM and Rovo (90 days)

git clone https://github.com/abhisri15/ripple.git && cd ripple
npm install
forge register Ripple            # gives the app your own app id (don't commit this change)
forge deploy
forge install --demo-site        # choose Jira; approve the permissions (incl. creating the demo spaces)
```

**No manual setup needed.** About two minutes after install, Ripple prepares the demo by itself:
it creates the **PAY** ("Payroll Engine", company-managed Kanban) and **SUP** ("Acme Support",
Customer Service Management, or Jira Service Management on a site without it) spaces, loads the fictional demo data and
indexes the customer tickets. Analysing the release and drafting notices wait for you to click, so you see Ripple do it,
and nothing is ever sent to anyone automatically. Progress shows as a banner on
the Ripple page and under **Jira settings > Apps > Ripple Lab > Demo setup**. Ripple never changes existing
projects: if PAY or SUP is already taken by a different project, setup stops and explains why.
A project you deleted keeps its key while it sits in Jira's trash, so delete it permanently first.

Then try it:

1. **PAY > Ripple impact** (sidebar) > **Before release**: click **Analyze impact** (about 10 seconds), then **Draft notices with AI**. Edit a notice, click **Approve & send**, then **Yes, send**. The reply appears on the customer's SUP ticket.
2. **SUP > Ripple impact**: the support home (briefing, customers to expect). Open a SUP ticket and click **Ripple** on the right.
3. **Ask Rovo > change agent > Ripple** and try "Which customers are affected by v4.2?".
4. **Watch**: in PAY, open **Releases > v4.2** and click **Release**. The **After release** tab starts watching and shows "It's live" drafts. Then in **Ripple Lab > 2. Demo data** click **Simulate post-release tickets** (4 tickets: 2 regressions, 2 look-alikes). After about a minute, click **Refresh** on the After release tab: a "Possible regression" bug (PAY-6 on a fresh site) is linked to two customers, and the other two are grouped as an emerging issue.
5. **Close the loop**: move that bug to Done and click **Refresh**. The alert turns green as Fixed and "It's fixed" drafts appear. Ask Rovo "Any problems since v4.2 went live?".
6. **Ripple Lab > Reset demo** puts everything back to "before the release" to run it again.

If Ripple was installed before auto-setup existed, or setup failed (for example a key clash), open **Ripple Lab > Demo setup**
and click **Run demo setup** (or create the two spaces yourself and click **Load demo data**).

Expected result on fresh demo data: 4 customers affected (4 waiting, 4 behaviour change, 2 at risk, 2 key accounts). Kestrel Retail's SUP-3 and SUP-8 and Harbor Health's SUP-5 are found by meaning, and Orchid Hotels is not affected.

## Develop

```bash
npm test                         # offline end-to-end tests, no Atlassian site needed
forge lint
forge deploy -e <your-env>       # team members: forge environments create, then deploy to your own env
forge logs -e <your-env>
```

## Known limitations

- **Product usage** is kept in Ripple (Ripple Lab > Customers and products, or the seeder). CSM customer profiles aren't readable from Forge through the API yet.
- **Live status** uses Teamwork Graph deployments. With no deployment data, a release marked Released in Jira counts as live.
- Ripple reads up to 2,000 support tickets per site, and the LLM reviews the 6 best keyword candidates per change.
- Rovo needs a site with Rovo, such as a Forge demo site.
- After v4.2 is released, PAY-1 to PAY-3 disappear from the PAY board. That's Jira's default Kanban sub-filter, which hides work from released versions ([JRACLOUD-78611](https://jira.atlassian.com/browse/JRACLOUD-78611)). They're still under **Releases > v4.2**.

All demo data is fictional.

Made by Team Ripple (Abhikalp, Hemant and Laxman) for Codegeist 2026.
