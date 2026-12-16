import JMWClientSupport
import MapKit
import SwiftUI
import TrailsAPI

typealias Trail = TrailsAPI.Components.Schemas.TrailView
typealias TrailDetail = TrailsAPI.Components.Schemas.TrailDetail
typealias RidePass = TrailsAPI.Components.Schemas.RidePass
typealias TrailPass = TrailsAPI.Components.Schemas.TrailPassView

/// Trails (docs/trails-model.md): marked on the web from a stretch of one ride, found on every ride
/// that covers the whole trail either way. The phone reads only.
let trailColor = Color("Series3")

/// Where the trails list is pushed from (the rides toolbar).
struct TrailsRoute: Hashable {}

/// A trail to open, from the list or a ride's trails card.
struct TrailLink: Hashable {
    let id: String
    let name: String
}

/// A ride to open from a trail's passes.
struct TrailRideLink: Hashable {
    let id: String
    let title: String
}

/// Why a trails read came back empty-handed: a phone paired before trails lacks `trails:read`.
enum TrailsRead<Value> {
    case ok(Value)
    case needsRepair
}

struct NeedsRepairNote: View {
    var body: some View {
        Text("This iPhone was paired before trails existed. To see them, pair it again: \"Pair a phone\" on the web's Settings → Devices, then Unpair this iPhone here and scan the new code. Revoke the old token there after.")
            .font(.footnote).foregroundStyle(.secondary)
    }
}

/// The posted ski-slope rating: green circle, blue square, black diamond, two black diamonds.
struct DifficultyMark: View {
    let difficulty: String?
    var size: CGFloat = 11

    var body: some View {
        switch difficulty {
        case "green": Circle().fill(Color.green).frame(width: size, height: size)
        case "blue": Rectangle().fill(Color.blue).frame(width: size * 0.9, height: size * 0.9)
        case "black": diamond
        case "double_black": HStack(spacing: 1) { diamond; diamond }
        default: EmptyView()
        }
    }

    private var diamond: some View {
        Rectangle().fill(Color.primary).frame(width: size * 0.72, height: size * 0.72).rotationEffect(.degrees(45))
            .frame(width: size, height: size)
    }
}

enum TrailFormat {
    static func direction(_ raw: String) -> String { raw == "forward" ? "as marked" : "reversed" }
    static func arrow(_ raw: String) -> String { raw == "forward" ? "→" : "←" }
}

// MARK: - List

struct TrailsView: View {
    @Environment(\.api) private var api
    @State private var loader = Loader<TrailsRead<[Trail]>>()

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 22) {
                if let failure = loader.failure { StatusBanner(failure: failure, loadedAt: loader.loadedAt) }
                switch loader.value {
                case .ok(let trails) where trails.isEmpty:
                    Card { Text("No trails yet. Mark one on a ride's page on the web: scrub to where it starts and ends, and name it.").foregroundStyle(.secondary) }
                case .ok(let trails):
                    ForEach(groups(trails), id: \.0) { system, items in
                        VStack(alignment: .leading, spacing: 8) {
                            SectionTitle(system ?? "No system", trailing: "\(items.count)").padding(.horizontal, 16)
                            Card(padding: EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0)) {
                                ForEach(Array(items.enumerated()), id: \.element.id) { i, t in
                                    NavigationLink(value: TrailLink(id: t.id, name: t.name)) { TrailRow(trail: t) }
                                        .buttonStyle(.plain)
                                    if i < items.count - 1 { Divider().padding(.leading, 16) }
                                }
                            }
                        }
                    }
                case .needsRepair:
                    Card { NeedsRepairNote() }
                case nil:
                    if loader.failure == nil { Card { VStack(spacing: 14) { ForEach(0..<3, id: \.self) { _ in SkeletonBlock(height: 34) } } } }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .pageContent()
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle("Trails")
        .navigationDestination(for: TrailLink.self) { TrailDetailView(link: $0) }
        .refreshable { await load() }
        .task { await load() }
    }

    /// By system (the park), named systems first in name order, then the unlabelled ones.
    private func groups(_ trails: [Trail]) -> [(String?, [Trail])] {
        let bySystem = Dictionary(grouping: trails) { $0.system }
        return bySystem.keys.sorted { a, b in
            switch (a, b) {
            case let (a?, b?): a.localizedCaseInsensitiveCompare(b) == .orderedAscending
            case (nil, _): false
            case (_, nil): true
            }
        }.map { ($0, bySystem[$0]!.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }) }
    }

    private func load() async {
        guard let api else { return }
        await loader.load {
            switch try await api.trails.getApiTrails(.init()) {
            case let .ok(r): return .ok(try r.body.json.items)
            case .unauthorized: return .needsRepair
            case let .badRequest(r): throw UnexpectedStatus(code: 400, body: "\(r)")
            case let .notFound(r): throw UnexpectedStatus(code: 404, body: "\(r)")
            case let .undocumented(code, _): throw UnexpectedStatus(code: code, body: "")
            }
        }
    }
}

struct UnexpectedStatus: Error, LocalizedError {
    let code: Int
    let body: String
    var errorDescription: String? { "The server answered \(code)." }
}

private struct TrailRow: View {
    let trail: Trail

    var body: some View {
        let h = trail.history
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            DifficultyMark(difficulty: trail.difficulty?.rawValue).frame(width: 22)
            VStack(alignment: .leading, spacing: 3) {
                Text(trail.name).font(.body.weight(.semibold))
                Text([
                    "\(Format.oneDecimal(Format.miles(fromMeters: trail.lengthMeters))) mi",
                    h.passes == 0 ? "not ridden since marked" : "\(h.passes)×",
                    h.lastRiddenOn.map { "last \(Format.monthDay($0))" },
                ].compactMap { $0 }.joined(separator: " · "))
                .font(.footnote).foregroundStyle(.secondary)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 3) {
                if let f = h.forward { Text("→ \(Format.clock(f.best.movingSeconds))") }
                if let r = h.reverse { Text("← \(Format.clock(r.best.movingSeconds))") }
            }
            .font(.footnote).monospacedDigit().foregroundStyle(.secondary)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .contentShape(.rect)
    }
}

// MARK: - Detail

struct TrailDetailView: View {
    let link: TrailLink
    @Environment(\.api) private var api
    @State private var loader = Loader<TrailsRead<TrailDetail>>()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if let failure = loader.failure { StatusBanner(failure: failure, loadedAt: loader.loadedAt) }
                switch loader.value {
                case .ok(let t):
                    let line = zip(t.line.lat, t.line.lon).map { CLLocationCoordinate2D(latitude: $0, longitude: $1) }
                    if line.count > 1 {
                        TrailLineMap(line: line)
                            .frame(height: 240)
                            .clipShape(.rect(cornerRadius: 26))
                    }
                    header(t)
                    HistoryCard(trail: t)
                    if !t.passes.isEmpty { PassesCard(passes: t.passes, trailName: t.name) }
                    if let note = t.note {
                        VStack(alignment: .leading, spacing: 8) {
                            SectionTitle("Note").padding(.horizontal, 16)
                            Card { Text(note) }
                        }
                    }
                case .needsRepair:
                    Card { NeedsRepairNote() }
                case nil:
                    if loader.failure == nil {
                        SkeletonBlock(height: 240)
                        Card { VStack(spacing: 14) { ForEach(0..<3, id: \.self) { _ in SkeletonBlock(height: 34) } } }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .pageContent()
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(currentName)
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: TrailRideLink.self) { RideDetailView(id: $0.id, title: $0.title) }
        .refreshable { await load() }
        .task { await load() }
    }

    private var currentName: String {
        if case let .ok(t) = loader.value { return t.name }
        return link.name
    }

    private func header(_ t: TrailDetail) -> some View {
        HStack(spacing: 8) {
            DifficultyMark(difficulty: t.difficulty?.rawValue, size: 14)
            Text([t.system, "\(Format.oneDecimal(Format.miles(fromMeters: t.lengthMeters))) mi"].compactMap { $0 }.joined(separator: " · "))
                .font(.subheadline).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 16)
    }

    private func load() async {
        guard let api else { return }
        await loader.load {
            switch try await api.trails.getApiTrailsId(.init(path: .init(id: link.id))) {
            case let .ok(r): return .ok(try r.body.json)
            case .unauthorized: return .needsRepair
            case let .notFound(r): throw UnexpectedStatus(code: 404, body: "\(r)")
            case let .badRequest(r): throw UnexpectedStatus(code: 400, body: "\(r)")
            case let .undocumented(code, _): throw UnexpectedStatus(code: code, body: "")
            }
        }
    }
}

/// The trail's line: the marked ride's stretch, a white start dot and a trail-colored end dot.
struct TrailLineMap: View {
    let line: [CLLocationCoordinate2D]

    var body: some View {
        Map(initialPosition: .rect(boundingRect(line))) {
            MapPolyline(coordinates: line).stroke(trailColor, lineWidth: 4)
            if let start = line.first {
                Annotation("Start", coordinate: start) { Circle().fill(.white).frame(width: 9, height: 9).overlay(Circle().stroke(.black.opacity(0.3))) }
                    .annotationTitles(.hidden)
            }
            if let end = line.last {
                Annotation("End", coordinate: end) { Circle().fill(trailColor).frame(width: 9, height: 9) }
                    .annotationTitles(.hidden)
            }
        }
        .mapStyle(.standard(elevation: .flat, pointsOfInterest: .excludingAll))
        .mapControlVisibility(.hidden)
    }
}

/// How often, how recently, and the best and latest each way. Directions never mix.
private struct HistoryCard: View {
    let trail: TrailDetail

    var body: some View {
        let h = trail.history
        Card {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    stat("\(h.passes)×", h.rides == 1 ? "on 1 ride" : "on \(h.rides) rides")
                    stat(h.lastRiddenOn.map(Format.monthDay) ?? "—", h.firstRiddenOn.map { "last · first \(Format.monthDay($0))" } ?? "last")
                    stat("\(h.jumps)", h.jumps == 1 ? "jump" : "jumps")
                }
                if h.passes == 0 {
                    Text("Not found on any ride yet, the marking one included: it counts only when a ride covers the whole trail.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if let f = h.forward { direction("→ as marked", f.passes, f.best.movingSeconds, f.best.rideLocalDate, f.latest.movingSeconds, f.latest.rideLocalDate) }
                if let r = h.reverse { direction("← reversed", r.passes, r.best.movingSeconds, r.best.rideLocalDate, r.latest.movingSeconds, r.latest.rideLocalDate) }
                Text("Moving time (the timer running). Counted only when a ride covers the whole trail.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func stat(_ value: String, _ unit: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value).font(.trend).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
            Text(unit).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func direction(_ label: String, _ passes: Int, _ best: Double, _ bestOn: String, _ latest: Double, _ latestOn: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("\(label) · \(passes)×").font(.footnote.weight(.semibold))
            HStack {
                Text("best \(Format.clock(best))").monospacedDigit()
                Text(Format.monthDay(bestOn)).foregroundStyle(.secondary)
                Spacer()
                Text("latest \(Format.clock(latest))").monospacedDigit()
                Text(Format.monthDay(latestOn)).foregroundStyle(.secondary)
            }
            .font(.subheadline)
        }
    }
}

/// Every pass, newest first; a tap opens the ride.
private struct PassesCard: View {
    let passes: [TrailPass]
    let trailName: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionTitle("Every time", trailing: "\(passes.count)").padding(.horizontal, 16)
            Card(padding: EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0)) {
                ForEach(Array(passes.enumerated()), id: \.element.id) { i, p in
                    NavigationLink(value: TrailRideLink(id: p.rideId, title: Format.day(p.rideLocalDate))) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(Format.day(p.rideLocalDate))
                            Text(TrailFormat.arrow(p.direction.rawValue)).foregroundStyle(.secondary)
                            Spacer()
                            if p.jumps > 0 { Text("\(p.jumps) jumps").font(.footnote).foregroundStyle(.secondary) }
                            Text(Format.clock(p.movingSeconds)).font(.body.weight(.semibold)).monospacedDigit()
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    if i < passes.count - 1 { Divider().padding(.leading, 16) }
                }
            }
        }
    }
}
