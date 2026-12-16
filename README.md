# All-Agenda Review Dashboard

Circle-, district-, division-, sub-division- and section-wise review of Energy Department agendas
(SBPDCL and NBPDCL), built on the common Location Master IDs.

- `master_updates/` – rows added to the Location Master (Lookup, Substation, Section, TRW) on 25 Nov 2026.

## Location Tagger (Apps Script)

`apps-script/LocationTagger.gs` goes into the **DistrictWiseReviewSheet-CMDLeveDashboard** spreadsheet
(Extensions › Apps Script › paste › Save, then reload the sheet). It adds a **Location Master** menu:

1. **Add new master rows from GitHub** – appends the rows in `master_updates/` to Lookup, Substation and Section.
   Rows whose key or ID is already in the tab are skipped, so it is safe to run again.
2. **Tag all dashboard sheets now** – for every tab listed in `SOURCES`, writes a companion tab
   `IDs – <tab>` in that dashboard's own spreadsheet: source row, names as written, Master IDs, and a status.
   The dashboard's data tab itself is not changed. Names that could not be matched are listed in the
   master's **Tagging Gaps** tab; a run summary goes to **Tagging Log**.
3. **Tag automatically every morning** – daily at about 10:15 IST.

The Google account that runs it needs edit access to each dashboard spreadsheet in `SOURCES`.


## HR Sync (Apps Script) - officer names in the Location Master

`apps-script/HRSync.gs` goes into the **DistrictWiseReviewSheet-CMDLeveDashboard** spreadsheet next to `LocationTagger.gs`
(Extensions › Apps Script › + › Script › name it HRSync › paste › Save). Run **installHRSync** once and allow access.

- Every day at about 09:30 IST (before the dashboard updater) it reads Posts / Employees SBPDCL and NBPDCL from the
  HR sheet and writes ESE (Circle tab), EEE (Division), AEE (Subdivision) and JEE (Section): name, Employee ID,
  official mobile, posted since and post status. Merged / closed units are left alone; the HR sheet is never changed.
- Each Master unit's HR post is kept in the **HR Link** tab (made automatically from names and Employee IDs; any row can be corrected by hand).
- What changed and what could not be matched is written to **HR Sync Log**. Menu **HR Sync › Update officers from HR now** runs it at any time.

## All-Agenda Review (meeting dashboard) - runs without Claude

1. `apps-script/review-updater/Updater.gs` (Apps Script, runs as the sheet owner at ~10:15 and ~11:45 IST) reads the dashboard
   sheets, DM feedback, the pending-issues file and the newest news clippings, and saves them in one commit to
   `build/data_in/` and `docs/news/` (needs script property `GITHUB_TOKEN`).
2. `.github/workflows/update-review.yml` runs on that commit: `build/build_from_inputs.sh` builds `docs/review.json`.
3. `apps-script/review-web-app/Code.gs` serves `docs/index.html` with its figures as a web app.

Revenue is ranked against the monthly collection target (tab `Monthly_Targets` of the revenue sheet; `build/static/revenue_targets.json`
is the copy used if the updater has not read that tab).

`build/` also keeps `fetch.py`/`update.sh` (service-account route) and `RUNBOOK.md` (manual route), not needed for the above.
