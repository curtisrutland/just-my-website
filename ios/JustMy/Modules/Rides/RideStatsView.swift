import Charts
import JMWClientSupport
import RidesAPI
import SwiftUI

typealias RideStats = RidesAPI.Components.Schemas.RideStats
typealias StatsTotals = RidesAPI.Components.Schemas.StatsTotals

/// Training › Rides › Stats (docs/ios-app.md §11): the web `/rides/stats`, built from the same
/// numbers (`GET /api/rides/stats`). Period and slice are fetched; the chart's metric and split are
/// switched here, since the response carries every metric split both ways.
struct RideStatsView: View {
    @Environment(\.api) private var api
    @Environment(\.scenePhase) private var scenePhase
    @State private var loader = Loader<RideStats>()
    /// nil = the current month.
    @State private var period: String?
    @State private var type: String?
    @State private var bike: String?
    @State private var metric = StatsMetric.distance
    @State private var split = StatsSplit.type

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if let failure = loader.failure {
                    StatusBanner(failure: failure, loadedAt: loader.loadedAt)
                }
                if let s = loader.value {
                    content(s)
                } else if loader.failure == nil {
                    Card { VStack(spacing: 14) { ForEach(0..<3, id: \.self) { _ in SkeletonBlock(height: 34) } } }
                    SkeletonBlock(height: 220)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .pageContent()
        }
        .background(Color(.systemGroupedBackground))
        .safeAreaInset(edge: .top, spacing: 0) {
            if let s = loader.value { PeriodBar(stats: s, period: $period) }
        }
        .navigationTitle("Stats")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: StatsRideLink.self) { RideDetailView(id: $0.id, title: $0.title) }
        .refreshable { await load() }
        .task(id: "\(period ?? "")|\(type ?? "")|\(bike ?? "")") { await load() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
    }

    private func load() async {
        guard let api else { return }
        let query = Operations.GetApiRidesStats.Input.Query(
            period: period,
            _type: type.flatMap(Operations.GetApiRidesStats.Input.Query._TypePayload.init(rawValue:)),
            bike: bike
        )
        await loader.load { try await api.rides.getApiRidesStats(.init(query: query)).ok.body.json }
    }

    @ViewBuilder
    private func content(_ s: RideStats) -> some View {
        let series = StatsSeries(stats: s)
        SliceBar(stats: s, series: series, type: $type, bike: $bike)
        TotalsGrid(stats: s)
        if s.totals.rides == 0 {
            Card { Text("No rides in this \(s.period.kind == .all ? "slice" : s.period.kind.rawValue).").foregroundStyle(.secondary) }
        } else {
            OverTime(stats: s, series: series, metric: $metric, split: $split, period: $period)
            Breakdown(title: "By ride type", rows: series.typeRows(s), metric: metric) { key in type = type == key ? nil : key }
            if s.byBike != nil {
                Breakdown(title: "By bike", rows: series.bikeRows(s), metric: metric) { key in
                    let value = key == "other" ? ((s.bikes?.count ?? 0) > 4 ? nil : "untagged") : key
                    if let value { bike = bike == value ? nil : value }
                }
            }
            WhenCharts(stats: s)
            ZonesCard(stats: s)
        }
        Footnotes(stats: s)
    }
}

// MARK: - Metric and series

enum StatsMetric: String, CaseIterable, Identifiable {
    case distance, time, climb, rides
    var id: String { rawValue }
    var label: String { self == .climb ? "Climbing" : rawValue.capitalized }

    /// In the chart's unit: miles, hours, feet, rides.
    func value(_ t: StatsTotals) -> Double {
        switch self {
        case .distance: Format.miles(fromMeters: t.distanceMeters)
        case .time: t.movingSeconds / 3600
        case .climb: Format.feet(fromMeters: t.totalAscentMeters)
        case .rides: Double(t.rides)
        }
    }

    func text(_ t: StatsTotals) -> String {
        switch self {
        case .distance: "\(Format.oneDecimal(Format.miles(fromMeters: t.distanceMeters))) mi"
        case .time: Format.hoursMinutes(t.movingSeconds)
        case .climb: "\(Format.whole(Format.feet(fromMeters: t.totalAscentMeters))) ft"
        case .rides: t.rides == 1 ? "1 ride" : "\(t.rides) rides"
        }
    }
}

enum StatsSplit: String, CaseIterable, Identifiable {
    case type, bike
    var id: String { rawValue }
}

/// One colored series: a ride type, a bike, or the neutral "other".
struct StatsSeriesItem: Identifiable {
    let key: String
    let label: String
    let slot: Int?
    var id: String { key }
    var color: Color { slot.map { Color("Series\($0)") } ?? Color("SeriesOther") }
}

/// The view's series, in their fixed order: a series keeps its color whatever the period or rank.
struct StatsSeries {
    let types: [StatsSeriesItem]
    let bikes: [StatsSeriesItem]

    init(stats s: RideStats) {
        types = s.types.map { StatsSeriesItem(key: $0.key.rawValue, label: $0.label, slot: $0.slot) }
        let all = s.bikes ?? []
        bikes = all.filter { $0.slot != nil }.map { StatsSeriesItem(key: $0.id, label: $0.name, slot: $0.slot) }
            + [StatsSeriesItem(key: "other", label: all.count > 4 ? "Other / untagged" : "Untagged", slot: nil)]
    }

    func list(_ split: StatsSplit) -> [StatsSeriesItem] { split == .type ? types : bikes }

    func typeRows(_ s: RideStats) -> [(StatsSeriesItem, StatsTotals)] {
        let by = Dictionary(uniqueKeysWithValues: s.byType.map { ($0.key.rawValue, $0.totals) })
        return types.compactMap { item in by[item.key].map { (item, $0) } }
    }

    func bikeRows(_ s: RideStats) -> [(StatsSeriesItem, StatsTotals)] {
        let by = Dictionary(uniqueKeysWithValues: (s.byBike ?? []).map { ($0.key, $0.totals) })
        return bikes.compactMap { item in by[item.key].map { (item, $0) } }
    }
}

// MARK: - Period bar (pinned)

private struct PeriodBar: View {
    let stats: RideStats
    @Binding var period: String?

    var body: some View {
        let p = stats.period
        HStack(spacing: 6) {
            Button { period = p.previousParam } label: { Image(systemName: "chevron.left") }
                .disabled(p.previousParam == nil)
            VStack(alignment: .leading, spacing: 1) {
                Text(title(p)).font(.headline)
                Text(range(p)).font(.caption).foregroundStyle(.secondary).monospacedDigit()
            }
            Button { period = p.nextParam } label: { Image(systemName: "chevron.right") }
                .disabled(p.nextParam == nil)
            Spacer()
            Menu {
                Button("Month") { period = monthParam(p) }
                Button("Year") { period = p.kind == .all ? String(Format.todayISO().prefix(4)) : String(p.from.prefix(4)) }
                Button("All time") { period = "all" }
            } label: {
                Label(p.kind == .all ? "All" : p.kind.rawValue.capitalized, systemImage: "calendar")
                    .labelStyle(.titleAndIcon)
            }
        }
        .buttonStyle(.borderless)
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.bar)
    }

    /// From a year view: its December (or this month, for the current year); else the month shown.
    private func monthParam(_ p: RideStats.PeriodPayload) -> String? {
        if p.kind == .month { return p.param }
        if p.kind == .year, p.param != String(Format.todayISO().prefix(4)) { return "\(p.param)-12" }
        return nil
    }

    private func title(_ p: RideStats.PeriodPayload) -> String {
        switch p.kind {
        case .all: return "All rides"
        case .year: return p.inProgress ? "\(p.param) so far" : p.param
        case .month: return p.inProgress ? "\(Format.monthYear(p.from)) so far" : Format.monthYear(p.from)
        }
    }

    private func range(_ p: RideStats.PeriodPayload) -> String {
        let end = p.kind == .all || p.inProgress ? Format.todayISO() : p.to
        return statsRange(from: p.kind == .all ? (stats.logStartsOn ?? p.from) : p.from, to: end)
    }
}

/// `Nov 1–30`, or `Jul 28 – Dec 3, 2026` across months.
func statsRange(from: String, to: String) -> String {
    if from.prefix(7) == to.prefix(7) {
        return "\(Format.monthDay(from))–\(Int(to.suffix(2)) ?? 0)"
    }
    return "\(Format.monthDay(from)) – \(Format.monthDay(to)), \(to.prefix(4))"
}

// MARK: - Slice

private struct SliceBar: View {
    let stats: RideStats
    let series: StatsSeries
    @Binding var type: String?
    @Binding var bike: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Menu {
                    Button("All types") { type = nil }
                    ForEach(series.types.filter { $0.key != "other" || stats.byType.contains { $0.key == .other } }) { t in
                        Button(t.label) { type = t.key }
                    }
                } label: { chip(stats.slice._type.flatMap { k in series.types.first { $0.key == k.value1.rawValue } }?.label ?? "All types", on: stats.slice._type != nil) }
                if let bikes = stats.bikes {
                    Menu {
                        Button("All bikes") { bike = nil }
                        ForEach(bikes, id: \.id) { b in Button(b.name) { bike = b.id } }
                        if stats.hasUntagged == true { Button("Untagged") { bike = "untagged" } }
                    } label: { chip(bikeLabel(bikes), on: stats.slice.bike != nil) }
                }
            }
            if stats.bikes == nil {
                Text("Re-pair this phone in Settings › Devices on the web to see bikes.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private func bikeLabel(_ bikes: RideStats.BikesPayload) -> String {
        guard let b = stats.slice.bike else { return "All bikes" }
        return b == "untagged" ? "Untagged" : bikes.first { $0.id == b }?.name ?? "All bikes"
    }

    private func chip(_ label: String, on: Bool) -> some View {
        HStack(spacing: 4) {
            Text(label)
            Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
        }
        .font(.subheadline)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .foregroundStyle(on ? Color.accentColor : Color.primary)
        .background(Color(.secondarySystemGroupedBackground), in: .capsule)
    }
}

// MARK: - Totals

private struct TotalsGrid: View {
    let stats: RideStats

    var body: some View {
        let t = stats.totals
        let b = stats.previousTotals?.value1
        let cells: [(String, String, Double, Double?)] = [
            ("Rides", Format.whole(Double(t.rides)), Double(t.rides), b.map { Double($0.rides) }),
            ("Distance", "\(Format.oneDecimal(Format.miles(fromMeters: t.distanceMeters))) mi", t.distanceMeters, b?.distanceMeters),
            ("Moving", Format.hoursMinutes(t.movingSeconds), t.movingSeconds, b?.movingSeconds),
            ("Climbing", "\(Format.whole(Format.feet(fromMeters: t.totalAscentMeters))) ft", t.totalAscentMeters, b?.totalAscentMeters),
            ("Days ridden", Format.whole(Double(t.days)), Double(t.days), b.map { Double($0.days) }),
        ]
        Card {
            LazyVGrid(columns: [GridItem(.flexible(), alignment: .leading), GridItem(.flexible(), alignment: .leading)], alignment: .leading, spacing: 16) {
                ForEach(cells, id: \.0) { label, value, now, before in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(label).font(.footnote).foregroundStyle(.secondary)
                        Text(value).font(.trend).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                        if let before, let vs = comparisonLabel() {
                            Text("\(delta(now, before)) \(vs)").font(.caption).foregroundStyle(.secondary).monospacedDigit()
                        }
                    }
                }
            }
        }
    }

    private func delta(_ now: Double, _ before: Double) -> String {
        guard before != 0 else { return now > 0 ? "new" : "—" }
        let pct = Int(((now - before) / before * 100).rounded())
        return pct == 0 ? "same" : "\(pct > 0 ? "▲" : "▼") \(abs(pct))%"
    }

    /// `vs Oct`, `vs Nov 1–3` while a month is in progress, `vs 2025`, with the log's start when it cuts in.
    private func comparisonLabel() -> String? {
        guard let c = stats.comparison else { return nil }
        let p = stats.period
        var label: String
        if !p.inProgress {
            label = p.kind == .month ? "vs \(Format.monthDay(c.from).split(separator: " ").first ?? "")" : "vs \(c.from.prefix(4))"
        } else {
            label = p.kind == .month ? "vs \(statsRange(from: c.from, to: c.to))" : "vs \(c.from.prefix(4)) to \(Format.monthDay(c.to))"
        }
        if c.partial, let start = stats.logStartsOn { label += " (log starts \(Format.monthDay(start)))" }
        return label
    }
}

// MARK: - Over time

private struct OverTime: View {
    let stats: RideStats
    let series: StatsSeries
    @Binding var metric: StatsMetric
    @Binding var split: StatsSplit
    @Binding var period: String?
    @State private var selected: String?

    private struct Point: Identifiable {
        let bucket: String
        let item: StatsSeriesItem
        let totals: StatsTotals
        var id: String { "\(bucket)|\(item.key)" }
    }

    var body: some View {
        let isMonth = stats.period.kind == .month
        let list = series.list(split)
        let points: [Point] = stats.buckets.flatMap { b -> [Point] in
            let by = split == .type ? b.byType.additionalProperties : (b.byBike?.additionalProperties ?? [:])
            return list.compactMap { item in by[item.key].map { Point(bucket: b.key, item: item, totals: $0) } }
        }
        let present = list.filter { item in points.contains { $0.item.key == item.key } }
        let keys = stats.buckets.map(\.key)

        VStack(alignment: .leading, spacing: 8) {
            SectionTitle("\(metric.label) by \(isMonth ? "day" : "month")").padding(.horizontal, 16)
            Card {
                VStack(alignment: .leading, spacing: 12) {
                    Picker("Metric", selection: $metric) {
                        ForEach(StatsMetric.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    if stats.bikes != nil {
                        Picker("Split", selection: $split) {
                            Text("By type").tag(StatsSplit.type)
                            Text("By bike").tag(StatsSplit.bike)
                        }
                        .pickerStyle(.segmented)
                    }
                    Chart(points) { p in
                        BarMark(x: .value("When", p.bucket), y: .value(metric.label, metric.value(p.totals)))
                            .foregroundStyle(by: .value("Series", p.item.label))
                            .opacity(selected == nil || selected == p.bucket ? 1 : 0.4)
                    }
                    .chartForegroundStyleScale(domain: present.map(\.label), range: present.map(\.color))
                    .chartXScale(domain: keys)
                    .chartXAxis {
                        // Every column gets a mark, but only some get a label: on a category axis
                        // `AxisMarks(values:)` still labelled all thirty days.
                        let ticks = Set(tickKeys(keys, isMonth: isMonth))
                        AxisMarks { value in
                            if let key = value.as(String.self), ticks.contains(key) {
                                AxisValueLabel { Text(tick(key, isMonth: isMonth)) }
                            }
                        }
                    }
                    // A tap picks the column under the finger (the built-in x-selection waits for
                    // a press-and-drag); tapping it again clears it.
                    .chartGesture { proxy in
                        SpatialTapGesture().onEnded { tap in
                            let key: String? = proxy.value(atX: tap.location.x)
                            selected = key == selected ? nil : key
                        }
                    }
                    .chartLegend(position: .top, alignment: .leading)
                    .frame(height: 200)
                    if let key = selected, let b = stats.buckets.first(where: { $0.key == key }) {
                        selection(b, list: present, isMonth: isMonth)
                    }
                }
            }
        }
    }

    /// The tapped column's numbers; in a year or all-time view, a way into that month.
    private func selection(_ b: RideStats.BucketsPayloadPayload, list: [StatsSeriesItem], isMonth: Bool) -> some View {
        let by = split == .type ? b.byType.additionalProperties : (b.byBike?.additionalProperties ?? [:])
        return VStack(alignment: .leading, spacing: 4) {
            Text(isMonth ? Format.day(b.from) : Format.monthYear(b.from)).font(.subheadline.weight(.semibold))
            ForEach(list) { item in
                if let t = by[item.key] {
                    HStack {
                        Circle().fill(item.color).frame(width: 8, height: 8)
                        Text(item.label)
                        Spacer()
                        Text(metric.text(t)).monospacedDigit()
                    }
                    .font(.footnote)
                }
            }
            if by.isEmpty { Text("No rides").font(.footnote).foregroundStyle(.secondary) }
            if !isMonth {
                Button("Open \(Format.monthYear(b.from))") { period = b.key }.font(.footnote)
            }
        }
    }

    private func tickKeys(_ keys: [String], isMonth: Bool) -> [String] {
        if isMonth { return keys.filter { [1, 8, 15, 22, 29].contains(Int($0.suffix(2)) ?? 0) } }
        if keys.count <= 12 { return keys }
        return keys.filter { $0.hasSuffix("-01") || $0 == keys.first }
    }

    private func tick(_ key: String, isMonth: Bool) -> String {
        if isMonth { return String(Int(key.suffix(2)) ?? 0) }
        let month = Format.monthDay("\(key)-01").split(separator: " ").first.map(String.init) ?? key
        return key.hasSuffix("-01") && stats.buckets.count > 12 ? "\(month) \(key.prefix(4).suffix(2))" : month
    }
}

// MARK: - Breakdowns

private struct Breakdown: View {
    let title: String
    let rows: [(StatsSeriesItem, StatsTotals)]
    let metric: StatsMetric
    let onTap: (String) -> Void

    var body: some View {
        let sorted = rows.sorted { metric.value($0.1) > metric.value($1.1) }
        let top = max(sorted.first.map { metric.value($0.1) } ?? 1, 1)
        VStack(alignment: .leading, spacing: 8) {
            SectionTitle(title).padding(.horizontal, 16)
            VStack(spacing: 0) {
                ForEach(Array(sorted.enumerated()), id: \.element.0.key) { index, row in
                    let (item, t) = row
                    Button { onTap(item.key) } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Circle().fill(item.color).frame(width: 9, height: 9)
                                Text(item.label)
                                Spacer()
                                Text(metric.text(t)).monospacedDigit()
                            }
                            GeometryReader { g in
                                Capsule().fill(Color(.tertiarySystemFill))
                                    .overlay(alignment: .leading) {
                                        Capsule().fill(item.color).frame(width: max(4, g.size.width * metric.value(t) / top))
                                    }
                            }
                            .frame(height: 6)
                            Text(line(t)).font(.footnote).foregroundStyle(.secondary).monospacedDigit()
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    if index < sorted.count - 1 { Divider().padding(.leading, 16) }
                }
            }
            .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 26))
        }
    }

    private func line(_ t: StatsTotals) -> String {
        [StatsMetric.rides.text(t), StatsMetric.distance.text(t), StatsMetric.time.text(t), StatsMetric.climb.text(t)].joined(separator: " · ")
    }
}

// MARK: - When, and heart rate

private struct WhenCharts: View {
    let stats: RideStats
    private static let weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionTitle("When you ride").padding(.horizontal, 16)
            Card {
                VStack(alignment: .leading, spacing: 18) {
                    Text("Moving time by weekday").font(.footnote).foregroundStyle(.secondary)
                    Chart(Array(stats.weekday.enumerated()), id: \.offset) { i, d in
                        BarMark(x: .value("Day", Self.weekdays[i]), y: .value("Hours", d.movingSeconds / 3600))
                            .foregroundStyle(Color("Series1"))
                    }
                    .frame(height: 120)
                    Text("Moving time by start hour").font(.footnote).foregroundStyle(.secondary)
                    Chart(Array(stats.startHour.enumerated()), id: \.offset) { h, d in
                        BarMark(x: .value("Hour", h), y: .value("Hours", d.movingSeconds / 3600))
                            .foregroundStyle(Color("Series1"))
                    }
                    .chartXScale(domain: 0...23)
                    .chartXAxis { AxisMarks(values: [0, 6, 12, 18]) { v in AxisValueLabel { Text(hourLabel(v.as(Int.self) ?? 0)) } } }
                    .frame(height: 120)
                }
            }
        }
    }

    private func hourLabel(_ h: Int) -> String { h == 0 ? "12a" : h < 12 ? "\(h)a" : h == 12 ? "12p" : "\(h - 12)p" }
}

private struct ZonesCard: View {
    let stats: RideStats
    private static let names = ["<Z1", "Z1", "Z2", "Z3", "Z4", "Z5", ">Z5"]

    var body: some View {
        let z = stats.hrZones
        if z.rides > 0 {
            VStack(alignment: .leading, spacing: 8) {
                SectionTitle("Time in heart-rate zones", trailing: "\(z.rides) rides").padding(.horizontal, 16)
                Card {
                    VStack(alignment: .leading, spacing: 10) {
                        Chart(Array(z.seconds.enumerated()), id: \.offset) { i, s in
                            BarMark(x: .value("Zone", Self.names[i]), y: .value("Hours", s / 3600))
                                .foregroundStyle(Color("Series2"))
                        }
                        .frame(height: 130)
                        if let limits = z.latestLimits {
                            Text("The watch's own zones; limits as of the latest ride: \(limits.map { Format.whole($0) }.joined(separator: " / ")) bpm.")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }
}

// MARK: - Footnotes

/// A ride named in a footnote, pushed by id.
struct StatsRideLink: Hashable {
    let id: String
    let title: String
}

private struct Footnotes: View {
    let stats: RideStats

    var body: some View {
        if !stats.leftOut.isEmpty || !stats.suspect.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if !stats.leftOut.isEmpty {
                    SectionTitle("Left out of these totals").padding(.horizontal, 16)
                    rows(stats.leftOut.map { (StatsRideLink(id: $0.id, title: title($0.name, $0.sportProfileName, $0.localDate)), nil as String?) })
                }
                if !stats.suspect.isEmpty {
                    SectionTitle("Counted, but over 30 mph").padding(.horizontal, 16)
                    rows(stats.suspect.map {
                        (StatsRideLink(id: $0.id, title: title($0.name, $0.sportProfileName, $0.localDate)), "\(Format.oneDecimal(Format.mph(fromMps: $0.maxSpeedMps))) mph")
                    })
                }
            }
        }
    }

    private func title(_ name: String?, _ profile: String?, _ date: String) -> String {
        name ?? "\(profile ?? "Cycling") — \(Format.monthDay(date))"
    }

    private func rows(_ items: [(StatsRideLink, String?)]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.0.id) { index, item in
                NavigationLink(value: item.0) {
                    HStack {
                        Text(item.0.title)
                        Spacer()
                        if let detail = item.1 { Text(detail).foregroundStyle(.secondary).monospacedDigit() }
                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                if index < items.count - 1 { Divider().padding(.leading, 16) }
            }
        }
        .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 26))
    }
}
