import { errorText } from './components/common'

export const deviceErrorText = (e: unknown) =>
  e instanceof DOMException ? 'Device verification could not complete. Use your passphrase or try again.' : errorText(e)
