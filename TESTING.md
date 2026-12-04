# GoFind: notes for testing

Hosted app: **https://agent-6b120293b0aba8e--project-deployment-300a2a.netlify.app/#/**

The first visit after a quiet period can take a few seconds while the server starts.

## Test accounts

Sign in with the AUI ID or the email. All three accounts use the same test password, which is given in the Canvas submission notes. It is not stored in the code.

| Role | AUI ID | Email |
|---|---|---|
| Student | `110001` | `test.student@aui.ma` |
| Student | `110002` | `test.student2@aui.ma` |
| Staff | `900001` | `test.staff@aui.ma` |

These are test accounts, not real AUI accounts. Real AUI emails and passwords will not work.

## Things to try

### 1. Report a lost item (student 110001)
1. Sign in as `110001` and choose **Report a lost item**.
2. Sample input: item name `Black backpack`, category *Backpack*, colour *Black*, description `Jansport backpack with my notebooks inside`, distinguishing details `blue sticker, red keychain`, area *Library*, date *today*.
3. Submit. You get a report code such as `GF-L-1001`. The report appears in **My Reports** with the status *Submitted*.

### 2. Report a found item (student 110002)
1. In a second (private) browser window, sign in as `110002` and choose **Report a found item**.
2. Sample input: `Black backpack`, *Backpack*, *Black*, description `Black backpack found under a table`, details `blue sticker on the front`, area *Library*, exact spot `Reading room`, where it is now *Handed to the Lost & Found desk*. You can also attach a photo (JPG, PNG or WebP, up to 5 MB).

### 3. Staff desk (staff 900001)
1. Sign in as `900001`. New reports show up live and are marked as new.
2. Search for a report by its code (e.g. `GF-L-1001`) and open it.
3. Check **Possible matches**: the found backpack is suggested for the lost one.
4. Change the status to *Under Review* or *Possible Match Found* and add a note for the student. Internal notes stay private to staff.
5. Back in the student window, the student gets a notification, and **My Reports** shows the new status and the staff note.

### 4. AI assistant (any student)
Open **Assistant** and try:
- `I lost my black backpack`. It asks one question at a time (where, colour, distinguishing marks, when), then checks the found reports. It calls any match a *possible* match, never a confirmed one, and offers to submit the report.
- `I found airpods pro in the cafeteria near the window`. It asks when, and where the item is now.
- `What is the status of GF-L-1001?`. It only answers about your own reports. Ask as the other student and it refuses.

### 5. Checks that should fail with a clear message
- Description shorter than 10 characters, or a date in the future, on the report form.
- Signing in with a non-AUI email (e.g. `someone@gmail.com`).
- A student opening the staff desk (`#/staff`).
- Five wrong passwords in a row: sign-in is paused for 15 minutes for that account on that network.

## Automated tests

```bash
npm install
npm test            # 27 unit tests (input checks, match scoring, assistant text parsing)
npm run test:api    # 18 API tests / assistant evals against a running server (see README)
```
