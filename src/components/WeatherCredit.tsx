/** Apple requires its Weather mark and this link wherever its data shows, and a note where we've turned the data into something else. */
export function WeatherCredit({ note }: { note?: string }) {
  return (
    <p className="wx-credit">
      <span className="wx-mark" role="img" aria-label="Apple Weather" />
      <a href="https://developer.apple.com/weatherkit/data-source-attribution/" target="_blank" rel="noopener">
        Data sources
      </a>
      {note && <span>{note}</span>}
    </p>
  )
}
