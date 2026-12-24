import { APP_STORE_URL, ON_APP_STORE, type AppOffer } from '../lib/getApp'

// The way from the website to the iPhone app: a button on the phone, a code to scan on a computer.

/** APP_STORE_URL as a QR code. Make it again if that address ever changes. */
const QR =
  'M0 0h7v1h-7zM9 0h2v1h-2zM14 0h1v1h-1zM17 0h3v1h-3zM22 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM10 1h2v1h-2zM13 1h1v1h-1zM15 1h1v1h-1zM17 1h1v1h-1zM20 1h1v1h-1zM22 1h1v1h-1zM28 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM8 2h3v1h-3zM12 2h1v1h-1zM14 2h1v1h-1zM20 2h1v1h-1zM22 2h1v1h-1zM24 2h3v1h-3zM28 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM8 3h1v1h-1zM13 3h1v1h-1zM15 3h3v1h-3zM19 3h1v1h-1zM22 3h1v1h-1zM24 3h3v1h-3zM28 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM8 4h2v1h-2zM11 4h1v1h-1zM14 4h1v1h-1zM18 4h3v1h-3zM22 4h1v1h-1zM24 4h3v1h-3zM28 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM8 5h3v1h-3zM14 5h2v1h-2zM18 5h1v1h-1zM20 5h1v1h-1zM22 5h1v1h-1zM28 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM22 6h7v1h-7zM8 7h2v1h-2zM11 7h2v1h-2zM15 7h1v1h-1zM19 7h2v1h-2zM0 8h1v1h-1zM2 8h5v1h-5zM9 8h1v1h-1zM11 8h3v1h-3zM16 8h2v1h-2zM19 8h1v1h-1zM22 8h5v1h-5zM1 9h1v1h-1zM4 9h2v1h-2zM7 9h4v1h-4zM12 9h1v1h-1zM14 9h1v1h-1zM19 9h4v1h-4zM24 9h1v1h-1zM28 9h1v1h-1zM1 10h1v1h-1zM6 10h1v1h-1zM8 10h2v1h-2zM11 10h1v1h-1zM13 10h1v1h-1zM15 10h2v1h-2zM18 10h1v1h-1zM20 10h1v1h-1zM22 10h2v1h-2zM1 11h2v1h-2zM4 11h2v1h-2zM8 11h2v1h-2zM11 11h1v1h-1zM14 11h3v1h-3zM18 11h2v1h-2zM21 11h2v1h-2zM24 11h2v1h-2zM27 11h1v1h-1zM0 12h1v1h-1zM4 12h3v1h-3zM8 12h1v1h-1zM10 12h1v1h-1zM15 12h3v1h-3zM23 12h1v1h-1zM25 12h2v1h-2zM0 13h1v1h-1zM7 13h1v1h-1zM11 13h1v1h-1zM13 13h1v1h-1zM19 13h6v1h-6zM28 13h1v1h-1zM1 14h4v1h-4zM6 14h4v1h-4zM11 14h1v1h-1zM13 14h3v1h-3zM18 14h1v1h-1zM21 14h1v1h-1zM24 14h3v1h-3zM1 15h1v1h-1zM3 15h2v1h-2zM9 15h1v1h-1zM12 15h2v1h-2zM16 15h1v1h-1zM18 15h3v1h-3zM24 15h1v1h-1zM27 15h1v1h-1zM0 16h2v1h-2zM3 16h1v1h-1zM6 16h1v1h-1zM10 16h3v1h-3zM14 16h6v1h-6zM23 16h1v1h-1zM25 16h2v1h-2zM0 17h2v1h-2zM8 17h1v1h-1zM11 17h1v1h-1zM17 17h3v1h-3zM22 17h3v1h-3zM26 17h1v1h-1zM28 17h1v1h-1zM0 18h1v1h-1zM2 18h1v1h-1zM5 18h2v1h-2zM8 18h2v1h-2zM12 18h1v1h-1zM15 18h1v1h-1zM17 18h1v1h-1zM20 18h2v1h-2zM24 18h1v1h-1zM26 18h1v1h-1zM0 19h1v1h-1zM2 19h4v1h-4zM7 19h2v1h-2zM11 19h1v1h-1zM14 19h3v1h-3zM20 19h2v1h-2zM24 19h1v1h-1zM27 19h1v1h-1zM0 20h1v1h-1zM2 20h2v1h-2zM5 20h3v1h-3zM9 20h1v1h-1zM15 20h3v1h-3zM20 20h5v1h-5zM26 20h3v1h-3zM8 21h1v1h-1zM11 21h1v1h-1zM13 21h2v1h-2zM17 21h2v1h-2zM20 21h1v1h-1zM24 21h5v1h-5zM0 22h7v1h-7zM9 22h3v1h-3zM13 22h3v1h-3zM18 22h3v1h-3zM22 22h1v1h-1zM24 22h3v1h-3zM0 23h1v1h-1zM6 23h1v1h-1zM8 23h1v1h-1zM11 23h3v1h-3zM15 23h1v1h-1zM19 23h2v1h-2zM24 23h1v1h-1zM28 23h1v1h-1zM0 24h1v1h-1zM2 24h3v1h-3zM6 24h1v1h-1zM8 24h1v1h-1zM11 24h2v1h-2zM14 24h1v1h-1zM16 24h2v1h-2zM20 24h5v1h-5zM26 24h1v1h-1zM0 25h1v1h-1zM2 25h3v1h-3zM6 25h1v1h-1zM8 25h2v1h-2zM11 25h2v1h-2zM18 25h1v1h-1zM23 25h1v1h-1zM25 25h4v1h-4zM0 26h1v1h-1zM2 26h3v1h-3zM6 26h1v1h-1zM8 26h1v1h-1zM11 26h2v1h-2zM15 26h1v1h-1zM19 26h2v1h-2zM22 26h6v1h-6zM0 27h1v1h-1zM6 27h1v1h-1zM10 27h2v1h-2zM14 27h1v1h-1zM16 27h1v1h-1zM18 27h1v1h-1zM20 27h2v1h-2zM23 27h3v1h-3zM27 27h1v1h-1zM0 28h7v1h-7zM8 28h3v1h-3zM15 28h5v1h-5zM21 28h1v1h-1zM24 28h1v1h-1zM26 28h1v1h-1z'

export function GetApp({ on, note }: { on: Exclude<AppOffer, null>; note: string }) {
  return (
    <div className="get-app">
      {on === 'phone' ? (
        <img src="/icon-192.png" alt="" width={56} height={56} />
      ) : (
        <svg className="get-app-qr" viewBox="-4 -4 37 37" role="img" aria-label="Code to scan for the iPhone app" shapeRendering="crispEdges">
          <path d={QR} />
        </svg>
      )}
      <div className="get-app-text">
        <b>{on === 'phone' ? 'Homestead for iPhone' : 'Get the iPhone app'}</b>
        <span>{on === 'phone' ? note : `Point your iPhone’s camera at the code. ${note}`}</span>
        {on === 'phone' && (
          <a className="btn small" href={APP_STORE_URL}>
            Download the app
          </a>
        )}
        {!ON_APP_STORE && <span>Test copy only: this won’t work until the app is in the App Store.</span>}
      </div>
    </div>
  )
}
