---
title: Maintenance
description: Track recurring service by elapsed days, print hours, or print count.
---

Create a maintenance task once and assign it to printers. Each assigned printer has its own service cycle.

## Define and enroll

1. Open **Maintenance → Add task**.
2. Give the task a name and one interval: days, print hours, or print count. A task has exactly one.
3. Choose a warning threshold and the printers to enroll.
4. Set where each printer starts. Each ticked printer has a field in the task's unit: **days**, **hours**, or **prints** since the last service. The **All ticked** row is the default. Fill a printer's own field when its usage differs. A blank field follows **All ticked**. When you edit a task, printers already on it show **Assigned**, and one you untick shows **Removed on save**. Use **Select all** and **None** for long lists.
5. Save the task. Existing templates can also be added from a printer's maintenance card using **Add tasks**.

Seeded tasks are editable templates. Choose intervals based on the printer and operating conditions. Editing a shared task changes the definition for every enrolled printer.

## Read due state

The default warning threshold is 80%. **Due soon** warns before the interval is reached. **Overdue** means the interval has been reached.

Hours use recorded printer activity and print durations. A `≥` indicator means actual hours can be higher because OpenFarm could not track some time. Failed prints, cancelled prints, and observed printer-started prints can also contribute to wear.

Overdue maintenance currently **warns only**; it does not block automatic dispatch. Pause or otherwise manage work before physically servicing a printer.

## Record service

After you complete the service, choose **Mark done**. Add a note if necessary. A service date cannot be in the future or before the current cycle began. OpenFarm records the signed-in user as the person who did the service.

Use **Set usage** on a printer's row to record its usage since the last service, in the task's unit, for example when you move maintenance over from another system. OpenFarm keeps the history if you later remove the task or printer.

The page has views for tasks needing attention, all tasks, task definitions, and history. Recording completed service requires different permissions from managing or removing task definitions.
