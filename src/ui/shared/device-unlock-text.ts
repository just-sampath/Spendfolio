import { errorText } from './errors'

export const deviceErrorText = (e: unknown) =>
  e instanceof DOMException ? 'Device verification could not complete. Use your passphrase or try again.' : errorText(e)
