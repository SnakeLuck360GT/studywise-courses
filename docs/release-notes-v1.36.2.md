## What's fixed in questions

- **Spot the wrong word always shows the answer.** With words like `0.5`, `imm[10]` or `p(x)`, the app couldn't find its own wrong word: it showed no answer, and marked you wrong even when you tapped the right one. Now the word you tapped is outlined, and the right answer is written underneath.
- **Sort questions come in a mixed order.** The things to sort used to come group by group or taking turns, which gave the answer away. They're now mixed, and differently each time.
- **No more stray highlighted backgrounds.** Text like `x == 1 and y == 2` was drawn as a highlight.
- **MongoDB's `$gte` and `$or` aren't drawn as maths any more.**
- **Code, bold and maths show properly** in spot the wrong word, sort, match and fill in the blank, and `<u>` underlines instead of showing as text.

## Syncing between your devices

Opening Studywise on a device you hadn't used for a while, such as an old browser tab, could put its old copy of your courses over newer work. Exam dates, finished topics and notes could go missing everywhere.

- **An old copy no longer wins.** A device that's been away counts as only as up to date as its last sync, so its changes can't replace newer ones. Our server checks this too, which also protects you from devices still on an older version.
- **It catches up before doing anything by itself.** Updating weeks and adding new tests from the marketplace now wait until the device has synced.
- **Working offline is safer.** Changing the same thing twice while offline no longer counts as having seen what your other devices did.
- **No more second copies of your own tests and worksheets** coming back from the marketplace.

If you change the same thing on two devices before they sync, one version is kept: normally the one from the device that synced most recently.

## Download

Mac: if you have 1.8.3 or later, Studywise offers this update by itself. Otherwise, download `Studywise-Courses.dmg`, open it and drag Studywise Courses to Applications.

Windows: if you have 1.8.3 or later, Studywise offers this update by itself. It downloads in the background and installs when you restart. Otherwise, download `Studywise-Courses-Setup.exe` and run it. If Windows warns you, click More info, then Run anyway.

Arch Linux: build it with the PKGBUILD in `packaging/arch`.

There's no phone app update in this release. On your phone, use the website: https://studywise.davidxie.dev

Your courses, decks and progress stay. The app isn't signed.
