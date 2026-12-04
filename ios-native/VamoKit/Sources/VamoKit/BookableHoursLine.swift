public enum BookableHoursLine {
    static func clock(_ total: Int) -> (text: String, meridiem: String) {
        let hour = total / 60
        let minute = total % 60
        let meridiem = hour >= 12 ? "PM" : "AM"
        let twelve = hour % 12 == 0 ? 12 : hour % 12
        return (minute == 0 ? "\(twelve)" : "\(twelve):\(minute < 10 ? "0" : "")\(minute)", meridiem)
    }
}
