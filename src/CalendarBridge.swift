import Foundation
import EventKit

let args = CommandLine.arguments
let outPath = args.count > 1 ? args[1] : "/tmp/rgs-calendar.json"
let days = args.count > 2 ? (Int(args[2]) ?? 7) : 7
if args.count > 3 && args[1] == "--complete" {
    let reminderId = args[2]
    let out = args[3]
    let s = EKEventStore()
    let sem = DispatchSemaphore(value: 0)
    var granted = false
    if #available(macOS 14.0, *) {
        s.requestFullAccessToReminders { ok, _ in granted = ok; sem.signal() }
    } else {
        s.requestAccess(to: .reminder) { ok, _ in granted = ok; sem.signal() }
    }
    sem.wait()
    var payload: [String: Any] = ["ok": false]
    if !granted {
        payload = ["ok": false, "error": "unauthorized"]
    } else if let item = s.calendarItem(withIdentifier: reminderId) as? EKReminder {
        item.isCompleted = true
        do {
            try s.save(item, commit: true)
            payload = ["ok": true]
        } catch {
            payload = ["ok": false, "error": error.localizedDescription]
        }
    } else {
        payload = ["ok": false, "error": "not-found"]
    }
    if let data = try? JSONSerialization.data(withJSONObject: payload) {
        try? data.write(to: URL(fileURLWithPath: out))
    }
    exit(0)
}

let store = EKEventStore()
let group = DispatchGroup()
var eventsGranted = false
var remindersGranted = false

group.enter()
if #available(macOS 14.0, *) {
    store.requestFullAccessToEvents { ok, _ in eventsGranted = ok; group.leave() }
} else {
    store.requestAccess(to: .event) { ok, _ in eventsGranted = ok; group.leave() }
}
group.enter()
if #available(macOS 14.0, *) {
    store.requestFullAccessToReminders { ok, _ in remindersGranted = ok; group.leave() }
} else {
    store.requestAccess(to: .reminder) { ok, _ in remindersGranted = ok; group.leave() }
}
group.wait()

let cal = Calendar.current
let now = Date()
let start = cal.startOfDay(for: now)
let end = cal.date(byAdding: .day, value: days, to: start) ?? now
let iso = ISO8601DateFormatter()
iso.timeZone = .current

var events: [[String: Any]] = []
if eventsGranted {
    let pred = store.predicateForEvents(withStart: start, end: end, calendars: nil)
    for e in store.events(matching: pred).sorted(by: { $0.startDate < $1.startDate }) {
        events.append([
            "id": e.eventIdentifier ?? UUID().uuidString,
            "title": e.title ?? "(无标题)",
            "start": iso.string(from: e.startDate),
            "end": iso.string(from: e.endDate),
            "allDay": e.isAllDay,
            "calendar": e.calendar?.title ?? "",
            "location": e.location ?? ""
        ])
    }
}

var reminders: [[String: Any]] = []
if remindersGranted {
    let pred = store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: end, calendars: nil)
    let sem = DispatchSemaphore(value: 0)
    store.fetchReminders(matching: pred) { list in
        for r in list ?? [] {
            var due = ""
            var hasTime = false
            if let comps = r.dueDateComponents, let d = cal.date(from: comps) {
                due = iso.string(from: d)
                hasTime = comps.hour != nil
            }
            reminders.append([
                "id": r.calendarItemIdentifier,
                "title": r.title ?? "(无标题)",
                "due": due,
                "hasTime": hasTime,
                "calendar": r.calendar?.title ?? ""
            ])
        }
        sem.signal()
    }
    sem.wait()
}

let payload: [String: Any] = [
    "ok": eventsGranted || remindersGranted,
    "eventsGranted": eventsGranted,
    "remindersGranted": remindersGranted,
    "events": events,
    "reminders": reminders,
    "updatedAt": iso.string(from: Date()),
    "calendarCount": store.calendars(for: .event).count,
    "reminderCalendarCount": store.calendars(for: .reminder).count,
    "windowDays": days
]
if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
    try? data.write(to: URL(fileURLWithPath: outPath))
}
exit(0)
