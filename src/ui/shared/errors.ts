export function errorText(error: unknown) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return 'This browser is out of storage. Nothing was saved. Make room and retry the same entry.'
  return error instanceof Error ? error.message : 'Something went wrong. Nothing was saved.'
}
