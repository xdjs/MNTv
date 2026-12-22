import Foundation

@main
enum AppleQueueClockTests {
    static func main() {
        var clock = AppleQueueClock()
        precondition(clock.read(entry: "first", position: 168, now: 0).position == 0)
        precondition(clock.read(entry: "first", position: 2, now: 2).position == 2)
        precondition(!clock.read(entry: "first", position: 171, now: 171).changed)
        let natural = clock.read(entry: "second", position: 171, now: 171.01)
        precondition(natural.changed && natural.position == 0)
        precondition(clock.read(entry: "second", position: 171, now: 171.15).position == 0)
        precondition(clock.read(entry: "second", position: 0.4, now: 171.41).position == 0.4)
        precondition(clock.read(entry: "second", position: 83, now: 254).position == 83)
        precondition(clock.read(entry: "third", position: 83, now: 255).position == 0)
        clock.seek()
        precondition(clock.read(entry: "third", position: 115, now: 255.1).position == 115)
        precondition(clock.read(entry: "fourth", position: 0.3, now: 256).changed)
        precondition(clock.read(entry: "fifth", position: .nan, now: 256.1).position == 0)
        precondition(clock.read(entry: "fifth", position: -3, now: 257).position == 0)
        precondition(clock.read(entry: "fifth", position: 49, now: 258).position == 49)
        print("Apple queue timing, rapid skips, natural advance, explicit seek and resumption passed")
    }
}
