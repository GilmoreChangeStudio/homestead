import { useEffect, useState } from 'react'
import { newSecret, openWith, passkeyKey, sealWith } from '../lib/crypto'
import { makePasskey, passkeysHere, unlockName, usePasskey } from '../lib/passkey'

// Test copies only, at /?face-id-test: two taps that show whether this device's
// Face ID can lock something and open it again. The same code the app uses, on
// throwaway data. No account, and nothing is sent anywhere.

const WHO = 'face-id-test'
const AAD = 'face-id-test'
type Step =
  | { at: 'loading' | 'start' | 'done' }
  | { at: 'made'; id: string; box: string; expect: string }
  | { at: 'failed'; why: string; detail: string }

const failed = (e: unknown): Step => {
  const err = e as Error & { cause?: { name?: string; message?: string } }
  const cause = err.cause ? `${err.cause.name ?? ''} ${err.cause.message ?? ''}`.trim() : ''
  return { at: 'failed', why: err.message, detail: cause }
}

export function FaceIdTest() {
  const [step, setStep] = useState<Step>({ at: 'loading' })
  const [busy, setBusy] = useState(false)
  const name = unlockName()

  useEffect(() => {
    void passkeysHere().then((yes) => setStep(yes ? { at: 'start' } : { at: 'failed', why: `This device can’t use ${name} here yet.`, detail: 'Not supported' }))
  }, [name])

  const run = (fn: () => Promise<Step>) => async () => {
    setBusy(true)
    setStep(await fn().catch(failed))
    setBusy(false)
  }
  const make = run(async () => {
    const p = await makePasskey(WHO, 'Homestead test', [])
    const secret = newSecret()
    return { at: 'made', id: p.id, box: await sealWith(await passkeyKey(p.prf, WHO), secret, AAD), expect: secret.join() }
  })
  const unlock = run(async () => {
    if (step.at !== 'made') return step
    const p = await usePasskey(WHO, [step.id])
    const opened = await openWith(await passkeyKey(p.prf, WHO), step.box, AAD).catch(() => null)
    if (opened?.join() !== step.expect) return { at: 'failed', why: `${name} worked, but it gave back a different key.`, detail: 'Key mismatch' }
    // Ask the phone to put the throwaway passkey away. Older versions ignore this.
    await PublicKeyCredential.signalUnknownCredential?.({ rpId: location.hostname, credentialId: step.id }).catch(() => undefined)
    return { at: 'done' }
  })

  return (
    <main className="onboard">
      <div className="grow">
        <div className="welcome-art" aria-hidden>
          {step.at === 'done' ? '✅' : step.at === 'failed' ? '⚠️' : '🔐'}
        </div>
        {step.at === 'done' && (
          <>
            <h1>It works.</h1>
            <p className="lead">{name} locked something and opened it again. That’s the whole test. You can close this page.</p>
          </>
        )}
        {step.at === 'failed' && (
          <>
            <h1>It didn’t work.</h1>
            <p className="lead">{step.why}</p>
            <p className="muted" style={{ fontSize: 13 }}>
              A screenshot of this page says what went wrong. {step.detail}
              <br />
              {navigator.userAgent}
            </p>
          </>
        )}
        {(step.at === 'start' || step.at === 'loading') && (
          <>
            <h1>Test {name}</h1>
            <p className="lead">Two taps. No login, and it doesn’t touch your household.</p>
          </>
        )}
        {step.at === 'made' && (
          <>
            <h1>Halfway there.</h1>
            <p className="lead">{name} made a key. Now see if it opens the lock.</p>
          </>
        )}
      </div>
      <div className="foot">
        {step.at === 'start' && (
          <button className="btn block" disabled={busy} onClick={make}>
            Test {name}
          </button>
        )}
        {step.at === 'made' && (
          <button className="btn block" disabled={busy} onClick={unlock}>
            Unlock with {name}
          </button>
        )}
        {step.at === 'failed' && step.detail !== 'Not supported' && (
          <button className="btn block" onClick={() => setStep({ at: 'start' })}>
            Try again
          </button>
        )}
      </div>
    </main>
  )
}
