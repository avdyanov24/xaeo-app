# User guide

A walk through Xaeo as an agency team member, using the seeded sample data: the agency Brightline Digital and its example client Northside Plumbing, Leeds. To follow along, seed the database and sign in with the user account from [Test accounts](../README.md#test-accounts).

## Sign in

Open `/login` and sign in. New workspaces start at `/signup`. A session lasts until you sign out, and your account page can sign out every other device.

![Log in](media/screenshots/login.png)

## Clients

The clients list shows each client with its latest result, how it changed since the previous scan and the next step. Northside Plumbing carries a "Sample" label because its numbers come from the seed data, not from a real customer.

![Clients](media/screenshots/clients.png)

## Client overview

The overview opens with one number: how many of the buyer-question answers name the client. For Northside that is 2 of 10, from 5 buyer questions asked of ChatGPT and Claude. Below it are the result for each engine, the competitors that are recommended instead, the sources the engines cite and the fix to do next.

![Client overview](media/screenshots/client-overview.png)

## Answers

The answers tab lists every answer, one row per question and engine, and shows whether the client was named, in what position and which pages were cited. Open an answer to read the full text. Filters narrow the list by engine and by result.

![Answers](media/screenshots/answers.png)

## Fixes

Each gap becomes a fix with its evidence, its impact and the number of missed answers it addresses. Change a fix's status as work progresses; the change is kept when you reload. The list can be downloaded as a CSV for a ticket system.

![Fixes](media/screenshots/fixes.png)

## Xo

Xo is the built-in assistant. Open it from the chat button at the bottom of the side bar, pick a suggestion or type a question about a client. Replies come from a scripted reply set that refers to the client's real fixes. When Xo drafts a change, it lands in the approvals queue and nothing is applied until a person approves it.

![Xo panel](media/screenshots/xo-panel.png)

## Reports

Open Reports on a client to prepare a progress or fix report. Reports carry the agency's name and logo and no Xaeo branding, so the agency can hand them to its client. Use "Print or save as PDF" to produce the file through the browser's print dialog.

![Report](media/screenshots/report.png)

## Administrator

An account with the admin role can open `/admin` to see every workspace and account, and to record an invitation for a workspace. Accounts without the role get a 403 from the admin routes.

![Administrator](media/screenshots/admin.png)

## Regenerating the images

The screenshots are produced from a temporary seeded database, so they always match the current interface. Set `CHROME_BIN` to a Chrome or Chromium executable and run `npm run docs:screenshots`.
