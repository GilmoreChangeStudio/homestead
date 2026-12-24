import Capacitor
import CoreLocation
import WeatherKit

/// Apple Weather in the iPhone app. The phone asks Apple directly, so the
/// household's town never passes through our server. See src/lib/weather.ts;
/// the answer has the shape in src/shared/weather.ts.
///
/// Needs com.apple.developer.weatherkit in App.entitlements, and WeatherKit
/// turned on for the App ID under both Capabilities and App Services.
@objc(HomesteadWeatherPlugin)
public class HomesteadWeatherPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HomesteadWeatherPlugin"
    public let jsName = "HomesteadWeather"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "forecast", returnType: CAPPluginReturnPromise),
    ]

    @objc func forecast(_ call: CAPPluginCall) {
        guard let lat = call.getDouble("lat"), let lon = call.getDouble("lon") else { return call.reject("Missing place") }
        Task {
            do {
                let now = Date()
                let from = now.addingTimeInterval(-25 * 3600)
                let (current, hourly, daily) = try await WeatherService.shared.weather(
                    for: CLLocation(latitude: lat, longitude: lon),
                    including: .current,
                    .hourly(startDate: from, endDate: now.addingTimeInterval(49 * 3600)),
                    .daily(startDate: from, endDate: now.addingTimeInterval(72 * 3600))
                )
                call.resolve([
                    "now": [
                        "temp": celsius(current.temperature),
                        "feels": celsius(current.apparentTemperature),
                        "condition": current.condition.rawValue,
                        "isDay": current.isDaylight,
                        "wind": kmh(current.wind),
                    ] as [String: Any],
                    "hours": hourly.forecast.map { h -> [String: Any] in
                        [
                            "at": ms(h.date),
                            "temp": celsius(h.temperature),
                            "feels": celsius(h.apparentTemperature),
                            "condition": h.condition.rawValue,
                            "chance": h.precipitationChance,
                            "uv": h.uvIndex.value,
                            "wind": kmh(h.wind),
                        ]
                    },
                    "days": daily.forecast.map { d -> [String: Any] in
                        var day: [String: Any] = [
                            "at": ms(d.date),
                            "hi": celsius(d.highTemperature),
                            "lo": celsius(d.lowTemperature),
                            "condition": d.condition.rawValue,
                            "chance": d.precipitationChance,
                            "uv": d.uvIndex.value,
                        ]
                        if let sunrise = d.sun.sunrise { day["sunrise"] = ms(sunrise) }
                        if let sunset = d.sun.sunset { day["sunset"] = ms(sunset) }
                        return day
                    },
                ])
            } catch {
                call.reject("Weather is unavailable right now", nil, error)
            }
        }
    }
}

private func ms(_ date: Date) -> Double { (date.timeIntervalSince1970 * 1000).rounded() }
private func celsius(_ t: Measurement<UnitTemperature>) -> Double { t.converted(to: .celsius).value }
private func kmh(_ wind: Wind) -> Double { wind.speed.converted(to: .kilometersPerHour).value }
