import Foundation
import EventKit

let mode: String
if CommandLine.arguments.contains("--status") { mode = "status" }
else if CommandLine.arguments.contains("--request") { mode = "request" }
else { mode = "events" }

let store = EKEventStore()
let status = EKEventStore.authorizationStatus(for: .event)

func statusName(_ s: EKAuthorizationStatus) -> String {
    switch s {
    case .notDetermined: return "notDetermined"
    case .restricted: return "restricted"
    case .denied: return "denied"
    case .authorized: return "authorized"
    case .fullAccess: return "fullAccess"
    case .writeOnly: return "writeOnly"
    @unknown default: return "unknown"
    }
}

func emit(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
       let text = String(data: data, encoding: .utf8) {
        print(text)
    }
}

if mode == "status" {
    emit(["ok": true, "status": statusName(status), "raw": status.rawValue])
    exit(0)
}

var granted = (status == .authorized || status == .fullAccess)

if mode == "request" {
    let sem = DispatchSemaphore(value: 0)
    if #available(macOS 14.0, *) {
        store.requestFullAccessToEvents { ok, _ in granted = ok; sem.signal() }
    } else {
        store.requestAccess(to: .event) { ok, _ in granted = ok; sem.signal() }
    }
    sem.wait()
    emit(["ok": granted, "status": statusName(EKEventStore.authorizationStatus(for: .event))])
    exit(granted ? 0 : 1)
}

if !granted {
    emit(["ok": false, "error": "unauthorized", "status": statusName(status)])
    exit(2)
}

let cal = Calendar.current
let start = cal.startOfDay(for: Date())
let end = cal.date(byAdding: .day, value: 3, to: start) ?? start
let predicate = store.predicateForEvents(withStart: start, end: end, calendars: nil)
let events = store.events(matching: predicate).sorted { $0.startDate < $1.startDate }

let iso = ISO8601DateFormatter()
iso.timeZone = .current
var list: [[String: Any]] = []
for event in events {
    list.append([
        "id": event.eventIdentifier ?? UUID().uuidString,
        "title": event.title ?? "(无标题)",
        "start": iso.string(from: event.startDate),
        "end": iso.string(from: event.endDate),
        "allDay": event.isAllDay,
        "calendar": event.calendar?.title ?? "",
        "location": event.location ?? ""
    ])
}

emit(["ok": true, "status": statusName(EKEventStore.authorizationStatus(for: .event)), "events": list])
