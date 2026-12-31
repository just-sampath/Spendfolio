import { errorText } from './errors'

export const deviceCancelledText = 'Device unlock cancelled. Use your passphrase or try again.'

export const deviceErrorText = (e: unknown) =>
  e instanceof DOMException ? 'Device verification could not complete. Use your passphrase or try again.' : errorText(e)
