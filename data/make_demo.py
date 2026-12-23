"""Writes the demo files for Tasklane, a fictional team task app. Every row is invented for the demo."""

import csv
import random
from datetime import date, timedelta
from pathlib import Path

T = {
 "Sync loses changes|bug": """Tasks I edit on my phone never sync to the web version.
Sync is broken again, half of my checklist changes were lost.
Two of us edited the same task and the sync silently dropped my changes.
Offline edits disappear once the app reconnects and syncs.
Sync takes ten minutes, so my team works from old task lists.
My changes were lost after the sync failed with no error message.
The desktop app shows tasks that I deleted on mobile yesterday. Sync is unreliable.
Since the 4.2 update, sync gets stuck at 90 percent.
Lost a full afternoon of edits because sync failed in the background.
Sync conflict overwrote the project plan my colleague had updated.
Offline mode is useless when the sync throws away what I typed on the train.
Comments sync fine but due date changes never sync across devices.
Sync keeps failing on hotel wifi and I only find out hours later.
Had to retype the checklist because sync reverted it.""",
 "Too many notifications|complaint": """I get forty notification emails a day for tiny comment changes.
Notifications are out of control, every status change pings the whole team.
Push notifications arrive three hours late.
Turning off email notifications does nothing, they keep coming.
Too many notifications, my team has started to ignore all of them.
Notification settings reset themselves every week.
I was mentioned in a comment and got no notification at all.
The same notification shows up on email, phone and desktop.
Notifications for tasks I am not even assigned to are really annoying.
The notification sound plays during meetings even on mute.
Muted a project but the notifications still arrive.
Reminder notifications come after the deadline has passed.""",
 "Slow board loading|bug": """The board takes twelve seconds to load with 300 cards.
Loading a large board freezes my browser tab.
Boards got really slow since the last release.
Scrolling a big board lags so much that I use the list view.
Dragging a card on the board stutters and drops it in the wrong column.
Our main board is so slow to load that standup starts late.
The board view hangs when I open it on my tablet.
Loading the board on mobile data takes forever.
Switching between boards is painfully slow every morning.
The board crashes when I filter by label with many cards.
Board loading spinner stays for a minute and then shows a blank page.""",
 "Billing charged wrongly|complaint": """We were double charged for the annual plan this month.
The invoice shows eight seats but we only have five.
Cancelled the plan and still got charged on my card.
Billing charged us for users we removed in September.
The invoice has no tax number so our finance team rejects it.
Billing page fails with an error when I update the card.
I was charged in dollars although the invoice says euros.
Still waiting for a refund after the wrong invoice in October.
Downgraded our plan and billing still charged the old price.""",
 "Login and sign-in fails|bug": """Login fails with an unknown error on Safari.
The app logs me out every morning and asks for a new password.
Password reset link expires before the email even arrives.
Single sign-on login loops back to the same page.
Cannot login after changing my password on another device.
The login code never arrives by SMS.
Two factor login locked me out while travelling.
Login button does nothing on the Android app.""",
 "Search misses results|complaint": """Search never finds tasks by their description, only the title.
Searching for an exact task name gives zero results.
Search results ignore archived projects with no warning.
Search is useless in large workspaces, results are in random order.
Typing one wrong letter means search returns nothing.
Search does not look inside attachments or comments.
I can't find old tasks because search only covers the last 90 days.""",
 "Calendar integration|request": """Please add a two-way Google Calendar integration.
We need Outlook calendar sync so deadlines show up next to meetings.
It would be great to see task due dates in my Google Calendar.
Please add calendar integration, I copy every deadline by hand.
Would love to have an option to drag tasks onto a calendar.
Can you add an iCal feed so due dates appear in any calendar?
We need a calendar view for the whole team, not only per project.
I want to be able to block time in my calendar straight from a task.
Please support Google Calendar, it is the only thing keeping us on another tool.
Need a calendar integration before we can roll this out to sales.""",
 "Export reports|request": """Please add PDF export for the weekly status report.
We need to export time reports to Excel for our client.
It would be helpful to schedule a report export every Friday.
Please let us export a filtered task list as CSV.
Can you add an export of comments, our auditor asks for them?
Need a report export with our company logo.
I want to export the burndown chart to PowerPoint.
Please allow exporting reports for more than one project at once.
Would like to have an API to export report data into our warehouse.""",
 "Recurring tasks|request": """Please add recurring tasks that repeat on weekdays only.
We need recurring checklists for monthly closing.
It would be nice to have recurring tasks that skip public holidays.
Please let users repeat a task every second Tuesday.
I want to be able to copy subtasks when a recurring task repeats.
Need recurring tasks with a different assignee each time.
Would love to have recurring tasks pause while someone is on leave.""",
 "Dark mode|request": """Please add dark mode.
Any plans for dark mode? My eyes hurt at night.
Dark mode please, every other app has it.
Still waiting for dark mode, please add it soon.
I want dark mode on mobile and desktop.""",
}
PRAISE = """The new timeline is excellent, planning takes half the time.
Setup was easy and my whole team was working within an hour.
Love the keyboard shortcuts, they make daily planning fast.
Support answered within ten minutes and solved it.
Clean design, and the checklist templates saved us hours.
Great tool for small teams, we moved from spreadsheets and never looked back.
Really intuitive, even my least technical colleague enjoys it.
The mobile widget is fantastic for quick notes.
Sharing a project with clients is smooth.
Best task app we have tried this year.
The onboarding checklist was helpful and short.
Comments and mentions keep our remote team together, love it.
Assigning work in bulk is a great time saver.
Excellent value for a five person team.""".splitlines()
QUESTIONS = ["How do I transfer a project to another owner?", "Is there a limit on guests in the free plan?", "Can I restore a task I deleted last week?", "What happens to our data when we cancel?"]
SOURCES = ["App review", "Support ticket", "Sales call", "In-app form"]
RELEASE = date(2026, 11, 23)


def main() -> None:
    rng = random.Random(11)
    rows, labels = [], []
    customers = [f"C{n:03}" for n in range(101, 176)]

    def add(text: str, theme: str, kind: str, customer: str | None = None, when: date | None = None) -> None:
        recent = theme in ("Slow board loading", "Sync loses changes")
        start = RELEASE - timedelta(days=10 if recent and rng.random() < 0.8 else 62)
        when = when or start + timedelta(days=rng.randrange((date(2026, 12, 20) - start).days))
        rating = {"bug": rng.choice([1, 1, 2, 2]), "complaint": rng.choice([1, 2, 2, 3]), "request": rng.choice([3, 3, 4]), "praise": rng.choice([4, 5, 5]), "question": ""}[kind]
        rows.append([f"T-{len(rows) + 1001}", customer or rng.choice(customers), when.isoformat(), rng.choice(SOURCES) if kind != "praise" else "App review", rating, text])
        labels.append([text, theme])

    for key, block in T.items():
        theme, kind = key.split("|")
        for line in block.splitlines():
            add(line, theme, kind, "C107" if theme == "Dark mode" else None)  # one loud customer
    for line in PRAISE:
        add(line, "", "praise")
    for line in QUESTIONS:
        add(line, "", "question")
    # Rows that cleaning has to deal with.
    add("Sync failed again, please call me on +91 98765 43210 or write to meera.k@example.com.", "Sync loses changes", "bug")
    add("My name is Arjun Mehta and billing charged my card 4111 1111 1111 1111 twice.", "Billing charged wrongly", "complaint")
    add("Great job breaking the board again, love waiting a minute for it to load.", "Slow board loading", "bug")
    add("La aplicación es muy lento para cargar el tablero, por favor ayuda.", "Slow board loading", "bug")
    dup = rows[0]
    rows.append([f"T-{len(rows) + 1001}", dup[1], dup[2], dup[3], dup[4], dup[5].upper()])
    for junk in ("ok", "https://free-prizes.example.com", "aaaaaaa", "", "Click here to win free crypto today"):
        rows.append([f"T-{len(rows) + 1001}", rng.choice(customers), "2026-12-01", "App review", 3, junk])
    here = Path(__file__).parent
    with open(here / "tasklane_feedback.csv", "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["ticket_id", "customer_id", "created", "channel", "stars", "message"], *rows])
    with open(here / "tasklane_theme_labels.csv", "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["message", "theme"], *[r for r in labels if r[1]]])
    usage = [("Calendar", "adoption", 0.41), ("Calendar", "weekly_users", 3900), ("Dark mode", "adoption", 0.03), ("Dark mode", "weekly_users", 280),
             ("Board", "adoption", 0.88), ("Board", "drop_off", 0.34), ("Board", "tickets", 212), ("Sync", "drop_off", 0.29), ("Sync", "tickets", 305),
             ("Billing", "tickets", 96), ("Billing", "drop_off", 0.12), ("Export", "adoption", 0.22), ("Search", "adoption", 0.67), ("Search", "drop_off", 0.18),
             ("Guest invites", "drop_off", 0.47), ("Guest invites", "tickets", 9), ("Notifications", "adoption", 0.94), ("Notifications", "tickets", 131)]
    with open(here / "tasklane_usage.csv", "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows([["feature", "metric", "value", "period"], *[(a, b, c, "2026-12") for a, b, c in usage]])
    print(len(rows), "feedback rows,", len([r for r in labels if r[1]]), "with a theme label")


if __name__ == "__main__":
    main()
