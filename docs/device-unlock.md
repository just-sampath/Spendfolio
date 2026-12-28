# Optional device quick unlock

Spendfolio remains a local-only passphrase-encrypted vault. Quick unlock is a separate, opt-in cryptographic route to the *same* vault, available only when the browser and selected user-verifying platform credential actually provide the WebAuthn PRF extension. The operating system may use a fingerprint, face or device PIN. The site receives neither biometric data nor the device PIN.

## Setup and daily use

1. Unlock the vault normally and open **Settings → Device unlock**.
2. Confirm the existing vault passphrase. It is verified against the existing encrypted vault header **before** any platform credential request. Setup is explicit, and the passphrase field is cleared.
3. Complete the browser/OS credential creation and a user-verified assertion. The actual 32-byte PRF result must be returned before anything is saved. If the browser or authenticator does not support PRF, or the prompt fails or is cancelled, the ordinary passphrase remains available. A failed setup may leave a harmless unused credential in the device's credential provider; it has no Spendfolio unlock wrapper.
4. Lock the vault. On the locked screen, **Quick unlock** is offered for a compatible local enrollment. The original passphrase also remains available. The user-verification prompt is required every time; cancel or use the passphrase when verification is unavailable.
5. **Disable device unlock** asks you to confirm that you will need the vault passphrase, then deletes the local wrapped key and invalidates in-flight attempts. The provider's credential may remain in the OS/browser credential manager; remove it there if desired. Disabling quick unlock does not change the passphrase or the encrypted data.

## Key derivation and storage

The existing format derives a 32-byte root seed with PBKDF2-SHA-256 and the original 600,000 iterations and random vault salt. It uses the same HKDF-SHA-256 contexts as before for nonextractable AES-GCM data and HMAC index keys. The data and index keys, encrypted records, blind indexes, passphrase verifier and archive format are unchanged.

After a second passphrase verification, the seed is temporarily present in memory during the opted-in enrollment. The WebAuthn ceremony requests a platform authenticator and required user verification, uses fresh random challenges and a random per-enrollment PRF input, and scopes the assertion to the known credential. Client challenge, type, origin/RP hash, credential identity and user-presence/user-verification flags are checked. The actual PRF output is purpose-separated using HKDF-SHA-256 to derive a nonextractable AES-GCM wrapper key. A 96-bit random IV and authenticated metadata bind the wrapper to the exact origin, RP identifier, active vault generation, existing encrypted header, credential identifier and PRF salt.

Only the authenticated encrypted seed (plus IV/tag) and its nonsecret metadata are saved to IndexedDB. The passphrase, raw seed, PRF output and unwrapped keys are not stored in persistent browser storage, a server, or an archive. Temporary seed/PRF byte buffers are cleared best-effort. A browser success dialog by itself cannot unlock or decrypt anything; the recovered seed must yield the existing authenticated vault verifier before an adapter is opened.

Revocation, re-enrollment, and restore are checked against the active generation and a separate local metadata epoch, including after an async OS prompt. The financial revision and ledger operations are not changed by enrollment or revocation. Restore always installs a new generation with no quick-unlock wrapper; previous and current encrypted backup formats remain passphrase-only. Ordinary idle, explicit, cross-tab and page-hide locks remain effective, canceling pending enrollment and releasing live data/index keys; an aborted quick sign-in never activates an adapter.

## Privacy and limitations

- Spendfolio does not sync financial data or export/sync the wrapped seed. A platform credential provider may separately synchronize its credential; platform attachment is not proof of a hardware-bound, non-syncing credential. A different browser/origin needs an ordinary passphrase restore and fresh explicit enrollment. Quick unlock cannot recover an otherwise lost passphrase or restore an archive.
- Device quick unlock depends on a secure domain/localhost context (not a numeric IP relying-party ID), a user-verifying platform authenticator and the credential provider's actual PRF support. The app performs no runtime remote financial request. An already installed/cached app can quick-unlock offline where the provider can evaluate PRF offline; otherwise the passphrase works offline.
- Local revocation removes the current browser wrapper; it cannot revoke a previously copied browser profile/wrapper or a credential managed by an external provider. The threat model is an encrypted browser vault at rest and local user verification, not a compromised operating system, browser extension, or malicious script at the trusted origin. There is no new plaintext unlock shortcut or PIN-derived fallback.
- Automated browser coverage tests the actual Chromium WebAuthn stack using an **emulated internal platform authenticator**, including PRF, offline unlock, failed/cancelled prompt, passphrase fallback, revocation, re-enrollment, and restore invalidation. This is not a physical fingerprint/face test or a guarantee of support for a particular OS/provider. Separate unit tests simulate the authenticator boundary with a real IndexedDB vault and validate tampering, wrong PRF, races, preservation of the key derivation and backup compatibility.

Primary reference: [WebAuthn Level 3, PRF extension](https://www.w3.org/TR/webauthn-3/#prf-extension) and [client capability discovery](https://www.w3.org/TR/webauthn-3/#sctn-getClientCapabilities).
