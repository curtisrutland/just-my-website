import Charts
import JMWClientSupport
import MapKit
import RidesAPI
import SwiftUI
import TrailsAPI

/// One ride (docs/ios-design-handoff.md §5.4): the route, the facts, where the heart rate was, and
/// the ride over time. Sections for channels the device didn't record are absent, not empty.
struct RideDetailView: View {
    /// The ride to load, and the title to show until it arrives.
    let id: String
    let placeholderTitle: String
    @Environment(\.api) private var api
    @State private var loader = Loader<RideDetail>()
    @State private var replaying = false
    /// The jump picked in the list or on the map; Replay opens at it.
    @State private var selectedJump: Int?
    @State private var replayStart: Double = 0
    /// The trails this ride covered (docs/trails-model.md), and the pass picked to show on the map.
    @State private var passes = Loader<TrailsRead<[RidePass]>>()
    @State private var selectedPass: String?

    init(summary: RideSummary) {
        self.init(id: summary.id, title: summary.title)
    }

    /// From anywhere that knows only the ride's id (the stats footnotes).
    init(id: String, title: String) {
        self.id = id
        self.placeholderTitle = title
    }

    var body: some View {
        ScrollViewReader { scroller in
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    if let failure = loader.failure {
                        StatusBanner(failure: failure, loadedAt: loader.loadedAt)
                    }
                    if let ride = loader.value {
                        let track = RideTrack(ride)
                        if let track, track.hasRoute {
                            RouteMap(route: track.route, highlight: highlight(track), jumps: ride.jumps, selectedJump: selectedJump) { i in
                                selectedJump = i
                                withAnimation { scroller.scrollTo("jump-\(i)", anchor: .center) }
                            }
                            .frame(height: 240)
                            .clipShape(.rect(cornerRadius: 26))
                            .overlay(alignment: .bottomTrailing) {
                                Button { replayStart = 0; replaying = true } label: { Label("Replay", systemImage: "play.fill") }
                                    .buttonStyle(.glass)
                                    .padding(12)
                            }
                            .id("map")
                        }
                        SummaryCard(ride: ride, indoor: !(track?.hasRoute ?? false))
                        if track?.hasRoute ?? false {
                            RideTrailsSection(read: passes.value, selected: selectedPass) { id in
                                selectedPass = selectedPass == id ? nil : id
                                if selectedPass != nil { withAnimation { scroller.scrollTo("map", anchor: .top) } }
                            }
                        }
                        if let zones = HRZones(seconds: ride.timeInHrZone?.value1.timeInHrZone, boundaries: ride.timeInHrZone?.value1.hrZoneHighBoundary) {
                            ZonesSection(zones: zones)
                        }
                        if !ride.jumps.isEmpty {
                            JumpsSection(jumps: ride.jumps, selected: selectedJump, canReplay: track?.hasRoute ?? false) { i in
                                selectedJump = i
                                withAnimation { scroller.scrollTo("map", anchor: .top) }
                            } replay: { t in
                                replayStart = t
                                replaying = true
                            }
                        }
                        if let track {
                            OverTheRide(track: track, canReplay: track.hasRoute) { replayStart = 0; replaying = true }
                        }
                        if let note = ride.note {
                            VStack(alignment: .leading, spacing: 8) {
                                SectionTitle("Note").padding(.horizontal, 16)
                                Card { Text(note) }
                            }
                        }
                    } else if loader.failure == nil {
                        SkeletonBlock(height: 240)
                        Card { VStack(spacing: 14) { ForEach(0..<3, id: \.self) { _ in SkeletonBlock(height: 34) } } }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
                .pageContent()
            }
        }
        .background(Color(.systemGroupedBackground))
        .navigationDestination(for: TrailLink.self) { TrailDetailView(link: $0) }
        .navigationTitle(loader.value?.title ?? placeholderTitle)
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
        .fullScreenCover(isPresented: $replaying) {
            if let ride = loader.value, let track = RideTrack(ride) {
                ReplayView(title: ride.title, track: track, startAt: replayStart)
            }
        }
    }

    private func load() async {
        guard let api else { return }
        async let ride: Void = loader.load { try await api.rides.getApiRidesId(.init(path: .init(id: id), query: .init(streams: ._1))).ok.body.json }
        async let trails: Void = passes.load {
            switch try await api.trails.getApiTrailsPasses(.init(query: .init(rideId: id))) {
            case let .ok(r): return .ok(try r.body.json.items)
            case .unauthorized: return .needsRepair
            case let .badRequest(r): throw UnexpectedStatus(code: 400, body: "\(r)")
            case let .notFound(r): throw UnexpectedStatus(code: 404, body: "\(r)")
            case let .undocumented(code, _): throw UnexpectedStatus(code: code, body: "")
            }
        }
        _ = await (ride, trails)
    }

    /// The selected pass's stretch of this ride's own line.
    private func highlight(_ track: RideTrack) -> [CLLocationCoordinate2D] {
        guard let selectedPass, case let .ok(items) = passes.value,
              let pass = items.first(where: { $0.id == selectedPass }) else { return [] }
        return track.t.indices.compactMap { i in
            track.t[i] >= pass.startSeconds && track.t[i] <= pass.endSeconds ? track.coordinates[i] : nil
        }
    }
}

/// The trails this ride covered whole, in ride order. A tap shows the pass on the map; the
/// chevron opens the trail. Absent when the ride has no GPS.
private struct RideTrailsSection: View {
    let read: TrailsRead<[RidePass]>?
    let selected: String?
    let select: (String) -> Void

    var body: some View {
        switch read {
        case .ok(let items) where !items.isEmpty:
            VStack(alignment: .leading, spacing: 8) {
                SectionTitle("Trails", trailing: items.count == 1 ? "1 trail" : "\(items.count) passes").padding(.horizontal, 16)
                Card(padding: EdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 8)) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { i, p in
                        row(p)
                        if i < items.count - 1 { Divider() }
                    }
                }
            }
        case .needsRepair:
            VStack(alignment: .leading, spacing: 8) {
                SectionTitle("Trails").padding(.horizontal, 16)
                Card { NeedsRepairNote() }
            }
        default:
            EmptyView()
        }
    }

    private func row(_ p: RidePass) -> some View {
        let isSel = p.id == selected
        return HStack(alignment: .firstTextBaseline, spacing: 10) {
            DifficultyMark(difficulty: p.trail.difficulty?.rawValue).frame(width: 22)
            VStack(alignment: .leading, spacing: 3) {
                Text(p.trail.name).font(.body.weight(.semibold))
                Text([TrailFormat.direction(p.direction.rawValue), "at \(Format.clock(p.startSeconds))",
                      p.jumps > 0 ? "\(p.jumps) \(p.jumps == 1 ? "jump" : "jumps")" : nil]
                    .compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Spacer()
            Text(Format.clock(p.movingSeconds)).font(.body.weight(.semibold)).monospacedDigit()
            NavigationLink(value: TrailLink(id: p.trail.id, name: p.trail.name)) {
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                    .frame(width: 28, height: 28)
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 9)
        .padding(.horizontal, 8)
        .background(isSel ? trailColor.opacity(0.15) : .clear, in: .rect(cornerRadius: 10))
        .contentShape(.rect)
        .onTapGesture { select(p.id) }
    }
}

/// The whole route, muted map, Accent line, white start dot and Accent end dot. Jumps (#162) are
/// orange dots, doubtful ones hollow grey; the selected one gets a ring, and a tap selects one.
struct RouteMap: View {
    let route: [CLLocationCoordinate2D]
    /// A stretch to draw over the route (a trail pass), in the trail color.
    var highlight: [CLLocationCoordinate2D] = []
    var jumps: [RideJump] = []
    var selectedJump: Int? = nil
    var onSelectJump: ((Int) -> Void)? = nil

    var body: some View {
        Map(initialPosition: .rect(boundingRect(route))) {
            MapPolyline(coordinates: route).stroke(Color.accentColor, lineWidth: 3)
            if highlight.count > 1 {
                MapPolyline(coordinates: highlight).stroke(trailColor, style: StrokeStyle(lineWidth: 6, lineCap: .round, lineJoin: .round))
            }
            // Doubtful first so the real ones draw on top; the selection last of all.
            ForEach(jumpOrder, id: \.self) { i in
                if let c = jumps[i].coordinate {
                    Annotation("Jump \(i + 1)", coordinate: c) {
                        JumpDot(doubtful: jumps[i].doubtful, selected: i == selectedJump)
                            .onTapGesture { onSelectJump?(i) }
                    }
                    .annotationTitles(.hidden)
                }
            }
            if let start = route.first {
                Annotation("Start", coordinate: start) { Circle().fill(.white).frame(width: 9, height: 9).overlay(Circle().stroke(.black.opacity(0.3))) }
                    .annotationTitles(.hidden)
            }
            if let end = route.last {
                Annotation("End", coordinate: end) { Circle().fill(Color.accentColor).frame(width: 9, height: 9) }
                    .annotationTitles(.hidden)
            }
        }
        .mapStyle(.standard(elevation: .flat, pointsOfInterest: .excludingAll))
        .mapControlVisibility(.hidden)
    }
}

extension RouteMap {
    fileprivate var jumpOrder: [Int] {
        jumps.indices.sorted { a, b in
            let ka = (a == selectedJump ? 2 : 0) + (jumps[a].doubtful ? 0 : 1)
            let kb = (b == selectedJump ? 2 : 0) + (jumps[b].doubtful ? 0 : 1)
            return ka == kb ? a < b : ka < kb
        }
    }
}

/// The jump color: orange, apart from the Accent track (the web's --series-2).
let jumpColor = Color(red: 0.851, green: 0.349, blue: 0.149)

private struct JumpDot: View {
    let doubtful: Bool
    let selected: Bool

    var body: some View {
        ZStack {
            if selected {
                Circle().fill(jumpColor.opacity(0.2)).frame(width: 26, height: 26)
                Circle().stroke(doubtful ? Color(.label) : jumpColor, lineWidth: 2.5).frame(width: 26, height: 26)
            }
            if doubtful {
                Circle().fill(Color(.systemBackground)).frame(width: 8, height: 8).overlay(Circle().stroke(Color(.systemGray), lineWidth: 1.5))
            } else {
                Circle().fill(jumpColor).frame(width: 10, height: 10).overlay(Circle().stroke(.white.opacity(0.8), lineWidth: 1))
            }
        }
        .frame(width: 30, height: 30)
        .contentShape(.circle)
    }
}

/// The ride's jumps (#162): the count with doubtful ones apart (the Edge counts rollers too), the
/// best real jump, and the list. A tap selects a jump (and shows it on the map); the selected one
/// can open Replay at that moment.
private struct JumpsSection: View {
    let jumps: [RideJump]
    let selected: Int?
    let canReplay: Bool
    let select: (Int) -> Void
    let replay: (Double) -> Void

    private var best: Int? {
        jumps.indices.filter { !jumps[$0].doubtful && jumps[$0].distanceMeters != nil }
            .max { jumps[$0].distanceMeters! < jumps[$1].distanceMeters! }
    }

    private func feet(_ m: Double?) -> String? { m.map { "\(Format.oneDecimal(Format.feet(fromMeters: $0))) ft" } }
    private func air(_ s: Double?) -> String? { s.map { String(format: "%.3f s air", $0) } }

    var body: some View {
        let real = jumps.filter { !$0.doubtful }.count
        let doubtful = jumps.count - real
        VStack(alignment: .leading, spacing: 8) {
            SectionTitle("Jumps", trailing: "\(real) \(real == 1 ? "jump" : "jumps")" + (doubtful > 0 ? " · +\(doubtful) doubtful" : ""))
                .padding(.horizontal, 16)
            Card {
                VStack(alignment: .leading, spacing: 0) {
                    if let b = best {
                        let j = jumps[b]
                        Text("Best: " + [feet(j.distanceMeters), air(j.hangTimeSeconds), j.score.map { "score \(Format.whole($0))" }]
                            .compactMap { $0 }.joined(separator: " · ") + " at \(Format.clock(j.offsetSeconds))")
                            .font(.footnote).foregroundStyle(jumpColor)
                            .padding(.bottom, 10)
                            .onTapGesture { select(b) }
                    }
                    ForEach(jumps.indices, id: \.self) { i in
                        row(i)
                            .id("jump-\(i)")
                        if i < jumps.count - 1 { Divider() }
                    }
                    if doubtful > 0 {
                        Text("Doubtful: under 0.34 s of air or 5 mph. The Edge counts rollers as jumps; these stay out of the count and the best.")
                            .font(.caption).foregroundStyle(.secondary)
                            .padding(.top, 10)
                    }
                }
            }
        }
    }

    private func row(_ i: Int) -> some View {
        let j = jumps[i]
        let isSel = i == selected
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(i + 1)").font(.footnote).foregroundStyle(.secondary).frame(width: 22, alignment: .leading)
                Text([feet(j.distanceMeters), air(j.hangTimeSeconds)].compactMap { $0 }.joined(separator: " · "))
                    .font(.body.weight(j.doubtful ? .regular : .semibold))
                    .foregroundStyle(j.doubtful ? .secondary : .primary)
                Spacer()
                if j.doubtful {
                    Text("ROLLER?").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .overlay(Capsule().stroke(Color(.separator)))
                }
            }
            HStack {
                Text([Format.clock(j.offsetSeconds), j.score.map { "score \(Format.whole($0))" },
                      j.speedMps.map { "\(Format.oneDecimal(Format.mph(fromMps: $0))) mph" }].compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(.secondary)
                Spacer()
                if isSel && canReplay {
                    Button("Replay from here ›") { replay(j.offsetSeconds) }.font(.footnote)
                }
            }
            .padding(.leading, 22)
        }
        .monospacedDigit()
        .padding(.vertical, 9)
        .padding(.horizontal, 8)
        .background(isSel ? Color.accentColor.opacity(0.12) : .clear, in: .rect(cornerRadius: 10))
        .contentShape(.rect)
        .onTapGesture { select(i) }
    }
}

/// The route's bounds, padded so the line doesn't touch the edges.
func boundingRect(_ route: [CLLocationCoordinate2D]) -> MKMapRect {
    var rect = MKMapRect.null
    for c in route {
        let p = MKMapPoint(c)
        rect = rect.union(MKMapRect(x: p.x, y: p.y, width: 0, height: 0))
    }
    let pad = max(rect.width, rect.height) * 0.15 + 200
    return rect.insetBy(dx: -pad, dy: -pad)
}

private struct SummaryCard: View {
    let ride: RideDetail
    let indoor: Bool

    private struct Tile: Identifiable {
        let label: String
        let value: String
        let unit: String
        var sub: String? = nil
        var id: String { label }
    }

    private var tiles: [Tile] {
        var t: [Tile] = []
        let elapsedDiffers = ride.elapsedSeconds - ride.movingSeconds > 30
        t.append(Tile(label: "Moving time", value: Format.clock(ride.movingSeconds), unit: "",
                      sub: elapsedDiffers ? "elapsed \(Format.clock(ride.elapsedSeconds))" : nil))
        if let d = measured(ride.distanceMeters) {
            t.append(Tile(label: "Distance", value: Format.oneDecimal(Format.miles(fromMeters: d)), unit: "mi"))
        }
        if !indoor, let a = ride.totalAscentMeters {
            t.append(Tile(label: "Ascent", value: Format.whole(Format.feet(fromMeters: a)), unit: "ft",
                          sub: ride.totalDescentMeters.map { "\(Format.whole(Format.feet(fromMeters: $0))) ft descent" }))
        }
        if let hr = ride.avgHeartRate {
            t.append(Tile(label: "Heart rate", value: Format.whole(hr), unit: "bpm", sub: ride.maxHeartRate.map { "max \(Format.whole($0))" }))
        }
        if let v = measured(ride.avgSpeedMps) {
            t.append(Tile(label: "Speed", value: Format.oneDecimal(Format.mph(fromMps: v)), unit: "mph",
                          sub: measured(ride.maxSpeedMps).map { "max \(Format.oneDecimal(Format.mph(fromMps: $0)))" }))
        }
        if let w = ride.avgPowerWatts {
            t.append(Tile(label: "Power", value: Format.whole(w), unit: "W", sub: ride.maxPowerWatts.map { "max \(Format.whole($0))" }))
        }
        if let kcal = ride.calories {
            t.append(Tile(label: "Calories", value: Format.whole(kcal), unit: "kcal"))
        }
        return t
    }

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 14) {
                Text([Format.day(ride.localDate), Format.time(ride.startedAt), ride.sportProfileName, deviceName(ride.deviceProduct)]
                    .compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(.secondary)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), alignment: .topLeading), count: 3), alignment: .leading, spacing: 16) {
                    ForEach(tiles) { tile in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tile.label).font(.footnote).foregroundStyle(.secondary)
                            HStack(alignment: .firstTextBaseline, spacing: 3) {
                                Text(tile.value).font(.title3.weight(.semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                                if !tile.unit.isEmpty { Text(tile.unit).font(.footnote).foregroundStyle(.secondary) }
                            }
                            if let sub = tile.sub { Text(sub).font(.caption).foregroundStyle(.secondary).monospacedDigit() }
                        }
                    }
                }
                if indoor {
                    Text("No GPS on this activity, so no map, distance, speed or ascent — the device reports those as 0, which here means not measured.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
    }
}

/// The zone scale (handoff §2.2): ordinal system colors, Success/Warning/Over never used here.
func zoneColor(_ index: Int, count: Int) -> Color {
    switch index {
    case 0: Color(.systemGray).opacity(0.45)
    case 1: Color(.systemGray)
    case 2: .blue
    case 3: .green
    case 4: .orange
    default: .red
    }
}

private struct ZonesSection: View {
    let zones: HRZones

    var body: some View {
        let shown = zones.buckets.filter { $0.seconds > 0 }
        VStack(alignment: .leading, spacing: 8) {
            SectionTitle("Heart-rate zones · this ride's boundaries").padding(.horizontal, 16)
            Card {
                VStack(alignment: .leading, spacing: 12) {
                    GeometryReader { geo in
                        HStack(spacing: 2) {
                            ForEach(shown) { b in
                                RoundedRectangle(cornerRadius: 3)
                                    .fill(zoneColor(b.index, count: zones.buckets.count))
                                    .frame(width: max(2, (geo.size.width - CGFloat(shown.count - 1) * 2) * b.seconds / zones.total))
                            }
                        }
                    }
                    .frame(height: 16)
                    .accessibilityHidden(true)
                    ForEach(shown) { b in
                        HStack {
                            Circle().fill(zoneColor(b.index, count: zones.buckets.count)).frame(width: 8, height: 8)
                            Text(b.name)
                            Text(b.range).font(.footnote).foregroundStyle(.secondary).monospacedDigit()
                            Spacer()
                            Text(Format.clock(b.seconds)).monospacedDigit()
                        }
                    }
                }
            }
        }
    }
}

/// Elevation, heart rate and speed over the ride; null buckets are gaps. Tapping opens Replay.
private struct OverTheRide: View {
    let track: RideTrack
    let canReplay: Bool
    let replay: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                SectionTitle("Over the ride")
                Spacer()
                if canReplay {
                    Button("Scrub and replay ›", action: replay).font(.footnote)
                }
            }
            .padding(.horizontal, 16)
            Card {
                VStack(alignment: .leading, spacing: 16) {
                    if track.hasData(track.altitudeFt) { StreamChart(label: "Elevation", unit: "ft", track: track, values: track.altitudeFt) }
                    if track.hasData(track.heartRate) { StreamChart(label: "Heart rate", unit: "bpm", track: track, values: track.heartRate) }
                    if track.hasData(track.speedMph) { StreamChart(label: "Speed", unit: "mph", track: track, values: track.speedMph) }
                    TimeTicks(duration: track.duration)
                }
            }
            .contentShape(.rect)
            .onTapGesture { if canReplay { replay() } }
        }
    }
}

/// One stream channel: an Accent line over a 12% area, gaps broken. `cursor` draws the replay sweeper (`label`: the board's white in dark, black in light).
struct StreamChart: View {
    let label: String
    let unit: String
    let track: RideTrack
    let values: [Double?]
    var height: CGFloat = 64
    var cursor: Double? = nil
    /// Replay marks the channel's highest sample (#104).
    var peak: Int? = nil
    var showsCaption = true

    private struct Sample: Identifiable { let id: Int; let t: Double; let v: Double; let run: Int }

    private var samples: [Sample] {
        var run = 0, previous = false
        return values.enumerated().compactMap { i, v in
            if v != nil && !previous { run += 1 }
            previous = v != nil
            return v.map { Sample(id: i, t: track.t[i], v: $0, run: run) }
        }
    }

    var body: some View {
        let samples = self.samples
        let lo = samples.map(\.v).min() ?? 0, hi = samples.map(\.v).max() ?? 1
        VStack(alignment: .leading, spacing: 4) {
            if showsCaption {
                HStack {
                    Text(label).font(.footnote)
                    Spacer()
                    Text("\(Format.whole(lo))–\(Format.whole(hi)) \(unit)").font(.footnote).foregroundStyle(.secondary).monospacedDigit()
                }
            } else {
                Text(label.uppercased()).font(.system(size: 11)).foregroundStyle(.secondary)
            }
            Chart {
                ForEach(samples) { s in
                    AreaMark(x: .value("t", s.t), yStart: .value("lo", lo), yEnd: .value("v", s.v), series: .value("run", s.run))
                        .foregroundStyle(Color.accentColor.opacity(0.12))
                    LineMark(x: .value("t", s.t), y: .value("v", s.v), series: .value("run", s.run))
                        .lineStyle(StrokeStyle(lineWidth: 1.8))
                        .foregroundStyle(Color.accentColor)
                }
                if let peak, let v = values[peak] {
                    PointMark(x: .value("peak", track.t[peak]), y: .value("v", v))
                        .symbol { Circle().fill(Color.accentColor).stroke(Color(.secondarySystemGroupedBackground), lineWidth: 2).frame(width: 9, height: 9) }
                }
                if let cursor {
                    RuleMark(x: .value("now", cursor)).foregroundStyle(Color(.label)).lineStyle(StrokeStyle(lineWidth: 1.5))
                    if let v = track.value(values, at: cursor) {
                        PointMark(x: .value("now", cursor), y: .value("v", v)).foregroundStyle(Color(.label)).symbolSize(28)
                    }
                }
            }
            .chartXScale(domain: 0...max(track.duration, 1))
            .chartYScale(domain: lo...(hi > lo ? hi : lo + 1))
            .chartXAxis(.hidden)
            .chartYAxis(.hidden)
            .frame(height: height)
        }
    }
}

/// `0:00 · 0:30 · 1:00 · 1:30` under the charts.
struct TimeTicks: View {
    let duration: Double

    var body: some View {
        let step = duration > 7200 ? 3600.0 : duration > 1800 ? 1800.0 : 600.0
        let ticks = stride(from: 0.0, through: duration, by: step).map { $0 }
        GeometryReader { geo in
            ForEach(ticks, id: \.self) { tick in
                Text(Format.hoursMinutes(tick))
                    .font(.caption2).foregroundStyle(.secondary).monospacedDigit()
                    .fixedSize()
                    .position(x: min(max(geo.size.width * tick / max(duration, 1), 14), geo.size.width - 14), y: 6)
            }
        }
        .frame(height: 12)
    }
}
