# Checkpoint — Project Overview

> Working name: **checkpoint** (to be revised)
> Status: Pre-build / design. Target pilot: **Sunday, 20 December 2026**.

## 1. What this is

Checkpoint is a web app (PWA) for checking ministers in and out of service in the **Security NextGen** department (security in charge of the children's church), and for producing accountability reports from that data. If it works well, it may scale to other departments.

## 2. The problem

Today, at every service (Thursday, Sunday, events), attendance is recorded on pre-printed paper forms at the security checkpoint. This is:

- **Manual and slow** at the desk.
- **Error-prone and inconsistent** (illegible signatures, missed sign-outs, miscounted tags).
- **Expensive to report on.** One person must re-enter every form into Excel, analyse it, and write a report. The reports are late and may contain mistakes.

Reports leaders need include: ministers who never returned tags, most consistent ministers, ministers who didn't sign out, and similar follow-up lists.

## 3. Current process (as-is)

1. A minister arrives and goes to the Security NextGen checkpoint.
2. They state their sub-department: **Lieutenants**, **Captains**, or **Sergeants**.
3. They sign against their name on the pre-printed form for that sub-department, with arrival time, whether they took a tag, and how many tags. A minister may serve several roles at once (e.g. Captains Registration + Captains Teacher + Lieutenants Welfare), and may belong to more than one sub-department.
4. After service, they return to the checkpoint, return the tag(s), and sign out. The desk confirms the tag return and records the check-out time.
5. One person later enters all records in Excel, analyses them, and shares a report with leaders.

Each sub-department has roles such as Registration, Welfare, and Teachers.

## 4. Goals

1. **Fast, low-error check-in and check-out** at the desk, with no paper.
2. **Accountability:** know exactly who didn't sign out and who still holds a tag, and be able to follow up with them.
3. **Instant reporting** that replaces the Excel workflow.
4. **Care for people:** keep all history so team leaders can spot who needs help (irregular attendance, repeated tag issues), not to punish.
5. **Protect data.** Strict role-based access; least data collected.

## 5. Non-goals (v1)

- Accounts or self-service for ministers.
- Tracking individual tag identity or type (only the **count** of tags taken matters).
- Other departments (the data model leaves room, the UI does not cover it).
- Notifications, payments, scheduling or rostering.

## 6. Scale and environment

- About **150-200 ministers** serve every service.
- About **3 desk devices** in use at once (phones and laptops).
- Connectivity at church may be unreliable; the app must not lose check-ins when the connection drops.
- Desk operated by a chosen group of ministers.

## 7. Users and access

| Role | Purpose | Access |
|---|---|---|
| Desk operator | Runs check-in/out at the checkpoint | Roster (name, sub-departments, roles) and the open service only. No history, no reports, no phone numbers |
| Sub-department leader | Leads Lieutenants, Captains, or Sergeants | Attendance, follow-ups, and stats for **their own** sub-department |
| Team leader | Leads Security NextGen | Everything in the department, including reports, follow-ups, roster management, service open/close |
| Admin | Team leader and the project owner | Account and role management, audit log |

Ministers have no access in v1.

## 8. Key features (MVP)

1. **Roster** imported from the team leader's master list (name, phone number, village). Usual sub-departments and roles are not in that list, so they are learned automatically from each minister's check-ins.
2. **Services:** create and open a service (Thursday / Sunday / Event), record an **initial tag count**, and close the service.
3. **Check-in:** find the minister, choose sub-department and role(s) (multi-select), enter tags taken. Time is automatic.
4. **Check-out:** find the minister among those currently in, confirm tags returned (all / partial / none).
5. **Close service:** anyone still checked in is flagged **no sign-out**; anyone with tags unreturned is flagged **tag outstanding**. A follow-up item is created for each.
6. **Tag count reconciliation:** the desk can record a physical tag count at any time T. If it deviates too much from the expected count, the app raises a warning.
7. **Follow-up queue:** status (open → contacted → resolved), notes, who handled it; leaders see phone numbers here to make contact.
8. **Reports:** outstanding tags, no sign-outs, attendance consistency per minister and per sub-department, history of repeat issues.

## 9. Pilot plan

- Build in about one week; test on real phones with a mock service before Sunday 20 December.
- **Run paper forms in parallel** during the pilot. Compare digital against paper afterward.
- Retire paper only after 2-3 clean services.

## 10. Success criteria

- Check-in takes a few seconds per minister; no queue at 3 devices.
- No lost check-ins during the pilot, even with connection drops.
- Leaders can open "who has an outstanding tag / didn't sign out" immediately after the service closes.
- The Excel re-entry step is no longer needed.

## 11. Open questions

- The real list of roles under each sub-department (the system starts with placeholders: Registration, Welfare, Teacher).
- The master list's RESIDENCE column: what does it hold, and is it needed? (Today only the village in ADDRESS is imported; DOB, SEX and RESIDENCE are deliberately left out.)
- Retention: how long attendance history and phone numbers are kept, and who approves deletion.
- Whether ministers must be told, or must consent, that attendance and phone numbers are stored and used for follow-up.
