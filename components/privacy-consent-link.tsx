'use client'

export function PrivacyConsentLink() {
  return (
    <button className="legal-consent-link" type="button" onClick={() => window.dispatchEvent(new Event('haat:open-consent'))}>
      Update privacy choice
    </button>
  )
}
